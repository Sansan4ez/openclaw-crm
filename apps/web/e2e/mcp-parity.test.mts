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
  async function succeeded(caller: typeof reader, name: string, args: Record<string, unknown>) {
    const tool = await caller.tool(name, args);
    assert.notEqual(tool.isError, true, `${name}: ${JSON.stringify(tool.structuredContent)}`);
    assert.ok(tool.structuredContent);
    assert.deepEqual(tool.content, [{ type: "text", text: JSON.stringify(tool.structuredContent) }]);
    return tool.structuredContent;
  }
  async function restData(path: string) {
    const response = await reader.rest("GET", path);
    assert.equal(response.status, 200, path);
    return (await response.json()).data;
  }
  const noteShape = ({ id, ...note }: { id: string }) => ({ ...note, note_id: id });
  const taskShape = ({ id, ...task }: { id: string }) => ({ ...task, task_id: id });
  const notesPath = `${recordPath}/notes`;
  const tasksPath = `${recordPath}/tasks`;
  const otherRecord = await succeeded(other, "create_record", { ...object, values: { name: "Other workspace" } });
  const otherRecordId = z.string().parse(otherRecord.record_id);

  await t.test("notes: record scope, pagination, rich-text preservation and exact deletion", async () => {
    assert.deepEqual(await succeeded(reader, "list_record_notes", record), { notes: [] });
    assert.deepEqual(await succeeded(reader, "list_notes", {}), { notes: [], pagination: { limit: 50, offset: 0, total: 0 } });
    await denied(other, "GET", notesPath, "list_record_notes", record, 404);
    await denied(writer, "GET", notesPath, "list_record_notes", record, 403);
    await denied(admin, "GET", "notes", "list_notes", {}, 403);
    const text = " <b>Literal</b> \r\n\r\nNext paragraph";
    const content = { type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: " <b>Literal</b> " }] },
      { type: "paragraph" }, { type: "paragraph", content: [{ type: "text", text: "Next paragraph" }] },
    ] };
    const input = { ...record, title: "Call outcome", text };
    const noteBody = { title: input.title, content };
    await denied(reader, "POST", notesPath, "create_note", input, 403, noteBody);
    await denied(admin, "POST", notesPath, "create_note", input, 403, noteBody);
    await denied(other, "POST", notesPath, "create_note", input, 404, noteBody);
    const note = await succeeded(writer, "create_note", input);
    assert.deepEqual(note.content, content);
    const noteId = z.string().parse(note.note_id);
    const args = { note_id: noteId };
    const path = `notes/${noteId}`;
    assert.deepEqual(note, noteShape(await restData(path)));
    assert.deepEqual(await succeeded(reader, "list_record_notes", record), { notes: [note] });
    const page = await restData("notes?limit=1&offset=0");
    assert.deepEqual(await succeeded(reader, "list_notes", { limit: 1 }), { ...page, notes: page.notes.map(noteShape) });
    assert.deepEqual(await succeeded(reader, "list_notes", { limit: 1, offset: 1 }), {
      notes: [], pagination: { limit: 1, offset: 1, total: 1 },
    });
    await denied(other, "GET", path, "get_note", args, 404);
    await denied(other, "PATCH", path, "update_note", { ...args, title: "Foreign" }, 404, { title: "Foreign" });
    assert.deepEqual(await succeeded(reader, "get_note", args), note);
    const rich = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Important", marks: [{ type: "bold" }] }] }] };
    assert.equal((await writer.rest("PATCH", path, { content: rich })).status, 200);
    const renamed = await succeeded(writer, "update_note", { ...args, title: "Renamed" });
    assert.equal(renamed.title, "Renamed");
    assert.deepEqual(renamed.content, rich);
    const replacement = await succeeded(writer, "update_note", { ...args, text: "Replacement" });
    assert.equal(replacement.title, "Renamed");
    assert.deepEqual(replacement.content, { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Replacement" }] }] });
    assert.deepEqual(await succeeded(reader, "get_note", args), noteShape(await restData(path)));
    await denied(reader, "DELETE", path, "delete_note", args, 403);
    await denied(admin, "DELETE", path, "delete_note", args, 403);
    await denied(other, "DELETE", path, "delete_note", args, 404);
    assert.deepEqual(await succeeded(writer, "delete_note", args), { deleted: true });
    await denied(writer, "DELETE", path, "delete_note", args, 404);
    await denied(reader, "GET", path, "get_note", args, 404);
    assert.deepEqual(await succeeded(reader, "list_record_notes", record), { notes: [] });
  });

  await t.test("tasks: scopes, deadlines, atomic links, completion and exact deletion", async () => {
    assert.deepEqual(await succeeded(reader, "list_record_tasks", record), { tasks: [] });
    assert.deepEqual(await succeeded(reader, "list_tasks", {}), { tasks: [], pagination: { limit: 50, offset: 0, total: 0 } });
    await denied(other, "GET", tasksPath, "list_record_tasks", record, 404);
    await denied(writer, "GET", "tasks", "list_tasks", {}, 403);
    await denied(admin, "GET", "tasks", "list_tasks", {}, 403);
    const common = { content: "Follow up", deadline: "2027-03-01T09:00:00+03:00" };
    const input = { ...common, record_ids: [id], assignee_ids: [userIds[0]] };
    const body = { ...common, recordIds: [id], assigneeIds: [userIds[0]] };
    await denied(reader, "POST", "tasks", "create_task", input, 403, body);
    await denied(admin, "POST", "tasks", "create_task", input, 403, body);
    await denied(writer, "POST", "tasks", "create_task", { ...input, record_ids: [id, otherRecordId] }, 404,
      { ...body, recordIds: [id, otherRecordId] });
    await denied(writer, "POST", "tasks", "create_task", { ...input, assignee_ids: [userIds[1]] }, 404,
      { ...body, assigneeIds: [userIds[1]] });
    assert.equal((await restData("tasks?showCompleted=true")).pagination.total, 0);
    const task = await succeeded(writer, "create_task", input);
    const taskId = z.string().parse(task.task_id);
    const args = { task_id: taskId };
    const path = `tasks/${taskId}`;
    assert.equal(task.deadline, "2027-03-01T06:00:00.000Z");
    assert.deepEqual(task.linkedRecords, [{ id, displayName: needle, objectSlug: slug }]);
    assert.deepEqual(task.assignees, [{ id: userIds[0], name: "MCP fixture", email: `${userIds[0]}@example.test` }]);
    assert.deepEqual(await succeeded(reader, "list_record_tasks", record), { tasks: [task] });
    assert.deepEqual(await succeeded(reader, "list_tasks", { limit: 1, offset: 1 }), {
      tasks: [], pagination: { limit: 1, offset: 1, total: 1 },
    });
    await denied(other, "PATCH", path, "update_task", { ...args, content: "Foreign" }, 404, { content: "Foreign" });
    await denied(writer, "PATCH", path, "update_task", { ...args, content: "No partial update", record_ids: [otherRecordId] }, 404,
      { content: "No partial update", recordIds: [otherRecordId] });
    await denied(writer, "PATCH", path, "update_task", { ...args, deadline: null, assignee_ids: [userIds[1]] }, 404,
      { deadline: null, assigneeIds: [userIds[1]] });
    assert.deepEqual(await succeeded(reader, "list_record_tasks", record), { tasks: [task] });
    const completed = await succeeded(writer, "update_task", { ...args, is_completed: true });
    assert.equal(completed.isCompleted, true);
    assert.equal(completed.deadline, task.deadline);
    assert.deepEqual(completed.linkedRecords, task.linkedRecords);
    assert.deepEqual(completed.assignees, task.assignees);
    assert.deepEqual(await succeeded(reader, "list_record_tasks", record), { tasks: [completed] });
    assert.deepEqual(await succeeded(reader, "list_tasks", { show_completed: false }), { tasks: [], pagination: { limit: 50, offset: 0, total: 0 } });
    const open = await succeeded(writer, "create_task", { content: "Another follow-up" });
    const page = await restData("tasks?showCompleted=true&limit=2");
    assert.deepEqual(await succeeded(reader, "list_tasks", { show_completed: true, limit: 2 }), { ...page, tasks: [completed, open] });
    assert.deepEqual(page.tasks.map(taskShape), [completed, open]);
    const reopened = await succeeded(writer, "update_task", { ...args, is_completed: false, deadline: null, record_ids: [], assignee_ids: [] });
    assert.equal(reopened.isCompleted, false);
    assert.equal(reopened.completedAt, null);
    assert.equal(reopened.deadline, null);
    assert.deepEqual(reopened.linkedRecords, []);
    assert.deepEqual(reopened.assignees, []);
    assert.deepEqual(await succeeded(reader, "list_record_tasks", record), { tasks: [] });
    await denied(reader, "DELETE", path, "delete_task", args, 403);
    await denied(admin, "DELETE", path, "delete_task", args, 403);
    await denied(other, "DELETE", path, "delete_task", args, 404);
    assert.deepEqual(await succeeded(writer, "delete_task", args), { deleted: true });
    await denied(writer, "DELETE", path, "delete_task", args, 404);
    assert.deepEqual(await succeeded(reader, "list_tasks", { show_completed: true }), { tasks: [open], pagination: { limit: 50, offset: 0, total: 1 } });
  });

  assert.ok(await revokeApiKey(reader.id, workspaceIds[0]));
  await denied(reader, "GET", recordPath, "get_record", record, 401);
  await denied(reader, "GET", "notes", "list_notes", {}, 401);
  await denied(reader, "GET", "tasks", "list_tasks", {}, 401);
  await db.update(apiKeys).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(apiKeys.id, writer.id));
  await denied(writer, "PATCH", recordPath, "update_record", { ...record, ...changed }, 401, changed);
});
