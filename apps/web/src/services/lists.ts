import { db } from "@/db";
import {
  lists,
  listAttributes,
  listEntries,
  listEntryValues,
  objects,
  records,
} from "@/db/schema";
import type { ResourceContext, Database } from "@/lib/resource-context";
import { eq, and, inArray, desc, sql, exists } from "drizzle-orm";
import { ATTRIBUTE_TYPE_COLUMN_MAP, type AttributeType } from "@openclaw-crm/shared";
import { batchGetRecordDisplayNames } from "./display-names";

// ─── Types ───────────────────────────────────────────────────────────

interface ListAttrInfo {
  id: string;
  slug: string;
  type: AttributeType;
}

export interface FlatListEntry {
  id: string;
  recordId: string;
  recordDisplayName: string;
  recordObjectSlug: string;
  createdAt: Date;
  listValues: Record<string, unknown>;
}

// ─── Slug helper ─────────────────────────────────────────────────────

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

// ─── Workspace verification ──────────────────────────────────────────

/** Verify that a list belongs to a given workspace. Returns true if valid. */
export async function verifyListWorkspace(listId: string, workspaceId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: lists.id })
    .from(lists)
    .innerJoin(objects, eq(lists.objectId, objects.id))
    .where(and(eq(lists.id, listId), eq(objects.workspaceId, workspaceId)))
    .limit(1);
  return !!row;
}

const ownedLists = (ctx: ResourceContext, listId: string) => db.select({ id: lists.id }).from(lists)
  .innerJoin(objects, eq(objects.id, lists.objectId)).where(and(eq(lists.id, listId), eq(objects.workspaceId, ctx.workspaceId)));

const matchingEntryRecord = () => exists(db.select({ id: records.id }).from(records)
  .innerJoin(lists, eq(lists.objectId, records.objectId))
  .where(and(eq(records.id, listEntries.recordId), eq(lists.id, listEntries.listId))));
const validEntry = (ctx: ResourceContext, listId: string) => and(
  inArray(listEntries.listId, ownedLists(ctx, listId)), matchingEntryRecord(),
);

// ─── List CRUD ───────────────────────────────────────────────────────

export async function listLists(workspaceId: string) {
  const rows = await db
    .select({
      id: lists.id,
      objectId: lists.objectId,
      name: lists.name,
      slug: lists.slug,
      isPrivate: lists.isPrivate,
      createdBy: lists.createdBy,
      createdAt: lists.createdAt,
      objectSlug: objects.slug,
      objectName: objects.singularName,
    })
    .from(lists)
    .innerJoin(objects, eq(lists.objectId, objects.id))
    .where(eq(objects.workspaceId, workspaceId))
    .orderBy(lists.name);

  // Get entry counts per list
  const listIds = rows.map((r) => r.id);
  if (listIds.length === 0) return [];

  const counts = await db
    .select({
      listId: listEntries.listId,
      count: sql<number>`count(*)`,
    })
    .from(listEntries)
    .where(and(inArray(listEntries.listId, listIds), matchingEntryRecord()))
    .groupBy(listEntries.listId);

  const countMap = new Map(counts.map((c) => [c.listId, Number(c.count)]));

  return rows.map((r) => ({
    ...r,
    entryCount: countMap.get(r.id) || 0,
  }));
}

export async function getList(ctx: ResourceContext, listId: string) {
  const [row] = await db
    .select({
      id: lists.id,
      objectId: lists.objectId,
      name: lists.name,
      slug: lists.slug,
      isPrivate: lists.isPrivate,
      createdBy: lists.createdBy,
      createdAt: lists.createdAt,
      objectSlug: objects.slug,
      objectName: objects.singularName,
      objectPluralName: objects.pluralName,
    })
    .from(lists)
    .innerJoin(objects, eq(lists.objectId, objects.id))
    .where(and(eq(lists.id, listId), eq(objects.workspaceId, ctx.workspaceId)))
    .limit(1);

  if (!row) return null;

  // Load list attributes
  const attrs = await db
    .select()
    .from(listAttributes)
    .where(eq(listAttributes.listId, listId))
    .orderBy(listAttributes.sortOrder);

  // Get entry count
  const [countResult] = await db
    .select({ count: sql<number>`count(*)` })
    .from(listEntries)
    .where(and(eq(listEntries.listId, listId), matchingEntryRecord()));

  return {
    ...row,
    attributes: attrs,
    entryCount: Number(countResult.count),
  };
}

