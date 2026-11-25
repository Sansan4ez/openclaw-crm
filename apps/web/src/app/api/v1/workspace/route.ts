import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContext, unauthorized, success, badRequest, notFound, requireAdmin } from "@/lib/api-utils";
import { getWorkspace, updateWorkspace } from "@/services/workspace";

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const workspace = await getWorkspace(ctx.workspaceId);
  return workspace ? success(workspace) : notFound("Workspace");
}

export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const denied = requireAdmin(ctx);
  if (denied) return denied;

  const body = z.object({ name: z.string().trim().min(1).max(255) }).strict()
    .safeParse(await req.json().catch(() => null));
  if (!body.success) return badRequest("Provide a valid workspace name only");
  const updated = await updateWorkspace(ctx.workspaceId, body.data.name);
  return updated ? success(updated) : notFound("Workspace");
}
