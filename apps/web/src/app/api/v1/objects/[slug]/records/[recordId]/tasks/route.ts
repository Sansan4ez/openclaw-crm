import { NextRequest } from "next/server";
import { getAuthContext, unauthorized, notFound, success } from "@/lib/api-utils";
import { getTasksForRecord } from "@/services/tasks";

/** GET /api/v1/objects/[slug]/records/[recordId]/tasks */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string; recordId: string }> }
) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const { slug, recordId } = await params;
  const tasks = await getTasksForRecord(ctx, recordId, slug);
  return tasks ? success(tasks) : notFound("Record not found");
}
