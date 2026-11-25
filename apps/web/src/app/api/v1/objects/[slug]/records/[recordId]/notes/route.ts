import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContext, unauthorized, notFound, success, badRequest } from "@/lib/api-utils";
import { getNotesForRecord, createNote } from "@/services/notes";

type Params = { params: Promise<{ slug: string; recordId: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();
  const { slug, recordId } = await params;
  const notes = await getNotesForRecord(ctx, recordId, slug);
  return notes ? success(notes) : notFound("Record not found");
}

export async function POST(req: NextRequest, { params }: Params) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();
  const { slug, recordId } = await params;
  const body = z.object({ title: z.string().optional(), content: z.unknown() }).safeParse(await req.json().catch(() => null));
  if (!body.success) return badRequest("Invalid note data");
  const note = await createNote(ctx, recordId, body.data.title ?? "", body.data.content, slug);
  return note ? success(note, 201) : notFound("Record not found");
}
