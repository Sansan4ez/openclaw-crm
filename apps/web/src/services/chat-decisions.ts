import { and, asc, eq, gt, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { apiKeys, conversations, messages, toolDecisions, workspaceMembers } from "@/db/schema";
import type { AuthContext } from "@/lib/api-utils";
import { allowsScope, storedScopes } from "@/lib/api-policy";
import type { ResourceContext } from "@/lib/resource-context";
import { conversationScope, getToolHandler, saveMessage, type ToolCall } from "./ai-chat";

export interface PendingToolCall {
  messageId: string;
  toolCallId: string;
  name: string;
  arguments: Record<string, unknown>;
}

export async function savePendingToolCall(conversationId: string, content: string | null, call: ToolCall): Promise<PendingToolCall> {
  const args = z.record(z.string(), z.unknown()).parse(JSON.parse(call.function.arguments));
  return db.transaction(async (tx) => {
    const message = await saveMessage(conversationId, "assistant", { content, toolCalls: [call] }, tx);
    const pending = { messageId: message.id, toolCallId: call.id, name: call.function.name };
    await tx.insert(toolDecisions).values({ ...pending, args });
    return { ...pending, arguments: args };
  });
}

export async function getPendingToolCalls(ctx: ResourceContext, conversationId: string): Promise<PendingToolCall[]> {
  return db.select({
    messageId: toolDecisions.messageId,
    toolCallId: toolDecisions.toolCallId,
    name: toolDecisions.name,
    arguments: toolDecisions.args,
  }).from(toolDecisions)
    .innerJoin(messages, eq(messages.id, toolDecisions.messageId))
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(conversationScope(ctx, conversationId), eq(messages.role, "assistant"), isNull(toolDecisions.approved)))
    .orderBy(asc(messages.createdAt), asc(messages.id), asc(toolDecisions.toolCallId));
}

export async function decideTool(ctx: AuthContext, input: { conversationId: string; messageId: string; toolCallId: string; approved: boolean }, enabled: boolean) {
  return db.transaction(async (tx) => {
    const [member] = await tx.select({ role: workspaceMembers.role }).from(workspaceMembers)
      .where(and(eq(workspaceMembers.userId, ctx.userId), eq(workspaceMembers.workspaceId, ctx.workspaceId))).for("share");
    if (!member) return { status: "unauthorized" } as const;
    let live = { ...ctx, workspaceRole: member.role };
    if (ctx.authMethod === "api_key") {
      const [key] = await tx.select({ scopes: apiKeys.scopes }).from(apiKeys).where(and(
        eq(apiKeys.id, ctx.keyId), eq(apiKeys.userId, ctx.userId), eq(apiKeys.workspaceId, ctx.workspaceId),
        isNull(apiKeys.revokedAt), or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, new Date())),
      )).for("share");
      if (!key) return { status: "unauthorized" } as const;
      live = { ...ctx, workspaceRole: member.role, scopes: storedScopes(key.scopes) ?? [] };
      if (!allowsScope(live, "ai:chat")) return { status: "forbidden" } as const;
    }
    const scope = conversationScope(ctx, input.conversationId);
    const [conv] = await tx.select({ id: conversations.id }).from(conversations).where(scope).for("update");
    if (!conv) return { status: "missing" } as const;
    const where = and(eq(toolDecisions.messageId, input.messageId), eq(toolDecisions.toolCallId, input.toolCallId));
    const [decision] = await tx.select({ decision: toolDecisions }).from(toolDecisions)
      .innerJoin(messages, eq(messages.id, toolDecisions.messageId))
      .where(and(where, eq(messages.role, "assistant"), eq(messages.conversationId, conv.id))).for("update");
    if (!decision) return { status: "missing" } as const;
    const row = decision.decision;
    const handler = getToolHandler(row.name, live);
    if (!handler?.requiresConfirmation) return { status: "forbidden" } as const;
    if (row.approved !== null) return row.approved === input.approved
      ? { status: "replay", result: row.result } as const : { status: "conflict" } as const;
    if (!enabled && input.approved) return { status: "disabled" } as const;
    const value = input.approved
      // A failed local write rolls back to the savepoint. Never store raw DB error details.
      ? await tx.transaction((write) => handler.execute(row.args, live, write)).catch(() => ({ error: "Tool execution failed" }))
      : { rejected: true, message: "User rejected this action." };
    const content = JSON.stringify(value ?? null);
    const result: unknown = JSON.parse(content);
    await tx.update(toolDecisions).set({ approved: input.approved, result }).where(and(where, isNull(toolDecisions.approved)));
    await saveMessage(conv.id, "tool", { content, toolCallId: row.toolCallId, toolName: row.name }, tx);
    await tx.update(conversations).set({ updatedAt: new Date() }).where(scope);
    return { status: "decided", result, context: live } as const;
  });
}
