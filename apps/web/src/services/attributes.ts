import { db } from "@/db";
import { attributes, selectOptions, statuses, objects } from "@/db/schema";
import { eq, and, max, inArray } from "drizzle-orm";
import type { AttributeType } from "@openclaw-crm/shared";

export async function listAttributes(parent: AttributeParent) {
  const attrs = await db
    .select()
    .from(attributes)
    .where(attributeScope(parent))
    .orderBy(attributes.sortOrder);

  return Promise.all(
    attrs.map(async (attr) => {
      if (attr.type === "select") {
        const options = await db
          .select()
          .from(selectOptions)
          .where(eq(selectOptions.attributeId, attr.id))
          .orderBy(selectOptions.sortOrder);
        return { ...attr, options };
      }
      if (attr.type === "status") {
        const statusList = await db
          .select()
          .from(statuses)
          .where(eq(statuses.attributeId, attr.id))
          .orderBy(statuses.sortOrder);
        return { ...attr, statuses: statusList };
      }
      return attr;
    })
  );
}

export type AttributeParent = { workspaceId: string; slug: string };
const attributeScope = ({ workspaceId, slug }: AttributeParent) => inArray(attributes.objectId,
  db.select({ id: objects.id }).from(objects).where(and(eq(objects.workspaceId, workspaceId), eq(objects.slug, slug))));
const childScope = (parent: AttributeParent, type: 'select' | 'status') => db.select({ id: attributes.id }).from(attributes)
  .where(and(attributeScope(parent), eq(attributes.type, type)));

export async function getAttributeById(parent: AttributeParent, id: string) {
  const rows = await db.select().from(attributes).where(and(eq(attributes.id, id), attributeScope(parent))).limit(1);
  return rows[0] ?? null;
}

export async function createAttribute(
  parent: AttributeParent,
  input: {
    slug: string;
    title: string;
    type: AttributeType;
    config?: Record<string, unknown>;
    isRequired?: boolean;
    isUnique?: boolean;
    isMultiselect?: boolean;
  }
) {
  const [object] = await db.select({ id: objects.id }).from(objects)
    .where(and(eq(objects.workspaceId, parent.workspaceId), eq(objects.slug, parent.slug)));
  if (!object) return null;
  const objectId = object.id;
  // Get next sort order
  const [result] = await db
    .select({ maxOrder: max(attributes.sortOrder) })
    .from(attributes)
    .where(eq(attributes.objectId, objectId));

  const nextOrder = (result?.maxOrder ?? -1) + 1;

  const [attr] = await db
    .insert(attributes)
    .values({
      objectId,
      slug: input.slug,
      title: input.title,
      type: input.type,
      config: input.config || {},
      isSystem: false,
      isRequired: input.isRequired ?? false,
      isUnique: input.isUnique ?? false,
      isMultiselect: input.isMultiselect ?? false,
      sortOrder: nextOrder,
    })
    .returning();

  return attr;
}

export async function updateAttribute(
  parent: AttributeParent, id: string,
  input: {
    title?: string;
    config?: Record<string, unknown>;
    isRequired?: boolean;
    isUnique?: boolean;
    isMultiselect?: boolean;
    sortOrder?: number;
  }
) {
  const [updated] = await db
    .update(attributes)
    .set({
      ...(input.title !== undefined && { title: input.title }),
      ...(input.config !== undefined && { config: input.config }),
      ...(input.isRequired !== undefined && { isRequired: input.isRequired }),
      ...(input.isUnique !== undefined && { isUnique: input.isUnique }),
      ...(input.isMultiselect !== undefined && { isMultiselect: input.isMultiselect }),
      ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
    })
    .where(and(eq(attributes.id, id), attributeScope(parent)))
    .returning();

  return updated;
}

export async function deleteAttribute(parent: AttributeParent, id: string) {
  const attr = await getAttributeById(parent, id);
  if (!attr) return null;
  if (attr.isSystem) {
    throw new Error("Cannot delete system attributes");
  }

  const [deleted] = await db.delete(attributes).where(and(eq(attributes.id, id), attributeScope(parent), eq(attributes.isSystem, false))).returning();
  return deleted ?? null;
}

