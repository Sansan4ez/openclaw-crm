import { db } from "@/db";
import { apiKeys, workspaceMembers } from "@/db/schema";
import { parseScopes, type GrantedScope } from "@/lib/api-policy";
import { eq, and, isNull } from "drizzle-orm";
import { createHash, randomBytes } from "crypto";

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function generateApiKey(): string {
  const bytes = randomBytes(24);
  return `oc_sk_${bytes.toString("hex")}`;
}

export async function createApiKey(
  workspaceId: string,
  userId: string,
  options: { name: string; scopes: readonly GrantedScope[]; expiresAt?: Date }
) {
  const scopes = parseScopes(options.scopes);
  if (!scopes) throw new Error("Invalid API key scopes");
  return db.transaction(async (tx) => {
    const [membership] = await tx.select({ role: workspaceMembers.role }).from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
      .for("update");
    if (membership?.role !== "admin") return null;

    const fullKey = generateApiKey();
    const keyPrefix = fullKey.slice(0, 14) + "...";
    const [created] = await tx.insert(apiKeys).values({
      keyPrefix, keyHash: hashKey(fullKey), name: options.name, workspaceId, userId,
      scopes: JSON.stringify(scopes), expiresAt: options.expiresAt ?? null,
    }).returning({ id: apiKeys.id, name: apiKeys.name, expiresAt: apiKeys.expiresAt, createdAt: apiKeys.createdAt });
    return { ...created, key: fullKey, keyPrefix, scopes };
  });
}

export async function listApiKeys(workspaceId: string) {
  const keys = await db
    .select({
      id: apiKeys.id,
      keyPrefix: apiKeys.keyPrefix,
      name: apiKeys.name,
      scopes: apiKeys.scopes,
      expiresAt: apiKeys.expiresAt,
      lastUsedAt: apiKeys.lastUsedAt,
      createdAt: apiKeys.createdAt,
    })
    .from(apiKeys)
    .where(and(eq(apiKeys.workspaceId, workspaceId), isNull(apiKeys.revokedAt)))
    .orderBy(apiKeys.createdAt);

  return keys.map((k) => ({
    ...k,
    scopes: displayScopes(k.scopes),
  }));
}

function displayScopes(stored: string) {
  try { return parseScopes(JSON.parse(stored), true) ?? []; }
  catch { return []; }
}

export async function revokeApiKey(keyId: string, workspaceId: string) {
  const result = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(apiKeys.id, keyId),
        eq(apiKeys.workspaceId, workspaceId),
        isNull(apiKeys.revokedAt)
      )
    )
    .returning({ id: apiKeys.id });

  return result.length > 0;
}
