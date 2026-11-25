import { NextRequest } from "next/server";
import { getAuthContext, unauthorized, badRequest, notFound, success } from "@/lib/api-utils";
import { z } from "zod";
import { listListEntries, addListEntry } from "@/services/lists";

/** GET /api/v1/lists/[listId]/entries — List entries */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ listId: string }> }
) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const { listId } = await params;
  const { searchParams } = new URL(req.url);
  const limit = Math.min(Number(searchParams.get("limit") || 50), 200);
  const offset = Number(searchParams.get("offset") || 0);

  if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(offset) || offset < 0) return badRequest("Invalid pagination");
  const result = await listListEntries(ctx, listId, { limit, offset });
  if (!result) return notFound("List not found");

  return success({
    entries: result.entries,
    pagination: { limit, offset, total: result.total },
  });
}

/** POST /api/v1/lists/[listId]/entries — Add a record to the list */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ listId: string }> }
) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const { listId } = await params;
  const body = z.object({ recordId: z.string().min(1), values: z.record(z.string(), z.unknown()).optional() }).safeParse(await req.json().catch(() => null));
  if (!body.success) return badRequest("Invalid entry data");
  const entry = await addListEntry(ctx, listId, body.data.recordId, body.data.values);
  return entry ? success(entry, 201) : notFound("List or record not found");
}
