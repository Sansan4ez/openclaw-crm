export const LEGACY_BASE_URL = "https://openrouter.ai/api/v1";
export type ApiMode = "chat_completions" | "responses";
export type ProviderTarget = { kind: "legacy" | "custom"; baseUrl: string; mode: ApiMode };
export type AIConfig = ProviderTarget & { apiKey: string; model: string; consentId: string };

export const legacyTarget = { kind: "legacy", baseUrl: LEGACY_BASE_URL, mode: "chat_completions" } as const;

// Kind is significant even if the operator configures the same URL and mode.
export function targetId(target: ProviderTarget) {
  return JSON.stringify([target.kind, target.baseUrl, target.mode]);
}

export function readProvider(env: NodeJS.ProcessEnv = process.env):
  | { status: "legacy"; target: typeof legacyTarget }
  | { status: "custom"; target: ProviderTarget; apiKey: string }
  | { status: "invalid" } {
  const base = env.OPENAI_BASE_URL?.trim();
  const apiKey = env.OPENAI_API_KEY?.trim();
  const mode = env.OPENAI_API_MODE?.trim() || "chat_completions";
  if (!base && !apiKey && !env.OPENAI_API_MODE?.trim()) return { status: "legacy", target: legacyTarget };
  if (!base || !apiKey || (mode !== "chat_completions" && mode !== "responses")) return { status: "invalid" };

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
    return { status: "custom", target: { kind: "custom", baseUrl: url.origin + path, mode }, apiKey };
  } catch {
    return { status: "invalid" };
  }
}
