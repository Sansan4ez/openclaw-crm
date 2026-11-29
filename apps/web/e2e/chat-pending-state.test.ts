import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "node:test";
import { NextIntlClientProvider } from "next-intl";
import en from "@/i18n/messages/en.json";
import { MessageList } from "@/components/chat/message-list";
import type { PendingToolCall } from "@/services/chat-decisions";

const databaseUrl = process.env.SECURITY_TEST_DATABASE_URL;

test("chat displays a confirmation only for durable pending state", () => {
  const args = { content: "Follow up" };
  const props = {
    messages: [{ id: "message", role: "assistant" as const, content: null, toolCalls: [{}], createdAt: "2026-01-01",
      metadata: { pendingToolCalls: [{ id: "legacy", name: "create_task", arguments: "{}", status: "pending" }] } }],
    streamingContent: "", isStreaming: false, confirmLoading: false, onApprove() {}, onReject() {},
  };
  const render = (pendingToolCall: Parameters<typeof MessageList>[0]["pendingToolCall"]) =>
    renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" },
      createElement(MessageList, { ...props, pendingToolCall })));
  assert.doesNotMatch(render(null), /Approve|Reject/);
  const html = render({ messageId: "message", toolCallId: "call", name: "create_task", arguments: args });
  assert.match(html, /Create task/);
  assert.match(html, /Follow up/);
  assert.match(html, /Approve/);
  assert.match(html, /Reject/);
});

