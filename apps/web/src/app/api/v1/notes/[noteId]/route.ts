import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContext, unauthorized, notFound, badRequest, success } from "@/lib/api-utils";
import { getNote, updateNote, deleteNote } from "@/services/notes";

type Params = { params: Promise<{ noteId: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();
  const note = await getNote(ctx, (await params).noteId);
  return note ? success(note) : notFound("Note not found");
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();
  const payload = z.object({ title: z.string().optional(), content: z.unknown().optional() }).strict()
    .safeParse(await req.json().catch(() => null));
  if (!payload.success || Object.keys(payload.data).length === 0) return badRequest("Provide note title or content");
  const note = await updateNote(ctx, (await params).noteId, payload.data);
  return note ? success(note) : notFound("Note not found");
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();
  const note = await deleteNote(ctx, (await params).noteId);
  return note ? success({ deleted: true }) : notFound("Note not found");
}
