import { db } from "@/db";
import {
  conversations,
  messages,
  objects,
} from "@/db/schema";
import { eq, and, inArray, desc, asc } from "drizzle-orm";
import type { AuthContext } from "@/lib/api-utils";
import { allowsScope, toolPolicies } from "@/lib/api-policy";
import type { Database, ResourceContext } from "@/lib/resource-context";
import { taskCreateInput } from "@/lib/task-input";
import { globalSearch } from "./search";
import { listObjects, getObjectWithAttributes } from "./objects";
import { listRecords, getRecord, createRecord, updateRecord, deleteRecord } from "./records";
import { listTasks, createTask } from "./tasks";
import { getNotesForRecord, createNote } from "./notes";
import { listLists, listListEntries } from "./lists";

// ─── Types ───────────────────────────────────────────────────────────

interface AIConfig {
  apiKey: string;
  model: string;
}

export interface ToolHandler {
  requiresConfirmation: boolean;
  execute: (args: Record<string, unknown>, ctx: ToolContext, store?: Database) => Promise<unknown>;
}

type ToolContext = AuthContext;

export function getToolHandler(name: string, ctx: ToolContext): ToolHandler | undefined {
  if (!allowsScope(ctx, "ai:chat") || !allowsScope(ctx, toolPolicies.get(name))) return undefined;
  return toolHandlers[name];
}

