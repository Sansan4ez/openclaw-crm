import { NextRequest } from "next/server";
import { getAuthContext, unauthorized, notFound, badRequest, success, requireAdmin } from "@/lib/api-utils";
import { updateMemberRole, removeMember } from "@/services/workspace";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ memberId: string }> }
) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const denied = requireAdmin(ctx);
  if (denied) return denied;

  const { memberId } = await params;
  const body = await req.json().catch(() => null);
  const role = body?.role;

  if (role !== "admin" && role !== "member") {
    return badRequest("role must be 'admin' or 'member'");
  }

  const updated = await updateMemberRole(ctx.workspaceId, memberId, role);
  if (!updated) return notFound("Member not found");
  if (updated === "last-admin") return badRequest("Cannot demote the last admin");
  return success(updated);
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ memberId: string }> }
) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const { memberId } = await params;
  const removed = await removeMember(ctx.workspaceId, memberId);
  if (!removed) return notFound("Member not found");
  if (removed === "last-admin") return badRequest("Cannot remove the last admin");
  return success(removed);
}
