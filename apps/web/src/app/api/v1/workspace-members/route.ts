import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContext, unauthorized, success, badRequest, requireAdmin } from "@/lib/api-utils";
import { listMembers, addMemberByEmail } from "@/services/workspace";

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const members = await listMembers(ctx.workspaceId);
  return success(members);
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const body = z.object({ email: z.string().trim().email(), role: z.enum(["admin", "member"]).optional() })
    .safeParse(await req.json().catch(() => null));
  if (!body.success) return badRequest("Provide a valid email and role");
  const { email, role } = body.data;

  try {
    const member = await addMemberByEmail(
      ctx.workspaceId,
      email,
      role ?? "member"
    );
    return success(member, 201);
  } catch {
    return badRequest("Could not add this member");
  }
}
