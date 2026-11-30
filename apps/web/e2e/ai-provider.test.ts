import assert from "node:assert/strict";
import { test } from "node:test";
import { readProvider, targetId, type AIConfig } from "@/services/ai-provider-config";
import { requestProviderText, streamProviderTurn, type ProviderMessage } from "@/services/ai-provider";

const env = { OPENAI_BASE_URL: "https://PROXY.example:443/prefix/v1///", OPENAI_API_KEY: "fixture", CRM_AI_PROVIDER_REVISION: "r1" };
const config = (mode: AIConfig["mode"], tokenField?: AIConfig["chatTokenLimitField"]): AIConfig => {
  const provider = readProvider({ ...env, OPENAI_API_MODE: mode, OPENAI_CHAT_TOKEN_LIMIT_FIELD: tokenField });
  assert.equal(provider.status, "custom");
  return { ...provider.target, apiKey: provider.apiKey, model: "model-alias", consentId: "fixture-consent",
    chatTokenLimitField: provider.chatTokenLimitField };
};

test("provider configuration normalizes the API root and fails closed", () => {
  assert.equal(readProvider({ OPENAI_BASE_URL: " ", OPENAI_API_KEY: "", OPENAI_API_MODE: "\t" }).status, "legacy");
  const resolved = readProvider(env);
  assert.equal(resolved.status, "custom");
  assert.deepEqual(resolved.target, { kind: "custom", baseUrl: "https://proxy.example/prefix/v1", mode: "chat_completions", revision: "r1" });
  assert.equal(resolved.chatTokenLimitField, "max_completion_tokens");
  assert.equal(readProvider({ CRM_AI_PROVIDER_REVISION: "r2" }).status, "legacy");
  for (const input of [{ OPENAI_BASE_URL: env.OPENAI_BASE_URL }, { OPENAI_API_KEY: "fixture" }, { OPENAI_API_MODE: "responses" },
    { ...env, CRM_AI_PROVIDER_REVISION: "" }, { ...env, CRM_AI_PROVIDER_REVISION: "invalid revision" },
    { ...env, OPENAI_CHAT_TOKEN_LIMIT_FIELD: "auto" },
    { ...env, OPENAI_API_MODE: "responses", OPENAI_CHAT_TOKEN_LIMIT_FIELD: "max_tokens" },
    { ...env, OPENAI_API_MODE: "auto" }, ...["http://host/v1", "https:/host/v1", "/v1", "https://user:pass@host/v1",
      "https://@host/v1", "https://host/v1?", "https://host/v1#", "https://host/v1/responses/", "https://host/v1/chat%2Fcompletions"].map(
      (OPENAI_BASE_URL) => ({ ...env, OPENAI_BASE_URL }))]) {
    assert.equal(readProvider(input).status, "invalid");
  }
  assert.notEqual(targetId(config("responses")), targetId(config("chat_completions")));
});

const events = (...data: unknown[]) => data.map((event) => `data: ${event === "[DONE]" ? event : JSON.stringify(event)}\r\n\r\n`).join("");

test("custom Chat Completions uses the normalized URL for text and streams tool deltas", async (t) => {
  const ai = config("chat_completions", "max_tokens");
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://proxy.example/prefix/v1/chat/completions");
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer fixture");
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, "model-alias");
    assert.ok(body.messages);
    assert.equal(body.input, undefined);
    assert.equal(body.max_completion_tokens, undefined);
    if (!body.stream) {
      assert.equal(body.max_tokens, 128);
      return Response.json({ choices: [{ message: { content: " Hi " } }] });
    }
    assert.equal(body.max_tokens, undefined);
    return new Response(events(
      { choices: [{ delta: { content: "Hello", tool_calls: [{ index: 0, id: "call-a", function: { name: "read", arguments: '{"x":' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "1}" } }] }, finish_reason: "tool_calls" }] },
      "[DONE]",
    ));
  });
  assert.equal(await requestProviderText(ai, "hello", 128), "Hi");
  const tokens: string[] = [];
  const turn = await streamProviderTurn(ai, [{ role: "user", content: "hi" }], [], (token) => tokens.push(token));
  assert.deepEqual(tokens, ["Hello"]);
  assert.deepEqual(turn.call, { id: "call-a", type: "function", function: { name: "read", arguments: '{"x":1}' } });
});

test("Responses uses typed output and replays encrypted reasoning and the matching call_id", async (t) => {
  const ai = config("responses");
  const reason = { id: "rs_one", type: "reasoning", summary: [], encrypted_content: "fixture-reasoning" };
  const call = { type: "function_call", id: "fc_one", call_id: "call_one", name: "read", arguments: "{}" };
  const output = { type: "message", role: "assistant", content: [{ type: "output_text", text: "Привет" }] };
  const mock = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://proxy.example/prefix/v1/responses");
    const body = JSON.parse(String(init.body));
    assert.equal(body.store, false);
    assert.equal(body.messages, undefined);
    assert.equal(body.previous_response_id, undefined);
    if (!body.stream) return Response.json({ output: [output] });
    assert.deepEqual(body.include, ["reasoning.encrypted_content"]);
    assert.equal(body.parallel_tool_calls, false);
    if (mock.mock.callCount() === 1) {
      assert.deepEqual(body.tools, [{ type: "function", name: "read", description: "Read", parameters: {}, strict: false }]);
      return new Response(events({ type: "response.function_call_arguments.delta", delta: "{" },
        { type: "response.completed", response: { output: [reason, call] } }));
    }
    const { id: _id, ...withoutId } = call;
    assert.deepEqual(body.input.slice(-3), [reason, withoutId, { type: "function_call_output", call_id: "call_one", output: '{"ok":true}' }]);
    const wire = new TextEncoder().encode(events({ type: "response.output_text.delta", delta: "Привет" },
      { type: "response.completed", response: { output: [output] } }));
    return new Response(new ReadableStream({ start(controller) { for (const byte of wire) controller.enqueue(Uint8Array.of(byte)); controller.close(); } }));
  });
  assert.equal(await requestProviderText(ai, "hello", 128), "Привет");
  const history: ProviderMessage[] = [{ role: "user", content: "hi" }];
  const first = await streamProviderTurn(ai, history, [{ type: "function", function: { name: "read", description: "Read", parameters: {} } }], () => {});
  assert.equal(first.call?.id, "call_one");
  history.push({ role: "assistant", responsesReplay: first.replay }, { role: "tool", tool_call_id: first.call?.id, content: '{"ok":true}' });
  const tokens: string[] = [];
  assert.equal((await streamProviderTurn(ai, history, [], (token) => tokens.push(token))).content, "Привет");
  assert.deepEqual(tokens, ["Привет"]);
});

test("truncated Responses streams never produce a callable turn", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(events({ type: "response.output_item.done",
    item: { type: "function_call", id: "fc_one", call_id: "call_one", name: "write", arguments: "{}" } })));
  await assert.rejects(streamProviderTurn(config("responses"), [], [], () => {}), /Incomplete Responses stream/);
});
