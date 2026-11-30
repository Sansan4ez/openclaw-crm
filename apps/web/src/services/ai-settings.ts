import { createHash, randomUUID } from "node:crypto";
import { db } from "@/db";
import { workspaces } from "@/db/schema";
import type { Database } from "@/lib/resource-context";
import { and, eq, sql } from "drizzle-orm";
import { readProvider, targetId, type AIConfig } from "./ai-provider-config";

const DEFAULT_MODEL = "anthropic/claude-sonnet-4";
export const LEGACY_CONSENT = "legacy-openrouter";
export const AI_NOT_CONFIGURED = "AI is disabled, the server configuration is invalid, or the provider needs approval in Settings > AI Agent.";

// Operators provision one server-only secret per workspace. Deriving the
// reference prevents a workspace admin from selecting another tenant's secret.
function secretRef(workspaceId: string) {
  return `OPENROUTER_KEY_${createHash("sha256").update(workspaceId).digest("hex").toUpperCase()}`;
}

interface Settings {
  openrouterSecretRef?: string;
  openrouterModel?: string;
  openrouterEnabled?: boolean;
  aiProvider?: { targetId: string; model: string; consentId: string | null };
}

function keyForWorkspace(workspaceId: string) {
  return process.env[secretRef(workspaceId)]?.trim() || undefined;
}

async function readSettings(workspaceId: string, store: Database = db, lock = false) {
  const query = store.select({ settings: workspaces.settings }).from(workspaces)
    .where(eq(workspaces.id, workspaceId)).limit(1);
  const [row] = await (lock ? query.for("share") : query);
  return row ? (row.settings ?? {}) as Settings : null;
}

function resolveSettings(workspaceId: string, settings: Settings, provider = readProvider()) {
  const target = provider.status === "invalid" ? null : provider.target;
  const id = target ? targetId(target) : null;
  const saved = settings.aiProvider;
  const bound = saved && saved.targetId === id ? saved : undefined;
  const model = bound?.model ?? (provider.status === "legacy" ? settings.openrouterModel || DEFAULT_MODEL : "");
  const consentId = bound?.consentId ?? (!saved && provider.status === "legacy" && !provider.target.revision &&
    settings.openrouterEnabled === true && settings.openrouterSecretRef === secretRef(workspaceId) ? LEGACY_CONSENT : null);
  const apiKey = provider.status === "custom" ? provider.apiKey : provider.status === "legacy" ? keyForWorkspace(workspaceId) : undefined;

  return {
    public: { model, hasApiKey: Boolean(apiKey), enabled: Boolean(consentId),
      provider: target && id ? { ...target, id } : null },
    config: provider.status !== "invalid" && consentId && apiKey && model
      ? { ...provider.target, consentId, apiKey, model, chatTokenLimitField: provider.chatTokenLimitField } : null,
  };
}

export async function getAISettings(workspaceId: string) {
  const settings = await readSettings(workspaceId);
  return settings ? resolveSettings(workspaceId, settings).public : null;
}

export async function updateAISettings(workspaceId: string, input: { model: string; enabled: boolean; providerId?: string }) {
  const provider = readProvider();
  if (provider.status === "invalid") return { status: "invalid-config" } as const;
  const id = targetId(provider.target);
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ settings: workspaces.settings }).from(workspaces)
      .where(eq(workspaces.id, workspaceId)).for("update");
    if (!row) return { status: "not-found" } as const;
    const settings = (row.settings ?? {}) as Settings;
    // Old clients can still manage grandfathered legacy settings. All other
    // saves must name the destination displayed when the admin gave consent.
    const grandfathered = provider.status === "legacy" && !provider.target.revision && !settings.aiProvider;
    if (input.providerId !== id && !(input.providerId === undefined && grandfathered)) {
      return { status: "provider-changed" } as const;
    }
    const current = resolveSettings(workspaceId, settings, provider);
    if (input.enabled && !current.public.hasApiKey) return { status: "missing-key" } as const;
    const update: Settings = grandfathered
      ? { openrouterModel: input.model, openrouterEnabled: input.enabled, openrouterSecretRef: secretRef(workspaceId) }
      : { aiProvider: { targetId: id, model: input.model, consentId: input.enabled
        ? current.config?.consentId ?? randomUUID() : null } };
    await tx.update(workspaces)
      .set({ settings: sql`coalesce(${workspaces.settings}, '{}'::jsonb) || ${JSON.stringify(update)}::jsonb`, updatedAt: new Date() })
      .where(eq(workspaces.id, workspaceId));
    return { status: "ok", data: resolveSettings(workspaceId, { ...settings, ...update }, provider).public } as const;
  });
}

export async function getAIConfig(workspaceId: string, store?: Database, lock = false): Promise<AIConfig | null> {
  const settings = await readSettings(workspaceId, store, lock);
  return settings ? resolveSettings(workspaceId, settings).config : null;
}

/** Revalidate an in-flight request and use the current key without changing its destination or model. */
export async function refreshAIConfig(workspaceId: string, expected: AIConfig) {
  const live = await getAIConfig(workspaceId);
  return live && live.consentId === expected.consentId && live.model === expected.model ? live : null;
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
