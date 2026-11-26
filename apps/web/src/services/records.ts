import { db } from "@/db";
import type { Database, Transaction } from "@/lib/resource-context";
import { records, recordValues, attributes, objects } from "@/db/schema";
import { eq, and, inArray, desc, asc, sql } from "drizzle-orm";
import { ATTRIBUTE_TYPE_COLUMN_MAP, type AttributeType } from "@openclaw-crm/shared";
import type { FilterGroup, SortConfig } from "@openclaw-crm/shared";
import { buildFilterSQL, buildSortExpressions } from "@/lib/query-builder";
import { batchGetRecordDisplayNames } from "./display-names";

// ─── Types ───────────────────────────────────────────────────────────

interface AttributeInfo {
  id: string;
  slug: string;
  type: AttributeType;
  isMultiselect: boolean;
}

/** Flat record with values keyed by attribute slug */
export interface FlatRecord {
  id: string;
  objectId: string;
  createdAt: Date;
  createdBy: string | null;
  updatedAt: Date;
  values: Record<string, unknown>;
}

// ─── Helpers ─────────────────────────────────────────────────────────

/** Load attribute definitions for an object, keyed by slug and by id */
async function loadAttributes(objectId: string, store: Database = db) {
  const attrs = await store
    .select()
    .from(attributes)
    .where(eq(attributes.objectId, objectId))
    .orderBy(attributes.sortOrder);

  const bySlug = new Map<string, AttributeInfo>();
  const byId = new Map<string, AttributeInfo & { slug: string }>();

  for (const a of attrs) {
    const info: AttributeInfo = {
      id: a.id,
      slug: a.slug,
      type: a.type as AttributeType,
      isMultiselect: a.isMultiselect,
    };
    bySlug.set(a.slug, info);
    byId.set(a.id, info);
  }

  return { attrs, bySlug, byId };
}

/** Extract the typed value from a record_values row */
function extractValue(row: typeof recordValues.$inferSelect, attrType: AttributeType): unknown {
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
      return row.referencedRecordId;
    default:
      return null;
  }
}

export class InvalidRecordReferenceError extends Error {
  constructor() {
    super("Invalid record reference");
  }
}

/** Build the insert fields for a single value row. */
function buildValueRow(
  recordId: string,
  attrInfo: AttributeInfo,
  value: unknown,
  sortOrder: number,
  createdBy: string | null
): typeof recordValues.$inferInsert {
  const column = ATTRIBUTE_TYPE_COLUMN_MAP[attrInfo.type];
  const base: typeof recordValues.$inferInsert = {
    recordId,
    attributeId: attrInfo.id,
    sortOrder,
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
      base.timestampValue = value instanceof Date ? value : new Date(value as string);
      break;
    case "boolean_value":
      base.booleanValue = value as boolean;
      break;
    case "json_value":
      base.jsonValue = value;
      break;
    case "referenced_record_id": {
      if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
        throw new InvalidRecordReferenceError();
      }
      base.referencedRecordId = value;
      break;
    }
  }

  return base;
}

const workspaceRecords = (workspaceId: string) => db.select({ id: records.id }).from(records)
  .innerJoin(objects, eq(objects.id, records.objectId)).where(eq(objects.workspaceId, workspaceId));

