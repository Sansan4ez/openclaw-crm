"use client";

import { useState, useEffect, useCallback, useRef } from "react";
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

export default function ChatPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState("");
  const [pendingToolCall, setPendingToolCall] = useState<PendingToolCall | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const activeConvRef = useRef<string | null>(null);
  const historyRequest = useRef(0);

  function selectConversation(id: string | null, loadHistory = true) {
    if (activeConvRef.current === id) return;
    activeConvRef.current = id;
    historyRequest.current++;
    setActiveConvId(id);
    setMessages([]);
    setPendingToolCall(null);
    if (id && loadHistory) void loadMessages(id);
  }

  // Load conversations
  useEffect(() => {
    fetchConversations();
  }, []);

  async function fetchConversations() {
    const res = await fetch("/api/v1/chat/conversations");
    if (res.ok) {
      const data = await res.json();
      setConversations(data.data || []);
    }
  }

  async function loadMessages(convId: string) {
    if (activeConvRef.current !== convId) return;
    const request = ++historyRequest.current;
    try {
      const res = await fetch(`/api/v1/chat/conversations/${convId}`, { cache: "no-store" });
      if (!res.ok) return;
      const { data }: { data: { messages: Message[]; pendingToolCalls: PendingToolCall[] } } = await res.json();
      if (activeConvRef.current !== convId || historyRequest.current !== request) return;
      setMessages(data.messages);
      // Present one durable decision at a time; a reload after deciding picks up the next one.
      setPendingToolCall(data.pendingToolCalls[0] ?? null);
    } catch {
      // Keep the current view on a transient reload failure.
    }
  }

  async function handleNewConversation() {
    const res = await fetch("/api/v1/chat/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (res.ok) {
      const data = await res.json();
      const conv = data.data;
      setConversations((prev) => [conv, ...prev]);
      selectConversation(conv.id, false);
    }
  }

  async function handleDeleteConversation(id: string) {
    await fetch(`/api/v1/chat/conversations/${id}`, { method: "DELETE" });
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeConvRef.current === id) selectConversation(null);
  }

  // Shared helper to parse SSE stream events
  function processSSELine(
    line: string,
    accumulatedRef: { current: string },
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
          accumulatedRef.current += `\n\u{1F527} Running **${parsed.name}**...\n`;
          setStreamingContent(accumulatedRef.current);
          break;

        // Pending cards are loaded from history after the stream, not from SSE.
        case "tool_call_pending":
        case "done":
          break;

        case "error":
          accumulatedRef.current += `\n\nError: ${parsed.error}`;
          setStreamingContent(accumulatedRef.current);
          break;
      }
    } catch {
      // Skip malformed lines
    }
  }

  // Shared helper to consume an SSE ReadableStream
  async function consumeSSEStream(reader: ReadableStreamDefaultReader<Uint8Array>) {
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
        processSSELine(line, accumulatedRef);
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
    abortRef.current = null;
    await fetchConversations();
  }

  const handleSend = useCallback(async () => {
    if (!input.trim() || streaming || pendingToolCall || confirmLoading) return;

    let convId = activeConvId;

    // Auto-create conversation if none active
    if (!convId) {
      const res = await fetch("/api/v1/chat/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) return;
      const data = await res.json();
      convId = data.data.id;
      setConversations((prev) => [data.data, ...prev]);
      selectConversation(convId, false);
    }

    historyRequest.current++;
    const userMessage = input.trim();
    setInput("");
    setStreaming(true);
    setStreamingContent("");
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
      const controller = new AbortController();
      abortRef.current = controller;

      const res = await fetch("/api/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: convId, message: userMessage }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setStreamingContent(
          `Error: ${(err as { error?: { message?: string } }).error?.message || "Failed to get response"}`
        );
      } else {
        await consumeSSEStream(res.body!.getReader());
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") {
        // User cancelled
      } else {
        setStreamingContent("Connection error. Please try again.");
      }
    }

    // Load persisted data first, then clear streaming (prevents flicker)
    await finishStreaming();
  }, [input, streaming, activeConvId, pendingToolCall, confirmLoading]);

  async function confirmTool(approved: boolean) {
    if (!pendingToolCall || !activeConvId || streaming || confirmLoading) return;
    setConfirmLoading(true);
    setStreamingContent("");

    try {
      const res = await fetch("/api/v1/chat/tool-confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: activeConvId,
          messageId: pendingToolCall.messageId,
          toolCallId: pendingToolCall.toolCallId,
          approved,
        }),
      });

      if (res.ok && activeConvRef.current === activeConvId) setPendingToolCall(null);

      // Replays and decisions without continuation are JSON; reload the saved messages.
      if (res.ok && res.body && res.headers.get("content-type")?.startsWith("text/event-stream")) {
        setStreaming(true);
        await consumeSSEStream(res.body.getReader());
      }
    } catch {
      // The decision may have committed even if the connection failed.
    } finally {
      try {
        await finishStreaming();
      } finally {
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
      <div className="w-60 border-r border-border bg-muted/30 shrink-0">
        <ConversationList
          conversations={conversations}
          activeId={activeConvId}
          onSelect={selectConversation}
          onNew={handleNewConversation}
          onDelete={handleDeleteConversation}
        />
      </div>

      {/* Chat area */}
      <div className="flex-1 flex flex-col min-w-0">
        <MessageList
          messages={visibleMessages}
          streamingContent={streamingContent}
          isStreaming={streaming}
          pendingToolCall={pendingToolCall}
          confirmLoading={confirmLoading || streaming}
          onApprove={handleApprove}
          onReject={handleReject}
        />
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