export async function createList(
  objectId: string,
  name: string,
  createdBy: string | null,
  isPrivate = false
) {
  const slug = slugify(name);

  const [row] = await db
    .insert(lists)
    .values({ objectId, name, slug, isPrivate, createdBy })
    .returning();

  return row;
}

export async function updateList(
  ctx: ResourceContext, listId: string,
  updates: { name?: string; isPrivate?: boolean }
) {
  const setValues: Record<string, unknown> = {};
  if (updates.name !== undefined) {
    setValues.name = updates.name;
    setValues.slug = slugify(updates.name);
  }
  if (updates.isPrivate !== undefined) {
    setValues.isPrivate = updates.isPrivate;
  }

  const [row] = await db
    .update(lists)
    .set(setValues)
    .where(inArray(lists.id, ownedLists(ctx, listId)))
    .returning();

  return row;
}

export async function deleteList(ctx: ResourceContext, listId: string) {
  const [row] = await db
    .delete(lists)
    .where(inArray(lists.id, ownedLists(ctx, listId)))
    .returning();
  return row;
}

// ─── List Attributes ─────────────────────────────────────────────────

export async function getListAttributes(ctx: ResourceContext, listId: string) {
  if (!(await verifyListWorkspace(listId, ctx.workspaceId))) return null;
  return db
    .select()
    .from(listAttributes)
    .where(inArray(listAttributes.listId, ownedLists(ctx, listId)))
    .orderBy(listAttributes.sortOrder);
}

export async function createListAttribute(
  ctx: ResourceContext, listId: string,
  data: { slug: string; title: string; type: AttributeType; config?: unknown }
) {
  if (!(await verifyListWorkspace(listId, ctx.workspaceId))) return null;
  // Auto-increment sortOrder
  const [maxSort] = await db
    .select({ max: sql<number>`coalesce(max(${listAttributes.sortOrder}), -1)` })
    .from(listAttributes)
    .where(eq(listAttributes.listId, listId));

  const [row] = await db
    .insert(listAttributes)
    .values({
      listId,
      slug: data.slug,
      title: data.title,
      type: data.type,
      config: data.config ?? {},
      sortOrder: Number(maxSort.max) + 1,
    })
    .returning();

  return row;
}

export async function updateListAttribute(
  ctx: ResourceContext, listId: string, attrId: string,
  updates: { title?: string; config?: unknown; sortOrder?: number }
) {
  const [row] = await db
    .update(listAttributes)
    .set({ title: updates.title, config: updates.config, sortOrder: updates.sortOrder })
    .where(and(eq(listAttributes.id, attrId), inArray(listAttributes.listId, ownedLists(ctx, listId))))
    .returning();
  return row;
}

export async function deleteListAttribute(ctx: ResourceContext, listId: string, attrId: string) {
  const [row] = await db
    .delete(listAttributes)
    .where(and(eq(listAttributes.id, attrId), inArray(listAttributes.listId, ownedLists(ctx, listId))))
    .returning();
  return row;
}

// ─── List Entries ────────────────────────────────────────────────────

async function loadListAttributes(listId: string, store: Database = db) {
  const attrs = await store
    .select()
    .from(listAttributes)
    .where(eq(listAttributes.listId, listId))
    .orderBy(listAttributes.sortOrder);

  const bySlug = new Map<string, ListAttrInfo>();
  const byId = new Map<string, ListAttrInfo>();

  for (const a of attrs) {
    const info: ListAttrInfo = {
      id: a.id,
      slug: a.slug,
      type: a.type as AttributeType,
    };
    bySlug.set(a.slug, info);
    byId.set(a.id, info);
  }

  return { attrs, bySlug, byId };
}

