import { createHash } from "node:crypto";
import { db } from "@/db";
import { workspaces } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";

const DEFAULT_MODEL = "anthropic/claude-sonnet-4";

// Operators provision one server-only secret per workspace. Deriving the
// reference prevents a workspace admin from selecting another tenant's secret.
function secretRef(workspaceId: string) {
  return `OPENROUTER_KEY_${createHash("sha256").update(workspaceId).digest("hex").toUpperCase()}`;
}

interface Settings {
  openrouterSecretRef?: string;
  openrouterModel?: string;
  openrouterEnabled?: boolean;
}

function keyForWorkspace(workspaceId: string) {
  return process.env[secretRef(workspaceId)]?.trim() || undefined;
}

async function readSettings(workspaceId: string) {
  const [row] = await db.select({ settings: workspaces.settings }).from(workspaces)
    .where(eq(workspaces.id, workspaceId)).limit(1);
  return row ? (row.settings ?? {}) as Settings : null;
}

function publicSettings(workspaceId: string, settings: Settings) {
  return {
    model: settings.openrouterModel || DEFAULT_MODEL,
    hasApiKey: Boolean(keyForWorkspace(workspaceId)),
    enabled: settings.openrouterEnabled === true && settings.openrouterSecretRef === secretRef(workspaceId),
  };
}

export async function getAISettings(workspaceId: string) {
  const settings = await readSettings(workspaceId);
  return settings ? publicSettings(workspaceId, settings) : null;
}

export async function updateAISettings(workspaceId: string, input: { model: string; enabled: boolean }) {
  if (input.enabled && !keyForWorkspace(workspaceId)) return { status: "missing-key" } as const;
  const ref = secretRef(workspaceId);
  const update: Settings = {
    openrouterModel: input.model,
    openrouterEnabled: input.enabled,
    openrouterSecretRef: ref,
  };
  const [row] = await db.update(workspaces)
    .set({ settings: sql`coalesce(${workspaces.settings}, '{}'::jsonb) || ${JSON.stringify(update)}::jsonb`, updatedAt: new Date() })
    .where(eq(workspaces.id, workspaceId)).returning({ id: workspaces.id });
  return row
    ? { status: "ok", data: publicSettings(workspaceId, update) } as const
    : { status: "not-found" } as const;
}

export async function getAIConfig(workspaceId: string) {
  const settings = await readSettings(workspaceId);
  if (!settings || settings.openrouterEnabled !== true || settings.openrouterSecretRef !== secretRef(workspaceId)) return null;
  const apiKey = keyForWorkspace(workspaceId);
  return apiKey ? { apiKey, model: settings.openrouterModel || DEFAULT_MODEL } : null;
}

/** Called by operators only after distributing rotated keys and verifying availability. */
export async function clearLegacyAIKey(workspaceId: string) {
  if (!keyForWorkspace(workspaceId)) return false;
  const rows = await db.update(workspaces)
    .set({ settings: sql`${workspaces.settings} - 'openrouterApiKey'`, updatedAt: new Date() })
    .where(and(eq(workspaces.id, workspaceId), sql`${workspaces.settings} ? 'openrouterApiKey'`))
    .returning({ id: workspaces.id });
  return rows.length > 0;
}
