import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContext, unauthorized, success, badRequest, notFound } from "@/lib/api-utils";
import { listNotes, createNote } from "@/services/notes";

/** GET /api/v1/notes — All notes in workspace */
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const { searchParams } = new URL(req.url);
  const limit = Math.min(Number(searchParams.get("limit") || 50), 200);
  const offset = Number(searchParams.get("offset") || 0);

  if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(offset) || offset < 0) return badRequest("Invalid pagination");
  const result = await listNotes(ctx, { limit, offset });

  return success({
    notes: result.notes,
    pagination: { limit, offset, total: result.total },
  });
}

/** POST /api/v1/notes — Create a new note */
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const body = z.object({ recordId: z.string().min(1), title: z.string().optional(), content: z.unknown() })
    .safeParse(await req.json().catch(() => null));
  if (!body.success) return badRequest("Provide a valid recordId and note");
  const { recordId, title, content } = body.data;
  const note = await createNote(ctx, recordId, title || "Untitled", content);
  return note ? success(note, 201) : notFound("Record not found");
}
