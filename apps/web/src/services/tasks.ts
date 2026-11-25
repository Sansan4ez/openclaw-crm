import { db } from "@/db";
import { tasks, taskRecords, taskAssignees, users, records, objects, workspaceMembers } from "@/db/schema";
import { eq, and, desc, inArray, sql } from "drizzle-orm";
import type { Database, ResourceContext } from "@/lib/resource-context";
import type { TaskCreateInput, TaskUpdateInput } from "@/lib/task-input";
import { batchGetRecordDisplayNames } from "./display-names";

async function enrich(ctx: ResourceContext, rows: (typeof tasks.$inferSelect)[], store: Database = db) {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const [links, assignees] = await Promise.all([
    store.select({ taskId: taskRecords.taskId, id: records.id }).from(taskRecords)
      .innerJoin(records, eq(records.id, taskRecords.recordId)).innerJoin(objects, eq(objects.id, records.objectId))
      .where(and(inArray(taskRecords.taskId, ids), eq(objects.workspaceId, ctx.workspaceId))),
    store.select({ taskId: taskAssignees.taskId, id: users.id, name: users.name, email: users.email }).from(taskAssignees)
      .innerJoin(workspaceMembers, and(eq(workspaceMembers.userId, taskAssignees.userId), eq(workspaceMembers.workspaceId, ctx.workspaceId)))
      .innerJoin(users, eq(workspaceMembers.userId, users.id)).where(inArray(taskAssignees.taskId, ids)),
  ]);
  const names = await batchGetRecordDisplayNames(links.map(({ id }) => id), ctx.workspaceId, store);
  return rows.map(({ workspaceId: _, ...task }) => ({
    ...task,
    linkedRecords: links.filter(({ taskId }) => taskId === task.id).flatMap(({ id }) => {
      const info = names.get(id);
      return info ? [{ id, displayName: info.displayName, objectSlug: info.objectSlug }] : [];
    }),
    assignees: assignees.filter(({ taskId }) => taskId === task.id).map(({ taskId: _, ...user }) => user),
  }));
}

export async function listTasks(ctx: ResourceContext, { showCompleted = false, limit = 50, offset = 0 } = {}) {
  const where = and(eq(tasks.workspaceId, ctx.workspaceId), showCompleted ? undefined : eq(tasks.isCompleted, false));
  const [rows, [count]] = await Promise.all([
    db.select().from(tasks).where(where).orderBy(tasks.deadline, desc(tasks.createdAt)).limit(limit).offset(offset),
    db.select({ count: sql<number>`count(*)` }).from(tasks).where(where),
  ]);
  return { tasks: await enrich(ctx, rows), total: Number(count.count) };
}

export async function getTasksForRecord(ctx: ResourceContext, recordId: string, objectSlug: string) {
  const scope = and(eq(records.id, recordId), eq(objects.slug, objectSlug), eq(objects.workspaceId, ctx.workspaceId));
  const [record] = await db.select({ id: records.id }).from(records).innerJoin(objects, eq(records.objectId, objects.id)).where(scope);
  if (!record) return null;
  const rows = await db.select({ task: tasks }).from(tasks).innerJoin(taskRecords, eq(taskRecords.taskId, tasks.id))
    .innerJoin(records, eq(records.id, taskRecords.recordId)).innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(scope, eq(tasks.workspaceId, ctx.workspaceId))).orderBy(tasks.deadline, desc(tasks.createdAt));
  return enrich(ctx, rows.map(({ task }) => task));
}

async function validateLinks(store: Database, ctx: ResourceContext, input: TaskUpdateInput) {
  const recordIds = input.recordIds && [...new Set(input.recordIds)];
  const assigneeIds = input.assigneeIds && [...new Set(input.assigneeIds)];
  if (recordIds?.length) {
    const rows = await store.select({ id: records.id }).from(records).innerJoin(objects, eq(objects.id, records.objectId))
      .where(and(inArray(records.id, recordIds), eq(objects.workspaceId, ctx.workspaceId))).orderBy(records.id).for("share");
    if (rows.length !== recordIds.length) return null;
  }
  if (assigneeIds?.length) {
    const rows = await store.select({ id: workspaceMembers.id }).from(workspaceMembers)
      .where(and(inArray(workspaceMembers.userId, assigneeIds), eq(workspaceMembers.workspaceId, ctx.workspaceId)))
      .orderBy(workspaceMembers.id).for("share");
    if (rows.length !== assigneeIds.length) return null;
  }
  return { recordIds, assigneeIds };
}

async function replaceLinks(store: Database, taskId: string, { recordIds, assigneeIds }: NonNullable<Awaited<ReturnType<typeof validateLinks>>>, replace: boolean) {
  if (recordIds !== undefined) {
    if (replace) await store.delete(taskRecords).where(eq(taskRecords.taskId, taskId));
    if (recordIds.length) await store.insert(taskRecords).values(recordIds.map((recordId) => ({ taskId, recordId })));
  }
  if (assigneeIds !== undefined) {
    if (replace) await store.delete(taskAssignees).where(eq(taskAssignees.taskId, taskId));
    if (assigneeIds.length) await store.insert(taskAssignees).values(assigneeIds.map((userId) => ({ taskId, userId })));
  }
}

export async function createTask(ctx: ResourceContext, input: TaskCreateInput, store: Database = db) {
  return store.transaction(async (tx) => {
    const links = await validateLinks(tx, ctx, input);
    if (!links) return null;
    const [task] = await tx.insert(tasks).values({
      content: input.content, createdBy: ctx.userId, workspaceId: ctx.workspaceId,
      deadline: input.deadline ? new Date(input.deadline) : null,
    }).returning();
    await replaceLinks(tx, task.id, links, false);
    return (await enrich(ctx, [task], tx))[0];
  });
}

const taskScope = (ctx: ResourceContext, id: string) => and(eq(tasks.id, id), eq(tasks.workspaceId, ctx.workspaceId));

export async function updateTask(ctx: ResourceContext, id: string, input: TaskUpdateInput) {
  return db.transaction(async (tx) => {
    const scope = taskScope(ctx, id);
    const [task] = await tx.select().from(tasks).where(scope).for("update");
    if (!task) return null;
    const links = await validateLinks(tx, ctx, input);
    if (!links) return null;
    const set: Partial<typeof tasks.$inferInsert> = {};
    if (input.content !== undefined) set.content = input.content;
    if (input.deadline !== undefined) set.deadline = input.deadline ? new Date(input.deadline) : null;
    if (input.isCompleted !== undefined) {
      set.isCompleted = input.isCompleted;
      set.completedAt = input.isCompleted ? new Date() : null;
    }
    const [updated] = Object.keys(set).length ? await tx.update(tasks).set(set).where(scope).returning() : [task];
    await replaceLinks(tx, id, links, true);
    return (await enrich(ctx, [updated], tx))[0];
  });
}

export async function deleteTask(ctx: ResourceContext, id: string) {
  const [task] = await db.delete(tasks).where(taskScope(ctx, id)).returning();
  return task ?? null;
}
