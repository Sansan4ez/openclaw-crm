import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import type { ApiMode } from "@/services/ai-provider-config";

const databaseUrl = process.env.SECURITY_TEST_DATABASE_URL;

test("both configured modes use one target and preserve read, confirmation, and replay semantics", { skip: !databaseUrl }, async (t) => {
  process.env.DATABASE_URL = databaseUrl;
  process.env.BETTER_AUTH_SECRET ||= "test-only-unused-outside-isolated-database";
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { auth } = await import("@/lib/auth");
  const origin = process.env.BETTER_AUTH_URL || "http://localhost:3001";
  const settings = await import("@/app/api/v1/ai-settings/route");
  const { POST: testConnection } = await import("@/app/api/v1/ai-settings/test/route");
  const { POST: complete } = await import("@/app/api/v1/chat/completions/route");
  const { POST: confirm } = await import("@/app/api/v1/chat/tool-confirm/route");
  const { GET: history } = await import("@/app/api/v1/chat/conversations/[conversationId]/route");
  const { getAIConfig, updateAISettings } = await import("@/services/ai-settings");
  const { createConversation, generateTitle, getConversation } = await import("@/services/ai-chat");
  const { chatStream } = await import("@/services/chat-stream");
  const { createRecord, getRecord } = await import("@/services/records");
  t.after(() => db.$client.end());

  for (const mode of ["chat_completions", "responses"] as const) await t.test(mode, async (t) => {
    const workspaceId = randomUUID();
    const { headers, response } = await auth.api.signUpEmail({
      body: { email: `${randomUUID()}@example.test`, password: "test-password-not-a-real-credential", name: "Admin" }, returnHeaders: true,
    });
    const userId = response.user.id;
    const ctx = { workspaceId, userId };
    const cookie = headers.getSetCookie()[0].split(";")[0];
    const secretRef = `OPENROUTER_KEY_${createHash("sha256").update(workspaceId).digest("hex").toUpperCase()}`;
    const providerEnv = ["OPENAI_BASE_URL", "OPENAI_API_KEY", "OPENAI_API_MODE", "OPENAI_CHAT_TOKEN_LIMIT_FIELD"];
    const envNames = [...providerEnv, "CRM_AI_PROVIDER_REVISION", secretRef];
    const original = envNames.map((name) => process.env[name]);
    t.after(async () => {
      for (const [i, name] of envNames.entries()) {
        if (original[i] === undefined) delete process.env[name]; else process.env[name] = original[i];
      }
      await db.delete(s.workspaces).where(eq(s.workspaces.id, workspaceId));
      await db.delete(s.users).where(eq(s.users.id, userId));
    });
    await db.insert(s.workspaces).values({ id: workspaceId, slug: workspaceId, name: "Fixture" });
    await db.insert(s.workspaceMembers).values({ ...ctx, role: "admin" });
    const [object] = await db.insert(s.objects).values({ workspaceId, slug: "people", singularName: "Person", pluralName: "People" }).returning();
    await db.insert(s.attributes).values({ objectId: object.id, slug: "name", title: "Name", type: "text" });
    const record = await createRecord(object.id, { name: "Before" }, userId);
    const conv = await createConversation(userId, workspaceId);
    const args = { object_slug: "people", record_id: record.id };

    function request(path: string, method = "GET", body?: object) {
      return new NextRequest(`${origin}/api/v1/${path}`, {
        method, headers: { cookie, "content-type": "application/json" }, body: body && JSON.stringify(body),
      });
    }
    const activation = (providerId?: string, model = "  fixture-alias  ") => settings.PATCH(request("ai-settings", "PATCH", { model, enabled: true, providerId }));
    const ask = () => complete(request("chat/completions", "POST", { conversationId: conv.id, message: "Read and update this person" }));
    const decide = (proposal: { messageId: string; toolCallId: string }, approved: boolean) => confirm(request("chat/tool-confirm", "POST", {
      conversationId: conv.id, messageId: proposal.messageId, toolCallId: proposal.toolCallId, approved,
    }));
    async function readSettings() {
      const res = await settings.GET(request("ai-settings"));
      assert.equal(res.status, 200);
      const body = await res.text();
      assert.doesNotMatch(body, /fixture-provider-key|fixture-rotated-key/);
      return JSON.parse(body).data;
    }
    async function readStream(res: Response) {
      assert.match(res.headers.get("content-type") ?? "", /^text\/event-stream/);
      const text = await res.text();
      assert.match(text, /data: \[DONE\]/);
      assert.doesNotMatch(text, /"type":"error"|fixture-encrypted/);
      return text.split("\n").filter((line) => line.startsWith("data: {")).map((line) => JSON.parse(line.slice(6)));
    }

    for (const name of providerEnv) delete process.env[name];
    delete process.env.CRM_AI_PROVIDER_REVISION;
    process.env[secretRef] = "legacy-fixture";
    assert.equal((await updateAISettings(workspaceId, { model: "legacy/fixture", enabled: true })).status, "ok");
    const base = "https://proxy.example/crm/v1";
    process.env.OPENAI_BASE_URL = `${base}/`;
    process.env.CRM_AI_PROVIDER_REVISION = "r1";
    if (mode === "chat_completions") process.env.OPENAI_CHAT_TOKEN_LIMIT_FIELD = "max_tokens";
    let streams = 0;
    let requests = 0;
    let lastCall: string;
    const provider = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      requests++;
      assert.equal(init.redirect, "error");
      const activeMode = process.env.OPENAI_API_MODE as ApiMode;
      assert.equal(url, `${base}/${activeMode === "responses" ? "responses" : "chat/completions"}`);
      assert.equal(new Headers(init.headers).get("Authorization"), `Bearer ${process.env.OPENAI_API_KEY}`);
      const body = JSON.parse(String(init.body));
      assert.equal(body.model, "fixture-alias");
      const responses = activeMode === "responses";
      const output = (text: string) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
      if (!body.stream) {
        assert.equal(responses ? body.max_output_tokens : body.max_tokens, 128);
        assert.equal(body.max_completion_tokens, undefined);
        const text = JSON.stringify(body).includes("very short title") ? "Fixture title" : "Hello";
        return Response.json(responses ? { output: [output(text)] } : { choices: [{ message: { content: text } }] });
      }
      const reason = (id: string) => ({ type: "reasoning", id: `rs_${id}`, encrypted_content: "fixture-encrypted", summary: [] });
      function tool(name: string, params: object) {
        lastCall = `call_${streams}`;
        return responses ? { type: "function_call", id: `fc_${streams}`, call_id: lastCall, name, arguments: JSON.stringify(params) }
          : { id: lastCall, index: 0, type: "function", function: { name, arguments: JSON.stringify(params) } };
      }
      function result() {
        const messages = responses ? body.input : body.messages;
        if (responses) {
          assert.equal(body.store, false);
          assert.equal(messages.at(-3).encrypted_content, "fixture-encrypted");
          assert.equal(messages.at(-2).call_id, lastCall);
          assert.equal(messages.at(-1).type, "function_call_output");
          assert.equal(messages.at(-1).call_id, lastCall);
        } else {
          assert.equal(messages.at(-2).tool_calls[0].id, lastCall);
          assert.equal(messages.at(-1).tool_call_id, lastCall);
        }
        return JSON.parse(responses ? messages.at(-1).output : messages.at(-1).content);
      }
      streams++;
      const write = () => tool("update_record", { ...args, values: { name: "After" } });
      let item;
      if (streams === 1) item = tool("get_record", args);
      if (streams === 2) { assert.equal(result().id, record.id); item = write(); }
      if (streams === 3) { assert.equal(result().rejected, true); item = write(); }
      if (streams === 4) assert.equal(result().id, record.id);
      if (streams === 5) item = write(); // A proposal that will outlive the protocol change.
      const text = "Done";
      const events = responses
        ? [...(item ? [] : [{ type: "response.output_text.delta", delta: text }]),
          { type: "response.completed", response: { output: item ? [reason(lastCall), item] : [output(text)] } }]
        : [{ choices: [{ delta: item ? { tool_calls: [item] } : { content: text } }] }, "[DONE]"];
      return new Response(events.map((event) => `data: ${event === "[DONE]" ? event : JSON.stringify(event)}\n\n`).join(""));
    });

    assert.equal((await ask()).status, 400); // Partial config never falls back.
    process.env.OPENAI_API_KEY = "fixture-provider-key";
    process.env.OPENAI_API_MODE = "invalid";
    assert.equal((await testConnection(request("ai-settings/test", "POST"))).status, 400);
    process.env.OPENAI_API_MODE = mode;
    const initial = await readSettings();
    assert.equal(initial.enabled, false);
    assert.equal(initial.model, "");
    assert.equal((await ask()).status, 400); // Legacy consent is not transferable.
    assert.equal(requests, 0);
    assert.equal((await activation()).status, 400);
    for (const model of ["", "too many words", "x\u0000y", "x".repeat(161)]) assert.equal((await activation(initial.provider.id, model)).status, 400);
    assert.equal((await activation(initial.provider.id)).status, 200);
    assert.equal((await readSettings()).model, "fixture-alias");
    const inFlight = await getAIConfig(workspaceId);
    assert.ok(inFlight);
    assert.equal((await updateAISettings(workspaceId, { model: inFlight.model, enabled: false, providerId: initial.provider.id })).status, "ok");
    // Disable after the first turn captures its config, before either request is sent.
    assert.equal(await generateTitle(workspaceId, inFlight, "First message"), null);
    const blocked = chatStream(inFlight, conv.id, { ...ctx, authMethod: "cookie", workspaceRole: "admin" });
    assert.match(await blocked.text(), /"type":"error"/);
    assert.equal(requests, 0);
    assert.equal((await activation(initial.provider.id)).status, 200);
    assert.deepEqual((await (await testConnection(request("ai-settings/test", "POST"))).json()).data, { success: true });
    assert.equal((await getRecord(object.id, record.id))?.values.name, "Before");
    const first = await readStream(await ask());
    assert.ok(first.some((event) => event.type === "tool_executing" && event.name === "get_record"));
    const proposed = first.find((event) => event.type === "tool_call_pending");
    assert.ok(proposed);
    const resumed = await readStream(await decide(proposed, false));
    const second = resumed.find((event) => event.type === "tool_call_pending");
    assert.ok(second);
    assert.equal((await getRecord(object.id, record.id))?.values.name, "Before");
    process.env.OPENAI_API_KEY = "fixture-rotated-key";
    assert.equal((await readSettings()).enabled, true);
    const final = await readStream(await decide(second, true));
    assert.ok(final.some((event) => event.type === "token" && event.content === "Done"));
    const stored = await getRecord(object.id, record.id);
    assert.equal(stored?.values.name, "After");
    assert.equal((await (await decide(second, true)).json()).data.replayed, true);
    assert.deepEqual(await getRecord(object.id, record.id), stored);
    assert.equal(provider.mock.callCount(), 6); // connection, title, and four streamed turns
    assert.equal((await getConversation(ctx, conv.id))?.title, "Fixture title");
    const view = await history(request(`chat/conversations/${conv.id}`), { params: Promise.resolve({ conversationId: conv.id }) });
    assert.doesNotMatch(await view.text(), /fixture-encrypted|consentId/);

    const stale = (await readStream(await ask())).find((event) => event.type === "tool_call_pending");
    assert.ok(stale);
    process.env.OPENAI_BASE_URL = "https://other.example/v1";
    process.env.CRM_AI_PROVIDER_REVISION = "r2";
    assert.equal((await ask()).status, 400);
    // No workspace setting was saved on B. Returning to A is still a new deployment revision.
    process.env.OPENAI_BASE_URL = base;
    process.env.CRM_AI_PROVIDER_REVISION = "r3";
    assert.equal((await ask()).status, 400);
    assert.equal((await testConnection(request("ai-settings/test", "POST"))).status, 400);
    assert.equal((await activation(initial.provider.id)).status, 400);
    assert.equal((await decide(stale, true)).status, 400);
    assert.equal((await activation((await readSettings()).provider.id)).status, 200);
    assert.equal((await decide(stale, true)).status, 400);
    assert.equal((await decide(stale, false)).headers.get("content-type")?.startsWith("application/json"), true);
    assert.deepEqual(await getRecord(object.id, record.id), stored);
    assert.equal(provider.mock.callCount(), 7);

    process.env.OPENAI_API_MODE = mode === "responses" ? "chat_completions" : "responses";
    delete process.env.OPENAI_CHAT_TOKEN_LIMIT_FIELD;
    process.env.CRM_AI_PROVIDER_REVISION = "r4";
    assert.equal((await ask()).status, 400);
    for (const name of providerEnv) delete process.env[name];
    process.env.CRM_AI_PROVIDER_REVISION = "r5";
    assert.equal((await readSettings()).enabled, false); // Legacy rollback requires explicit consent too.
    assert.equal((await activation((await readSettings()).provider.id, "legacy/fixture")).status, 200);
    assert.equal((await readSettings()).enabled, true);
  });
});
