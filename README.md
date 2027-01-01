# HookLab

**Inspect, replay, test, and deliver webhooks — self-hosted and open source.**

HookLab is an open-source, self-hostable developer platform for receiving, inspecting, testing, and replaying HTTP webhooks without relying on a paid hosted debugging service.

---

## What HookLab Does

- **Unique Capture Endpoints:** Generate project-scoped webhook ingest URLs (`hl_ep_...`), rotate tokens cleanly, or revoke compromised endpoints immediately.
- **Lossless Webhook Ingestion:** Captures raw request bytes (`bytea`), headers, query parameters, HTTP method, SHA-256 checksum, and detected event types (`x-event-type`, `x-github-event`, `x-shopify-topic`, or JSON `type`/`event`), including malformed JSON and binary payloads.
- **Real-Time Event Inbox & Inspector:** Stream new events live over Server-Sent Events (powered by PostgreSQL `LISTEN/NOTIFY`), filter/search with keyset pagination, and inspect formatted JSON, raw UTF-8/base64 payloads, headers, and query params.
- **Manual Replay Workbench & SSRF Protection:** Edit method, headers, and JSON/raw payloads, export dynamic `curl` commands, and replay or duplicate captured events with DNS-pinned SSRF protection (`local` and `strict` policy modes, metadata/private IP blocking, hop-by-hop header stripping, bounded 64 KB response previews, and full `delivery_attempts` history).
- **Automated Retention & Security by Default:** Advisory-locked batched retention cleanup (`EVENT_RETENTION_DAYS` / per-project `retentionDays`), Fastify-owned HTTP-only `SameSite=Lax` sessions (`scrypt` password hashing), `Origin`/`Referer` CSRF protection, AES-256-GCM encrypted endpoint tokens, and automatic sensitive-header redaction.

---

## Architecture

```mermaid
flowchart LR
  Provider["Webhook Sender (Stripe, GitHub, curl)"] -->|"POST /ingest/:token"| API
  Browser["Developer Browser"] -->|"HTTP & SSE (/api/*)"| Web["Next.js App Router (apps/web :3000)"]
  Web -->|"Internal Proxy (/api/*)"| API["Fastify API (apps/api :4000)"]
  API -->|"Drizzle ORM + Raw Bytea"| DB[("PostgreSQL 17 (packages/database)")]
  DB -->|"LISTEN/NOTIFY (hooklab_events)"| API
  API -->|"DNS-Pinned SSRF Guard (undici)"| Target["Local or Staging Receiver"]
```

HookLab is a `pnpm` + Turborepo TypeScript monorepo:

