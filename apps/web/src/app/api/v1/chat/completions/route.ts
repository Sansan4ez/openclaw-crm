import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContext, unauthorized, notFound, badRequest } from "@/lib/api-utils";
import { saveMessage, getConversation, conversationScope, generateTitle, getConversationMessages } from "@/services/ai-chat";
import { AI_NOT_CONFIGURED, getAIConfig } from "@/services/ai-settings";
import { chatStream } from "@/services/chat-stream";
import { db } from "@/db";
import { conversations } from "@/db/schema";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const body = z.object({ conversationId: z.string().min(1), message: z.string().trim().min(1) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return badRequest("conversationId and message are required");
  const { conversationId, message } = body.data;
  if (!await getConversation(ctx, conversationId)) return notFound("Conversation not found");

  const config = await getAIConfig(ctx.workspaceId);
  if (!config) return badRequest(AI_NOT_CONFIGURED);

  await saveMessage(conversationId, "user", { content: message });
  const scope = conversationScope(ctx, conversationId);
  await db.update(conversations).set({ updatedAt: new Date() }).where(scope);

  const history = await getConversationMessages(ctx, conversationId);
  if (history.filter((m) => m.role === "user").length === 1) {
    void generateTitle(ctx.workspaceId, config, message).then((title) => {
      if (title) return db.update(conversations).set({ title }).where(scope).execute();
    }).catch(() => {});
  }
  return chatStream(config, conversationId, ctx);
}
