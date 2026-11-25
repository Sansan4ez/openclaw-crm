import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContext, unauthorized, badRequest, success, forbidden } from "@/lib/api-utils";
import { apiScopes } from "@/lib/api-policy";
import { createApiKey, listApiKeys } from "@/services/api-keys";

const input = z.object({
  name: z.string().trim().min(1).max(255),
  scopes: z.array(z.enum(apiScopes)).min(1).max(apiScopes.length).refine((scopes) => new Set(scopes).size === scopes.length),
  expiresAt: z.string().datetime({ offset: true }).optional(),
}).strict();

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();
  if (ctx.authMethod !== "cookie" || ctx.workspaceRole !== "admin") return forbidden();
  return success({ api_keys: await listApiKeys(ctx.workspaceId) });
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();
  if (ctx.authMethod !== "cookie" || ctx.workspaceRole !== "admin") return forbidden();
  const body = input.safeParse(await req.json().catch(() => null));
  if (!body.success) return badRequest("Provide a name and explicit, valid scopes");
  const expiresAt = body.data.expiresAt ? new Date(body.data.expiresAt) : undefined;
  if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now())) {
    return badRequest("expiresAt must be in the future");
  }
  const result = await createApiKey(ctx.workspaceId, ctx.userId, { ...body.data, expiresAt });
  return result ? success(result, 201) : forbidden();
}
