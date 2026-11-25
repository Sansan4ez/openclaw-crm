import { NextRequest } from "next/server";
import { getAuthContext, unauthorized, notFound, success } from "@/lib/api-utils";
import { getAvailableRecords } from "@/services/lists";

/** GET /api/v1/lists/[listId]/available-records — Records not yet in this list */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ listId: string }> }
) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const { listId } = await params;
  const { searchParams } = new URL(req.url);
  const search = searchParams.get("search") || undefined;

  const records = await getAvailableRecords(ctx, listId, search);
  return records ? success(records) : notFound("List not found");
}
