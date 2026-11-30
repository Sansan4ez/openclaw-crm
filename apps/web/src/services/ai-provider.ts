import { z } from "zod";
import { targetId, type AIConfig } from "./ai-provider-config";

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
type ToolDefinition = { type: "function"; function: { name: string; description: string; parameters: object } };

const functionCallItem = z.object({
  type: z.literal("function_call"), id: z.string().optional(), call_id: z.string().min(1),
  name: z.string().min(1), arguments: z.string(),
});
const responseOutput = z.array(z.discriminatedUnion("type", [
  functionCallItem,
  z.object({ type: z.literal("message"), id: z.string().optional(), role: z.literal("assistant"), content: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("output_text"), text: z.string() }),
    z.object({ type: z.literal("refusal"), refusal: z.string() }),
  ])) }),
  z.object({ type: z.literal("reasoning"), id: z.string(), encrypted_content: z.string().nullish(),
    summary: z.array(z.object({ type: z.literal("summary_text"), text: z.string() })) }),
]));
const replaySchema = z.object({ target: z.string(), model: z.string(), output: responseOutput });
export type ResponseReplay = z.infer<typeof replaySchema>;

export interface ProviderMessage {
  role: "user" | "assistant" | "system" | "tool";
  content?: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
  responsesReplay?: unknown;
}

type RequestOptions = { stream?: boolean; tools?: ToolDefinition[]; tokenLimit?: number };

function responsesInput(config: AIConfig, messages: ProviderMessage[]) {
  return messages.flatMap<unknown>((message) => {
    if (message.role === "tool") {
      return [{ type: "function_call_output", call_id: message.tool_call_id, output: message.content ?? "" }];
    }
    if (message.role === "assistant") {
      const replay = replaySchema.safeParse(message.responsesReplay);
      if (replay.success && replay.data.target === targetId(config)) {
        // Replay content, not references to stored items. Reasoning items keep
        // their required ID and are only replayed for the original model.
        return replay.data.output.flatMap<unknown>((item) => {
          if (item.type === "reasoning") return item.encrypted_content && replay.data.model === config.model ? [item] : [];
          if (item.type === "message") {
            if (!item.id) return [{ role: "assistant", content: item.content.map((part) =>
              part.type === "output_text" ? part.text : part.refusal).join("") }];
            return [{ ...item, status: "completed",
              content: item.content.map((part) => part.type === "output_text" ? { ...part, annotations: [] } : part) }];
          }
          const { id: _id, ...call } = item;
          return [call];
        });
      }
      return [
        ...(message.content ? [{ role: "assistant", content: message.content }] : []),
        ...(message.tool_calls ?? []).map((call) => ({ type: "function_call", call_id: call.id,
          name: call.function.name, arguments: call.function.arguments })),
      ];
    }
    return [{ role: message.role, content: message.content ?? "" }];
  });
}

function request(config: AIConfig, messages: ProviderMessage[], { stream, tools, tokenLimit }: RequestOptions) {
  const responses = config.mode === "responses";
  const body = responses ? {
    model: config.model, input: responsesInput(config, messages), store: false,
    ...(tokenLimit !== undefined && { max_output_tokens: tokenLimit }),
    ...(tools && { tools: tools.map(({ type, function: fn }) => ({ type, ...fn, strict: false })), parallel_tool_calls: false }),
    ...(stream && { include: ["reasoning.encrypted_content"] }),
    stream,
  } : {
    model: config.model,
    messages: messages.map(({ responsesReplay: _replay, ...message }) => message),
    ...(tokenLimit !== undefined && (config.kind === "legacy" ? { max_tokens: tokenLimit } : { max_completion_tokens: tokenLimit })),
    ...(tools && { tools, parallel_tool_calls: false }),
    stream,
  };
  return fetch(`${config.baseUrl}/${responses ? "responses" : "chat/completions"}`, {
    method: "POST", redirect: "error", cache: "no-store",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
      ...(config.kind === "legacy" && { "HTTP-Referer": process.env.BETTER_AUTH_URL || "http://localhost:3001" }),
    },
    body: JSON.stringify(body),
  });
}

async function requireSuccess(res: Response) {
  if (res.ok) return;
  await res.body?.cancel();
  throw new ProviderHttpError(res.status);
}

export class ProviderHttpError extends Error {
  constructor(public readonly status: number) {
    super(`AI provider returned HTTP ${status}`);
  }
}