/** Hydrate raw record rows + value rows into FlatRecord[] */
async function hydrateRecords(
  recordRows: (typeof records.$inferSelect)[],
  valueRows: (typeof recordValues.$inferSelect)[],
  byId: Map<string, AttributeInfo>, objectId: string, store: Database = db,
): Promise<FlatRecord[]> {
  // Group values by recordId
  const valuesMap = new Map<string, (typeof recordValues.$inferSelect)[]>();
  for (const v of valueRows) {
    const arr = valuesMap.get(v.recordId) || [];
    arr.push(v);
    valuesMap.set(v.recordId, arr);
  }

  // Collect all referenced record IDs so we can resolve names in one batch
  const refIds = new Set<string>();
  for (const v of valueRows) {
    if (v.referencedRecordId) refIds.add(v.referencedRecordId);
  }

  const [source] = refIds.size ? await store.select({ workspaceId: objects.workspaceId })
    .from(objects).where(eq(objects.id, objectId)) : [];
  const refNameMap = source
    ? await batchGetRecordDisplayNames([...refIds], source.workspaceId, store)
    : undefined;

  return recordRows.map((rec) => {
    const rowValues = valuesMap.get(rec.id) || [];
    const values: Record<string, unknown> = {};

    // Group by attribute
    const grouped = new Map<string, (typeof recordValues.$inferSelect)[]>();
    for (const v of rowValues) {
      const arr = grouped.get(v.attributeId) || [];
      arr.push(v);
      grouped.set(v.attributeId, arr);
    }

    for (const [attrId, rows] of grouped) {
      const attrInfo = byId.get(attrId);
      if (!attrInfo) continue;

      if (attrInfo.type === "record_reference") {
        const resolved = rows.sort((a, b) => a.sortOrder - b.sortOrder).flatMap(({ referencedRecordId: id }) => {
          if (!id) return [];
          const info = refNameMap?.get(id);
          return info ? [{ id, displayName: info.displayName, objectSlug: info.objectSlug }] : [];
        });
        if (resolved.length) values[attrInfo.slug] = attrInfo.isMultiselect ? resolved : resolved[0];
      } else if (attrInfo.isMultiselect) {
        values[attrInfo.slug] = rows
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((r) => extractValue(r, attrInfo.type));
      } else {
        values[attrInfo.slug] = extractValue(rows[0], attrInfo.type);
      }
    }

    return {
      id: rec.id,
      objectId: rec.objectId,
      createdAt: rec.createdAt,
      createdBy: rec.createdBy,
      updatedAt: rec.updatedAt,
      values,
    };
  });
}

// ─── CRUD ────────────────────────────────────────────────────────────

