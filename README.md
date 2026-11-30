<p align="center">
  <strong>OpenClaw</strong> <em>CRM</em>
</p>

<p align="center">
  The CRM your AI agent already knows how to use.<br>
  Open-source. Self-hosted. Connect your OpenClaw Bot in 2 minutes.
</p>

<p align="center">
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License"></a>
  <a href="https://github.com/giorgosn/openclaw-crm/stargazers"><img src="https://img.shields.io/github/stars/giorgosn/openclaw-crm?style=social" alt="GitHub Stars"></a>
  <img src="https://img.shields.io/badge/TypeScript-100%25-3178C6" alt="TypeScript">
  <img src="https://img.shields.io/badge/Next.js-15-000000" alt="Next.js 15">
</p>

<p align="center">
  <a href="https://openclaw-crm.402box.io">Live Demo</a> · <a href="https://openclaw-crm.402box.io/docs">Docs</a> · <a href="https://openclaw-crm.402box.io/llms-api.txt">API Reference</a>
</p>

---

## Why OpenClaw CRM

Most CRMs are closed-source, expensive, and impossible for AI agents to work with natively. OpenClaw CRM is different: it ships with a full REST API, machine-readable docs, and first-class OpenClaw Bot integration. Your AI agent can search contacts, create deals, update records, and manage tasks without any glue code.

Self-host the CRM database on your infrastructure. Analytics and workspace AI are off by default. When used, optional integrations send data to their configured providers: AI sends chat history, schema, and tool results to the configured provider and selected model. Optional, consent-gated analytics applies only to the public landing page.

## OpenClaw Bot Integration

