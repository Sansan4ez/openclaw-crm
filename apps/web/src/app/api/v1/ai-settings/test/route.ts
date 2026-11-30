import { NextRequest } from "next/server";
import { getAuthContext, unauthorized, forbidden, success, badRequest } from "@/lib/api-utils";
import { AI_NOT_CONFIGURED, getAIConfig } from "@/services/ai-settings";
import { ProviderHttpError, requestProviderText } from "@/services/ai-provider";

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();
  if (ctx.authMethod !== "cookie" || ctx.workspaceRole !== "admin") return forbidden();
  const config = await getAIConfig(ctx.workspaceId);
  if (!config) return badRequest(AI_NOT_CONFIGURED);

  try {
    const text = await requestProviderText(config, "Say hello in one word.", 128);
    return success(text ? { success: true } : { success: false, error: "No text returned by AI provider" });
  } catch (error) {
    return success({ success: false, error: error instanceof ProviderHttpError ? error.message : "Connection failed" });
  }
}
