import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAuthContext, unauthorized, badRequest, forbidden, notFound, success } from "@/lib/api-utils";
import { decideTool } from "@/services/chat-decisions";
import { AI_NOT_CONFIGURED } from "@/services/ai-settings";
import { chatStream } from "@/services/chat-stream";

export const maxDuration = 60;

const inputSchema = z.object({ conversationId: z.string().min(1), messageId: z.string().min(1), toolCallId: z.string().min(1), approved: z.boolean() }).strict();

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const input = inputSchema.safeParse(await req.json().catch(() => null));
  if (!input.success) return badRequest("Invalid tool decision");
  const decision = await decideTool(ctx, input.data);
  if (decision.status === "unauthorized") return unauthorized();
  if (decision.status === "forbidden") return forbidden();
  if (decision.status === "missing") return notFound("Tool call not found");
  if (decision.status === "conflict") return NextResponse.json({ error: { code: "CONFLICT", message: "Tool call already decided" } }, { status: 409 });
  if (decision.status === "replay") return success({ result: decision.result, replayed: true });
  if (decision.status === "disabled") return badRequest(AI_NOT_CONFIGURED);
  if (decision.status === "provider-changed") return badRequest("The AI provider changed. Reject this proposal and request a new one.");
  // A stale proposal can be rejected without contacting the provider.
  if (!decision.config) return success({ result: decision.result });
  return chatStream(decision.config, input.data.conversationId, decision.context);
}
