export const apiScopes = ["crm:read", "crm:write", "workspace:admin", "ai:chat"] as const;
export type ApiScope = (typeof apiScopes)[number];
export type GrantedScope = ApiScope | "*";
type Policy = ApiScope | "session";

// Each method has its own policy. The records query POST requires crm:read here;
// its handler additionally requires crm:write for the upsert operation.
const routes: Record<string, Partial<Record<string, Policy>>> = {
  "/ai-settings": { GET: "crm:read", PATCH: "session" },
  "/ai-settings/test": { POST: "session" },
  "/api-keys": { GET: "session", POST: "session" },
  "/api-keys/:keyId": { DELETE: "session" },
  "/chat/completions": { POST: "ai:chat" },
  "/chat/conversations": { GET: "ai:chat", POST: "ai:chat" },
  "/chat/conversations/:conversationId": { GET: "ai:chat", PATCH: "ai:chat", DELETE: "ai:chat" },
  "/chat/tool-confirm": { POST: "ai:chat" },
  "/lists": { GET: "crm:read", POST: "crm:write" },
  "/lists/:listId": { GET: "crm:read", PATCH: "crm:write", DELETE: "crm:write" },
  "/lists/:listId/attributes": { GET: "crm:read", POST: "crm:write", PATCH: "crm:write", DELETE: "crm:write" },
  "/lists/:listId/available-records": { GET: "crm:read" },
  "/lists/:listId/entries": { GET: "crm:read", POST: "crm:write" },
  "/lists/:listId/entries/:entryId": { PATCH: "crm:write", DELETE: "crm:write" },
  "/notes": { GET: "crm:read", POST: "crm:write" },
  "/notes/:noteId": { GET: "crm:read", PATCH: "crm:write", DELETE: "crm:write" },
  "/notifications": { GET: "crm:read" },
  "/notifications/mark-all-read": { POST: "crm:write" },
  "/notifications/:notificationId": { PATCH: "crm:write" },
  "/objects": { GET: "crm:read", POST: "crm:write" },
  "/objects/:slug": { GET: "crm:read", PATCH: "crm:write", DELETE: "workspace:admin" },
  "/objects/:slug/attributes": { GET: "crm:read", POST: "crm:write", PATCH: "crm:write", DELETE: "crm:write" },
  "/objects/:slug/attributes/options": { GET: "crm:read", POST: "crm:write", PATCH: "crm:write", DELETE: "crm:write" },
  "/objects/:slug/records": { GET: "crm:read", POST: "crm:write" },
  "/objects/:slug/records/import": { POST: "crm:write" },
  "/objects/:slug/records/query": { POST: "crm:read" },
  "/objects/:slug/records/reorder": { POST: "crm:write" },
  "/objects/:slug/records/:recordId": { GET: "crm:read", PATCH: "crm:write", DELETE: "crm:write" },
  "/objects/:slug/records/:recordId/activity": { GET: "crm:read" },
  "/objects/:slug/records/:recordId/notes": { GET: "crm:read", POST: "crm:write" },
  "/objects/:slug/records/:recordId/related": { GET: "crm:read" },
  "/objects/:slug/records/:recordId/tasks": { GET: "crm:read" },
  "/records/browse": { GET: "crm:read" },
  "/search": { GET: "crm:read" },
  "/tasks": { GET: "crm:read", POST: "crm:write" },
  "/tasks/:taskId": { PATCH: "crm:write", DELETE: "crm:write" },
  "/workspace": { GET: "crm:read", PATCH: "workspace:admin" },
  "/workspace-members": { GET: "crm:read", POST: "workspace:admin" },
  "/workspace-members/:memberId": { PATCH: "workspace:admin", DELETE: "workspace:admin" },
  "/workspaces": { GET: "session", POST: "session" },
  "/workspaces/switch": { POST: "session" },
};

export const toolPolicies: ReadonlyMap<string, ApiScope> = new Map([
  ["search_records", "crm:read"], ["list_objects", "crm:read"], ["list_records", "crm:read"],
  ["get_record", "crm:read"], ["list_tasks", "crm:read"], ["get_notes_for_record", "crm:read"],
  ["list_lists", "crm:read"], ["list_list_entries", "crm:read"],
  ["create_record", "crm:write"], ["update_record", "crm:write"], ["delete_record", "crm:write"],
  ["create_task", "crm:write"], ["create_note", "crm:write"],
]);

export function declaredRoutePolicy(template: string, method: string): Policy | undefined {
  return routes[template]?.[method];
}

export function routePolicy(pathname: string, method: string): Policy | undefined {
  const prefix = "/api/v1";
  if (!pathname.startsWith(`${prefix}/`)) return undefined;
  // Resolve literal paths ahead of parameters, regardless of available methods.
  const input = pathname.slice(prefix.length).replace(/\/$/, "").split("/");
  const matches = Object.entries(routes).filter(([path]) => {
    const segments = path.split("/");
    return segments.length === input.length && segments.every((segment, i) => segment === input[i] || (segment.startsWith(":") && input[i]));
  });
  matches.sort(([left], [right]) => left.split(":").length - right.split(":").length);
  return matches[0]?.[1][method === "HEAD" ? "GET" : method];
}

export function parseScopes(value: unknown, allowWildcard = false): GrantedScope[] | null {
  if (!Array.isArray(value) || value.length === 0 || new Set(value).size !== value.length) return null;
  if (allowWildcard && value.length === 1 && value[0] === "*") return ["*"];
  return value.every((scope) => apiScopes.includes(scope)) ? value : null;
}

export function storedScopes(value: string): GrantedScope[] | null {
  try { return parseScopes(JSON.parse(value), process.env.ALLOW_LEGACY_WILDCARD_KEYS === "true"); }
  catch { return null; }
}

export function allowsScope(ctx: { workspaceRole: "admin" | "member"; authMethod: "cookie" | "api_key"; scopes?: readonly GrantedScope[] }, policy: Policy | undefined) {
  if (!policy) return false;
  if (policy === "workspace:admin" && ctx.workspaceRole !== "admin") return false;
  if (ctx.authMethod === "cookie") return true;
  if (policy === "session") return false;
  if (ctx.scopes?.includes("*")) return true;
  // Chat history and prompts can contain CRM data even before a tool runs.
  return Boolean(ctx.scopes?.includes(policy) && (policy !== "ai:chat" || ctx.scopes.includes("crm:read")));
}
