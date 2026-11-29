import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { z } from "zod";
import { connect, mcpEndpoint } from "../../mcp/test/http.ts";

const databaseUrl = process.env.SECURITY_TEST_DATABASE_URL;
const appUrl = process.env.SECURITY_TEST_APP_URL;

test("MCP delegates scopes, workspace isolation, demotion, expiry and revocation to REST", { skip: !databaseUrl || !appUrl }, async (t) => {
  process.env.DATABASE_URL = databaseUrl;
  const { db } = await import("../src/db/index.ts");
  const { apiKeys, attributes, objects, users, workspaceMembers, workspaces } = await import("../src/db/schema/index.ts");
  const { createApiKey, revokeApiKey } = await import("../src/services/api-keys.ts");
  const { and, eq, inArray } = await import("drizzle-orm");
  const workspaceIds = [randomUUID(), randomUUID()];
  const userIds = [randomUUID(), randomUUID()];
  const slug = "mcp-fixture";
  const needle = `mcp-${randomUUID()}`;
  const collection = `objects/${slug}/records`;
  t.after(async () => {
    try {
      await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
      await db.delete(users).where(inArray(users.id, userIds));
    } finally {
      await db.$client.end();
    }
  });
  await db.insert(workspaces).values(workspaceIds.map((id) => ({ id, slug: id, name: "MCP fixture" })));
  await db.insert(users).values(userIds.map((id) => ({ id, email: `${id}@example.test`, name: "MCP fixture" })));
  await db.insert(workspaceMembers).values(workspaceIds.map((workspaceId, i) => ({ workspaceId, userId: userIds[i], role: "admin" as const })));
  const schema = await db.insert(objects).values(workspaceIds.map((workspaceId) => ({
    workspaceId, slug, singularName: "Fixture", pluralName: "Fixtures",
  }))).returning({ id: objects.id });
  await db.insert(attributes).values(schema.map(({ id }) => ({ objectId: id, slug: "name", title: "Name", type: "text" as const })));
  const endpoint = await mcpEndpoint(t, appUrl!);
  async function actor(index: number, scopes: Parameters<typeof createApiKey>[2]["scopes"]) {
    const key = await createApiKey(workspaceIds[index], userIds[index], { name: "MCP fixture", scopes });
    assert.ok(key);
    const authorization = `Bearer ${key.key}`;
    const { client } = await connect(t, endpoint, authorization);
    return {
      id: key.id,
      rest: (method: string, path: string, body?: object) => fetch(new URL(`/api/v1/${path}`, appUrl!), {
        method, headers: { authorization, "content-type": "application/json" }, body: body && JSON.stringify(body),
      }),
      tool: (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args }),
    };
  }
  const reader = await actor(0, ["crm:read"]);
  const writer = await actor(0, ["crm:write"]);
  const admin = await actor(0, ["workspace:admin"]);
  const other = await actor(1, ["crm:read", "crm:write"]);
  const object = { object_slug: slug };
  const create = { values: { name: needle } };
  const changed = { values: { name: `${needle} updated` } };
  const rename = { name: "Renamed MCP fixture" };
  async function denied(caller: Awaited<ReturnType<typeof actor>>, method: string, path: string, name: string,
    args: Record<string, unknown>, status: number, body?: object) {
    const rest = await caller.rest(method, path, body);
    assert.equal(rest.status, status);
    const tool = await caller.tool(name, args);
    assert.equal(tool.isError, true);
    const { error } = await rest.json();
    assert.deepEqual(tool.structuredContent, { error: { status, ...error } });
  }
  await denied(reader, "POST", collection, "create_record", { ...object, ...create }, 403, create);
  const created = await writer.tool("create_record", { ...object, ...create });
  assert.equal(created.isError, undefined);
  const { record_id: id, values } = z.object({ record_id: z.string(), values: z.unknown() }).parse(created.structuredContent);
  const record = { ...object, record_id: id };
  const recordPath = `${collection}/${id}`;
  assert.deepEqual(values, create.values);
  const directCreate = await writer.rest("POST", collection, { values: { name: "Created through REST" } });
  assert.equal(directCreate.status, 201);
  await denied(reader, "PATCH", recordPath, "update_record", { ...record, ...changed }, 403, changed);
  await denied(writer, "GET", recordPath, "get_record", record, 403);
  await denied(writer, "PATCH", "workspace", "rename_workspace", rename, 403, rename);
  await denied(admin, "GET", `search?q=${needle}`, "search_crm", { query: needle }, 403);
  const directSearch = await reader.rest("GET", `search?q=${needle}`);
  assert.equal(directSearch.status, 200);
  assert.equal((await directSearch.json()).data[0].id, id);
  const search = await reader.tool("search_crm", { query: needle });
  assert.deepEqual(search.structuredContent, { results: [{ type: "record", record_id: id, object_slug: slug,
    title: needle, subtitle: "Fixture", url: `/objects/${slug}/${id}` }] });
  const describe = await reader.tool("describe_object", object);
  assert.deepEqual(describe.structuredContent, { ...object, attributes: [
    { slug: "name", title: "Name", type: "text", isRequired: false, isMultiselect: false, config: {} },
  ] });
  assert.deepEqual((await other.tool("search_crm", { query: needle })).structuredContent, { results: [] });
  await denied(other, "GET", recordPath, "get_record", record, 404);
  await denied(other, "PATCH", recordPath, "update_record", { ...record, ...changed }, 404, changed);
  assert.deepEqual((await reader.tool("get_record", record)).structuredContent, { ...record, ...create });

  const update = await writer.tool("update_record", { ...record, ...changed });
  assert.deepEqual(update.structuredContent, { ...record, ...changed });
  assert.deepEqual((await (await reader.rest("GET", recordPath)).json()).data.values, changed.values);
  const renamed = await admin.tool("rename_workspace", rename);
  assert.deepEqual(renamed.structuredContent, { id: workspaceIds[0], ...rename });
  assert.equal((await (await reader.rest("GET", "workspace")).json()).data.name, rename.name);
  await db.update(workspaceMembers).set({ role: "member" }).where(and(
    eq(workspaceMembers.workspaceId, workspaceIds[0]), eq(workspaceMembers.userId, userIds[0]),
  ));
  await denied(admin, "PATCH", "workspace", "rename_workspace", { name: "Denied" }, 403, { name: "Denied" });
  assert.deepEqual((await reader.tool("get_record", record)).structuredContent, { ...record, ...changed });
  assert.deepEqual((await writer.tool("update_record", { ...record, ...create })).structuredContent, { ...record, ...create });
  assert.ok(await revokeApiKey(reader.id, workspaceIds[0]));
  await denied(reader, "GET", recordPath, "get_record", record, 401);
  await db.update(apiKeys).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(apiKeys.id, writer.id));
  await denied(writer, "PATCH", recordPath, "update_record", { ...record, ...changed }, 401, changed);
});