| Package / App       | Responsibility                                                                                                                                                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`          | Next.js 15 App Router dashboard (`output: 'standalone'`), proxying `/api/*` to `API_INTERNAL_URL` for same-origin session cookies and SSE streams, plus CodeMirror 6 replay editor and Playwright E2E suite.                                                               |
| `apps/api`          | Fastify 5 API (`fastify-type-provider-zod`, `@fastify/swagger`, `@fastify/helmet`, `@fastify/rate-limit`, Pino structured logging with secret redaction), `undici` DNS-pinned replay client, PostgreSQL `LISTEN/NOTIFY` EventBus, and advisory-locked retention scheduler. |
| `packages/database` | PostgreSQL 17 + Drizzle ORM schema and migrations (`users`, `sessions`, `projects`, `capture_endpoints`, `events`, `event_bodies`, `delivery_attempts`).                                                                                                                   |
| `packages/shared`   | Shared Zod environment validation (`parseApiEnv`, `parseWebEnv`) and protocol/security constants.                                                                                                                                                                          |
| `packages/config`   | Shared ESLint, Prettier, and TypeScript configuration.                                                                                                                                                                                                                     |

---

## Quick Start (Docker Compose)

Launch the entire stack (PostgreSQL 17, Fastify API with automatic Drizzle migrations, and Next.js web dashboard) in three commands:

```bash
cp .env.example .env
docker compose up --build
```

Then open [http://localhost:3000](http://localhost:3000).

> **Note:** For production deployments, replace `AUTH_SECRET` and `TOKEN_ENCRYPTION_KEY` in `.env` with distinct random 32+ character secrets (`parseApiEnv` rejects the example placeholders when `NODE_ENV=production`) and set `REPLAY_POLICY_MODE=strict`.

- **Web Dashboard:** `http://localhost:3000`
- **API Base URL:** `http://localhost:4000`
- **Health / Readiness:** `GET http://localhost:4000/health` and `GET http://localhost:4000/ready`
- **OpenAPI Spec:** `GET http://localhost:4000/api/v1/openapi.json`

---

## Complete Test & Demo Workflow

Once HookLab is running (via Docker Compose or `pnpm dev`):

1. **Register & Create Endpoint:**
   - Open `http://localhost:3000/register` and create your account (automatically creates `Default Project`).
   - Go to **Endpoints** -> **New Endpoint**, name it `payments-dev`, and copy its capture URL (`http://localhost:4000/ingest/hl_ep_...`).

2. **Send a Sample Webhook:**

   ```bash
   curl -i -X POST "http://localhost:4000/ingest/hl_ep_YOUR_TOKEN?source=stripe&attempt=1" \
     -H "Content-Type: application/json" \
     -H "X-Event-Type: payment.succeeded" \
     -H "Authorization: Bearer sk_live_demo_secret" \
     -d '{"event":"payment.succeeded","paymentId":"pay_demo_123","amount":499,"currency":"usd"}'
   ```

   The API returns HTTP `202` with `{ "ok": true, "eventId": "..." }`.

3. **Inspect Live in the Dashboard:**
   - Open **Events** (`http://localhost:3000/events`); the new `payment.succeeded` event arrives in real time over SSE without refreshing.
   - Click the event to inspect the formatted **Body**, **Headers** (note `authorization` is masked as `[REDACTED]` per project policy), **Query**, and **Raw & Metadata** tabs.

4. **Replay to a Local Receiver:**
   - Start a local echo receiver (for example `npx http-echo-server 9001` or any local HTTP server).
   - Click **Replay** on the event, enter `http://localhost:9001/webhook`, optionally edit the JSON payload or headers in CodeMirror, and click **Send Replay**.
   - Inspect the live response preview and verify the recorded delivery attempt in the **Attempts** timeline.

5. **Revoke & Clean Up:**
   - In **Endpoints**, revoke `payments-dev` and re-run the `curl` command — ingestion now returns HTTP `404`.
   - Delete events individually from the inspector or run retention cleanup manually with `pnpm --filter @hooklab/api retention:run`.

---

## Security Model (`REPLAY_POLICY_MODE` & Hardening)

### Outbound Replay SSRF Protection

Manual webhook replays are executed server-side by `apps/api/src/services/replay-client.ts` using the DNS-pinned guard in `apps/api/src/services/ssrf-guard.ts`:

- **`REPLAY_POLICY_MODE=local`** (default when `NODE_ENV` is `development` or `test`):
  - Permits public unicast IPs, loopback addresses (`127.0.0.1`, `::1`, `localhost`), and `host.docker.internal` for local development/testing.
  - Still blocks link-local ranges (`169.254.0.0/16`, `fe80::/10`), cloud metadata endpoints (`169.254.169.254`, `169.254.170.2`, `100.100.100.200`, `fd00:ec2::254`, `metadata.google.internal`, `metadata.goog`), unspecified/multicast/broadcast addresses, private LAN CIDRs (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`), and IPv6 zone identifiers (`%`).
- **`REPLAY_POLICY_MODE=strict`** (default when `NODE_ENV=production`):
  - Blocks **all** loopback, private, carrier-grade NAT, link-local, and metadata IP ranges (including IPv4-mapped IPv6 addresses like `::ffff:127.0.0.1`), unless explicitly listed in `REPLAY_ALLOWLIST_HOSTS`.
- **`REPLAY_ALLOWLIST_HOSTS`:**
  - Comma-separated hostnames, IPs, or CIDRs (e.g., `staging-api.internal,10.20.0.0/16`) that are allowed even in `strict` mode — except always-blocked cloud metadata, link-local, unspecified, and multicast ranges, which can never be allowlisted.
- **DNS Pinning & Request Hygiene:**
  - Resolves DNS once via `dns.lookup(..., { all: true, verbatim: true })`, validates **every** returned address against the SSRF policy, and pins an `undici` `Agent` directly to the verified IP while preserving SNI and `Host` headers to prevent DNS rebinding (TOCTOU) attacks.
  - Only `http:` and `https:` schemes without embedded `user:pass@` URL credentials are permitted.
  - HTTP redirects are disabled (`maxRedirections: 0`).
  - Hop-by-hop headers (`host`, `content-length`, `connection`, `transfer-encoding`, `upgrade`, etc.) are stripped, while `X-HookLab-Replay: true` and `X-HookLab-Event-Id` are attached.
  - Response previews are streamed with a hard 64 KiB (`65,536` bytes) cap, and sensitive query parameters/credentials in stored destination URLs are redacted.

### Platform & Data Security

- **Capture Tokens:** Raw tokens (`hl_ep_...`) are hashed with SHA-256 for fast O(1) ingest lookup and stored encrypted with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`) so users can copy the URL from the dashboard without exposing plaintext tokens at rest.
- **Authentication & CSRF:** Passwords use per-user salted `scrypt`; sessions use opaque HTTP-only `SameSite=Lax` cookies (`hooklab_session`, 7-day TTL) stored as SHA-256 hashes in PostgreSQL; all state-changing routes verify `Origin`/`Referer` against `APP_BASE_URL`. Set `ALLOW_SIGNUP=false` to close public registration after creating admin accounts.
- **Header & Log Redaction:** Sensitive headers (`authorization`, `cookie`, `set-cookie`, `proxy-authorization`, `x-api-key`, `x-auth-token`) are masked in API/UI responses by default (`redactSensitiveHeaders` per project) and redacted in Pino logs along with `/ingest/:token` URL paths, passwords, and secrets.
- **HTTP Hardening:** `@fastify/helmet` enforces restrictive CSP (`default-src 'none'; frame-ancestors 'none'`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and HSTS when `API_BASE_URL` uses HTTPS.

---

## Environment Configuration

All API environment variables are validated at startup by `packages/shared/src/env.ts` (`parseApiEnv` / `parseWebEnv`). See [`.env.example`](.env.example).

| Variable                      | Description                                                                                              | Default                                               |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `NODE_ENV`                    | Runtime mode (`development`, `test`, `production`)                                                       | `development`                                         |
| `WEB_PORT`                    | Port for Next.js web server                                                                              | `3000`                                                |
| `API_PORT`                    | Port for Fastify API server                                                                              | `4000`                                                |
| `API_HOST`                    | Bind address for Fastify API server                                                                      | `0.0.0.0`                                             |
| `DATABASE_URL`                | PostgreSQL connection string (required)                                                                  | `postgresql://hooklab:hooklab@localhost:5432/hooklab` |
| `AUTH_SECRET`                 | Session secret (min 32 chars; placeholder rejected in `production`)                                      | —                                                     |
| `TOKEN_ENCRYPTION_KEY`        | AES-256-GCM key for endpoint capture URLs (min 32 chars; must differ from `AUTH_SECRET` in `production`) | —                                                     |
| `APP_BASE_URL`                | Public browser origin used for CSRF validation and SSR links                                             | `http://localhost:3000`                               |
| `API_BASE_URL`                | Public API origin used to build displayed `/ingest/:token` URLs                                          | `http://localhost:4000`                               |
| `API_INTERNAL_URL`            | Internal API URL used by `apps/web` server components and `/api/*` rewrite proxy                         | `http://localhost:4000`                               |
| `NEXT_PUBLIC_APP_NAME`        | Application brand name rendered in the UI                                                                | `HookLab`                                             |
| `EVENT_BODY_MAX_BYTES`        | Maximum captured request body size in bytes (max 10 MiB)                                                 | `1048576` (1 MiB)                                     |
| `EVENT_RETENTION_DAYS`        | Default event retention window in days (`1`–`365`)                                                       | `7`                                                   |
| `RETENTION_INTERVAL_MS`       | Background retention cleanup interval in milliseconds (`1000`–`604800000`)                               | `3600000` (60 min)                                    |
| `RETENTION_BATCH_SIZE`        | Max rows deleted per batch in retention loop (`10`–`10000`)                                              | `1000`                                                |
| `INGEST_RATE_LIMIT_MAX`       | Max requests per ingest token per rate-limit window                                                      | `120`                                                 |
| `INGEST_RATE_LIMIT_WINDOW_MS` | Rate-limit window for `/ingest/:token` in milliseconds                                                   | `60000` (1 min)                                       |
| `CAPTURE_SOURCE_IP`           | Whether to record client `source_ip` on ingested events (`true`/`false`/`1`/`0`)                         | `true`                                                |
| `REPLAY_POLICY_MODE`          | Replay SSRF policy (`local` or `strict`)                                                                 | `local` (dev/test) / `strict` (prod)                  |
| `REPLAY_ALLOWLIST_HOSTS`      | Comma-separated hostnames, IPs, or CIDRs allowed in `strict` replay mode                                 | `""`                                                  |
| `ALLOW_SIGNUP`                | Allow new user registrations via `/register` and `/api/v1/auth/register`                                 | `true`                                                |
| `LOG_LEVEL`                   | Pino log level (`fatal`, `error`, `warn`, `info`, `debug`, `trace`)                                      | `info`                                                |
| `POSTGRES_USER`               | Postgres user used by `docker-compose.yml`                                                               | `hooklab`                                             |
| `POSTGRES_PASSWORD`           | Postgres password used by `docker-compose.yml`                                                           | `hooklab`                                             |
| `POSTGRES_DB`                 | Postgres database name used by `docker-compose.yml`                                                      | `hooklab`                                             |

---

## Local Development & Testing

**Prerequisites:** Node.js `>=22`, `pnpm` `>=9` (or Corepack), and PostgreSQL 17.

### 1. Start PostgreSQL & Migrate

```bash
cp .env.example .env
docker compose up -d db
pnpm install
set -a && source .env && set +a
pnpm db:migrate
```

Optional local seed data (`dev@hooklab.local` / `hooklab-dev-password` with a `payments-dev` endpoint):

```bash
pnpm db:seed
```

### 2. Run Dev Servers

```bash
pnpm dev
```

This starts both `@hooklab/api` (`http://localhost:4000`) and `@hooklab/web` (`http://localhost:3000`) via Turborepo.

### 3. Run Verification & Tests

```bash
# Formatting, linting, typechecking, and production build
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build

# Unit + integration tests (integration tests require Postgres 17 + migrations)
pnpm test

# Full-stack Playwright E2E suite (installs Chromium once, then runs against Postgres + API + Web)
pnpm --filter @hooklab/web exec playwright install chromium
pnpm --filter @hooklab/web test:e2e

# Manual retention cleanup pass
pnpm --filter @hooklab/api retention:run -- --batch-size=500
```

---

## Project Docs

- [Product Specification (`descr.md`)](descr.md)
- [Phased Execution Plan (`plan.md`)](plan.md)
