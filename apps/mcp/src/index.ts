import { createServer, startServer } from "./server.ts";

try {
  const port = Number(process.env.MCP_PORT ?? "8081");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid MCP_PORT");
  const server = createServer(process.env.CRM_BASE_URL ?? "http://127.0.0.1:3001");
  await startServer(server, process.env.MCP_HOST || "127.0.0.1", port);
  console.info(`OpenClaw CRM MCP listening on port ${port} at /mcp`);
  const shutdown = () => void server.stop().catch(() => {
    console.error("Could not stop OpenClaw CRM MCP cleanly");
    process.exitCode = 1;
  });
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
} catch {
  // Never print a raw startup exception; URLs and headers can contain secrets.
  console.error("Could not start OpenClaw CRM MCP; check CRM_BASE_URL, MCP_HOST and MCP_PORT");
  process.exitCode = 1;
}
