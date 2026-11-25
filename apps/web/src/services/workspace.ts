import { db } from "@/db";
import { workspaces, workspaceMembers, users, objects, attributes, statuses, apiKeys } from "@/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import { STANDARD_OBJECTS, DEAL_STAGES } from "@openclaw-crm/shared";

// ─── Workspace ───────────────────────────────────────────────────────

const workspaceFields = {
  id: workspaces.id,
  name: workspaces.name,
  slug: workspaces.slug,
  createdAt: workspaces.createdAt,
  updatedAt: workspaces.updatedAt,
};

export async function getWorkspace(workspaceId: string) {
  const rows = await db
    .select(workspaceFields)
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  return rows[0] ?? null;
}

export async function updateWorkspace(workspaceId: string, name: string) {
  const [updated] = await db
    .update(workspaces)
    .set({ name, updatedAt: new Date() })
    .where(eq(workspaces.id, workspaceId))
    .returning(workspaceFields);
  return updated ?? null;
}

/** Create a new workspace with the creator as admin, and seed standard objects */
export async function createWorkspace(name: string, userId: string) {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    || "workspace";

  // Ensure slug uniqueness by appending random suffix
  const existingSlugs = await db
    .select({ slug: workspaces.slug })
    .from(workspaces)
    .where(eq(workspaces.slug, slug))
    .limit(1);

  const finalSlug = existingSlugs.length > 0
    ? `${slug}-${crypto.randomUUID().slice(0, 8)}`
    : slug;

  const [workspace] = await db
    .insert(workspaces)
    .values({
      name,
      slug: finalSlug,
      settings: {},
    })
    .returning(workspaceFields);

  // Add creator as admin
  await db.insert(workspaceMembers).values({
    workspaceId: workspace.id,
    userId,
    role: "admin",
  });

  // Seed standard objects
  await seedWorkspaceObjects(workspace.id);

  return workspace;
}

/** List all workspaces a user is a member of */
export async function listUserWorkspaces(userId: string) {
  return db
    .select({
      id: workspaces.id,
      name: workspaces.name,
      slug: workspaces.slug,
      role: workspaceMembers.role,
      createdAt: workspaces.createdAt,
    })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(eq(workspaceMembers.userId, userId))
    .orderBy(workspaces.createdAt);
}

/** Seed standard objects (People, Companies, Deals) + attributes + deal stages for a workspace */
export async function seedWorkspaceObjects(workspaceId: string) {
  for (const stdObj of STANDARD_OBJECTS) {
    const [object] = await db
      .insert(objects)
      .values({
        workspaceId,
        slug: stdObj.slug,
        singularName: stdObj.singularName,
        pluralName: stdObj.pluralName,
        icon: stdObj.icon,
        isSystem: true,
      })
      .returning();

    for (let i = 0; i < stdObj.attributes.length; i++) {
      const attr = stdObj.attributes[i];
      const [attribute] = await db
        .insert(attributes)
        .values({
          objectId: object.id,
          slug: attr.slug,
          title: attr.title,
          type: attr.type,
          config: attr.config || {},
          isSystem: attr.isSystem,
          isRequired: attr.isRequired,
          isUnique: attr.isUnique,
          isMultiselect: attr.isMultiselect,
          sortOrder: i,
        })
        .returning();

      // Create deal stages for the "stage" status attribute
      if (stdObj.slug === "deals" && attr.slug === "stage") {
        for (const stage of DEAL_STAGES) {
          await db.insert(statuses).values({
            attributeId: attribute.id,
            title: stage.title,
            color: stage.color,
            sortOrder: stage.sortOrder,
            isActive: stage.isActive,
            celebrationEnabled: stage.celebrationEnabled,
          });
        }
      }
    }
  }
}

// ─── Members ─────────────────────────────────────────────────────────

export async function listMembers(workspaceId: string) {
  return db
    .select({
      id: workspaceMembers.id,
      userId: workspaceMembers.userId,
      role: workspaceMembers.role,
      createdAt: workspaceMembers.createdAt,
      userName: users.name,
      userEmail: users.email,
      userImage: users.image,
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .orderBy(workspaceMembers.createdAt);
}

export async function addMemberByEmail(
  workspaceId: string,
  email: string,
  role: "admin" | "member" = "member"
) {
  // Find user by email
  const userRows = await db
    .select()
    .from(users)
    .where(eq(users.email, email.toLowerCase().trim()))
    .limit(1);

  if (userRows.length === 0) {
    throw new Error("No user found with that email address");
  }

  const user = userRows[0];

  // Check if already a member
  const existing = await db
    .select()
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, user.id)
      )
    )
    .limit(1);

  if (existing.length > 0) {
    throw new Error("User is already a member of this workspace");
  }

  const member = await db.transaction(async (tx) => {
    const [created] = await tx.insert(workspaceMembers).values({ workspaceId, userId: user.id, role }).returning();
    // Rejoining must not revive a legacy orphaned key from before transactional removal.
    await tx.update(apiKeys).set({ revokedAt: new Date() }).where(and(
      eq(apiKeys.workspaceId, workspaceId), eq(apiKeys.userId, user.id), isNull(apiKeys.revokedAt),
    ));
    return created;
  });

  return {
    ...member,
    userName: user.name,
    userEmail: user.email,
    userImage: user.image,
  };
}

export async function updateMemberRole(
  workspaceId: string,
  memberId: string,
  role: "admin" | "member"
) {
  return db.transaction(async (tx) => {
    const members = await tx.select().from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId)).orderBy(workspaceMembers.id).for("update");
    const current = members.find((row) => row.id === memberId);
    if (!current) return null;
    if (current.role === "admin" && role === "member" && members.filter((row) => row.role === "admin").length <= 1) {
      return "last-admin" as const;
    }
    const [updated] = await tx.update(workspaceMembers).set({ role }).where(and(
      eq(workspaceMembers.id, memberId), eq(workspaceMembers.workspaceId, workspaceId),
    )).returning();
    return updated ?? null;
  });
}

export async function removeMember(workspaceId: string, memberId: string) {
  return db.transaction(async (tx) => {
    const members = await tx.select().from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId)).orderBy(workspaceMembers.id).for("update");
    const member = members.find((row) => row.id === memberId);
    if (!member) return null;
    if (member.role === "admin" && members.filter((row) => row.role === "admin").length <= 1) {
      return "last-admin" as const;
    }
    await tx.update(apiKeys).set({ revokedAt: new Date() }).where(and(
      eq(apiKeys.workspaceId, workspaceId), eq(apiKeys.userId, member.userId), isNull(apiKeys.revokedAt),
    ));
    await tx.delete(workspaceMembers)
      .where(and(eq(workspaceMembers.id, memberId), eq(workspaceMembers.workspaceId, workspaceId)));
    return member;
  });
}
