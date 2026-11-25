import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAuthContext, unauthorized, badRequest, forbidden, notFound, success, type AuthContext } from "@/lib/api-utils";
import { decideTool } from "@/services/chat-decisions";
import {
  getAIConfig,
  buildSystemPrompt,
  buildConversationMessages,
  saveMessage,
  getToolHandler,
  callOpenRouter,
} from "@/services/ai-chat";
import { db } from "@/db";
import { toolDecisions } from "@/db/schema";

export const maxDuration = 60;

const inputSchema = z.object({ conversationId: z.string().min(1), messageId: z.string().min(1), toolCallId: z.string().min(1), approved: z.boolean() }).strict();

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const input = inputSchema.safeParse(await req.json().catch(() => null));
  if (!input.success) return badRequest("Invalid tool decision");
  const { conversationId } = input.data;
  const config = await getAIConfig(ctx.workspaceId);
  const decision = await decideTool(ctx, input.data, Boolean(config));
  if (decision.status === "unauthorized") return unauthorized();
  if (decision.status === "forbidden") return forbidden();
  if (decision.status === "missing") return notFound("Tool call not found");
  if (decision.status === "conflict") return NextResponse.json({ error: { code: "CONFLICT", message: "Tool call already decided" } }, { status: 409 });
  if (decision.status === "replay") return success({ result: decision.result, replayed: true });
  if (decision.status === "disabled") return badRequest("AI is disabled for this workspace");
  if (!config) return success({ result: decision.result });
  const toolCtx = decision.context;

  // Continue streaming only after the decision and CRM mutation have committed.
  const systemPrompt = await buildSystemPrompt(ctx.workspaceId);
  const historyMessages = await buildConversationMessages(ctx, conversationId);
  const openRouterMessages = [
    { role: "system" as const, content: systemPrompt },
    ...historyMessages,
  ];

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        await streamContinuation(config, openRouterMessages, conversationId, toolCtx, controller, encoder);
      } catch (e) {
        const errorMsg = "Stream error";
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "error", error: errorMsg })}\n\n`));
      } finally {
        controller.enqueue(encoder.encode(`data: [DONE]\n\n`));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

async function streamContinuation(
  config: { apiKey: string; model: string },
  openRouterMessages: Array<{ role: string; content?: string | null; tool_calls?: unknown[]; tool_call_id?: string; name?: string }>,
  conversationId: string,
  toolCtx: AuthContext,
  controller: ReadableStreamDefaultController,
  encoder: TextEncoder,
  depth = 0
) {
  if (depth > 10) {
    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "error", error: "Too many tool call rounds" })}\n\n`));
    return;
  }

  const res = await callOpenRouter(config, openRouterMessages as Parameters<typeof callOpenRouter>[1], toolCtx);
  if (!res.ok) {
    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "error", error: `OpenRouter error: ${res.status}` })}\n\n`));
    return;
  }

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullContent = "";
  let toolCalls: Array<{ id: string; type: string; function: { name: string; arguments: string } }> = [];
  let currentToolCallIndex = -1;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const data = line.slice(6).trim();
      if (data === "[DONE]") continue;

      try {
        const parsed = JSON.parse(data);
        const delta = parsed.choices?.[0]?.delta;
        if (!delta) continue;

        if (delta.content) {
          fullContent += delta.content;
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ type: "token", content: delta.content })}\n\n`)
          );
        }

        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            if (idx > currentToolCallIndex) {
              currentToolCallIndex = idx;
              toolCalls.push({
                id: tc.id || "",
                type: "function",
                function: { name: tc.function?.name || "", arguments: "" },
              });
            }
            const current = toolCalls[toolCalls.length - 1];
            if (tc.id) current.id = tc.id;
            if (tc.function?.name) current.function.name = tc.function.name;
            if (tc.function?.arguments) current.function.arguments += tc.function.arguments;
          }
        }
      } catch {}
    }
  }

  if (toolCalls.length > 0) {
    toolCalls = toolCalls.slice(0, 1);
    const assistantMsg = await saveMessage(conversationId, "assistant", {
      content: fullContent || null,
      toolCalls: toolCalls,
    });

    for (const tc of toolCalls) {
      const handler = getToolHandler(tc.function.name, toolCtx);
      if (!handler) {
        const content = JSON.stringify({ error: "Tool unavailable" });
        await saveMessage(conversationId, "tool", { content, toolCallId: tc.id, toolName: tc.function.name });
        openRouterMessages.push({ role: "assistant", content: fullContent || null, tool_calls: toolCalls });
        openRouterMessages.push({ role: "tool", content, tool_call_id: tc.id, name: tc.function.name });
        continue;
      }

      if (handler.requiresConfirmation) {
        const parsedArgs = z.record(z.string(), z.unknown()).parse(JSON.parse(tc.function.arguments));
        await db.insert(toolDecisions).values({ messageId: assistantMsg.id, toolCallId: tc.id, name: tc.function.name, args: parsedArgs });

        controller.enqueue(encoder.encode(
          `data: ${JSON.stringify({
            type: "tool_call_pending",
            messageId: assistantMsg.id,
            toolCallId: tc.id,
            name: tc.function.name,
            arguments: parsedArgs,
          })}\n\n`
        ));
        return;
      }

      let parsedArgs: Record<string, unknown> = {};
      try { parsedArgs = JSON.parse(tc.function.arguments); } catch {}

      controller.enqueue(encoder.encode(
        `data: ${JSON.stringify({ type: "tool_executing", name: tc.function.name, arguments: parsedArgs })}\n\n`
      ));

      try {
        const result = await handler.execute(parsedArgs, toolCtx);
        const resultStr = JSON.stringify(result);
        await saveMessage(conversationId, "tool", { content: resultStr, toolCallId: tc.id, toolName: tc.function.name });
        openRouterMessages.push({ role: "assistant", content: fullContent || null, tool_calls: toolCalls as unknown[] });
        openRouterMessages.push({ role: "tool", content: resultStr, tool_call_id: tc.id, name: tc.function.name });
      } catch (e) {
        const errStr = JSON.stringify({ error: "Tool failed" });
        await saveMessage(conversationId, "tool", { content: errStr, toolCallId: tc.id, toolName: tc.function.name });
        openRouterMessages.push({ role: "assistant", content: fullContent || null, tool_calls: toolCalls as unknown[] });
        openRouterMessages.push({ role: "tool", content: errStr, tool_call_id: tc.id, name: tc.function.name });
      }
    }

    const hasPending = toolCalls.some((tc) => getToolHandler(tc.function.name, toolCtx)?.requiresConfirmation);
    if (!hasPending) {
      await streamContinuation(config, openRouterMessages, conversationId, toolCtx, controller, encoder, depth + 1);
    }
  } else if (fullContent) {
    const msg = await saveMessage(conversationId, "assistant", { content: fullContent });
    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "done", messageId: msg.id })}\n\n`));
  }
}