export async function listRecords(
  objectId: string,
  options: { limit?: number; offset?: number; filter?: FilterGroup; sorts?: SortConfig[] } = {}
) {
  const { limit = 50, offset = 0, filter, sorts } = options;

  const { byId, bySlug } = await loadAttributes(objectId);

  // Build attribute map for query builder (keyed by slug)
  const attrMap = new Map<string, { id: string; slug: string; type: AttributeType }>();
  for (const [slug, info] of bySlug) {
    attrMap.set(slug, info);
  }

  // Build filter SQL
  const filterSQL = filter ? buildFilterSQL(filter, attrMap) : undefined;

  // Build sort expressions
  const sortExprs = sorts ? buildSortExpressions(sorts, attrMap) : [];

  // Combined WHERE: objectId + optional filter
  const baseWhere = eq(records.objectId, objectId);
  const whereClause = filterSQL ? and(baseWhere, filterSQL) : baseWhere;

  // Build query
  const query = db
    .select()
    .from(records)
    .where(whereClause)
    .orderBy(...(sortExprs.length > 0 ? sortExprs : [asc(records.sortOrder), desc(records.createdAt)]))
    .limit(limit)
    .offset(offset);

  const recordRows = await query;

  if (recordRows.length === 0) {
    // Still need the count (could be 0 or just page boundary)
    const [countResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(records)
      .where(whereClause);
    return { records: [], total: Number(countResult.count) };
  }

  const recordIds = recordRows.map((r) => r.id);
  const valueRows = await db
    .select()
    .from(recordValues)
    .where(inArray(recordValues.recordId, recordIds));

  // Get total count (with same filter)
  const [countResult] = await db
    .select({ count: sql<number>`count(*)` })
    .from(records)
    .where(whereClause);

  return {
    records: await hydrateRecords(recordRows, valueRows, byId, objectId),
    total: Number(countResult.count),
  };
}

export async function getRecord(objectId: string, recordId: string, store: Database = db) {
  const { byId } = await loadAttributes(objectId, store);

  const recordRows = await store
    .select()
    .from(records)
    .where(and(eq(records.id, recordId), eq(records.objectId, objectId)))
    .limit(1);

  if (recordRows.length === 0) return null;

  const valueRows = await store.select().from(recordValues).where(eq(recordValues.recordId, recordId));
  return (await hydrateRecords(recordRows, valueRows, byId, objectId, store))[0];
}

export async function createRecord(
  objectId: string,
  input: Record<string, unknown>,
  createdBy: string | null, store: Database = db,
) {
  return store.transaction((tx) => insertRecord(tx, objectId, input, createdBy));
}

async function insertRecord(tx: Transaction, objectId: string, input: Record<string, unknown>, createdBy: string | null) {
  const { bySlug } = await loadAttributes(objectId, tx);
  const id = crypto.randomUUID();
  const { rows } = prepareValues(id, input, bySlug, createdBy);
  await validateReferenceTargets(tx, objectId, rows);

  await tx.insert(records).values({ id, objectId, createdBy });
  if (rows.length) await tx.insert(recordValues).values(rows);
  return getRecord(objectId, id, tx);
}

export async function updateRecord(
  objectId: string,
  recordId: string,
  input: Record<string, unknown>,
  updatedBy: string | null, store: Database = db,
) {
  return store.transaction((tx) => replaceRecordValues(tx, objectId, recordId, input, updatedBy));
}

async function replaceRecordValues(
  tx: Transaction, objectId: string, recordId: string, input: Record<string, unknown>, updatedBy: string | null,
) {
  const scope = and(eq(records.id, recordId), eq(records.objectId, objectId));
  const [existing] = await tx.select({ id: records.id }).from(records).where(scope);
  if (!existing) return null;

  const { bySlug } = await loadAttributes(objectId, tx);
  const { rows, attributeIds } = prepareValues(recordId, input, bySlug, updatedBy);
  await validateReferenceTargets(tx, objectId, rows);

  const [updated] = await tx.update(records).set({ updatedAt: new Date() }).where(scope).returning({ id: records.id });
  if (!updated) return null;
  if (attributeIds.length) {
    await tx.delete(recordValues).where(and(eq(recordValues.recordId, recordId), inArray(recordValues.attributeId, attributeIds)));
  }
  if (rows.length) await tx.insert(recordValues).values(rows);
  return getRecord(objectId, recordId, tx);
}

export async function deleteRecord(objectId: string, recordId: string, store: Database = db) {
  const [deleted] = await store.delete(records).where(and(eq(records.id, recordId), eq(records.objectId, objectId))).returning();
  return deleted ?? null;
}

function prepareValues(
  recordId: string, input: Record<string, unknown>, bySlug: Map<string, AttributeInfo>, createdBy: string | null,
) {
  const rows: (typeof recordValues.$inferInsert)[] = [];
  const attributeIds: string[] = [];

  for (const [slug, value] of Object.entries(input)) {
    const attrInfo = bySlug.get(slug);
    if (!attrInfo) continue;
    attributeIds.push(attrInfo.id);
    if (value === null || value === undefined) continue;

    const values = attrInfo.isMultiselect && Array.isArray(value) ? value : [value];
    for (const [index, item] of values.entries()) {
      rows.push(buildValueRow(recordId, attrInfo, item, index, createdBy));
    }
  }

  return { rows, attributeIds };
}

async function validateReferenceTargets(tx: Transaction, objectId: string, rows: (typeof recordValues.$inferInsert)[]) {
  const ids = [...new Set(rows.flatMap(({ referencedRecordId }) => referencedRecordId ? [referencedRecordId] : []))];
  if (!ids.length) return;

  // Keep the source workspace and matching targets stable until the write commits.
  const [source] = await tx.select({ workspaceId: objects.workspaceId })
    .from(objects).where(eq(objects.id, objectId)).for("share");
  if (!source) throw new InvalidRecordReferenceError();
  const targets = await tx.select({ id: records.id }).from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(inArray(records.id, ids), eq(objects.workspaceId, source.workspaceId)))
    .orderBy(records.id).for("share");
  if (targets.length !== ids.length) throw new InvalidRecordReferenceError();
}

