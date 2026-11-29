"use client";

import { useState, useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";
import { ConversationList } from "@/components/chat/conversation-list";
import { MessageList } from "@/components/chat/message-list";
import { ChatInput } from "@/components/chat/chat-input";
import type { PendingToolCall } from "@/services/chat-decisions";

interface Conversation {
  id: string;
  title: string;
  updatedAt: string;
}

interface Message {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string | null;
  toolCalls?: unknown;
  toolCallId?: string;
  toolName?: string;
  metadata?: {
    pendingToolCalls?: Array<{
      id: string;
      name: string;
      arguments: string;
      status: string;
    }>;
  } | null;
  createdAt: string;
}

type ChatError = UiErrorKey<"list" | "history" | "create" | "delete" | "response" | "decision" | "connection">;

export default function ChatPage() {
  const t = useTranslations("chat.errors");
  const [error, setError] = useState<ChatError | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState("");
  const [pendingToolCall, setPendingToolCall] = useState<PendingToolCall | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [runningActions, setRunningActions] = useState<string[]>([]);
  const submittingDecision = useRef(false);
  const activeConvRef = useRef<string | null>(null);
  const historyRequest = useRef(0);

  function selectConversation(id: string | null, loadHistory = true) {
    if (activeConvRef.current === id) return;
    activeConvRef.current = id;
    historyRequest.current++;
    setActiveConvId(id);
    setError(null);
    setMessages([]);
    setPendingToolCall(null);
    if (id && loadHistory) void loadMessages(id, true);
  }

  // Load conversations
  useEffect(() => {
    void fetchConversations();
  }, []);

  async function fetchConversations(reportError = true) {
    try {
      const res = await requireOk(await fetch("/api/v1/chat/conversations"));
      const data = await res.json();
      setConversations(data.data || []);
    } catch (error) {
      if (reportError) setError(uiErrorKey(error, "list"));
    }
  }

  async function loadMessages(convId: string, reportError = false) {
    if (activeConvRef.current !== convId) return;
    const request = ++historyRequest.current;
    try {
      const res = await requireOk(await fetch(`/api/v1/chat/conversations/${convId}`, { cache: "no-store" }));
      const { data }: { data: { messages: Message[]; pendingToolCalls: PendingToolCall[] } } = await res.json();
      if (activeConvRef.current !== convId || historyRequest.current !== request) return;
      setMessages(data.messages);
      // Present one durable decision at a time; a reload after deciding picks up the next one.
      setPendingToolCall(data.pendingToolCalls[0] ?? null);
    } catch (error) {
      // Keep the current view on a transient reload failure.
      if (reportError && activeConvRef.current === convId && historyRequest.current === request) {
        setError(uiErrorKey(error, "history"));
      }
    }
  }

  async function createConversation(): Promise<string | null> {
    setError(null);
    try {
      const res = await requireOk(await fetch("/api/v1/chat/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }));
      const { data: conv }: { data: Conversation } = await res.json();
      setConversations((prev) => [conv, ...prev]);
      selectConversation(conv.id, false);
      return conv.id;
    } catch (error) {
      setError(uiErrorKey(error, "create"));
      return null;
    }
  }

  async function handleDeleteConversation(id: string) {
    setError(null);
    try {
      await requireOk(await fetch(`/api/v1/chat/conversations/${id}`, { method: "DELETE" }));
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConvRef.current === id) selectConversation(null);
    } catch (error) {
      setError(uiErrorKey(error, "delete"));
    }
  }

  // Shared helper to parse SSE stream events
  function processSSELine(
    line: string,
    accumulatedRef: { current: string },
    streamError: "response" | "decision",
  ) {
    if (!line.startsWith("data: ")) return;
    const data = line.slice(6).trim();
    if (data === "[DONE]") return;

    try {
      const parsed = JSON.parse(data);

      switch (parsed.type) {
        case "token":
          accumulatedRef.current += parsed.content;
          setStreamingContent(accumulatedRef.current);
          break;

        case "tool_executing":
          if (typeof parsed.name === "string") setRunningActions((prev) => [...prev, parsed.name]);
          break;

        // Pending cards are loaded from history after the stream, not from SSE.
        case "tool_call_pending":
        case "done":
          break;

        case "error":
          setError(streamError);
          break;
      }
    } catch {
      // Skip malformed lines
    }
  }

  // Shared helper to consume an SSE ReadableStream
  async function consumeSSEStream(reader: ReadableStreamDefaultReader<Uint8Array>, streamError: "response" | "decision") {
    const decoder = new TextDecoder();
    let buffer = "";
    const accumulatedRef = { current: "" };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        processSSELine(line, accumulatedRef, streamError);
      }
    }
  }

  // Finish streaming: load persisted messages THEN clear streaming state (no flicker)
  async function finishStreaming() {
    // First load persisted messages so they're ready before we remove the streaming bubble
    const currentConvId = activeConvRef.current;
    if (currentConvId) await loadMessages(currentConvId);
    // Now clear streaming state — the persisted messages are already rendered
    setStreaming(false);
    setStreamingContent("");
    setRunningActions([]);
    await fetchConversations(false);
  }

  async function handleSend() {
    if (!input.trim() || streaming || pendingToolCall || confirmLoading) return;
    setError(null);
    setStreaming(true);
    setStreamingContent("");
    setRunningActions([]);

    // Auto-create conversation if none active.
    const convId = activeConvId ?? await createConversation();
    if (!convId) {
      setStreaming(false);
      return;
    }

    historyRequest.current++;
    const userMessage = input.trim();
    setInput("");
    setPendingToolCall(null);

    // Optimistically add user message
    const tempMsg: Message = {
      id: "temp-" + Date.now(),
      role: "user",
      content: userMessage,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempMsg]);

    try {
      const res = await requireOk(await fetch("/api/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: convId, message: userMessage }),
      }));
      if (res.body) await consumeSSEStream(res.body.getReader(), "response");
      else setError("response");
    } catch (error) {
      setError(uiErrorKey(error, error instanceof TypeError ? "connection" : "response"));
    } finally {
      // Load persisted data first, then clear streaming (prevents flicker).
      await finishStreaming();
    }
  }

  async function confirmTool(approved: boolean) {
    if (!pendingToolCall || !activeConvId || streaming || submittingDecision.current) return;
    submittingDecision.current = true;
    setConfirmLoading(true);
    setError(null);
    setStreamingContent("");
    setRunningActions([]);

    try {
      const res = await requireOk(await fetch("/api/v1/chat/tool-confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: activeConvId,
          messageId: pendingToolCall.messageId,
          toolCallId: pendingToolCall.toolCallId,
          approved,
        }),
      }));

      if (activeConvRef.current === activeConvId) setPendingToolCall(null);

      // Replays and decisions without continuation are JSON; reload the saved messages.
      if (res.body && res.headers.get("content-type")?.startsWith("text/event-stream")) {
        setStreaming(true);
        await consumeSSEStream(res.body.getReader(), "decision");
      }
    } catch (error) {
      // The decision may have committed even if the connection failed.
      setError(uiErrorKey(error, "decision"));
    } finally {
      try {
        await finishStreaming();
      } finally {
        submittingDecision.current = false;
        setConfirmLoading(false);
      }
    }
  }

  const handleApprove = () => confirmTool(true);
  const handleReject = () => confirmTool(false);

  // Filter out system messages; also deduplicate temp messages once real ones load
  const visibleMessages = messages.filter((m) => {
    if (m.role === "system") return false;
    if (m.id.startsWith("temp-") && messages.some(
      (r) => !r.id.startsWith("temp-") && r.role === "user" && r.content === m.content
    )) return false;
    return true;
  });

  return (
    <div className="flex h-full">
      {/* Conversation sidebar */}
      <div className="w-2/5 max-w-32 shrink-0 border-r border-border bg-muted/30 sm:w-60 sm:max-w-none">
        <ConversationList
          conversations={conversations}
          activeId={activeConvId}
          onSelect={selectConversation}
          onNew={createConversation}
          onDelete={handleDeleteConversation}
        />
      </div>

      {/* Chat area */}
      <div className="flex-1 flex flex-col min-w-0">
        <MessageList
          messages={visibleMessages}
          streamingContent={streamingContent}
          runningActions={runningActions}
          isStreaming={streaming}
          pendingToolCall={pendingToolCall}
          confirmLoading={confirmLoading || streaming}
          onApprove={handleApprove}
          onReject={handleReject}
        />
        {error && <p role="alert" className="px-4 py-2 text-sm text-destructive">{t(error)}</p>}
        <ChatInput
          value={input}
          onChange={setInput}
          onSend={handleSend}
          disabled={streaming || confirmLoading || !!pendingToolCall}
          streaming={streaming}
        />
      </div>
    </div>
  );
}
