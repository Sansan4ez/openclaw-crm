export const LEGACY_BASE_URL = "https://openrouter.ai/api/v1";
export type ApiMode = "chat_completions" | "responses";
export type ChatTokenLimitField = "max_completion_tokens" | "max_tokens";
export type ProviderTarget = { kind: "legacy" | "custom"; baseUrl: string; mode: ApiMode; revision?: string };
export type AIConfig = ProviderTarget & {
  apiKey: string; model: string; consentId: string; chatTokenLimitField: ChatTokenLimitField;
};

export const legacyTarget = { kind: "legacy", baseUrl: LEGACY_BASE_URL, mode: "chat_completions" } as const;

// Kind is significant even if the operator configures the same URL and mode.
export function targetId(target: ProviderTarget) {
  return JSON.stringify([target.kind, target.baseUrl, target.mode, target.revision ?? null]);
}

export function readProvider(env: Readonly<Record<string, string | undefined>> = process.env):
  | { status: "legacy"; target: ProviderTarget; chatTokenLimitField: "max_tokens" }
  | { status: "custom"; target: ProviderTarget; apiKey: string; chatTokenLimitField: ChatTokenLimitField }
  | { status: "invalid" } {
  const base = env.OPENAI_BASE_URL?.trim();
  const apiKey = env.OPENAI_API_KEY?.trim();
  const mode = env.OPENAI_API_MODE?.trim() || "chat_completions";
  const revision = env.CRM_AI_PROVIDER_REVISION?.trim();
  const tokenField = env.OPENAI_CHAT_TOKEN_LIMIT_FIELD?.trim() || undefined;
  if (revision && !/^[\w.-]{1,80}$/.test(revision)) return { status: "invalid" };
  if (!base && !apiKey && !env.OPENAI_API_MODE?.trim() && !tokenField) {
    return { status: "legacy", target: revision ? { ...legacyTarget, revision } : legacyTarget, chatTokenLimitField: "max_tokens" };
  }
  if (!base || !apiKey || !revision || (mode !== "chat_completions" && mode !== "responses")) return { status: "invalid" };
  if (tokenField !== undefined && (mode !== "chat_completions" || (tokenField !== "max_tokens" && tokenField !== "max_completion_tokens"))) {
    return { status: "invalid" };
  }

  try {
    // Reject delimiters even when the query, fragment or userinfo is empty.
    if (!/^https:\/\/[^/]/i.test(base) || /[?#\\\s\p{Cc}]/u.test(base) || /^https:\/\/[^/]*@/i.test(base)) {
      return { status: "invalid" };
    }
    const url = new URL(base);
    const path = url.pathname.replace(/\/+$/, "");
    if (url.protocol !== "https:" || url.username || url.password || /\/(?:chat\/completions|responses)$/i.test(decodeURIComponent(path).replace(/\/+$/, ""))) {
      return { status: "invalid" };
    }
    return { status: "custom", target: { kind: "custom", baseUrl: url.origin + path, mode, revision },
      apiKey, chatTokenLimitField: tokenField || "max_completion_tokens" };
  } catch {
    return { status: "invalid" };
  }
}
