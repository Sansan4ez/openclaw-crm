import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { allowsScope, declaredRoutePolicy, parseScopes, routePolicy, toolPolicies } from "@/lib/api-policy";

const apiRoot = new URL("../src/app/api/v1/", import.meta.url);

test("each REST operation has an explicit policy", async () => {
  async function inspect(dir: URL, prefix = "") {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const part = entry.name.replace(/^\[(\w+)\]$/, ":$1");
        await inspect(new URL(`${entry.name}/`, dir), `${prefix}/${part}`);
      } else if (entry.name === "route.ts") {
        const code = await readFile(new URL(entry.name, dir), "utf8");
        const methods = [...code.matchAll(/^export async function (GET|HEAD|POST|PATCH|PUT|DELETE|OPTIONS)\(/gm)];
        assert.ok(methods.length, `Cannot inventory ${prefix}`);
        for (const [, method] of methods) assert.ok(declaredRoutePolicy(prefix, method), `${method} ${prefix} missing policy`);
      }
    }
  }
  await inspect(apiRoot);
  assert.equal(routePolicy("/api/v1/objects/deals/records/query", "POST"), "crm:read");
  assert.equal(routePolicy("/api/v1/objects/deals/records/query", "PATCH"), undefined);
  assert.equal(routePolicy("/api/v1/unlisted", "GET"), undefined);
});

test("scopes fail closed and require the current role", () => {
  for (const input of [undefined, "crm:read", [], ["crm:read", "*"], ["*"], ["unknown"], ["crm:read", "crm:read"]]) {
    assert.equal(parseScopes(input), null);
  }
  const reader = { workspaceRole: "member", authMethod: "api_key", scopes: ["crm:read", "ai:chat"] } as const;
  assert.equal(allowsScope(reader, "ai:chat"), true);
  assert.equal(allowsScope({ ...reader, scopes: ["ai:chat"] }, "ai:chat"), false);
  assert.equal(allowsScope(reader, toolPolicies.get("get_record")), true);
  assert.equal(allowsScope(reader, toolPolicies.get("create_record")), false);
  assert.equal(allowsScope(reader, toolPolicies.get("unknown")), false);
  assert.equal(allowsScope({ ...reader, scopes: ["*"] }, "workspace:admin"), false);
  assert.equal(allowsScope({ ...reader, workspaceRole: "admin", scopes: ["*"] }, "session"), false);
});

test("bearer requests obey middleware and removal permanently revokes the key", {
  skip: !process.env.SECURITY_TEST_DATABASE_URL || !process.env.SECURITY_TEST_APP_URL,
}, async () => {
  process.env.DATABASE_URL = process.env.SECURITY_TEST_DATABASE_URL;
  const { db } = await import("@/db");
  const { workspaces, workspaceMembers, users } = await import("@/db/schema");
  const { createApiKey } = await import("@/services/api-keys");
  const { removeMember } = await import("@/services/workspace");
  const { eq, inArray } = await import("drizzle-orm");
  const { getToolHandler, toolDefinitions } = await import("@/services/ai-chat");
  const workspaceId = randomUUID();
  const userId = randomUUID();
  const adminId = randomUUID();
  try {
    await db.insert(workspaces).values({ id: workspaceId, slug: workspaceId, name: "Policy fixture" });
    await db.insert(users).values([userId, adminId].map((id) => ({ id, name: "Fixture", email: `${id}@example.test` })));
    const [owner] = await db.insert(workspaceMembers).values([userId, adminId].map((id) => ({ workspaceId, userId: id, role: "admin" as const }))).returning();
    const key = await createApiKey(workspaceId, userId, { name: "Read fixture", scopes: ["crm:read", "ai:chat"] });
    assert.ok(key);
    const context = { authMethod: "api_key", workspaceId, workspaceRole: "admin", userId, keyId: key.id, scopes: key.scopes } as const;
    for (const tool of toolDefinitions) assert.ok(toolPolicies.has(tool.function.name));
    assert.ok(getToolHandler("get_record", context));
    assert.equal(getToolHandler("delete_record", context), undefined);
    async function call(path: string, method = "GET", body?: unknown) {
      return fetch(new URL(`/api/v1/${path}`, process.env.SECURITY_TEST_APP_URL), {
        method, headers: { authorization: `Bearer ${key!.key}`, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined, redirect: "manual",
      });
    }
    assert.equal((await call("workspace")).status, 200);
    assert.equal((await call("tasks", "POST", { content: "Denied" })).status, 403);
    assert.equal((await call("api-keys")).status, 403);
    assert.equal((await call("unlisted")).status, 403);
    await removeMember(workspaceId, owner.id);
    assert.equal((await call("workspace")).status, 401);
    await db.insert(workspaceMembers).values({ workspaceId, userId, role: "member" });
    assert.equal((await call("workspace")).status, 401);
  } finally {
    try {
      await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
      await db.delete(users).where(inArray(users.id, [userId, adminId]));
    } finally { await db.$client.end(); }
  }
});
