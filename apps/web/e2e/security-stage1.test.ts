import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { NextIntlClientProvider } from "next-intl";
import en from "@/i18n/messages/en.json";
import { MessageList } from "@/components/chat/message-list";

test("chat renders stored and streaming markup as text alongside bold and code", () => {
  const content = "<em>literal</em> **bold** `sample`\n```txt\n<em>code</em>\n```";
  const list = createElement(MessageList, {
    messages: ["user", "assistant"].map((role, i) => ({ id: String(i), role: role as "user" | "assistant", content, createdAt: new Date().toISOString() })),
    streamingContent: content, isStreaming: true, pendingToolCall: null, confirmLoading: false,
    onApprove() {}, onReject() {},
  });
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC", children: list }));
  assert.equal((html.match(/&lt;em&gt;literal&lt;\/em&gt;/g) || []).length, 3);
  assert.equal((html.match(/<strong>bold<\/strong>/g) || []).length, 3);
  assert.equal((html.match(/<code[^>]*>sample<\/code>/g) || []).length, 3);
  assert.doesNotMatch(html, /<em>/);
});

test("workspace projections and explicit AI activation keep secrets server-side", { skip: !process.env.SECURITY_TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.SECURITY_TEST_DATABASE_URL;
  const { db } = await import("@/db");
  process.env.BETTER_AUTH_SECRET ||= "test-only-unused-outside-isolated-database";
  const { workspaces, workspaceMembers, users } = await import("@/db/schema");
  const { auth } = await import("@/lib/auth");
  const { NextRequest } = await import("next/server");
  const workspaceRoute = await import("@/app/api/v1/workspace/route");
  const aiRoute = await import("@/app/api/v1/ai-settings/route");
  const testRoute = await import("@/app/api/v1/ai-settings/test/route");
  const { getWorkspace, updateWorkspace } = await import("@/services/workspace");
  const { getAIConfig, getAISettings, updateAISettings, clearLegacyAIKey } = await import("@/services/ai-settings");
  const { eq } = await import("drizzle-orm");
  const workspaceId = randomUUID();
  const secretRef = `OPENROUTER_KEY_${createHash("sha256").update(workspaceId).digest("hex").toUpperCase()}`;
  const model = "test/model";
  const legacy = "fake-legacy-test-marker";
  const fresh = "fake-rotated-test-marker";
  const globalKey = process.env.OPENROUTER_API_KEY;
  const userIds: string[] = [];
  const originalFetch = globalThis.fetch;
  async function session(role: "admin" | "member") {
    const { headers, response } = await auth.api.signUpEmail({
      body: { email: `${randomUUID()}@example.test`, password: "test-password-not-a-real-credential", name: role },
      returnHeaders: true,
    });
    userIds.push(response.user.id);
    await db.insert(workspaceMembers).values({ workspaceId, userId: response.user.id, role });
    const cookie = headers.getSetCookie()[0].split(";")[0];
    return (path: string, method = "GET", body?: string) => new NextRequest(`http://localhost:3001/api/v1/${path}`, {
      method, headers: { cookie, "content-type": "application/json" }, body,
    });
  }
  async function verifyResponse(response: Response, status: number) {
    assert.equal(response.status, status);
    const encoded = await response.text();
    assert.ok(!encoded.includes(legacy) && !encoded.includes(fresh) && !encoded.includes(secretRef));
    return JSON.parse(encoded);
  }
  try {
    process.env.OPENROUTER_API_KEY = "fake-global-test-marker";
    await db.insert(workspaces).values({ id: workspaceId, slug: workspaceId, name: "Test workspace", settings: { openrouterApiKey: legacy } });
    const admin = await session("admin");
    const member = await session("member");
    const details = await verifyResponse(await workspaceRoute.GET(member("workspace")), 200);
    assert.deepEqual(Object.keys(details.data).sort(), ["createdAt", "id", "name", "slug", "updatedAt"]);
    await verifyResponse(await workspaceRoute.PATCH(member("workspace", "PATCH", '{"name":"blocked"}')), 403);
    await verifyResponse(await workspaceRoute.PATCH(admin("workspace", "PATCH", JSON.stringify({ name: "Rejected", settings: { openrouterApiKey: legacy } }))), 400);
    assert.equal((await getWorkspace(workspaceId))?.name, "Test workspace");
    await verifyResponse(await workspaceRoute.PATCH(admin("workspace", "PATCH", '{"name":"Renamed"}')), 200);
    assert.equal(await getAIConfig(workspaceId), null);
    assert.equal((await updateAISettings(workspaceId, { model, enabled: true })).status, "missing-key");
    assert.equal(await clearLegacyAIKey(workspaceId), false);
    process.env[secretRef] = fresh;
    assert.equal(await getAIConfig(workspaceId), null);
    let providerCalls = 0;
    globalThis.fetch = async (input) => {
      assert.equal(input, "https://openrouter.ai/api/v1/chat/completions");
      providerCalls++;
      return new Response(JSON.stringify({ error: { message: fresh } }), { status: 401 });
    };
    await verifyResponse(await testRoute.POST(admin("ai-settings/test", "POST")), 400);
    const activation = JSON.stringify({ model, enabled: true });
    await verifyResponse(await aiRoute.PATCH(member("ai-settings", "PATCH", activation)), 403);
    await verifyResponse(await aiRoute.PATCH(admin("ai-settings", "PATCH", JSON.stringify({ model, enabled: true, apiKey: fresh }))), 400);
    await verifyResponse(await aiRoute.PATCH(admin("ai-settings", "PATCH", activation)), 200);
    await verifyResponse(await aiRoute.GET(member("ai-settings")), 200);
    await verifyResponse(await testRoute.POST(member("ai-settings/test", "POST")), 403);
    assert.equal(providerCalls, 0);
    await verifyResponse(await testRoute.POST(admin("ai-settings/test", "POST")), 200);
    assert.equal(providerCalls, 1);
    const config = await getAIConfig(workspaceId);
    assert.equal(config?.model, model);
    assert.equal(config?.apiKey, fresh);
    assert.equal(config?.kind, "legacy");
    assert.equal(config?.mode, "chat_completions");
    for (const value of [await getWorkspace(workspaceId), await updateWorkspace(workspaceId, "Renamed"), await getAISettings(workspaceId)]) {
      const encoded = JSON.stringify(value);
      assert.ok(!encoded.includes(legacy) && !encoded.includes(fresh) && !encoded.includes(secretRef));
    }
    assert.equal(await clearLegacyAIKey(workspaceId), true);
    const [row] = await db.select({ settings: workspaces.settings }).from(workspaces).where(eq(workspaces.id, workspaceId));
    assert.deepEqual(row.settings, { openrouterSecretRef: secretRef, openrouterEnabled: true, openrouterModel: model });
    await updateAISettings(workspaceId, { model, enabled: false });
    assert.equal(await getAIConfig(workspaceId), null);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env[secretRef];
    if (globalKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = globalKey;
    try {
      await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
      for (const id of userIds) await db.delete(users).where(eq(users.id, id));
    } finally { await db.$client.end(); }
  }
});