/** Extract typed value from a list_entry_values row */
function extractEntryValue(
  row: typeof listEntryValues.$inferSelect,
  attrType: AttributeType
): unknown {
  const column = ATTRIBUTE_TYPE_COLUMN_MAP[attrType];
  switch (column) {
    case "text_value":
      return row.textValue;
    case "number_value":
      return row.numberValue !== null ? Number(row.numberValue) : null;
    case "date_value":
      return row.dateValue;
    case "timestamp_value":
      return row.timestampValue;
    case "boolean_value":
      return row.booleanValue;
    case "json_value":
      return row.jsonValue;
    case "referenced_record_id":
      return null; // list_entry_values doesn't have this column
    default:
      return null;
  }
}

export async function listListEntries(
  ctx: ResourceContext, listId: string,
  options: { limit?: number; offset?: number } = {}
) {
  const { limit = 50, offset = 0 } = options;
  if (!(await verifyListWorkspace(listId, ctx.workspaceId))) return null;
  const scope = validEntry(ctx, listId);
  const { byId } = await loadListAttributes(listId);

  // Get entries
  const entryRows = await db
    .select()
    .from(listEntries)
    .where(scope)
    .orderBy(desc(listEntries.createdAt))
    .limit(limit)
    .offset(offset);

  if (entryRows.length === 0) {
    const [countResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(listEntries)
      .where(scope);
    return { entries: [], total: Number(countResult.count) };
  }

  const entryIds = entryRows.map((e) => e.id);

  // Load entry values
  const valueRows = await db
    .select()
    .from(listEntryValues)
    .where(inArray(listEntryValues.entryId, entryIds));

  // Group values by entry
  const valuesMap = new Map<string, (typeof listEntryValues.$inferSelect)[]>();
  for (const v of valueRows) {
    const arr = valuesMap.get(v.entryId) || [];
    arr.push(v);
    valuesMap.set(v.entryId, arr);
  }

  // Batch-resolve display names for all records in one call
  const recordIds = [...new Set(entryRows.map((e) => e.recordId))];
  const displayMap = await batchGetRecordDisplayNames(recordIds, ctx.workspaceId);

  // Hydrate entries
  const entries: FlatListEntry[] = entryRows.map((entry) => {
    const rowValues = valuesMap.get(entry.id) || [];
    const listValues: Record<string, unknown> = {};

    for (const v of rowValues) {
      const attrInfo = byId.get(v.listAttributeId);
      if (!attrInfo) continue;
      listValues[attrInfo.slug] = extractEntryValue(v, attrInfo.type);
    }

    const info = displayMap.get(entry.recordId);

    return {
      id: entry.id,
      recordId: entry.recordId,
      recordDisplayName: info?.displayName || "Unknown",
      recordObjectSlug: info?.objectSlug || "",
      createdAt: entry.createdAt,
      listValues,
    };
  });

  const [countResult] = await db
    .select({ count: sql<number>`count(*)` })
    .from(listEntries)
    .where(scope);

  return { entries, total: Number(countResult.count) };
}

export async function addListEntry(
  ctx: ResourceContext, listId: string, recordId: string, listValues?: Record<string, unknown>,
) {
  return db.transaction(async (tx) => {
    const [record] = await tx.select({ id: records.id }).from(records)
      .innerJoin(lists, eq(lists.objectId, records.objectId)).innerJoin(objects, eq(objects.id, lists.objectId))
      .where(and(eq(lists.id, listId), eq(records.id, recordId), eq(objects.workspaceId, ctx.workspaceId))).for("share");
    if (!record) return null;
    const [existing] = await tx.select().from(listEntries)
      .where(and(eq(listEntries.listId, listId), eq(listEntries.recordId, recordId))).limit(1);
    if (existing) return existing;
    const [entry] = await tx.insert(listEntries).values({ listId, recordId, createdBy: ctx.userId }).returning();
    if (listValues) await writeEntryValues(tx, entry.id, listId, listValues, ctx.userId);
    return entry;
  });
}

export async function removeListEntry(ctx: ResourceContext, listId: string, entryId: string) {
  const [row] = await db
    .delete(listEntries)
    .where(and(eq(listEntries.id, entryId), validEntry(ctx, listId)))
    .returning();
  return row;
}

export async function updateEntryValues(
  ctx: ResourceContext, listId: string, entryId: string, values: Record<string, unknown>,
) {
  return db.transaction(async (tx) => {
    const [entry] = await tx.select({ id: listEntries.id }).from(listEntries)
      .where(and(eq(listEntries.id, entryId), validEntry(ctx, listId))).for("update");
    if (!entry) return false;
    const { bySlug } = await loadListAttributes(listId, tx);
    for (const slug of Object.keys(values)) {
      const attr = bySlug.get(slug);
      if (attr) await tx.delete(listEntryValues)
        .where(and(eq(listEntryValues.entryId, entryId), eq(listEntryValues.listAttributeId, attr.id)));
    }
    await writeEntryValues(tx, entryId, listId, values, ctx.userId);
    return true;
  });
}

async function writeEntryValues(
  store: Database, entryId: string,
  listId: string,
  values: Record<string, unknown>,
  createdBy: string | null
) {
  const { bySlug } = await loadListAttributes(listId, store);
  const rows: (typeof listEntryValues.$inferInsert)[] = [];

  for (const [slug, value] of Object.entries(values)) {
    const attrInfo = bySlug.get(slug);
    if (!attrInfo || value === null || value === undefined) continue;

    const column = ATTRIBUTE_TYPE_COLUMN_MAP[attrInfo.type];
    const base: typeof listEntryValues.$inferInsert = {
      entryId,
      listAttributeId: attrInfo.id,
      createdBy,
    };

    switch (column) {
      case "text_value":
        base.textValue = value as string;
        break;
      case "number_value":
        base.numberValue = String(value);
        break;
      case "date_value":
        base.dateValue = value as string;
        break;
      case "timestamp_value":
        base.timestampValue =
          value instanceof Date ? value : new Date(value as string);
        break;
      case "boolean_value":
        base.booleanValue = value as boolean;
        break;
      case "json_value":
        base.jsonValue = value;
        break;
    }

    rows.push(base);
  }

  if (rows.length > 0) {
    await store.insert(listEntryValues).values(rows);
  }
}

// ─── Records available to add to a list ──────────────────────────────

export async function getAvailableRecords(ctx: ResourceContext, listId: string, search?: string) {
  const list = await getList(ctx, listId);
  if (!list) return null;
  const { objectId } = list;
  // Get record IDs already in the list + all records for this object in parallel
  const [existingEntries, allRecords] = await Promise.all([
    db
      .select({ recordId: listEntries.recordId })
      .from(listEntries)
      .where(eq(listEntries.listId, listId)),
    db
      .select({ id: records.id })
      .from(records)
      .where(eq(records.objectId, objectId))
      .orderBy(desc(records.createdAt))
      .limit(100),
  ]);

  const existingIds = new Set(existingEntries.map((e) => e.recordId));

  // Filter out already-added records
  const candidateIds = allRecords
    .filter((r) => !existingIds.has(r.id))
    .map((r) => r.id);

  if (candidateIds.length === 0) return [];

  // Batch-resolve all display names in one call
  const displayMap = await batchGetRecordDisplayNames(candidateIds, ctx.workspaceId);

  // Apply search filter and limit
  const searchLower = search?.toLowerCase();
  const results = [];
  for (const id of candidateIds) {
    const info = displayMap.get(id);
    const name = info?.displayName || "Unknown";

    if (searchLower && !name.toLowerCase().includes(searchLower)) {
      continue;
    }

    results.push({ id, displayName: name });
    if (results.length >= 20) break;
  }

  return results;
}
