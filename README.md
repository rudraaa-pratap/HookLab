# HookLab

**Inspect, replay, test, and deliver webhooks — self-hosted and open source.**

HookLab is an open-source, self-hostable developer platform for receiving, inspecting, testing, and replaying HTTP webhooks without relying on a paid hosted debugging service.

---

## What HookLab Does

- **Unique Capture Endpoints:** Generate project-scoped webhook ingest URLs (`hl_ep_...`), rotate tokens cleanly, or revoke compromised endpoints immediately.
- **Lossless Webhook Ingestion:** Captures raw request bytes (`bytea`), headers, query parameters, HTTP method, SHA-256 checksum, and detected event types (`x-event-type`, `x-github-event`, `x-shopify-topic`, or JSON `type`/`event`), including malformed JSON and binary payloads.
- **Real-Time Event Inbox & Inspector:** Stream new events live over Server-Sent Events (powered by PostgreSQL `LISTEN/NOTIFY`), filter/search with keyset pagination, and inspect formatted JSON, raw UTF-8/base64 payloads, headers, and query params.
- **Manual Replay & SSRF Protection:** Replay or duplicate captured events to staging or local endpoints with DNS-pinned SSRF protection (`local` and `strict` policy modes, metadata/private IP blocking, hop-by-hop header stripping, bounded 64 KB response previews, and full `delivery_attempts` history).
- **Security by Default:** Fastify-owned HTTP-only `SameSite=Lax` sessions (`scrypt` password hashing), `Origin`/`Referer` CSRF protection, AES-256-GCM encrypted endpoint tokens, and automatic sensitive-header redaction (`authorization`, `cookie`, `set-cookie`, `x-api-key`, etc.).

---

## Tech Stack & Architecture

HookLab is a `pnpm` + Turborepo TypeScript monorepo:

- **`apps/web`** — Next.js App Router dashboard proxying `/api/*` to the backend for same-origin sessions and SSE.
- **`apps/api`** — Fastify API (`fastify-type-provider-zod`, `@fastify/swagger`, Pino structured logging with redaction, `undici` DNS-pinned replay client).
- **`packages/database`** — PostgreSQL 17 + Drizzle ORM schema and migrations (`users`, `sessions`, `projects`, `capture_endpoints`, `events`, `event_bodies`, `delivery_attempts`).
- **`packages/shared`** — Shared Zod environment validation and domain constants.
- **`packages/config`** — Shared TypeScript and ESLint configuration.

---

## Quick Start (Docker Compose)

1. Copy the example environment file and customize secrets if needed:

   ```bash
   cp .env.example .env
   ```

2. Build and start PostgreSQL, the Fastify API, and the Next.js web app:

   ```bash
   docker compose up --build
   ```

3. Open the dashboard at `http://localhost:3000` (API runs on `http://localhost:4000`, Swagger OpenAPI spec at `/api/v1/openapi.json`).

---

## Local Development

**Prerequisites:** Node.js `>=22`, `pnpm` `>=9`, and PostgreSQL 17 (e.g., via `docker compose up -d db`).

```bash
pnpm install
cp .env.example .env
pnpm db:migrate
pnpm dev
```

Useful workspace commands:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

---

## Environment Configuration

Key variables (see [`.env.example`](.env.example)):

| Variable | Description | Default |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://hooklab:hooklab@localhost:5432/hooklab` |
| `AUTH_SECRET` | Session signing secret (min 32 chars) | — |
| `TOKEN_ENCRYPTION_KEY` | AES-256-GCM key for endpoint capture URLs (min 32 chars) | — |
| `REPLAY_POLICY_MODE` | `local` (allows loopback for dev) or `strict` (blocks private/loopback IPs) | `local` in dev / `strict` in prod |
| `REPLAY_ALLOWLIST_HOSTS` | Comma-separated host allowlist for `strict` replay mode | `""` |
| `EVENT_BODY_MAX_BYTES` | Maximum captured payload size in bytes | `1048576` (1 MiB) |
| `EVENT_RETENTION_DAYS` | Default event retention window in days | `7` |
| `ALLOW_SIGNUP` | Enable or disable public registration | `true` |

---

## Project Docs

- [Product Specification (`descr.md`)](descr.md)
- [Phased Execution Plan (`plan.md`)](plan.md)
