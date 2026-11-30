import { z } from "zod";
import type { AuthContext } from "@/lib/api-utils";
import { buildConversationMessages, buildSystemPrompt, getToolHandler, saveMessage, toolDefinitions } from "./ai-chat";
import { ProviderHttpError, streamProviderTurn, type ProviderMessage } from "./ai-provider";
import type { AIConfig } from "./ai-provider-config";
import { savePendingToolCall } from "./chat-decisions";
import { AI_NOT_CONFIGURED, getAIConfig } from "./ai-settings";

const toolArgs = z.record(z.string(), z.unknown());

export function chatStream(config: AIConfig, conversationId: string, ctx: AuthContext) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: object) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      try {
        const history: ProviderMessage[] = [
          { role: "system", content: await buildSystemPrompt(ctx.workspaceId) },
          ...await buildConversationMessages(ctx, conversationId),
        ];
        const tools = toolDefinitions.filter((tool) => getToolHandler(tool.function.name, ctx));
        for (let round = 0; round <= 10; round++) {
          const live = await getAIConfig(ctx.workspaceId);
          if (!live || live.consentId !== config.consentId) {
            send({ type: "error", error: AI_NOT_CONFIGURED });
            return;
          }
          const { content, call, replay } = await streamProviderTurn({ ...config, apiKey: live.apiKey }, history, tools,
            (content) => send({ type: "token", content }));
          const metadata = replay ? { responsesReplay: replay } : undefined;
          if (!call) {
            const message = content || replay?.output.length
              ? await saveMessage(conversationId, "assistant", { content: content || null, metadata }) : null;
            send({ type: "done", messageId: message?.id ?? null });
            return;
          }

          const handler = getToolHandler(call.function.name, ctx);
          if (handler?.requiresConfirmation) {
            const pending = await savePendingToolCall(conversationId, content || null, call, { ...metadata, consentId: config.consentId });
            send({ type: "tool_call_pending", ...pending });
            return;
          }

          await saveMessage(conversationId, "assistant", { content: content || null, toolCalls: [call], metadata });
          let result: unknown = { error: "Tool unavailable" };
          if (handler) {
            try {
              const args = toolArgs.parse(JSON.parse(call.function.arguments));
              send({ type: "tool_executing", name: call.function.name, arguments: args });
              result = await handler.execute(args, ctx);
            } catch {
              result = { error: "Tool execution failed" };
            }
          }
          const output = JSON.stringify(result ?? null);
          await saveMessage(conversationId, "tool", { content: output, toolCallId: call.id, toolName: call.function.name });
          history.push({ role: "assistant", content: content || null, tool_calls: [call], responsesReplay: replay },
            { role: "tool", content: output, tool_call_id: call.id, name: call.function.name });
        }
        send({ type: "error", error: "Too many tool call rounds" });
      } catch (error) {
        send({ type: "error", error: error instanceof ProviderHttpError ? error.message : "Stream error" });
      } finally {
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive",
  } });
}
