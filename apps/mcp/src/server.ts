import { FastMCP, UserError, type Context } from "fastmcp";
import { z } from "zod";
import { makeCrmClient } from "./crm.ts";

const keyHeader = /^Bearer oc_sk_[a-f0-9]{48}$/i; // same format as REST; validity is checked there
const segment = z.string().min(1).refine((value) =>
  value !== "." && value !== ".." && !/[/%\\\p{Cc}\p{Cs}]/u.test(value), "Expected a single path segment");
const object = { object_slug: segment.describe("Object slug, e.g. people, from search or CRM settings") };
const record = { ...object, record_id: segment.describe("Record ID from search or a record response") };
const values = z.record(z.string(), z.json()).describe("Field slug to JSON value. Consult describe_object for the schema.");
const searchResults = z.array(z.object({
  type: z.enum(["record", "list"]), id: z.string(), title: z.string(), subtitle: z.string(),
  objectSlug: z.string().optional(), url: z.string(),
}).transform(({ id, objectSlug, ...hit }) => objectSlug
  ? { ...hit, record_id: id, object_slug: objectSlug }
  : { ...hit, list_id: id }));
const recordData = z.object({ id: z.string(), values: z.record(z.string(), z.unknown()) });
const option = z.object({ id: z.string(), title: z.string() });
const attributes = z.array(z.object({
  slug: z.string(), title: z.string(), type: z.string(), isRequired: z.boolean(), isMultiselect: z.boolean(),
  config: z.unknown().optional(), options: z.array(option).optional(),
  statuses: z.array(option.extend({ isActive: z.boolean() })).optional(),
}));
const workspaceData = z.object({ id: z.string(), name: z.string() });

type Auth = { authorization: string };
const silentLogger = { debug() {}, info() {}, warn() {}, error() {}, log() {} };

function result(structuredContent: Record<string, unknown>) {
  return { structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }] };
}

export function createServer(baseUrl: string) {
  const call = makeCrmClient(baseUrl);
  const server = new FastMCP<Auth>({
    name: "OpenClaw CRM",
    version: "0.0.1",
    logger: silentLogger,
    authenticate: async ({ headers }) => {
      const authorization = headers.authorization;
      return typeof authorization === "string" && keyHeader.test(authorization) ? { authorization } : null;
    },
  });
  const request = <T>(ctx: Context<Auth>, method: "GET" | "POST" | "PATCH", path: string, schema: z.ZodType<T>, body?: object) => {
    if (!ctx.session) throw new UserError("Authentication required");
    return call(ctx.session.authorization, method, path, schema, body, ctx.signal);
  };
  const records = (slug: string) => `objects/${encodeURIComponent(slug)}/records`;
  const recordPath = (slug: string, id: string) => `${records(slug)}/${encodeURIComponent(id)}`;
  const card = (slug: string, data: z.infer<typeof recordData>) => result({
    object_slug: slug, record_id: data.id, values: data.values,
  });

  server.addTool({
    name: "search_crm",
    description: "Search records and lists in the current CRM workspace. Use a record hit's object_slug and record_id to open it.",
    annotations: { readOnlyHint: true },
    parameters: z.strictObject({ query: z.string().trim().min(1), limit: z.number().int().min(1).max(50).optional() }),
    execute: async ({ query, limit }, ctx) => {
      const params = new URLSearchParams({ q: query });
      if (limit !== undefined) params.set("limit", String(limit));
      return result({ results: await request(ctx, "GET", `search?${params}`, searchResults) });
    },
  });
  server.addTool({
    name: "get_record",
    description: "Open a CRM record and read its fields.",
    annotations: { readOnlyHint: true },
    parameters: z.strictObject(record),
    execute: async ({ object_slug, record_id }, ctx) =>
      card(object_slug, await request(ctx, "GET", recordPath(object_slug, record_id), recordData)),
  });
  server.addTool({
    name: "describe_object",
    description: "Read field slugs, types and options for a standard or custom CRM object. Requires CRM read access.",
    annotations: { readOnlyHint: true },
    parameters: z.strictObject(object),
    execute: async ({ object_slug }, ctx) => result({
      object_slug,
      attributes: await request(ctx, "GET", `objects/${encodeURIComponent(object_slug)}/attributes`, attributes),
    }),
  });
  server.addTool({
    name: "create_record",
    description: "Create a CRM record. Pass values keyed by field slug for this object.",
    annotations: { destructiveHint: false },
    parameters: z.strictObject({ ...object, values }),
    execute: async ({ object_slug, values }, ctx) =>
      card(object_slug, await request(ctx, "POST", records(object_slug), recordData, { values })),
  });
  server.addTool({
    name: "update_record",
    description: "Update the supplied field values on a CRM record; omitted fields are unchanged.",
    parameters: z.strictObject({ ...record, values }),
    execute: async ({ object_slug, record_id, values }, ctx) =>
      card(object_slug, await request(ctx, "PATCH", recordPath(object_slug, record_id), recordData, { values })),
  });
  server.addTool({
    name: "rename_workspace",
    description: "Rename the workspace that owns the API key. Requires workspace administration rights.",
    parameters: z.strictObject({ name: z.string().trim().min(1).max(255) }),
    execute: async ({ name }, ctx) => result(await request(ctx, "PATCH", "workspace", workspaceData, { name })),
  });
  return server;
}

export function startServer(server: ReturnType<typeof createServer>, host: string, port: number) {
  return server.start({
    transportType: "httpStream",
    httpStream: { host, port, endpoint: "/mcp", stateless: true, sseEndpoint: null, enableJsonResponse: true, cors: false },
  });
}