const textParts = z.object({ output: z.array(z.object({ type: z.string(), content: z.array(z.object({
  type: z.string(), text: z.string().optional(),
})).optional() })) });

export async function requestProviderText(config: AIConfig, prompt: string, tokenLimit: number) {
  const res = await request(config, [{ role: "user", content: prompt }], { tokenLimit });
  await requireSuccess(res);
  const data: unknown = await res.json();
  if (config.mode === "responses") {
    return textParts.parse(data).output.filter((item) => item.type === "message")
      .flatMap((item) => item.content ?? []).filter((part) => part.type === "output_text")
      .map((part) => part.text ?? "").join("").trim();
  }
  return z.object({ choices: z.array(z.object({ message: z.object({ content: z.string().nullish() }) })) })
    .parse(data).choices[0]?.message.content?.trim() ?? "";
}

async function* sseData(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() + "\n\n" : decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        if (!line && data.length) {
          yield data.join("\n");
          data = [];
        }
      }
      if (done) return;
    }
  } finally {
    try { await reader.cancel(); } finally { reader.releaseLock(); }
  }
}

const chunk = z.object({ error: z.unknown().optional(), choices: z.array(z.object({
  finish_reason: z.string().nullish(), delta: z.object({ content: z.string().nullish(),
    tool_calls: z.array(z.object({ index: z.number().int().nonnegative().default(0), id: z.string().nullish(),
      function: z.object({ name: z.string().nullish(), arguments: z.string().nullish() }).nullish(),
    })).nullish(),
  }).nullish(),
})).optional() });

export async function streamProviderTurn(config: AIConfig, messages: ProviderMessage[], tools: ToolDefinition[], onToken: (token: string) => void) {
  const res = await request(config, messages, { stream: true, tools });
  await requireSuccess(res);
  if (!res.body) throw new Error("Missing AI provider stream");
  const events = sseData(res.body);
  let content = "";
  const token = (text: string) => { if (text) { content += text; onToken(text); } };
  if (config.mode === "responses") {
    for await (const data of events) {
      if (data === "[DONE]") break;
      const event = z.object({ type: z.string(), delta: z.string().optional(), response: z.unknown() }).parse(JSON.parse(data));
      if (event.type === "response.output_text.delta" || event.type === "response.refusal.delta") token(event.delta ?? "");
      if (event.type === "error" || event.type === "response.failed" || event.type === "response.incomplete") break;
      if (event.type !== "response.completed") continue;
      const { output } = z.object({ output: responseOutput }).parse(event.response);
      const calls = output.filter((item) => item.type === "function_call");
      if (calls.length > 1) throw new Error("Unexpected parallel AI tool calls");
      const call = calls[0];
      const finalText = output.flatMap((item) => item.type === "message" ? item.content.map((part) =>
        part.type === "output_text" ? part.text : part.refusal) : []).join("");
      if (!content) token(finalText);
      const replay: ResponseReplay = { target: targetId(config), model: config.model,
        output: output.filter((item) => item.type !== "reasoning" || Boolean(item.encrypted_content)) };
      return { content: finalText || content, call: call && { id: call.call_id, type: "function" as const,
        function: { name: call.name, arguments: call.arguments } }, replay };
    }
    throw new Error("Incomplete Responses stream");
  }

  const calls = new Map<number, ToolCall>();
  let finished = false;
  let finishReason: string | undefined;
  for await (const data of events) {
    if (data === "[DONE]") { finished = true; break; }
    const parsed = chunk.parse(JSON.parse(data));
    if (parsed.error) throw new Error("AI provider stream failed");
    const choice = parsed.choices?.[0];
    if (choice?.finish_reason) { finishReason = choice.finish_reason; finished = true; }
    token(choice?.delta?.content ?? "");
    for (const delta of choice?.delta?.tool_calls ?? []) {
      const call = calls.get(delta.index) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
      if (delta.id) call.id = delta.id;
      if (delta.function?.name) call.function.name = delta.function.name;
      call.function.arguments += delta.function?.arguments ?? "";
      calls.set(delta.index, call);
    }
  }
  if (!finished) throw new Error("Incomplete Chat Completions stream");
  const call = [...calls.entries()].sort(([a], [b]) => a - b)[0]?.[1];
  if (call && (!call.id || !call.function.name || (finishReason && finishReason !== "tool_calls" && finishReason !== "stop"))) {
    throw new Error("Incomplete AI tool call");
  }
  return { content, call, replay: undefined };
}
