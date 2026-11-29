import assert from "node:assert/strict";
import { test } from "node:test";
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
  assert.equal((await init.json()).result.protocolVersion, "2025-11-25");
  const noKey = await fetch(endpoint, { method: "POST", headers: rpcHeaders, body: JSON.stringify({
    jsonrpc: "2.0", id: 2, method: "tools/list",
  }) });
  assert.equal(noKey.status, 401);
  assert.equal((await fetch(new URL("/sse", endpoint))).status, 404);
  const [{ client: a }, { client: b }] = await Promise.all([connect(t, endpoint, authA), connect(t, endpoint, authB)]);
  const { tools } = await a.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ["create_record", "describe_object", "get_record", "rename_workspace", "search_crm", "update_record"]);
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
  assert.equal(upstreamCalls, 2);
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