/** Get records that reference a given record (reverse lookups) */
export async function getRelatedRecords(recordId: string, workspaceId: string) {
  // 1. Find all record_values that reference this record
  const refs = await db
    .select({
      recordId: recordValues.recordId,
      attributeId: recordValues.attributeId,
    })
    .from(recordValues)
    .where(and(eq(recordValues.referencedRecordId, recordId), inArray(recordValues.referencedRecordId, workspaceRecords(workspaceId)),
      inArray(recordValues.recordId, workspaceRecords(workspaceId))));

  if (refs.length === 0) return [];

  // 2. Get the source records
  const refRecordIds = [...new Set(refs.map((r) => r.recordId))];
  const refRecords = await db
    .select({ id: records.id, objectId: records.objectId, createdAt: records.createdAt })
    .from(records)
    .where(inArray(records.id, refRecordIds));

  if (refRecords.length === 0) return [];

  // 3. Batch-resolve display names
  const displayMap = await batchGetRecordDisplayNames(refRecords.map((r) => r.id), workspaceId);

  return refRecords.flatMap((rec) => {
    const info = displayMap.get(rec.id);
    return info ? [{ recordId: rec.id, ...info, createdAt: rec.createdAt }] : [];
  });
}

/** Get records that this record references (forward lookups) */
export async function getForwardReferences(recordId: string, workspaceId: string) {
  // 1. Get outgoing references
  const refs = await db
    .select({
      attributeId: recordValues.attributeId,
      referencedRecordId: recordValues.referencedRecordId,
    })
    .from(recordValues)
    .where(
      and(
        eq(recordValues.recordId, recordId),
        inArray(recordValues.recordId, workspaceRecords(workspaceId)),
        inArray(recordValues.referencedRecordId, workspaceRecords(workspaceId))
      )
    );

  if (refs.length === 0) return [];

  const validRefs = refs.filter((r) => r.referencedRecordId != null);
  if (validRefs.length === 0) return [];

  // 2. Batch-resolve display names + batch get attribute titles in parallel
  const targetRecordIds = [...new Set(validRefs.map((r) => r.referencedRecordId!))];
  const attrIds = [...new Set(validRefs.map((r) => r.attributeId))];

  const [displayMap, attrRows] = await Promise.all([
    batchGetRecordDisplayNames(targetRecordIds, workspaceId),
    db
      .select({ id: attributes.id, title: attributes.title })
      .from(attributes)
      .where(inArray(attributes.id, attrIds)),
  ]);

  const attrTitleMap = new Map(attrRows.map((a) => [a.id, a.title]));

  // 3. Assemble results
  return validRefs
    .map((ref) => {
      const info = displayMap.get(ref.referencedRecordId!);
      if (!info) return null;
      return {
        recordId: ref.referencedRecordId!,
        objectSlug: info.objectSlug,
        objectName: info.objectName,
        attributeTitle: attrTitleMap.get(ref.attributeId) ?? "",
        displayName: info.displayName,
      };
    })
    .filter(Boolean) as {
      recordId: string;
      objectSlug: string;
      objectName: string;
      attributeTitle: string;
      displayName: string;
    }[];
}

/** Assert (upsert) a record by matching on a unique attribute */
export async function assertRecord(
  objectId: string,
  matchAttribute: string,
  matchValue: unknown,
  input: Record<string, unknown>,
  createdBy: string | null,
) {
  return db.transaction(async (tx) => {
    const { bySlug } = await loadAttributes(objectId, tx);
    const attrInfo = bySlug.get(matchAttribute);
    if (!attrInfo) throw new Error(`Unknown attribute: ${matchAttribute}`);

    const column = ATTRIBUTE_TYPE_COLUMN_MAP[attrInfo.type];
    const match = column === "text_value" ? eq(recordValues.textValue, matchValue as string)
      : column === "number_value" ? eq(recordValues.numberValue, String(matchValue)) : undefined;

    if (match) {
      const [existing] = await tx.select({ id: records.id }).from(recordValues)
        .innerJoin(records, eq(records.id, recordValues.recordId))
        .where(and(eq(records.objectId, objectId), eq(recordValues.attributeId, attrInfo.id), match))
        .limit(1);
      if (existing) return replaceRecordValues(tx, objectId, existing.id, input, createdBy);
    }
    return insertRecord(tx, objectId, { ...input, [matchAttribute]: matchValue }, createdBy);
  });
}

// ─── Reorder ──────────────────────────────────────────────────────────

export async function reorderRecords(objectId: string, orderedRecordIds: string[]) {
  if (orderedRecordIds.length === 0) return;

  const updates = orderedRecordIds.map((id, index) =>
    db.update(records).set({ sortOrder: index }).where(and(eq(records.id, id), eq(records.objectId, objectId)))
  );

  await Promise.all(updates);
}