// --- Select Options ---

export async function listSelectOptions(parent: AttributeParent, attributeId: string) {
  return db
    .select()
    .from(selectOptions)
    .where(and(eq(selectOptions.attributeId, attributeId), inArray(selectOptions.attributeId, childScope(parent, 'select'))))
    .orderBy(selectOptions.sortOrder);
}

export async function createSelectOption(
  parent: AttributeParent, attributeId: string,
  input: { title: string; color?: string }
) {
  if ((await getAttributeById(parent, attributeId))?.type !== 'select') return null;
  const [result] = await db
    .select({ maxOrder: max(selectOptions.sortOrder) })
    .from(selectOptions)
    .where(eq(selectOptions.attributeId, attributeId));

  const nextOrder = (result?.maxOrder ?? -1) + 1;

  const [option] = await db
    .insert(selectOptions)
    .values({
      attributeId,
      title: input.title,
      color: input.color || "#6366f1",
      sortOrder: nextOrder,
    })
    .returning();

  return option;
}

export async function updateSelectOption(
  parent: AttributeParent, id: string,
  input: { title?: string; color?: string; sortOrder?: number }
) {
  const [updated] = await db
    .update(selectOptions)
    .set({
      ...(input.title !== undefined && { title: input.title }),
      ...(input.color !== undefined && { color: input.color }),
      ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
    })
    .where(and(eq(selectOptions.id, id), inArray(selectOptions.attributeId, childScope(parent, 'select'))))
    .returning();

  return updated ?? null;
}

export async function deleteSelectOption(parent: AttributeParent, id: string) {
  const [deleted] = await db.delete(selectOptions).where(and(eq(selectOptions.id, id), inArray(selectOptions.attributeId, childScope(parent, 'select')))).returning();
  return deleted ?? null;
}

// --- Statuses ---

export async function listStatuses(parent: AttributeParent, attributeId: string) {
  return db
    .select()
    .from(statuses)
    .where(and(eq(statuses.attributeId, attributeId), inArray(statuses.attributeId, childScope(parent, 'status'))))
    .orderBy(statuses.sortOrder);
}

export async function createStatus(
  parent: AttributeParent, attributeId: string,
  input: {
    title: string;
    color?: string;
    isActive?: boolean;
    celebrationEnabled?: boolean;
  }
) {
  if ((await getAttributeById(parent, attributeId))?.type !== 'status') return null;
  const [result] = await db
    .select({ maxOrder: max(statuses.sortOrder) })
    .from(statuses)
    .where(eq(statuses.attributeId, attributeId));

  const nextOrder = (result?.maxOrder ?? -1) + 1;

  const [status] = await db
    .insert(statuses)
    .values({
      attributeId,
      title: input.title,
      color: input.color || "#6366f1",
      sortOrder: nextOrder,
      isActive: input.isActive ?? true,
      celebrationEnabled: input.celebrationEnabled ?? false,
    })
    .returning();

  return status;
}

export async function updateStatus(
  parent: AttributeParent, id: string,
  input: {
    title?: string;
    color?: string;
    sortOrder?: number;
    isActive?: boolean;
    celebrationEnabled?: boolean;
  }
) {
  const [updated] = await db
    .update(statuses)
    .set({
      ...(input.title !== undefined && { title: input.title }),
      ...(input.color !== undefined && { color: input.color }),
      ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
      ...(input.isActive !== undefined && { isActive: input.isActive }),
      ...(input.celebrationEnabled !== undefined && { celebrationEnabled: input.celebrationEnabled }),
    })
    .where(and(eq(statuses.id, id), inArray(statuses.attributeId, childScope(parent, 'status'))))
    .returning();

  return updated ?? null;
}

export async function deleteStatus(parent: AttributeParent, id: string) {
  const [deleted] = await db.delete(statuses).where(and(eq(statuses.id, id), inArray(statuses.attributeId, childScope(parent, 'status')))).returning();
  return deleted ?? null;
}