test("SSE completion and continuation persist confirmation state for the owner", { skip: !databaseUrl }, async (t) => {
  process.env.DATABASE_URL = databaseUrl;
  process.env.BETTER_AUTH_SECRET = "test-only-unused-outside-isolated-database";
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq, inArray, sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { createApiKey } = await import("@/services/api-keys");
  const { updateAISettings } = await import("@/services/ai-settings");
  const { createConversation, saveMessage, getConversationMessages } = await import("@/services/ai-chat");
  const { getPendingToolCalls, savePendingToolCall } = await import("@/services/chat-decisions");
  const { POST: complete } = await import("@/app/api/v1/chat/completions/route");
  const { POST: confirm } = await import("@/app/api/v1/chat/tool-confirm/route");
  const { GET: history } = await import("@/app/api/v1/chat/conversations/[conversationId]/route");

  const workspaceIds = [randomUUID(), randomUUID()];
  const userIds = [randomUUID(), randomUUID()];
  const owner = { workspaceId: workspaceIds[0], userId: userIds[0] };
  const secret = `OPENROUTER_KEY_${createHash("sha256").update(owner.workspaceId).digest("hex").toUpperCase()}`;
  process.env[secret] = "fixture-only";
  t.after(async () => {
    delete process.env[secret];
    try {
      await db.delete(s.workspaces).where(inArray(s.workspaces.id, workspaceIds));
      await db.delete(s.users).where(inArray(s.users.id, userIds));
    } finally {
      await db.$client.end();
    }
  });
  await db.insert(s.workspaces).values(workspaceIds.map((id) => ({ id, slug: id, name: "Workspace fixture" })));
  await db.insert(s.users).values(userIds.map((id) => ({ id, name: "User fixture", email: `${id}@example.test` })));
  await db.insert(s.workspaceMembers).values([{ ...owner, role: "admin" }]);
  const key = await createApiKey(owner.workspaceId, owner.userId, { name: "Fixture", scopes: ["ai:chat", "crm:read", "crm:write"] });
  assert.ok(key);
  await updateAISettings(owner.workspaceId, { model: "fixture/model", enabled: true });
  const conv = await createConversation(owner.userId, owner.workspaceId);
  const other = await createConversation(owner.userId, owner.workspaceId);
  const argumentsForCard = { content: "Follow up" };
  const call = (id: string) => ({ id, type: "function" as const, function: { name: "create_task", arguments: JSON.stringify(argumentsForCard) } });
  const legacy = await saveMessage(conv.id, "assistant", { metadata: { pendingToolCalls: [{ ...call("legacy"), status: "pending" }] } });
  const system = await saveMessage(conv.id, "system", { content: "Fixture" });
  await db.insert(s.toolDecisions).values({ messageId: system.id, toolCallId: "system", name: "create_task", args: argumentsForCard });
  await savePendingToolCall(other.id, null, call("other-conversation"));
  // An existing turn keeps title generation out of this fixture.
  await saveMessage(conv.id, "user", { content: "Earlier turn" });

  function request(path: string, body?: object) {
    return new NextRequest(`http://fixture.test/api/v1/chat/${path}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${key!.key}`, "content-type": "application/json" },
      body: body && JSON.stringify(body),
    });
  }
  async function reload() {
    const res = await history(request(`conversations/${conv.id}`), { params: Promise.resolve({ conversationId: conv.id }) });
    assert.equal(res.status, 200);
    const { data }: { data: { pendingToolCalls: PendingToolCall[] } } = await res.json();
    return data;
  }
  assert.deepEqual((await reload()).pendingToolCalls, []);

  let nextCall: string | null = "first";
  const provider = t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    const delta = nextCall ? { tool_calls: [{ index: 0, ...call(nextCall) }] } : { content: "Done" };
    return new Response(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`);
  });
  async function pendingAfterSSE(res: Response, toolCallId: string) {
    assert.match(res.headers.get("content-type") ?? "", /^text\/event-stream/);
    const text = await res.text();
    assert.match(text, /data: \[DONE\]/);
    const { pendingToolCalls } = await reload();
    assert.equal(pendingToolCalls.length, 1);
    const [pending] = pendingToolCalls;
    assert.ok(pending.messageId);
    assert.deepEqual(pending, { messageId: pending.messageId, toolCallId, name: "create_task", arguments: argumentsForCard });
    const event = text.split("\n").find((line) => line.includes('"type":"tool_call_pending"'));
    assert.ok(event);
    assert.deepEqual(JSON.parse(event.slice(6)), { type: "tool_call_pending", ...pending });
    return pending;
  }
  const first = await pendingAfterSSE(await complete(request("completions", { conversationId: conv.id, message: "Prepare a follow-up" })), "first");
  assert.notEqual(first.messageId, legacy.id);
  assert.deepEqual(await getPendingToolCalls({ ...owner, userId: userIds[1] }, conv.id), []);
  assert.deepEqual(await getPendingToolCalls({ ...owner, workspaceId: workspaceIds[1] }, conv.id), []);
  const decision = { conversationId: conv.id, messageId: first.messageId, toolCallId: first.toolCallId, approved: false };
  nextCall = "second";
  const second = await pendingAfterSSE(await confirm(request("tool-confirm", decision)), "second");
  assert.deepEqual((await reload()).pendingToolCalls, [second]);

  const replay = await confirm(request("tool-confirm", decision));
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).data.replayed, true);
  assert.equal(provider.mock.callCount(), 2);
  nextCall = null;
  const last = await confirm(request("tool-confirm", { ...decision, messageId: second.messageId, toolCallId: second.toolCallId, approved: true }));
  assert.match(await last.text(), /data: \[DONE\]/);
  assert.deepEqual((await reload()).pendingToolCalls, []);

  // Inject a failure on only the decision insert and verify no assistant row survives it.
  const constraint = sql.identifier(`fixture_${randomUUID().replaceAll("-", "")}`);
  await db.execute(sql`alter table ${s.toolDecisions} add constraint ${constraint} check (tool_call_id <> 'fixture-rollback')`);
  try {
    const before = await getConversationMessages(owner, conv.id);
    await assert.rejects(savePendingToolCall(conv.id, "Rolled back", call("fixture-rollback")), { code: "23514" });
    assert.deepEqual(await getConversationMessages(owner, conv.id), before);
    assert.deepEqual(await getPendingToolCalls(owner, conv.id), []);
  } finally {
    await db.execute(sql`alter table ${s.toolDecisions} drop constraint ${constraint}`);
  }
  assert.equal((await db.select().from(s.toolDecisions).where(eq(s.toolDecisions.messageId, second.messageId)))[0].approved, true);
});
