import { NextRequest } from "next/server";
import { getAuthContext, unauthorized, forbidden, success, badRequest } from "@/lib/api-utils";
import { getAIConfig } from "@/services/ai-settings";

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();
  if (ctx.authMethod !== "cookie" || ctx.workspaceRole !== "admin") return forbidden();
  const config = await getAIConfig(ctx.workspaceId);
  if (!config) return badRequest("Enable AI and provision a server-side OpenRouter key first");

  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: config.model, messages: [{ role: "user", content: "Say hello in one word." }], max_tokens: 10 }),
    });
    await res.body?.cancel();
    return success(res.ok ? { success: true } : { success: false, error: `OpenRouter returned HTTP ${res.status}` });
  } catch {
    return success({ success: false, error: "Connection failed" });
  }
}