OpenClaw CRM plugs directly into your [OpenClaw Bot](https://openclaw-crm.402box.io/docs#openclaw-bot). Generate a SKILL.md and config from **Settings > OpenClaw**, drop them into your bot's skills folder, and your agent can manage your CRM through natural language.

- 40+ REST API endpoints your bot can call
- Bearer token auth with `oc_sk_` prefix API keys
- Machine-readable docs at [`/llms-api.txt`](https://openclaw-crm.402box.io/llms-api.txt) and [`/openapi.json`](https://openclaw-crm.402box.io/openapi.json)

## Features

### CRM over MCP

Connect an MCP client to the optional [Streamable HTTP service](apps/mcp/README.md) for search, record reads and writes, object schemas, and workspace rename. It uses the same workspace API keys and permissions as REST.

### Core CRM

- **People & Companies**: contacts and organizations with 17 attribute types (text, number, currency, date, select, status, rating, email, phone, domain, location, personal name, record references, and more)
- **Deals & Pipeline**: drag-and-drop Kanban boards with customizable stages
- **Table View**: sortable, filterable data tables with inline editing
- **Record Detail**: full record pages with related records, activity timeline, notes, and tasks
- **Lists**: custom filtered collections with list-specific attributes
- **Notes**: rich text editor with auto-save, linked to any record
- **Tasks**: deadlines, assignees, record linking, completion tracking
- **Search**: full-text search across all records with `Ctrl+K` command palette
- **CSV Import/Export**: bulk import with column mapping and type coercion
- **Filtering & Sorting**: compound filters (AND/OR) with attribute-type-aware operators
- **Custom Objects**: create your own object types beyond People, Companies, and Deals
- **Notifications**: in-app notification system
- **Dark & Light Mode**: theme support throughout
- **Responsive**: mobile-friendly with collapsible sidebar

### Built-in AI Chat Agent

Talk to your CRM data in plain English. Use [OpenRouter](https://openrouter.ai) or configure a compatible Chat Completions or Responses endpoint.

- 8 read tools (auto-execute): search records, list objects, get record details, list tasks, get notes, browse lists
- 5 write tools (require confirmation): create/update/delete records, create tasks, create notes
- Streaming responses with token-by-token output
- Multi-round tool calling (up to 10 rounds per message)
- Dynamic system prompt built from your workspace schema
- Configurable model selection per workspace

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 15 (App Router) |
| Language | TypeScript |
| Database | PostgreSQL 16 |
| ORM | Drizzle ORM |
| Auth | Better Auth |
| UI | shadcn/ui + Tailwind CSS v4 |
| Tables | TanStack Table v8 |
| Kanban | dnd-kit |
| Rich Text | TipTap |
| AI | OpenRouter or a compatible Chat Completions / Responses provider |
| Monorepo | Turborepo + pnpm |

### Optional Keycloak sign-in

Set `KEYCLOAK_ISSUER` (HTTPS realm URL) and `KEYCLOAK_CLIENT_SECRET`. In Keycloak, use a confidential `openclaw-crm` client with Authorization Code, PKCE S256 and the exact `<CRM origin>/api/auth/oauth2/callback/keycloak` redirect URI. Assign the `basic`, `profile` and `email` default scopes. Add an `oidc-group-membership-mapper` to the client's dedicated scope with claim `groups`, full paths off and UserInfo enabled. Grant access through `openclaw-crm-users`.

Sign in to CRM with the existing password, revisit `/login`, and choose **Link Keycloak to this account**. Then sign out and use **Sign in with Keycloak**. The app checks membership from Keycloak UserInfo for both linking and sign-in. OIDC does not create CRM users or link them automatically by email. Password sign-in remains available independently; set `DISABLE_PASSWORD_SIGNUP=true` to prevent self-registration.

## Prerequisites

- **Node.js** 20+
- **pnpm** 9+
- **PostgreSQL** 16+ (or use Docker)

## Quick Start

### 1. Clone and install

```bash
git clone https://github.com/giorgosn/openclaw-crm.git
cd openclaw-crm
pnpm install
```

### 2. Set up environment

```bash
cp .env.example .env
# Set two distinct random values in .env; run this once for each secret:
openssl rand -hex 32
cp .env apps/web/.env
```

Set `POSTGRES_PASSWORD` and `BETTER_AUTH_SECRET` in the root `.env` before starting Compose. In `apps/web/.env`, also set `DATABASE_URL` with the matching password and set both app URLs to `http://localhost:3001` for `pnpm dev`.

### 3. Start PostgreSQL

Using Docker (recommended):

```bash
docker compose up db -d
```

Or use an existing PostgreSQL instance and update `DATABASE_URL` in `.env`.

### 4. Apply database migrations

```bash
pnpm db:migrate
```

### 5. Seed default data

Seeds workspace, standard objects (People, Companies, Deals), and deal stages:

```bash
pnpm db:seed
```

### 6. Start development server

```bash
pnpm dev
```

Open [http://localhost:3001](http://localhost:3001) and create an account.

## Docker Deployment

### Development

```bash
docker compose up
```

This starts PostgreSQL and the Next.js dev server.

### Production

```bash
# Set POSTGRES_PASSWORD, BETTER_AUTH_SECRET and NEXT_PUBLIC_APP_URL in .env first.
# Apply migrations with pnpm db:migrate from a trusted host with DB access.
# Build and run
docker compose -f docker-compose.prod.yml up --build -d
```

Generate a URL-safe PostgreSQL password and a separate auth secret (for example, run `openssl rand -hex 32` twice). The bundled production PostgreSQL uses the private Compose network and `DATABASE_SSL=disable`; leave `DATABASE_SSL` unset for external production databases so the app requires TLS. For the first installation, start with an empty database and apply the checked-in migrations before routing traffic to the app. Do not use `db:push` to provision it. If the database unexpectedly contains application tables or data, stop and verify its origin rather than overwriting it. See `.env.example` for configuration and the [tenant cutover runbook](docs/rfc/0001-tenant-cutover.md) only for existing installations.

## AI Chat Setup

Choose one mode for the built-in chat:

- **Per-workspace OpenRouter keys:** leave the four `OPENAI_*` settings below empty and provision `OPENROUTER_KEY_<HASH>` in the `web` process following the [cutover runbook](docs/rfc/0001-openrouter-cutover.md). For Compose, pass the actual per-workspace variable names to `web` via an override or service-level `env_file`. Leave `CRM_AI_PROVIDER_REVISION` empty only for an unchanged legacy deployment.
- **Shared provider:** set `OPENAI_BASE_URL` (an HTTPS API root including its prefix, e.g. `https://api.openai.com/v1`, not a method URL), `OPENAI_API_KEY` for that endpoint, and a non-secret `CRM_AI_PROVIDER_REVISION` (e.g. a UUID). Optionally set `OPENAI_API_MODE=chat_completions` (default) or `responses`. Chat Completions uses `max_completion_tokens` for connection checks and titles by default; set `OPENAI_CHAT_TOKEN_LIMIT_FIELD=max_tokens` if the proxy expects the older field. Leave that setting empty in Responses mode. Both Compose files explicitly pass these settings to `web`; `--env-file` alone supplies interpolation values, not container environment variables. For local Next development, configure `apps/web/.env`. Keep keys in the server's secret store, not in the UI or git. Usage limits and costs are shared across workspaces in shared mode.

Recreate `web` after changing its environment. In **Settings > AI**, a workspace admin reviews the destination and disclosure, enters the exact model ID, explicitly enables AI, saves, and tests the connection. The connection test only verifies text generation; also verify a read tool and a confirmed write in a test workspace before sending real data. `store: false` in Responses does not replace checking the provider's data retention policy.

A partial or invalid shared configuration will not fall back to OpenRouter. Set a fresh `CRM_AI_PROVIDER_REVISION` on every destination or protocol change, including rollbacks; never reuse a revision from an earlier deployment. Keep it unchanged for key rotation alone. To roll back to legacy OpenRouter, clear all four `OPENAI_*` settings, restore the per-workspace keys, and recreate `web` with a fresh revision. Each workspace must explicitly enable AI for the new revision. Pending writes from earlier revisions cannot be approved; reject them and ask the agent again. Existing CRM changes are not undone. See [RFC-0007](docs/rfc/0007-crm-ai-provider.md).

## Project Structure

```
openclaw-crm/
├── apps/web/                  # Next.js application
│   ├── src/
│   │   ├── app/               # App Router pages & API routes
│   │   │   ├── (auth)/        # Login, Register
│   │   │   ├── (dashboard)/   # All authenticated pages
│   │   │   ├── chat/          # AI chat interface
│   │   │   ├── docs/          # Documentation page
│   │   │   └── api/v1/        # REST API endpoints
│   │   ├── components/        # React components
│   │   ├── db/                # Drizzle schema, migrations, seed
│   │   ├── lib/               # Auth, utils, query builder
│   │   └── services/          # Business logic layer
│   ├── public/                # Static assets, API docs
│   │   ├── llms.txt           # Product overview for LLMs
│   │   ├── llms-api.txt       # Concise API reference
│   │   ├── llms-full.txt      # Full product + API docs
│   │   └── openapi.json       # OpenAPI specification
│   └── e2e/                   # Playwright E2E tests
├── packages/shared/           # Shared types & constants
├── docker-compose.yml         # Dev Docker config
├── docker-compose.prod.yml    # Production Docker config
└── Dockerfile                 # Multi-stage production build
```

## API

REST API at `/api/v1/` with Bearer token authentication.

| Endpoint | Methods | Description |
|----------|---------|-------------|
| `/api/v1/objects` | GET, POST | List/create objects |
| `/api/v1/objects/:slug` | GET, PATCH, DELETE | Object CRUD |
| `/api/v1/objects/:slug/attributes` | GET, POST | Manage attributes |
| `/api/v1/objects/:slug/records` | GET, POST | List/create records |
| `/api/v1/objects/:slug/records/query` | POST | Filter/sort records |
| `/api/v1/objects/:slug/records/:id` | GET, PATCH, DELETE | Record CRUD |
| `/api/v1/objects/:slug/records/import` | POST | Bulk CSV import |
| `/api/v1/lists` | GET, POST | List/create lists |
| `/api/v1/lists/:id` | GET, PATCH, DELETE | List CRUD |
| `/api/v1/lists/:id/entries` | GET, POST | List entries |
| `/api/v1/notes` | GET, POST | Notes |
| `/api/v1/tasks` | GET, POST | Tasks |
| `/api/v1/search` | GET | Full-text search |
| `/api/v1/workspace` | GET, PATCH | Workspace settings |
| `/api/v1/workspace-members` | GET, POST | Member management |
| `/api/v1/notifications` | GET | Notifications |
| `/api/v1/api-keys` | GET, POST | API key management |
| `/api/v1/chat/completions` | POST | AI chat (SSE stream) |
| `/api/v1/chat/conversations` | GET, POST | Chat conversations |
| `/api/v1/chat/tool-confirm` | POST | Approve/reject AI writes |

Full API documentation at [`/llms-api.txt`](https://openclaw-crm.402box.io/llms-api.txt) and [`/openapi.json`](https://openclaw-crm.402box.io/openapi.json).

## Database Schema

Uses a **Typed EAV** (Entity-Attribute-Value) pattern where `record_values` has typed columns (`text_value`, `number_value`, `date_value`, `timestamp_value`, `boolean_value`, `json_value`, `referenced_record_id`) enabling native SQL filtering and indexing on each type.

## Running Tests

```bash
cd apps/web

# Run E2E tests
pnpm test:e2e

# Run E2E tests with UI
pnpm test:e2e:ui
```

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md) for setup instructions and guidelines.

## License

MIT
