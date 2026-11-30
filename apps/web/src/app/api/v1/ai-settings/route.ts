import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContext, unauthorized, forbidden, notFound, success, badRequest } from "@/lib/api-utils";
import { getAISettings, updateAISettings } from "@/services/ai-settings";

const input = z.object({
  enabled: z.boolean(),
  model: z.string().trim().min(1).max(160).regex(/^[^\s\p{Cc}]+$/u),
  providerId: z.string().optional(),
}).strict();

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();
  const settings = await getAISettings(ctx.workspaceId);
  return settings ? success(settings) : notFound("Workspace");
}

export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();
  if (ctx.authMethod !== "cookie" || ctx.workspaceRole !== "admin") return forbidden();

  const body = input.safeParse(await req.json().catch(() => null));
  if (!body.success) return badRequest("Provide a valid model and boolean enabled flag");
  const result = await updateAISettings(ctx.workspaceId, body.data);
  if (result.status === "not-found") return notFound("Workspace");
  if (result.status === "missing-key") return badRequest("Provision a server-side AI key first");
  if (result.status === "invalid-config") return badRequest("Invalid server AI provider configuration");
  if (result.status === "provider-changed") return badRequest("Reload AI settings and review the current provider");
  return success(result.data);
}
