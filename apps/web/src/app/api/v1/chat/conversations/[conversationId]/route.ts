import { NextRequest } from "next/server";
import { getAuthContext, unauthorized, notFound, success } from "@/lib/api-utils";
import {
  getConversation,
  updateConversation,
  deleteConversation,
  getConversationMessages,
} from "@/services/ai-chat";
import { getPendingToolCalls } from "@/services/chat-decisions";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const { conversationId } = await params;
  const conv = await getConversation(ctx, conversationId);
  if (!conv) return notFound("Conversation not found");

  const msgs = (await getConversationMessages(ctx, conversationId)).map((message) => {
    const { responsesReplay: _replay, consentId: _consent, ...metadata } = (message.metadata ?? {}) as Record<string, unknown>;
    return { ...message, metadata: Object.keys(metadata).length ? metadata : null };
  });
  const pendingToolCalls = await getPendingToolCalls(ctx, conversationId);

  return success({ ...conv, messages: msgs, pendingToolCalls });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const { conversationId } = await params;
  const body = await req.json();
  const { title, model } = body as { title?: string; model?: string };

  const updated = await updateConversation(ctx, conversationId, { title, model });
  if (!updated) return notFound("Conversation not found");

  return success(updated);
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const { conversationId } = await params;
  const deleted = await deleteConversation(ctx, conversationId);
  if (!deleted) return notFound("Conversation not found");

  return success({ deleted: true });
}
