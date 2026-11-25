import { db } from "@/db";
import { notes, objects, records } from "@/db/schema";
import { eq, and, desc, inArray, sql } from "drizzle-orm";
import type { Database, ResourceContext } from "@/lib/resource-context";
import { batchGetRecordDisplayNames } from "./display-names";

function recordScope(ctx: ResourceContext, objectSlug?: string) {
  return db.select({ id: records.id }).from(records)
    .innerJoin(objects, eq(records.objectId, objects.id)).where(and(
      eq(objects.workspaceId, ctx.workspaceId),
      objectSlug === undefined ? undefined : eq(objects.slug, objectSlug),
    ));
}

export async function listNotes(ctx: ResourceContext, { limit = 50, offset = 0 } = {}) {
  const where = inArray(notes.recordId, recordScope(ctx));
  const [rows, [count]] = await Promise.all([
    db.select().from(notes).where(where).orderBy(desc(notes.updatedAt)).limit(limit).offset(offset),
    db.select({ count: sql<number>`count(*)` }).from(notes).where(where),
  ]);
  const names = await batchGetRecordDisplayNames(rows.map((note) => note.recordId), ctx.workspaceId);
  return {
    notes: rows.map((note) => {
      const info = names.get(note.recordId);
      return { ...note, recordDisplayName: info?.displayName ?? "Unknown", objectSlug: info?.objectSlug ?? "", objectName: info?.objectName ?? "" };
    }),
    total: Number(count.count),
  };
}

export async function getNotesForRecord(ctx: ResourceContext, recordId: string, objectSlug?: string) {
  const [row] = await db.select({ id: records.id }).from(records)
    .where(and(eq(records.id, recordId), inArray(records.id, recordScope(ctx, objectSlug))));
  if (!row) return null;
  return db.select().from(notes).where(and(eq(notes.recordId, recordId), inArray(notes.recordId, recordScope(ctx, objectSlug))))
    .orderBy(desc(notes.updatedAt));
}

const noteScope = (ctx: ResourceContext, noteId: string) => and(eq(notes.id, noteId), inArray(notes.recordId, recordScope(ctx)));

export async function getNote(ctx: ResourceContext, noteId: string) {
  const [note] = await db.select().from(notes).where(noteScope(ctx, noteId));
  return note ?? null;
}

export async function createNote(
  ctx: ResourceContext, recordId: string, title: string, content: unknown, objectSlug?: string, store: Database = db,
) {
  const [note] = await store.insert(notes).select(
    store.select({
      id: sql<string>`${crypto.randomUUID()}`.as("id"),
      recordId: records.id,
      title: sql<string>`${title}`.as("title"),
      content: sql`${JSON.stringify(content ?? null)}::jsonb`.as("content"),
      createdBy: sql<string>`${ctx.userId}`.as("created_by"),
      createdAt: sql<Date>`now()`.as("created_at"),
      updatedAt: sql<Date>`now()`.as("updated_at"),
    }).from(records).where(and(eq(records.id, recordId), inArray(records.id, recordScope(ctx, objectSlug)))),
  ).returning();
  return note ?? null;
}

export async function updateNote(ctx: ResourceContext, noteId: string, updates: { title?: string; content?: unknown }) {
  const [note] = await db.update(notes).set({ title: updates.title, content: updates.content, updatedAt: new Date() })
    .where(noteScope(ctx, noteId)).returning();
  return note ?? null;
}

export async function deleteNote(ctx: ResourceContext, noteId: string) {
  const [note] = await db.delete(notes).where(noteScope(ctx, noteId)).returning();
  return note ?? null;
}