interface OpenRouterMessage {
  role: "user" | "assistant" | "system" | "tool";
  content?: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

// ─── Config ──────────────────────────────────────────────────────────

export { getAIConfig } from "./ai-settings";

// ─── System Prompt ───────────────────────────────────────────────────

export async function buildSystemPrompt(workspaceId: string): Promise<string> {
  const objs = await listObjects(workspaceId);

  // Build detailed object schema with attributes and status values
  const objectDetails = await Promise.all(
    objs.map(async (o) => {
      const full = await getObjectWithAttributes(workspaceId, o.slug);
      if (!full) return `- ${o.pluralName} (slug: "${o.slug}")`;

      const attrLines = (full.attributes as any[]).map((a) => {
        let desc = `    - "${a.slug}" (${a.type}${a.isMultiselect ? ", array" : ""})`;
        if (a.statuses?.length) {
          desc += ` — values: ${a.statuses.map((s: any) => `"${s.title}"`).join(", ")}`;
        }
        return desc;
      });
      return `- ${o.pluralName} (slug: "${o.slug}")\n${attrLines.join("\n")}`;
    })
  );

  return `You are an AI assistant for OpenClaw CRM. You help users manage their CRM data — searching records, creating and updating contacts, companies, deals, tasks, and notes.

Available object types and their attributes:
${objectDetails.join("\n")}

Guidelines:
- When the user refers to "people", "contacts", "companies", "deals" etc., map to the correct object slug.
- Use search_records to find records by name, email, domain, etc.
- Use list_records to browse records of a specific type.
- Use get_record to get full details of a specific record.
- When creating or updating records, use the exact attribute slugs listed above.
- For People: "name" is type personal_name (value: { fullName, firstName, lastName }), "email_addresses" and "phone_numbers" are multiselect arrays.
- For status attributes (like deal stage), use the exact status title values listed above.
- When creating tasks, always provide a clear content description.
- When creating notes, you need a recordId — search for the record first if needed.
- Be concise and helpful. Confirm actions before executing writes.
- If a tool call fails, explain the error to the user and suggest alternatives.`;
}

// ─── Tool Definitions ────────────────────────────────────────────────

export const toolDefinitions = [
  {
    type: "function" as const,
    function: {
      name: "search_records",
      description: "Search across all records and lists by name, email, domain, or any text. Returns matching records with their type and display name.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query (name, email, domain, etc.)" },
          limit: { type: "number", description: "Max results (default 20)" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "list_objects",
      description: "List all object types in the workspace (e.g., People, Companies, Deals, custom objects).",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "list_records",
      description: "List records of a specific object type. Use object_slug like 'people', 'companies', or 'deals'.",
      parameters: {
        type: "object",
        properties: {
          object_slug: { type: "string", description: "Object slug, e.g. 'people', 'companies', 'deals'" },
          limit: { type: "number", description: "Max records to return (default 20)" },
          offset: { type: "number", description: "Pagination offset" },
        },
        required: ["object_slug"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_record",
      description: "Get full details of a specific record by its ID and object slug.",
      parameters: {
        type: "object",
        properties: {
          object_slug: { type: "string", description: "Object slug" },
          record_id: { type: "string", description: "Record UUID" },
        },
        required: ["object_slug", "record_id"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "list_tasks",
      description: "List tasks for the current user. Can include completed tasks.",
      parameters: {
        type: "object",
        properties: {
          show_completed: { type: "boolean", description: "Include completed tasks (default false)" },
          limit: { type: "number", description: "Max tasks to return" },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_notes_for_record",
      description: "Get all notes attached to a specific record.",
      parameters: {
        type: "object",
        properties: {
          record_id: { type: "string", description: "Record UUID" },
        },
        required: ["record_id"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "list_lists",
      description: "List all lists in the workspace.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "list_list_entries",
      description: "Get entries of a specific list.",
      parameters: {
        type: "object",
        properties: {
          list_id: { type: "string", description: "List UUID" },
          limit: { type: "number", description: "Max entries" },
          offset: { type: "number", description: "Pagination offset" },
        },
        required: ["list_id"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "create_record",
      description: "Create a new record. For People use name: { fullName, firstName, lastName }, email_addresses (array), phone_numbers (array). For Companies use name, domain. For Deals use name.",
      parameters: {
        type: "object",
        properties: {
          object_slug: { type: "string", description: "Object slug, e.g. 'people', 'companies', 'deals'" },
          values: {
            type: "object",
            description: "Attribute values keyed by attribute slug",
          },
        },
        required: ["object_slug", "values"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "update_record",
      description: "Update an existing record's attribute values.",
      parameters: {
        type: "object",
        properties: {
          object_slug: { type: "string", description: "Object slug" },
          record_id: { type: "string", description: "Record UUID" },
          values: {
            type: "object",
            description: "Attribute values to update, keyed by attribute slug",
          },
        },
        required: ["object_slug", "record_id", "values"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "delete_record",
      description: "Delete a record permanently.",
      parameters: {
        type: "object",
        properties: {
          object_slug: { type: "string", description: "Object slug" },
          record_id: { type: "string", description: "Record UUID" },
        },
        required: ["object_slug", "record_id"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "create_task",
      description: "Create a new task. Can optionally link to records and assign to users.",
      parameters: {
        type: "object",
        properties: {
          content: { type: "string", description: "Task description" },
          deadline: { type: "string", description: "ISO date string for the deadline" },
          record_ids: {
            type: "array",
            items: { type: "string" },
            description: "Record UUIDs to link to this task",
          },
        },
        required: ["content"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "create_note",
      description: "Create a new note attached to a record.",
      parameters: {
        type: "object",
        properties: {
          record_id: { type: "string", description: "Record UUID to attach the note to" },
          title: { type: "string", description: "Note title" },
          content: { type: "string", description: "Note content as plain text" },
        },
        required: ["record_id", "title"],
      },
    },
  },
];

// ─── Tool Handlers ───────────────────────────────────────────────────

async function resolveObjectId(slug: unknown, workspaceId: string, store: Database = db): Promise<string | null> {
  if (typeof slug !== "string") return null;
  const query = store.select({ id: objects.id }).from(objects).where(and(eq(objects.workspaceId, workspaceId), eq(objects.slug, slug))).limit(1);
  const [obj] = store === db ? await query : await query.for("share");
  return obj?.id ?? null;
}

const toolHandlers: Record<string, ToolHandler> = {
  search_records: {
    requiresConfirmation: false,
    async execute(args, ctx) {
      const results = await globalSearch(ctx.workspaceId, args.query as string, {
        limit: (args.limit as number) || 20,
      });
      return { results, count: results.length };
    },
  },

  list_objects: {
    requiresConfirmation: false,
    async execute(_args, ctx) {
      const objs = await listObjects(ctx.workspaceId);
      return objs.map((o) => ({
        slug: o.slug,
        singularName: o.singularName,
        pluralName: o.pluralName,
        icon: o.icon,
        isSystem: o.isSystem,
      }));
    },
  },

  list_records: {
    requiresConfirmation: false,
    async execute(args, ctx) {
      const objectId = await resolveObjectId(args.object_slug as string, ctx.workspaceId);
      if (!objectId) return { error: `Object "${args.object_slug}" not found` };
      const result = await listRecords(objectId, {
        limit: (args.limit as number) || 20,
        offset: (args.offset as number) || 0,
      });
      return { records: result.records, total: result.total };
    },
  },

  get_record: {
    requiresConfirmation: false,
    async execute(args, ctx) {
      const objectId = await resolveObjectId(args.object_slug as string, ctx.workspaceId);
      if (!objectId) return { error: `Object "${args.object_slug}" not found` };
      const record = await getRecord(objectId, args.record_id as string);
      if (!record) return { error: "Record not found" };
      return record;
    },
  },

  list_tasks: {
    requiresConfirmation: false,
    async execute(args, ctx) {
      const result = await listTasks(ctx, {
        showCompleted: (args.show_completed as boolean) || false,
        limit: (args.limit as number) || 20,
      });
      return { tasks: result.tasks, total: result.total };
    },
  },

  get_notes_for_record: {
    requiresConfirmation: false,
    async execute(args, ctx) {
      const notes = typeof args.record_id === "string" ? await getNotesForRecord(ctx, args.record_id) : null;
      return notes ? { notes, count: notes.length } : { error: "Record not found" };
    },
  },

  list_lists: {
    requiresConfirmation: false,
    async execute(_args, ctx) {
      const result = await listLists(ctx.workspaceId);
      return result;
    },
  },

  list_list_entries: {
    requiresConfirmation: false,
    async execute(args, ctx) {
      if (typeof args.list_id !== "string") return { error: "Invalid list ID" };
      const limit = typeof args.limit === "number" && Number.isInteger(args.limit) ? Math.max(1, Math.min(args.limit, 200)) : 20;
      const offset = typeof args.offset === "number" && Number.isInteger(args.offset) ? Math.max(0, args.offset) : 0;
      return await listListEntries(ctx, args.list_id, { limit, offset }) ?? { error: "List not found" };
    },
  },

  create_record: {
    requiresConfirmation: true,
    async execute(args, ctx, store) {
      const objectId = await resolveObjectId(args.object_slug, ctx.workspaceId, store);
      if (!objectId) return { error: "Object not found" };
      if (!args.values || typeof args.values !== "object" || Array.isArray(args.values)) return { error: "Invalid record values" };
      const record = await createRecord(objectId, args.values as Record<string, unknown>, ctx.userId, store);
      return record;
    },
  },

  update_record: {
    requiresConfirmation: true,
    async execute(args, ctx, store) {
      const objectId = await resolveObjectId(args.object_slug, ctx.workspaceId, store);
      if (!objectId) return { error: "Object not found" };
      if (typeof args.record_id !== "string" || !args.values || typeof args.values !== "object" || Array.isArray(args.values)) return { error: "Invalid record arguments" };
      const record = await updateRecord(objectId, args.record_id, args.values as Record<string, unknown>, ctx.userId, store);
      if (!record) return { error: "Record not found" };
      return record;
    },
  },

  delete_record: {
    requiresConfirmation: true,
    async execute(args, ctx, store) {
      const objectId = await resolveObjectId(args.object_slug, ctx.workspaceId, store);
      if (!objectId || typeof args.record_id !== "string") return { error: "Record not found" };
      const result = await deleteRecord(objectId, args.record_id, store);
      if (!result) return { error: "Record not found" };
      return { deleted: true, id: args.record_id };
    },
  },

  create_task: {
    requiresConfirmation: true,
    async execute(args, ctx, store) {
      const input = taskCreateInput.safeParse({ content: args.content, deadline: args.deadline, recordIds: args.record_ids, assigneeIds: [ctx.userId] });
      if (!input.success) return { error: "Invalid task arguments" };
      return await createTask(ctx, input.data, store) ?? { error: "Linked resource not found" };
    },
  },

  create_note: {
    requiresConfirmation: true,
    async execute(args, ctx, store) {
      if (typeof args.record_id !== "string" || typeof args.title !== "string" ||
          (args.content !== undefined && typeof args.content !== "string")) return { error: "Invalid note arguments" };
      const content = args.content
        ? { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: args.content }] }] }
        : undefined;
      return await createNote(ctx, args.record_id, args.title, content, undefined, store) ?? { error: "Record not found" };
    },
  },
};

// ─── Message Helpers ─────────────────────────────────────────────────

export async function buildConversationMessages(ctx: ResourceContext, conversationId: string): Promise<OpenRouterMessage[]> {
  const rows = await getConversationMessages(ctx, conversationId);

  // Don't send abandoned or legacy pending calls without a matching result to the provider.
  return rows.filter((msg, index) => {
    if (msg.role === "assistant" && Array.isArray(msg.toolCalls) && msg.toolCalls.length) {
      const results = new Set<string>();
      for (let i = index + 1; i < rows.length && rows[i].role === "tool"; i++) {
        if (rows[i].toolCallId) results.add(rows[i].toolCallId!);
      }
      return (msg.toolCalls as ToolCall[]).every((call) => results.has(call.id));
    }
    if (msg.role === "tool") {
      let start = index - 1;
      while (start >= 0 && rows[start].role === "tool") start--;
      const calls = rows[start]?.toolCalls;
      if (!Array.isArray(calls)) return false;
      const results = new Set<string>();
      for (let i = start + 1; i < rows.length && rows[i].role === "tool"; i++) {
        if (rows[i].toolCallId) results.add(rows[i].toolCallId!);
      }
      return (calls as ToolCall[]).some((call) => call.id === msg.toolCallId) &&
        (calls as ToolCall[]).every((call) => results.has(call.id));
    }
    return true;
  }).map((msg) => {
    const base: OpenRouterMessage = {
      role: msg.role as OpenRouterMessage["role"],
    };

    if (msg.content) base.content = msg.content;
    if (msg.toolCalls) base.tool_calls = msg.toolCalls as ToolCall[];
    if (msg.toolCallId) base.tool_call_id = msg.toolCallId;
    if (msg.toolName) base.name = msg.toolName;

    return base;
  });
}

export async function saveMessage(
  conversationId: string,
  role: "user" | "assistant" | "system" | "tool",
  opts: {
    content?: string | null;
    toolCalls?: unknown;
    toolCallId?: string;
    toolName?: string;
    metadata?: unknown;
  } = {}, store: Database = db,
) {
  const [msg] = await store
    .insert(messages)
    .values({
      conversationId,
      role,
      content: opts.content ?? null,
      toolCalls: opts.toolCalls ?? null,
      toolCallId: opts.toolCallId ?? null,
      toolName: opts.toolName ?? null,
      metadata: opts.metadata ?? null,
    })
    .returning();

  return msg;
}

export async function generateTitle(apiKey: string, model: string, userMessage: string): Promise<string> {
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      redirect: "error",
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.BETTER_AUTH_URL || "http://localhost:3001",
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: `Generate a very short title (max 6 words) for a CRM conversation that starts with this message. Return only the title, no quotes or punctuation:\n\n${userMessage}`,
          },
        ],
        max_tokens: 20,
      }),
    });

    if (!res.ok) return "New conversation";

    const data = await res.json();
    const title = data.choices?.[0]?.message?.content?.trim();
    return title || "New conversation";
  } catch {
    return "New conversation";
  }
}

// ─── Conversation CRUD ───────────────────────────────────────────────

export async function listConversations(userId: string, workspaceId: string) {
  return db
    .select()
    .from(conversations)
    .where(and(eq(conversations.userId, userId), eq(conversations.workspaceId, workspaceId)))
    .orderBy(desc(conversations.updatedAt));
}

export async function createConversation(
  userId: string,
  workspaceId: string,
  opts: { title?: string; model?: string } = {}
) {
  const [conv] = await db
    .insert(conversations)
    .values({
      userId,
      workspaceId,
      title: opts.title || "New conversation",
      model: opts.model || "anthropic/claude-sonnet-4",
    })
    .returning();

  return conv;
}

export const conversationScope = (ctx: ResourceContext, id: string) => and(
  eq(conversations.id, id), eq(conversations.userId, ctx.userId), eq(conversations.workspaceId, ctx.workspaceId),
);

export async function getConversation(ctx: ResourceContext, conversationId: string) {
  const [conv] = await db
    .select()
    .from(conversations)
    .where(conversationScope(ctx, conversationId)).limit(1);
  return conv ?? null;
}

export async function updateConversation(
  ctx: ResourceContext, conversationId: string, updates: { title?: string; model?: string },
) {

  const [updated] = await db
    .update(conversations)
    .set({ title: updates.title, model: updates.model, updatedAt: new Date() })
    .where(conversationScope(ctx, conversationId))
    .returning();

  return updated;
}

export async function deleteConversation(ctx: ResourceContext, conversationId: string) {

  const [deleted] = await db
    .delete(conversations)
    .where(conversationScope(ctx, conversationId))
    .returning();

  return deleted;
}

export async function getConversationMessages(ctx: ResourceContext, conversationId: string) {
  return db.select().from(messages)
    .where(inArray(messages.conversationId, db.select({ id: conversations.id }).from(conversations)
      .where(conversationScope(ctx, conversationId))))
    .orderBy(asc(messages.createdAt));
}

// ─── OpenRouter Streaming ────────────────────────────────────────────

export async function callOpenRouter(
  config: AIConfig,
  messages: OpenRouterMessage[],
  ctx: ToolContext,
  stream = true
) {
  return fetch("https://openrouter.ai/api/v1/chat/completions", {
    redirect: "error",
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": process.env.BETTER_AUTH_URL || "http://localhost:3001",
    },
    body: JSON.stringify({
      model: config.model,
      messages,
      tools: toolDefinitions.filter((tool) => getToolHandler(tool.function.name, ctx)),
      parallel_tool_calls: false,
      stream,
    }),
  });
}
