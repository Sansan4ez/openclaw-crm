import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContext, unauthorized, notFound, badRequest, success } from "@/lib/api-utils";
import { removeListEntry, updateEntryValues } from "@/services/lists";

/** PATCH /api/v1/lists/[listId]/entries/[entryId] — Update entry values */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ listId: string; entryId: string }> }
) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const { listId, entryId } = await params;
  const body = z.object({ values: z.record(z.string(), z.unknown()) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return badRequest("Invalid entry values");
  if (!await updateEntryValues(ctx, listId, entryId, body.data.values)) return notFound("Entry not found");

  return success({ updated: true });
}

/** DELETE /api/v1/lists/[listId]/entries/[entryId] — Remove entry from list */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ listId: string; entryId: string }> }
) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const { listId, entryId } = await params;
  const entry = await removeListEntry(ctx, listId, entryId);
  if (!entry) return notFound("Entry not found");

  return success({ deleted: true });
}
