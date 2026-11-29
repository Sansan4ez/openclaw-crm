import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { TestContext } from "node:test";
import { createServer as createMcp, startServer } from "../src/server.ts";

const host = "127.0.0.1";
async function bind(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(0, host, resolve);
  });
  return (server.address() as AddressInfo).port;
}
function close(server: Server) {
  return new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
export async function listen(t: TestContext, handler: RequestListener) {
  const server = createServer(handler);
  const port = await bind(server);
  t.after(() => close(server));
  return `http://${host}:${port}`;
}
export async function mcpEndpoint(t: TestContext, upstream: string) {
  // FastMCP does not expose the bound address when started on port 0.
  const reservation = createServer();
  const port = await bind(reservation);
  await close(reservation);
  const server = createMcp(upstream);
  await startServer(server, host, port);
  t.after(() => server.stop());
  return new URL(`http://${host}:${port}/mcp`);
}
export async function connect(t: TestContext, endpoint: URL, authorization: string) {
  const client = new Client({ name: "crm-rfc-0005-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } });
  t.after(() => client.close());
  await client.connect(transport);
  return { client, transport };
}
