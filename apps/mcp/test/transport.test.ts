import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { declaredRoutePolicy } from "../../web/src/lib/api-policy.ts";
import { connect, listen, mcpEndpoint } from "./http.ts";

const authA = `Bearer oc_sk_${"a".repeat(48)}`;
const authB = `Bearer oc_sk_${"b".repeat(48)}`;
const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: {
  protocolVersion: "2025-11-25", clientInfo: { name: "test", version: "1.0.0" }, capabilities: {},
} };
const rpcHeaders = { "content-type": "application/json", accept: "application/json, text/event-stream" };

test("stateless Streamable HTTP checks the credential on each request and exposes a fixed catalog", async (t) => {
  let upstreamCalls = 0;
  const upstream = await listen(t, (req, res) => {
    upstreamCalls++;
    assert.equal(req.url, "/api/v1/search?q=R%26D&limit=2");
    assert.ok(req.headers.authorization === authA || req.headers.authorization === authB);
    res.setHeader("content-type", "application/json").end(JSON.stringify({ data: [{
      type: "record", id: "test-id", title: req.headers.authorization === authA ? "A" : "B",
      subtitle: "Company", url: "/objects/companies/test-id", objectSlug: "companies",
    }] }));
  });
  const endpoint = await mcpEndpoint(t, upstream);
  const rejectedHeaders = [new Headers(rpcHeaders), new Headers({ ...rpcHeaders, cookie: `session=${authA}` }),
    new Headers({ ...rpcHeaders, authorization: "Bearer wrong" })];
  for (const headers of rejectedHeaders) {
    const response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(initialize) });
    assert.equal(response.status, 401);
  }
  const init = await fetch(endpoint, { method: "POST", headers: { ...rpcHeaders, authorization: authA }, body: JSON.stringify(initialize) });
  assert.equal(init.status, 200);
  assert.equal(init.headers.get("mcp-session-id"), null);
  const { result } = await init.json();
  assert.equal(result.protocolVersion, "2025-11-25");
  assert.match(result.instructions, /search_crm.*get_record.*describe_object.*list_record_notes.*list_record_tasks/);
  assert.match(result.instructions, /crm:read, crm:write and workspace:admin are independent/);
  const noKey = await fetch(endpoint, { method: "POST", headers: rpcHeaders, body: JSON.stringify({
    jsonrpc: "2.0", id: 2, method: "tools/list",
  }) });
  assert.equal(noKey.status, 401);
  assert.equal((await fetch(new URL("/sse", endpoint))).status, 404);
  const [{ client: a }, { client: b }] = await Promise.all([connect(t, endpoint, authA), connect(t, endpoint, authB)]);
  const { tools } = await a.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    "create_note", "create_record", "create_task", "delete_note", "delete_task", "describe_object", "get_note",
    "get_record", "list_notes", "list_record_notes", "list_record_tasks", "list_tasks", "rename_workspace",
    "search_crm", "update_note", "update_record", "update_task",
  ]);
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const catalog = new Map(Array.from(readme.matchAll(/^\| `(\w+)` \| (.+?) \| `(GET|POST|PATCH|DELETE) (\S+)` \| `([^`]+)`.*\|$/gm),
    ([, name, args, method, path, scope]) => [name, { args, method, path, scope }]));
  assert.equal(catalog.size, tools.length);
  for (const tool of tools) {
    const row = catalog.get(tool.name);
    assert.ok(row, `${tool.name} is missing from README`);
    assert.equal(row.scope, declaredRoutePolicy(row.path, row.method), tool.name);
    assert.ok(tool.description?.includes(row.scope), tool.name);
    const args = Array.from(row.args.matchAll(/`(\w+)(\?)?`/g));
    assert.deepEqual(Object.keys(tool.inputSchema.properties ?? {}).sort(), args.map(([, arg]) => arg).sort(), tool.name);
    assert.deepEqual([...(tool.inputSchema.required ?? [])].sort(), args.filter(([, , optional]) => !optional).map(([, arg]) => arg).sort(), tool.name);
    assert.equal(tool.annotations?.readOnlyHint === true, row.method === "GET", tool.name);
    if (row.method === "DELETE") assert.equal(tool.annotations?.destructiveHint, true, tool.name);
  }
  assert.deepEqual((await b.listTools()).tools, tools);
  assert.equal(upstreamCalls, 0);
  const search = { name: "search_crm", arguments: { query: "R&D", limit: 2 } };
  const results = await Promise.all([a.callTool(search), b.callTool(search)]);
  for (const [i, entry] of results.entries()) {
    assert.deepEqual(entry.structuredContent, { results: [{ type: "record", record_id: "test-id",
      object_slug: "companies", title: i === 0 ? "A" : "B", subtitle: "Company", url: "/objects/companies/test-id" }] });
  }
  for (const object_slug of ["..", "a/../b", "%2e%2e", "a\\b"]) {
    assert.equal((await a.callTool({ name: "get_record", arguments: { object_slug, record_id: "test-id" } })).isError, true);
  }
  assert.equal((await a.callTool({ name: "rename_workspace", arguments: { name: "New", workspace_id: "other" } })).isError, true);
  const invalid: [string, Record<string, unknown>][] = [
    ["list_notes", { limit: 201 }], ["list_notes", { offset: -1 }], ["list_tasks", { limit: 1.5 }],
    ["list_tasks", { show_completed: "true" }], ["list_record_notes", { object_slug: "companies", record_id: "id", limit: 1 }],
    ["update_note", { note_id: "id" }], ["update_note", { note_id: "id", text: " \n " }],
    ["create_note", { object_slug: "companies", record_id: "id", title: " ", text: "text" }],
    ["delete_note", { note_id: "%2f" }], ["delete_task", { task_id: ".." }],
    ["update_task", { task_id: "id" }], ["update_task", { task_id: "id", assignee_ids: null }],
    ["create_task", { content: " " }], ["create_task", { content: "Follow up", deadline: "2027-03-01" }],
    ["update_task", { task_id: "id", deadline: "2027-03-01T09:00:00" }],
  ];
  for (const [name, args] of invalid) {
    assert.equal((await a.callTool({ name, arguments: args })).isError, true, name);
  }
  assert.equal(upstreamCalls, 2, "invalid input does not reach REST");
});

test("errors preserve REST status and code, but not secrets, redirects or upstream internals", async (t) => {
  let calls = 0;
  let mode = 401;
  const upstream = await listen(t, (req, res) => {
    calls++;
    assert.equal(req.headers.authorization, authA);
    assert.equal(req.headers.cookie, undefined);
    if (mode === 302) res.writeHead(302, { location: "/never-follow" }).end();
    else if (mode === 500) res.writeHead(500).end(`stack trace ${authA}`);
    else if (mode === 0) req.socket.destroy();
    else res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({
      error: { code: "UNAUTHORIZED", message: `Authentication required ${authA}` },
    }));
  });
  const { client } = await connect(t, await mcpEndpoint(t, upstream), authA);
  for (const status of [401, 302, 500, 0]) {
    mode = status;
    const before = calls;
    const response = await client.callTool({ name: "rename_workspace", arguments: { name: "Sandbox" } });
    assert.equal(response.isError, true);
    assert.equal(calls, before + 1, "must not retry or follow redirects on writes");
    const encoded = JSON.stringify(response);
    assert.doesNotMatch(encoded, /oc_sk_|stack trace|never-follow/);
    assert.match(encoded, status === 401 ? /UNAUTHORIZED/ : status === 302 ? /CRM_HTTP_ERROR/ : /CRM_UNAVAILABLE/);
  }
});
