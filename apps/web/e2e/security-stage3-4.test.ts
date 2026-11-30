import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import type { AuthContext } from "../src/lib/api-utils";

test("tenant ownership, atomic task links and single-use chat decisions", { skip: !process.env.SECURITY_TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.SECURITY_TEST_DATABASE_URL;
  process.env.BETTER_AUTH_SECRET ||= "test-only-unused-outside-isolated-database";
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq, inArray } = await import("drizzle-orm");
  const attrs = await import("@/services/attributes");
  const lists = await import("@/services/lists");
  const tasks = await import("@/services/tasks");
  const notes = await import("@/services/notes");
  const chat = await import("@/services/ai-chat");
  const { decideTool } = await import("@/services/chat-decisions");
  const { updateAISettings } = await import("@/services/ai-settings");
  const { createApiKey } = await import("@/services/api-keys");
  const workspaces = [randomUUID(), randomUUID()];
  const users = [randomUUID(), randomUUID()];
  const a: AuthContext = { workspaceId: workspaces[0], userId: users[0], authMethod: "cookie", workspaceRole: "admin" };
  const b = { ...a, workspaceId: workspaces[1] };
  const secretRef = `OPENROUTER_KEY_${createHash("sha256").update(a.workspaceId).digest("hex").toUpperCase()}`;
  try {
    await db.insert(s.workspaces).values(workspaces.map((id) => ({ id, slug: id, name: "Tenant fixture" })));
    await db.insert(s.users).values(users.map((id) => ({ id, name: "Fixture", email: `${id}@example.test` })));
    await db.insert(s.workspaceMembers).values([
      { workspaceId: a.workspaceId, userId: a.userId, role: "admin" },
      { workspaceId: b.workspaceId, userId: a.userId, role: "admin" },
      { workspaceId: b.workspaceId, userId: users[1], role: "member" },
    ]);
    const [oa, ob, other] = await db.insert(s.objects).values([
      { workspaceId: a.workspaceId, slug: "people" }, { workspaceId: b.workspaceId, slug: "people" }, { workspaceId: a.workspaceId, slug: "other" },
    ].map((row) => ({ ...row, singularName: "Person", pluralName: "People" }))).returning();
    const [ra, rb, rc] = await db.insert(s.records).values([oa, ob, other].map((object) => ({ objectId: object.id }))).returning();
    const pa = { workspaceId: a.workspaceId, slug: "people" };
    const [aa, ab, ac, abStatus] = await db.insert(s.attributes).values([
      ...[oa, ob, other].map((object) => ({ objectId: object.id, slug: "color", title: "Color", type: "select" as const })),
      { objectId: ob.id, slug: "stage", title: "Stage", type: "status" as const },
    ]).returning();
    const [option] = await db.insert(s.selectOptions).values({ attributeId: ab.id, title: "Private" }).returning();
    const [status] = await db.insert(s.statuses).values({ attributeId: abStatus.id, title: "Private" }).returning();
    assert.ok(await attrs.updateAttribute(pa, aa.id, { title: "Allowed" }));
    assert.equal(await attrs.getAttributeById(pa, ab.id), null);
    assert.equal(await attrs.updateAttribute(pa, ab.id, { title: "Denied" }), undefined);
    assert.equal(await attrs.deleteAttribute(pa, ac.id), null);
    assert.equal(await attrs.updateSelectOption(pa, option.id, { title: "Denied" }), null);
    assert.equal(await attrs.deleteStatus(pa, status.id), null);
    assert.ok(await attrs.updateSelectOption({ ...pa, workspaceId: b.workspaceId }, option.id, { title: "Allowed" }));
    assert.ok(await attrs.updateStatus({ ...pa, workspaceId: b.workspaceId }, status.id, { title: "Allowed" }));

    const la = await lists.createList(oa.id, "Same", a.userId);
    const lb = await lists.createList(ob.id, "Same", b.userId);
    const lc = await lists.createList(oa.id, "Other", a.userId);
    const field = await lists.createListAttribute(a, lc.id, { slug: "label", title: "Label", type: "text" });
    assert.ok(field);
    assert.equal(await lists.updateListAttribute(a, la.id, field.id, { title: "Denied" }), undefined);
    assert.ok(await lists.updateListAttribute(a, lc.id, field.id, { title: "Allowed" }));
    const entry = await lists.addListEntry(a, la.id, ra.id);
    assert.ok(entry);
    assert.equal(await lists.addListEntry(a, la.id, rb.id), null);
    assert.equal(await lists.addListEntry(a, la.id, rc.id), null);
    assert.equal(await lists.updateEntryValues(a, lc.id, entry.id, {}), false);
    assert.equal(await lists.removeListEntry(b, la.id, entry.id), undefined);
    await db.insert(s.listEntries).values({ listId: la.id, recordId: rb.id });
    assert.deepEqual((await lists.listListEntries(a, la.id))?.entries.map(({ recordId }) => recordId), [ra.id]);
    assert.equal((await lists.listListEntries(a, la.id))?.total, 1);
    assert.deepEqual(await chat.getToolHandler("list_list_entries", a)?.execute({ list_id: lb.id }, a), { error: "List not found" });

    const note = await notes.createNote(a, ra.id, "Local", { type: "doc" }, "people");
    assert.ok(note);
    assert.equal(await notes.createNote(a, rb.id, "Foreign", null), null);
    assert.equal(await notes.createNote(a, rc.id, "Wrong parent", null, "people"), null);
    assert.equal(await notes.getNote(b, note.id), null);
    assert.deepEqual(await chat.getToolHandler("get_notes_for_record", b)?.execute({ record_id: ra.id }, b), { error: "Record not found" });
    assert.deepEqual(await chat.getToolHandler("create_note", b)?.execute({ record_id: ra.id, title: "Denied" }, b), { error: "Record not found" });

    assert.equal(await tasks.createTask(a, { content: "Denied", recordIds: [ra.id, rb.id, rc.id] }), null);
    assert.equal(await tasks.createTask(a, { content: "Denied", assigneeIds: [a.userId, users[1]] }), null);
    assert.equal((await tasks.listTasks(a)).total, 0);
    const task = await tasks.createTask(a, { content: "Original", recordIds: [ra.id], assigneeIds: [a.userId] });
    assert.ok(task);
    assert.equal(await tasks.updateTask(a, task.id, { content: "Denied", recordIds: [rc.id, rb.id] }), null);
    await db.insert(s.taskRecords).values({ taskId: task.id, recordId: rb.id });
    await db.insert(s.taskAssignees).values({ taskId: task.id, userId: users[1] });
    const [current] = (await tasks.listTasks(a)).tasks;
    assert.equal(current.content, "Original");
    assert.deepEqual(current.linkedRecords.map(({ id }) => id), [ra.id]);
    assert.deepEqual(current.assignees.map(({ id }) => id), [a.userId]);
    assert.deepEqual(await tasks.getTasksForRecord(b, rb.id, "people"), []);

    const ca = await chat.createConversation(a.userId, a.workspaceId);
    const cb = await chat.createConversation(b.userId, b.workspaceId);
    assert.equal(await chat.getConversation(b, ca.id), null);
    assert.deepEqual((await chat.listConversations(a.userId, a.workspaceId)).map(({ id }) => id), [ca.id]);
    assert.equal(await chat.updateConversation(b, ca.id, { title: "Denied" }), undefined);
    assert.equal(await chat.deleteConversation(b, ca.id), undefined);
    const pending = await chat.saveMessage(ca.id, "assistant");
    const legacy = await chat.saveMessage(ca.id, "assistant", { metadata: { pendingToolCalls: [{ id: "tool", status: "pending" }] } });
    await db.insert(s.toolDecisions).values({ messageId: pending.id, toolCallId: "tool", name: "create_task", args: { content: "Once", record_ids: [ra.id] } });
    const input = { conversationId: ca.id, messageId: pending.id, toolCallId: "tool", approved: true };
    assert.equal((await decideTool(a, { ...input, messageId: legacy.id })).status, "missing");
    assert.equal((await decideTool(b, { ...input, conversationId: cb.id })).status, "missing");
    const key = await createApiKey(a.workspaceId, a.userId, { name: "Reader", scopes: ["ai:chat", "crm:read"] });
    assert.ok(key);
    const reader = { ...a, authMethod: "api_key", keyId: key.id, scopes: key.scopes } as const;
    assert.equal((await decideTool(reader, input)).status, "forbidden");
    assert.equal((await decideTool(a, input)).status, "disabled");
    process.env[secretRef] = "isolated-fixture-key";
    assert.equal((await updateAISettings(a.workspaceId, { model: "fixture/model", enabled: true })).status, "ok");
    const outcomes = await Promise.all([decideTool(a, input), decideTool(a, input)]);
    assert.deepEqual(outcomes.map(({ status }) => status).sort(), ["decided", "replay"]);
    assert.deepEqual(outcomes[0].result, outcomes[1].result);
    assert.equal((await decideTool(a, { ...input, approved: false })).status, "conflict");
    assert.equal((await tasks.listTasks(a)).tasks.filter((row) => row.content === "Once").length, 1);
    assert.equal((await chat.getConversationMessages(a, ca.id)).filter((row) => row.role === "tool").length, 1);
    await db.update(s.apiKeys).set({ revokedAt: new Date() }).where(eq(s.apiKeys.id, key.id));
    assert.equal((await decideTool(reader, input)).status, "unauthorized");
  } finally {
    delete process.env[secretRef];
    try {
      await db.delete(s.workspaces).where(inArray(s.workspaces.id, workspaces));
      await db.delete(s.users).where(inArray(s.users.id, users));
    } finally { await db.$client.end(); }
  }
});
