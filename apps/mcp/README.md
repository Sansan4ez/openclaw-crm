# OpenClaw CRM MCP

This optional Node.js 22 service implements [RFC-0005](../../docs/rfc/0005-crm-mcp.md) without a database connection. Run CRM locally first, then from the repository root:

```sh
corepack pnpm install --frozen-lockfile
CRM_BASE_URL=http://127.0.0.1:3001 corepack pnpm --filter @openclaw-crm/mcp start
```

The default MCP URL is `http://127.0.0.1:8081/mcp`. `MCP_HOST` and `MCP_PORT` set the listener; `CRM_BASE_URL` is the fixed HTTP(S) origin of CRM. For the private NixOS pilot the client URL is `https://openclaw-crm.tail3c4823.ts.net/mcp` once deployed. Do not expose this service or transmit keys over public plain HTTP.

Configure a **Streamable HTTP** client with that URL and `Authorization: Bearer <key>` on **every** request. Create the key under **Settings → API Keys** in the test workspace and store it in the client's secret store. Don't put the key in tool arguments. The tested Node SDK client is `@modelcontextprotocol/sdk@1.32.2`, negotiating `2025-11-25` with FastMCP `4.30.2`. The adapter uses stateless HTTP, no legacy `/sse` or stdio. Check protocol negotiation and headers with your actual client before rollout.

| Tool | Arguments | REST scope |
| --- | --- | --- |
| `search_crm` | `query`, optional `limit` (1–50; default 20) | `crm:read` |
| `get_record` | `object_slug`, `record_id` | `crm:read` |
| `describe_object` | `object_slug` | `crm:read` |
| `create_record` | `object_slug`, `values` | `crm:write` |
| `update_record` | `object_slug`, `record_id`, `values` | `crm:write` |
| `rename_workspace` | `name` | `workspace:admin` + current admin role |

Use both `object_slug` and `record_id` from a record hit; list hits have `list_id` instead. Call `describe_object` to discover attribute slugs, types, options/statuses and multiplicity. Use **attribute slugs**, not display labels, as keys in `values`, e.g. `{"name":"Example Co"}` for a company. Send arrays for multiselect fields and record IDs for reference fields. See the [REST contract](../web/public/openapi.json) for field representations. For a write-only key, get field definitions from CRM settings or separately via read access; the adapter does not perform a hidden read before writes. An update changes only supplied fields.

`tools/list` is a catalog, not an authorization check. CRM validates the key, workspace, current role and scope on each data call. A well-formed but revoked/expired key can initialize and list tools but cannot call CRM. A POST to `/mcp` without a correctly formatted header is rejected with `401`. A REST denial or service error appears as a tool error; the adapter does not follow redirects or retry writes.

```sh
corepack pnpm --filter @openclaw-crm/mcp test
```

The CI security workflow also runs `apps/web/e2e/mcp-parity.test.mts` against Next.js and a migrated disposable PostgreSQL database. It compares MCP with direct REST using the same keys, including cross-workspace denial by known record ID and lifecycle changes.
