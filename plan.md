# HookLab — Phased Execution Plan

> **Goal:** Build an open-source, self-hostable webhook debugging, inspection, replay, and delivery platform using a pnpm + Turborepo TypeScript monorepo (`Next.js` + `Fastify` + `PostgreSQL` + `Drizzle ORM` + `Docker Compose`, followed by `Redis` + `BullMQ` in Release 2).

This plan operationalizes [descr.md](file:///Users/rudrapratap/HookLab/descr.md) and incorporates several architectural upgrades identified during specification review.

---

## 1. Key Architectural Improvements Over the Initial Spec

Before writing code, these design decisions resolve contradictions and subtle engineering risks in the initial spec:

1. **Unified MVP Scope (Capture + Inspect + Manual Replay):**
   - The initial spec mixed "Capture & Inspect" and "Replay" across Sections 5, 18, and 19.
   - **Decision:** Phases 0–4 deliver the complete MVP (Capture + Real-time Inspector + Manual Replay + SSRF Protection + Retention + E2E tests). Capture-and-Inspect is an intermediate milestone at the end of Phase 2.
2. **Single-Origin Session Auth Owned by Fastify:**
   - Instead of split-brain auth between Auth.js in Next.js and Fastify, **Fastify owns all authentication and session state** (`sessions` table in PostgreSQL, `crypto.scrypt` password hashing, HTTP-only `SameSite=Lax` signed session cookie).
   - **Next.js proxies `/api/*` to Fastify** via `next.config.ts` `rewrites` (and forwards cookies on SSR requests), avoiding CORS issues and making browser `EventSource` SSE connections strictly same-origin.
3. **O(1) Endpoint Token Lookup + Copyable Capture URLs:**
   - Salted password hashes (`argon2`/`scrypt`) cannot be indexed for `/ingest/:token` lookups.
   - **Decision:** Generate 256-bit random tokens prefixed with `hl_ep_`. Store `token_hash = sha256(token)` (unique index for O(1) lookup), `token_prefix` (for UI masking/logs), and `token_encrypted` (AES-256-GCM using `TOKEN_ENCRYPTION_KEY`) so users can copy the capture URL from the dashboard anytime without storing plaintext tokens in PostgreSQL. CLI `ApiKey` secrets remain `key_hash` + show-once.
4. **Lossless Raw Body Ingestion (`bytea` in `event_bodies`):**
   - Fastify's default JSON parser mutates whitespace/key order (breaking HMAC verification) and fails on malformed JSON or binary payloads. PostgreSQL `text` rejects `\x00` NUL bytes.
   - **Decision:** Register a scoped raw `Buffer` parser (`addContentTypeParser('*', { parseAs: 'buffer' })`) on `/ingest/*` only. Store `raw_body` (`bytea`) and `body_preview` (`text`) in a 1:1 `event_bodies` table so inbox list queries never scan large blobs.
5. **Non-Destructive Header Handling:**
   - Normalize header names to lowercase and preserve multi-value arrays. Track `redacted_header_keys` (`authorization`, `cookie`, `set-cookie`, `proxy-authorization`, `x-api-key`) and mask them in UI/exports by default, with an explicit per-project setting if a developer needs unredacted values for local replay debugging.
6. **PostgreSQL `LISTEN/NOTIFY` for SSE (Zero Extra Infra in MVP):**
   - An in-memory `EventEmitter` breaks if API and Worker are separate processes. Using PostgreSQL `LISTEN/NOTIFY` behind an `EventBus` interface supports multi-process SSE updates out of the box with `: keepalive` heartbeats every 25s, and migrates cleanly to Redis Pub/Sub if ever needed.
7. **SSRF Protection Compatible with Localhost Development (`REPLAY_POLICY_MODE`):**
   - Strict private/loopback blocking would break local dev replay (`localhost` / `host.docker.internal`).
   - **Decision:** Support two explicit modes:
     - `local` (dev default): Allows loopback / `host.docker.internal`, while **always blocking** cloud metadata IPs (`169.254.169.254`, `fd00:ec2::254`, `metadata.google.internal`) and link-local ranges.
     - `strict` (production default): Blocks all loopback, RFC1918 private, link-local, multicast, CGNAT (`100.64.0.0/10`), IPv6 ULA (`fc00::/7`), and IPv4-mapped IPv6 (`::ffff:127.0.0.1`) unless explicitly present in `REPLAY_ALLOWLIST_HOSTS`.
   - **DNS Rebinding Defense:** Use an `undici` custom `lookup` / dispatcher that resolves DNS, validates every returned IP against the active policy, and pins the validated IP on the actual socket connection (`redirect: 'manual'`).
8. **Typed API Contracts & Fast Testing:**
   - Use `fastify-type-provider-zod` + `@fastify/swagger` so Zod schemas drive request validation, response serialization, TypeScript types, and OpenAPI docs simultaneously.
   - Use `fastify.inject()` for API integration tests (fast, no port binding) and reserve real ephemeral `http.createServer` targets for outbound replay & SSRF tests.

---

## 2. Phase Overview

| Phase | Milestone | Outcome | Target Duration |
| --- | --- | --- | --- |
| **Phase 0** | Foundation & Monorepo | pnpm + Turborepo, Drizzle + Postgres, Fastify `/health`, Next.js shell, Docker Compose | 2–3 days |
| **Phase 1** | Capture Pipeline | Token security, lossless `/ingest/:token`, `events` + `event_bodies`, rate/size limits, tests | 3–4 days |
| **Phase 2** | Auth & Live Inspector | Session auth, projects, Endpoints UI, SSE Inbox, Two-column Event Inspector | 4–5 days |
| **Phase 3** | Replay Workbench (**MVP**) | DNS-pinned SSRF guard, outbound replay, `delivery_attempts`, JSON/Header editors, cURL export | 4–5 days |
| **Phase 4** | Hardening & Release | Batched retention job, Playwright E2E, CI workflow, security audit, README/docs | 2–3 days |
| **Phase 5** | Reliable Delivery (Rel 2) | Redis + BullMQ `apps/worker`, Saved Destinations, retry backoff+jitter, DLQ & recovery UI | 4–6 days |
| **Phase 6** | Power Features (Rel 3) | CLI, outbound localhost tunnel, signature helpers, attempt diff, Team RBAC, share links | 7–10 days |

---

## 3. Detailed Phase Execution Plan

### Phase 0 — Monorepo & Infrastructure Foundation

**Objective:** Establish a reproducible, type-safe workspace where `web`, `api`, and `db` boot cleanly together via `pnpm dev` and `docker compose up --build`.

#### Deliverables & Tasks

1. **Workspace & Tooling Setup**
   - Pin Node.js 22 LTS (`.nvmrc`, `package.json#engines`) and `pnpm`.
   - Configure `pnpm-workspace.yaml` (`apps/*`, `packages/*`) and `turbo.json` (`build`, `dev`, `lint`, `typecheck`, `test`, `db:migrate`).
   - Create `packages/config`:
     - `tsconfig.base.json` (strict TS, ESM `NodeNext` for backend, bundler for Next.js).
     - Shared ESLint flat config and Prettier config.

2. **Shared Validation & Env Package (`packages/shared`)**
   - Zod schemas for environment variables (`apiEnvSchema`, `webEnvSchema`) with fail-fast startup validation.
   - Shared domain constants (HTTP methods allowed on ingest, max body sizes, redacted header list, replay policy modes).

3. **Database Package (`packages/database`)**
   - Configure Drizzle ORM (`drizzle-orm/node-postgres`, `pg`, `drizzle-kit`).
   - Create initial schema (`users`, `sessions`, `projects`) and migration `0000_init.sql`.
   - Add `db:generate`, `db:migrate`, and `db:seed` scripts (optional local dev seed for default user/project).

4. **Fastify API Skeleton (`apps/api`)**
   - Bootstrap Fastify with Pino structured logger (configured with Pino `redact` for `req.headers.authorization`, `req.headers.cookie`, `password`, `token`).
   - Register `fastify-type-provider-zod`, `@fastify/swagger`, `@fastify/cookie`, `@fastify/helmet`.
   - Implement `GET /health` (liveness) and `GET /ready` (runs `SELECT 1` against Postgres).

5. **Next.js Dashboard Skeleton (`apps/web`)**
   - Initialize Next.js (App Router, TypeScript, Tailwind CSS v4/v3, shadcn/ui + Radix primitives).
   - Configure `next.config.ts` `rewrites` so `/api/:path*` proxies to `${API_INTERNAL_URL}/api/:path*`.
   - Create base app shell (dark-first theme with light toggle, sidebar navigation: Overview, Endpoints, Events, Activity, Settings; hide/badge unbuilt Release 2 items).

6. **Docker & Local Environment**
   - Create `.env.example` (matching updated `descr.md`).
   - Create `docker/api.Dockerfile`, `docker/web.Dockerfile`, and `docker-compose.yml` (`db` with healthcheck, `api` depending on `db` healthy, `web` depending on `api` healthy).

#### Phase 0 Verification Gate
- `pnpm install && pnpm typecheck && pnpm lint` succeeds with zero errors.
- `docker compose up --build` starts `db`, `api`, `web`; `GET http://localhost:4000/ready` returns `200 OK` with DB connected; `http://localhost:3000` renders the HookLab shell.

---

### Phase 1 — Core Webhook Ingestion & Storage Pipeline

**Objective:** Build a fast, lossless, size-bounded, rate-limited webhook capture pipeline with unit and integration tests.

#### Deliverables & Tasks

1. **Database Schema Expansion (`packages/database`)**
   - Enable `pg_trgm` extension in migration for fast text search on `body_preview`.
   - Add tables:
     - `capture_endpoints`: `id`, `project_id`, `name`, `token_hash` (unique), `token_prefix`, `token_encrypted`, `is_active`, `created_at`, `revoked_at`.
     - `events`: `id`, `project_id`, `endpoint_id`, `method`, `path`, `query` (JSONB), `headers` (JSONB), `redacted_header_keys` (`text[]`), `detected_event_type`, `content_type`, `source_ip` (`inet`, nullable), `received_at`, `body_size`, `body_sha256`, `is_binary`.
     - `event_bodies`: `event_id` (PK/FK `ON DELETE CASCADE`), `raw_body` (`bytea`), `body_preview` (`text`, nullable, max 4 KB).
   - Add indexes:
     - `events (project_id, received_at DESC, id DESC)` (keyset inbox pagination).
     - `events (endpoint_id, received_at DESC, id DESC)`.
     - `event_bodies` GIN trigram index on `body_preview`.

2. **Crypto & Sanitization Utilities (`apps/api/src/lib/`)**
   - `token.ts`:
     - Generate `hl_ep_` + 32 random bytes (`base64url`).
     - `hashToken(raw)` via SHA-256 hex.
     - `encryptToken(raw)` / `decryptToken(enc)` via AES-256-GCM with random 12-byte IV.
   - `headers.ts`:
     - Normalize header keys to lowercase; preserve string/string[] values.
     - Identify sensitive header keys (`authorization`, `cookie`, `set-cookie`, `proxy-authorization`, `x-api-key`, `x-auth-token`) for `redacted_header_keys`.
   - `event-detector.ts`:
     - Extract `detected_event_type` cleanly from `x-event-type`, `x-github-event`, `x-shopify-topic`, `stripe-signature` + JSON `type` or `event` field (only if valid UTF-8 JSON and under parse size cap).

3. **Ingestion Route (`apps/api/src/routes/ingest.ts`)**
   - Register in an encapsulated Fastify plugin scope so custom content-type parsing applies **only** to `/ingest/*`.
   - `addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: env.EVENT_BODY_MAX_BYTES }, ...)`: preserves exact raw bytes without `JSON.parse`.
   - Handle `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS` on `/ingest/:endpointToken` (and optionally `/ingest/:endpointToken/*` wildcard subpath capture so subpaths like `/ingest/:token/stripe` work and preserve `path`).
   - Validation flow:
     1. Compute `sha256(endpointToken)` -> lookup `capture_endpoints` where `is_active = true`.
     2. Return `404` for unknown or revoked tokens (avoid leaking whether a token existed vs was revoked to external callers).
     3. Apply `@fastify/rate-limit` per-endpoint and per-IP.
     4. Persist `events` + `event_bodies` inside a single DB transaction.
     5. Emit PostgreSQL `NOTIFY hooklab_events, '<json>'` containing only `{ type: 'event.created', eventId, projectId, endpointId }` (no payload secrets over `NOTIFY`).
     6. Return `202 Accepted` `{ ok: true, eventId, receivedAt }`.

4. **Tests (`apps/api/tests/`)**
   - Unit tests: token generation/hash/AES round-trip, header normalization & redaction key detection, event type extraction, binary vs UTF-8 detection, malformed JSON handling.
   - Integration tests (`fastify.inject()` against test Postgres):
     - Captures JSON, form-urlencoded, plain text, malformed JSON, and binary (`\x00\xff`) payloads verbatim.
     - Rejects invalid and revoked tokens with `404`.
     - Rejects payloads exceeding `EVENT_BODY_MAX_BYTES` with `413`.
     - Enforces rate limits (`429`).

#### Phase 1 Verification Gate
- `pnpm --filter @hooklab/api test` passes all unit and integration tests.
- Sending `curl` with raw JSON + custom headers to `/ingest/:token` persists exact `body_sha256` matching the sent bytes.

---

### Phase 2 — Authentication, Projects & Real-Time Dashboard Inspector

**Objective:** Deliver the complete Capture & Inspect experience: auth, projects, endpoint management, live SSE inbox, and the two-column Event Detail Inspector.

#### Deliverables & Tasks

1. **Authentication & Ownership (`apps/api/src/routes/auth.ts`, `middleware/auth.ts`)**
   - Endpoints:
     - `POST /api/v1/auth/register` (creates user + default project in a transaction, sets session cookie; rate-limited; configurable `ALLOW_SIGNUP` flag for locked-down self-hosting).
     - `POST /api/v1/auth/login` (verifies `crypto.scrypt` hash with `timingSafeEqual`, creates `sessions` row, sets `HttpOnly; SameSite=Lax; Path=/` cookie).
     - `POST /api/v1/auth/logout` (deletes session row, clears cookie).
     - `GET /api/v1/auth/me` (returns user + projects).
   - `requireAuth` preHandler + `requireProjectOwnership(projectId)` helper enforced on every `/api/v1/*` resource route.
   - CSRF defense: verify `Origin` / `Referer` header matches `APP_BASE_URL` on cookie-authenticated state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`).

2. **Project & Capture Endpoint APIs (`apps/api/src/routes/projects.ts`, `endpoints.ts`)**
   - `GET /api/v1/projects`, `POST /api/v1/projects`
   - `GET /api/v1/projects/:projectId/overview` (real computed counts: total events, events last 24h, active endpoints, replay success/failure counts, recent activity).
   - `GET /api/v1/projects/:projectId/endpoints` (returns `id`, `name`, `tokenPrefix`, decrypted `captureUrl` if enabled, `isActive`, `eventCount`, `createdAt`).
   - `POST /api/v1/projects/:projectId/endpoints` (creates endpoint, returns full capture URL).
   - `POST /api/v1/endpoints/:endpointId/rotate` (generates new token, updates hash/prefix/encrypted, invalidates old token immediately).
   - `POST /api/v1/endpoints/:endpointId/revoke` (sets `is_active = false`, `revoked_at = now()`).

3. **Event Query & SSE APIs (`apps/api/src/routes/events.ts`, `services/event-bus.ts`)**
   - `GET /api/v1/projects/:projectId/events`:
     - Keyset pagination (`cursor` encoding `{ receivedAt, id }`, `limit` max 100).
     - Filters: `endpointId`, `method`, `q` (matches UUID `id`, `detected_event_type`, or `body_preview` `ILIKE`), `from`, `to`, `sort` (`newest` | `oldest`).
     - Never selects `event_bodies.raw_body`.
   - `GET /api/v1/events/:eventId`:
     - Returns metadata + decoded UTF-8 body (or base64 + `isBinary: true` indicator) + masked headers by default (`?includeSensitive=true` only when project setting allows).
   - `DELETE /api/v1/events/:eventId`
   - `GET /api/v1/projects/:projectId/events/stream`:
     - Subscribes to `EventBus` (`pg` `LISTEN hooklab_events`), filters by authorized `projectId`, writes `event: event.created\ndata: {...}\n\n`, sends `: keepalive\n\n` every 25s, cleans up listener on `req.raw.on('close')`.

4. **Frontend Pages (`apps/web/app/`)**
   - `/login` & `/register` pages with validation and clear error states.
   - `/overview`: Computed metrics cards, active endpoints list, quick "Create Endpoint" modal.
   - `/endpoints`: Table with endpoint name, masked/copyable capture URL, status badge, event count, Rotate (with confirmation) & Revoke actions.
   - `/events`: High-density inbox table (method badge, endpoint name, detected event type, received relative+exact time, body size, latest attempt badge).
     - `useEventStream` hook using `EventSource` that prepends/fetches newly arrived events with a live "Connected" indicator and automatic reconnect.
     - Search bar + endpoint/method/date filters synced to URL query params.
   - `/events/[eventId]`: Two-column desktop inspector:
     - Left: Overview metadata + Attempts list (placeholder/empty state until Phase 3).
     - Right: Tabs for **Body** (pretty-printed JSON with syntax highlighting, or raw/hex view if non-JSON/binary), **Headers** (searchable table + reveal toggle for redacted headers if allowed), **Query**, **Raw** (HTTP request preview).
     - Copy buttons for Event ID, Body, and cURL command.

#### Phase 2 Verification Gate
- Cross-project authorization tests: User A cannot read, delete, or stream User B's project/endpoints/events (`403`/`404`).
- Rotating an endpoint token immediately causes the old URL to return `404` and the new URL to capture events.
- Live browser test: Opening `/events` and sending a `curl` webhook displays the new row within ~1 second without manual page refresh.

#### Phase 2 Part-Wise Execution Status
- [x] **Part 2.1 — Database Notification Helpers, Auth, CSRF & Projects API (Backend):** `packages/database` (`createPgClient`, Drizzle operators), `scrypt` password hashing, HTTP-only session auth (`/register`, `/login`, `/logout`, `/me`), `Origin`/`Referer` CSRF protection, `/api/v1/projects` (`GET`, `POST`, `PATCH`, `/overview`), and unit/integration tests.
- [x] **Part 2.2 — Capture Endpoints API, EventBus (`LISTEN/NOTIFY`), Event Query & SSE Stream (Backend):** `/api/v1/projects/:projectId/endpoints` (`GET`, `POST`), `/api/v1/endpoints/:endpointId/{rotate,revoke}`, `EventBus` service, keyset-paginated events query/detail/delete, `/events/stream` SSE, and integration tests.
- [x] **Part 2.3 — Web Auth Shell, Overview, Endpoints & Settings UI (Frontend):** `(auth)` (`/login`, `/register`) & `(dashboard)` layout split, SSR session checks, `/overview`, `/endpoints`, and `/settings`.
- [x] **Part 2.4 — Live Event Inbox, SSE Hook & Two-Column Event Inspector UI + Full Phase 2 Gate:** `useEventStream`, `/events` live inbox (search/filters/sort/keyset/shortcuts), `/events/[eventId]` two-column inspector, and end-to-end Phase 2 verification.

---

### Phase 3 — Manual Replay Workbench & SSRF Protection (MVP Complete)

**Objective:** Implement outbound event replay with strict DNS-pinned SSRF protection, attempt tracking, and the interactive Replay Workbench UI.

#### Deliverables & Tasks

1. **Database Schema (`packages/database`)**
   - Add `delivery_attempts` table:
     - `id`, `event_id` (FK `events`), `project_id`, `destination_url_redacted`, `request_method`, `request_headers` (JSONB), `request_body_size`, `status` (`pending` | `succeeded` | `failed`), `http_status` (nullable), `response_headers` (JSONB), `response_body_preview` (`text`, capped at 64 KB), `duration_ms`, `error_category` (`ssrf_blocked` | `timeout` | `network_error` | `http_error` | `invalid_url`, nullable), `error_message`, `created_at`, `completed_at`.
   - Index `(event_id, created_at DESC)`.

2. **SSRF-Safe Outbound HTTP Client (`apps/api/src/services/ssrf-guard.ts`, `replay-client.ts`)**
   - **URL Validation:** Only `http:` and `https:` schemes; reject embedded credentials (`user:pass@host`) or strip & redact before logging.
   - **IP Range Classifier (`ipaddr.js` or dedicated CIDR matcher):**
     - Always block cloud metadata (`169.254.169.254`, `169.254.170.2`, `fd00:ec2::254`, `metadata.google.internal`, `100.100.100.200`) and link-local (`169.254.0.0/16`, `fe80::/10`).
     - Normalize IPv4-mapped IPv6 (`::ffff:127.0.0.1` -> `127.0.0.1`) before checking ranges!
     - In `strict` mode: block loopback (`127.0.0.0/8`, `::1`), RFC1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), CGNAT (`100.64.0.0/10`), multicast/reserved, IPv6 ULA (`fc00::/7`), unless host matches `REPLAY_ALLOWLIST_HOSTS`.
     - In `local` mode: permit loopback & `host.docker.internal` while keeping metadata/link-local/other private blocks intact (or configurable).
   - **DNS-Pinned `undici` Request:**
     - Resolve DNS (`dns.lookup(..., { all: true })`), validate *every* returned IP, pick a valid IP, and pass a custom `lookup` function into an `undici.Agent` / `Client` so the TCP/TLS socket connects directly to that exact validated IP (eliminating DNS rebinding TOCTOU).
     - Set `maxRedirections: 0` (`redirect: 'manual'`) so redirects cannot bounce to internal IPs.
   - **Header Allow/Deny Policy:**
     - Strip hop-by-hop and transport headers (`host`, `content-length`, `connection`, `keep-alive`, `transfer-encoding`, `te`, `trailer`, `upgrade`, `proxy-*`).
     - Inject `X-HookLab-Replay: true` and `X-HookLab-Event-Id: <id>` headers.
   - **Timeouts & Bounded Response:**
     - Configurable timeout (default 10s, max 30s) via `AbortController`.
     - Stream response body and stop reading once `65536` bytes (64 KB) are buffered, marking `truncated: true` if larger.

3. **Replay API (`apps/api/src/routes/replay.ts`)**
   - `POST /api/v1/events/:eventId/replay`:
     - Validates `{ destinationUrl, method, headers, body, timeoutMs }` via Zod.
     - Creates `delivery_attempts` row (`pending`) -> runs `replayClient.send()` -> updates row (`succeeded` if 2xx, or `failed` with `http_status` / `error_category`) -> emits `attempt.updated` via `EventBus`.
     - Never mutates the original `events` / `event_bodies` record.
   - `GET /api/v1/events/:eventId/attempts`: returns attempt history newest-first.
   - `POST /api/v1/events/:eventId/duplicate`: clones event into a new editable replay draft or synthetic test event (or opens Replay Workbench pre-populated).

4. **Replay Workbench UI (`apps/web/`)**
   - Integrated slide-over or `/events/[eventId]/replay` panel:
     - Destination URL input (with policy mode hint if `strict` mode blocks `localhost`).
     - Method selector (`POST`, `PUT`, `PATCH`, `GET`, `DELETE`).
     - Key-value Headers editor (add/remove/toggle headers).
     - **CodeMirror 6** JSON/text body editor with live JSON syntax validation & "Format JSON" button.
     - Timeout selector (e.g. 5s / 10s / 30s).
     - "Send Replay" button with loading state -> Result panel showing HTTP status badge, duration (`ms`), filtered response headers, and response body preview.
     - "Copy as cURL" generator respecting edited method, URL, headers, and body.
   - Attempts tab on Event Inspector showing all attempts side-by-side in chronological list with status, duration, and expandable response details.

5. **Tests (`apps/api/tests/`)**
   - Unit tests for SSRF IP/CIDR classifier: `127.0.0.1`, `::1`, `::ffff:127.0.0.1`, `169.254.169.254`, `10.0.0.1`, `172.16.0.1`, `192.168.1.1`, `100.64.0.1`, `0.0.0.0`, `fd00:ec2::254`, `local` vs `strict` modes, `REPLAY_ALLOWLIST_HOSTS`.
   - Integration tests with an in-process ephemeral `http.createServer`:
     - Successful 200 replay records status, duration, headers, and body.
     - 500 response records `failed` with `http_status: 500`.
     - Timeout (> timeoutMs) records `error_category: 'timeout'`.
     - Oversized response (> 64 KB) truncates cleanly without OOM.
     - 302 redirect to `127.0.0.1` is not followed automatically.
     - Original event body/headers remain untouched after modified replay.

#### Phase 3 Verification Gate (MVP Gate)
- Complete MVP Demo Script works end-to-end: `docker compose up --build` -> register/sign in -> create `payments-dev` endpoint -> send `curl` webhook -> observe live arrival in `/events` -> inspect JSON & headers -> edit payload in Replay Workbench -> send to test receiver -> view recorded `200 OK` attempt & duration.

#### Phase 3 Part-Wise Execution Status
- [x] **Part 3.1 — `delivery_attempts` Schema, DNS-Pinned SSRF Guard & Outbound Replay Client (Backend):** `packages/database` (`deliveryAttempts` table + Drizzle migration `0002`), `apps/api/src/services/ssrf-guard.ts` (scheme validation, URL credential/query redaction, IPv4/IPv6/IPv4-mapped IPv6 CIDR classifier, `local` vs `strict` `REPLAY_POLICY_MODE`, `REPLAY_ALLOWLIST_HOSTS`, `dns.lookup({ all: true })` + `undici` IP-pinned dispatcher), `apps/api/src/services/replay-client.ts` (`HOP_BY_HOP_HEADERS` stripping, `X-HookLab-Replay`/`X-HookLab-Event-Id` headers, `maxRedirections: 0`, `AbortController` timeout, 64 KB streaming response cap, error categorization), and unit/ephemeral-server tests.
- [x] **Part 3.2 — Replay & Attempts API Routes, DTOs & `attempt.updated` Notifications (Backend):** `deliveryAttemptDtoSchema` & replay schemas in `apps/api/src/lib/schemas.ts`, `apps/api/src/routes/replay.ts` (`POST /api/v1/events/:eventId/replay` returning HTTP `200` with persisted `attempt` regardless of delivery success/failure such as `ssrf_blocked`/`timeout`/`http_error`, `GET /api/v1/events/:eventId/attempts`, `POST /api/v1/events/:eventId/duplicate` creating a synthetic captured event + `event_bodies` row and emitting `event.created` via SSE), `attempt.updated` `NOTIFY` emission via `hooklab_events`, replay success/failure counts in `/api/v1/projects/:projectId/overview`, and integration tests (auth isolation, 200/500/timeout/truncation/redirect/SSRF, event immutability).
- [x] **Part 3.3 — Replay Workbench UI, CodeMirror 6 Editor & Dynamic cURL Generator (Frontend):** CodeMirror 6 JSON/text editor in `apps/web`, `ReplayWorkbench` component + `/events/[eventId]/replay` route (destination URL + `REPLAY_POLICY_MODE` hints, method selector, editable key-value headers with `[REDACTED]` indicator, timeout selector, dynamic `Copy as cURL`, live response status/latency/headers/truncated body preview), and frontend types/API helpers.
- [x] **Part 3.4 — Inspector Attempts Timeline, Live `attempt.updated` SSE, Overview Metrics & Full Phase 3 MVP Gate:** Enable Replay & Duplicate actions + live Attempts timeline in `EventInspector`, handle `attempt.updated` in `useEventStream`, surface replay metrics on `/overview`, and run full verification (`pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, and end-to-end live capture-to-replay flow).

---

### Phase 4 — Hardening, Retention & Release Readiness

**Objective:** Make the MVP reliable, secure, tested end-to-end, and easy for any developer to self-host.

#### Deliverables & Tasks

1. **Automated Retention Cleanup (`apps/api/src/services/retention.ts`)**
   - Periodic background timer (e.g., every 60 minutes) inside `apps/api` (plus CLI/manual trigger script).
   - Acquires PostgreSQL transaction/session advisory lock (`pg_try_advisory_lock`) so multiple API instances don't run cleanup concurrently.
   - Deletes expired events (`received_at < now() - interval 'N days'`) in bounded batches (e.g., `1000` rows per loop) to avoid long locks; cascades to `event_bodies` and `delivery_attempts`.
   - Configurable per-project retention or global `EVENT_RETENTION_DAYS`.

2. **UI Polish & Error/Empty States**
   - Clean onboarding empty state when a project has 0 endpoints (shows quick-create + copyable `curl` test snippet).
   - Helpful error banners for network offline, SSE disconnect/reconnect, rate-limit `429`, and SSRF-blocked errors.
   - Keyboard shortcuts on Event Inbox (`j`/`k` navigate, `Enter` inspect, `r` replay, `/` focus search).
   - Settings page: Project details, sensitive header redaction policy toggle, retention info, and account sign-out.

3. **End-to-End Playwright Suite (`apps/web/e2e/`)**
   - Automated browser test running against full stack (`db` + `api` + `web` + mock receiver):
     1. Register & land on Overview.
     2. Create endpoint `payments-dev` & copy capture URL.
     3. Send HTTP POST webhook -> assert row appears live in `/events` without reload.
     4. Click row -> verify Body JSON, Headers, Query tabs.
     5. Open Replay -> edit JSON -> send to local mock receiver -> assert `200` attempt appears in Attempts tab.
     6. Revoke endpoint -> send webhook -> assert `404` and no new event.

4. **CI & Documentation**
   - `.github/workflows/ci.yml`: install -> lint -> typecheck -> unit & integration tests (with Postgres service container) -> Docker build check -> Playwright E2E.
   - `README.md`: Architecture diagram, 3-command Docker quickstart, environment variable reference, security model (`REPLAY_POLICY_MODE`), and local dev guide.

#### Phase 4 Verification Gate
- GitHub Actions CI pipeline passes green on clean checkout.
- All 13 items in `descr.md` Section 18 (MVP Acceptance Criteria) checked off and verified.

#### Phase 4 Part-Wise Execution Status
- [x] **Part 4.1 — Automated Retention Cleanup, Session Pruning & Security Audit (Backend):** `apps/api/src/services/retention.ts` (advisory-locked `pg_try_advisory_lock` cleanup on a dedicated pool client, per-project `retentionDays` bounded batch deletes cascading to `event_bodies` & `delivery_attempts`, expired `sessions` pruning, periodic scheduler wired into `apps/api` lifecycle with `onClose` cleanup), manual CLI trigger (`apps/api/src/scripts/run-retention.ts`), security hardening audit (`ALLOW_SIGNUP`, Pino redaction, `@fastify/helmet`, env validation), and unit + integration tests.
- [x] **Part 4.2 — UI Polish, Onboarding, Resilience Banners & Settings Hardening (Frontend):** Global offline/online banner in `AppShell`, clear `429` rate-limit / network / `ssrf_blocked` error banners, enhanced 0-endpoint onboarding empty state on `/overview` & `/events` with quick-create + copyable `curl` snippet, graceful `ALLOW_SIGNUP=false` handling on `/register`, keyboard shortcuts help popover (`?`) on `/events`, and `/settings` retention cadence & project ID polish.
- [x] **Part 4.3 — Full-Stack Playwright E2E Suite (`apps/web/e2e/`):** `@playwright/test` setup (`apps/web/playwright.config.ts`, `test:e2e` script) exercising full-stack browser flows against Postgres + API + Web + local mock receiver: register & land on `/overview`, create `payments-dev` endpoint & copy URL, POST webhook -> live SSE arrival in `/events` without reload, inspect JSON Body/Headers/Query/Raw, Replay Workbench edit + send -> `200` attempt in timeline, revoke endpoint -> `404` on ingest, event delete, and cross-user isolation.
- [x] **Part 4.4 — GitHub Actions CI, Docker Stack Verification, README & Full Phase 4 MVP Gate:** `.github/workflows/ci.yml` (Postgres 17 service container, lint, typecheck, format check, build, `db:migrate`, unit/integration tests, Docker image builds, Playwright E2E), expanded `README.md` (architecture diagram, 3-command Docker quickstart, full env var reference, `REPLAY_POLICY_MODE` security model, local dev & complete test workflow), `docker compose up --build` verification, and checking off all 13 MVP acceptance criteria in `descr.md` Section 18.

---

### Phase 5 — Reliable Async Delivery Queue (Post-MVP / Release 2)

**Objective:** Add durable background retries, saved destinations, and dead-letter recovery using Redis + BullMQ.

#### Deliverables & Tasks

1. **Infrastructure Additions**
   - Add `redis` and `worker` services to `docker-compose.yml`.
   - Add `apps/worker` workspace package sharing `@hooklab/database`, `@hooklab/shared`, and the SSRF-safe `replay-client`.

2. **Database Schema Additions**
   - `destinations`: `id`, `project_id`, `name`, `url`, `default_headers` (JSONB), `retry_policy` (JSONB: `maxAttempts`, `initialDelayMs`, `backoffMultiplier`, `retryOnStatuses`), `is_enabled`, `created_at`.
   - `delivery_jobs`: `id`, `project_id`, `event_id`, `destination_id` (nullable), `state` (`queued` | `processing` | `retry_wait` | `succeeded` | `dead_letter`), `attempt_count`, `max_attempts`, `idempotency_key` (unique), `next_run_at`, `last_error`, `created_at`, `updated_at`.
   - Link `delivery_attempts.job_id` -> `delivery_jobs.id`.

3. **Queue & Worker Execution (`apps/worker`)**
   - BullMQ queue `webhook-deliveries`.
   - On retryable failure (network error, timeout, `408`, `429`, `5xx`), calculate exponential backoff with full jitter and transition `delivery_jobs` to `retry_wait`.
   - Non-retryable `4xx` (e.g., `400`, `401`, `403`, `404`, `422`) or `ssrf_blocked` go directly to `failed` / `dead_letter` without burning retries.
   - Emit `job.updated` / `attempt.updated` notifications to PostgreSQL `NOTIFY` (or Redis Pub/Sub) so dashboard updates live.

4. **UI Additions**
   - `/destinations` page: CRUD saved destinations, test connection button, configure retry policy.
   - `/activity` page: Queue health summary, active/retrying/dead-lettered jobs, one-click "Retry Dead-Letter Job" action.

#### Phase 5 Verification Gate
- Reliability tests: Kill `worker` mid-processing and restart -> job recovers without duplicate permanent corruption; destination returning `503` twice then `200` succeeds on attempt 3 with backoff; exhausted job lands in `dead_letter` and succeeds on manual retry.

#### Phase 5 Part-Wise Execution Status
- [x] **Part 5.1 — Shared Delivery Package (`@hooklab/delivery`), Shared Constants/Env & Database Schema/Migration:** Extracted Fastify-independent SSRF guard, DNS-pinned outbound `undici` client (64 KB response cap), and header helpers into `packages/delivery`; updated `@hooklab/shared` (`DELIVERY_JOB_STATES`, `RetryPolicy`, `DELIVERY_QUEUE_NAME`, optional `REDIS_URL` on `apiEnvSchema`, `workerEnvSchema`); added `destinations`, `delivery_jobs` (with `enqueued_at` recovery tracking & `(project_id, idempotency_key)` uniqueness), and `delivery_attempts` (`job_id`, `destination_id`, `attempt_number`, unique `(job_id, attempt_number)`) via migration `0003_long_ultimatum.sql`; wired `apps/api` and `docker/api.Dockerfile` to `@hooklab/delivery`.
- [ ] **Part 5.2 — Saved Destinations API, Queue Producer, Async Delivery & `delivery_jobs` Recovery (`apps/api`)**
- [ ] **Part 5.3 — BullMQ Worker (`apps/worker`), Exponential Backoff+Jitter & Crash Recovery**
- [ ] **Part 5.4 — Frontend Destinations, Activity Queue UI & Replay Integration (`apps/web`)**
- [ ] **Part 5.5 — Docker Compose, CI Pipeline, E2E Reliability Tests & Documentation**

---

### Phase 6 — Developer Power Features (Release 3)

**Objective:** Expand HookLab into a full local-to-team developer workbench.

#### Deliverables & Tasks

1. **API Keys & CLI (`packages/cli`)**
   - `api_keys` table (`key_hash` SHA-256, `key_prefix`, `project_id`, show-once token `hl_key_...`).
   - CLI commands: `hooklab login`, `hooklab endpoints list|create`, `hooklab events tail`, `hooklab replay <eventId> --to <url>`.
2. **Outbound Localhost Tunneling Agent**
   - Authenticated WebSocket/HTTP2 tunnel endpoint on `apps/api` (or dedicated `apps/tunnel` gateway).
   - `hooklab listen --port 3001 --endpoint <id>` forwards captured requests in real time to `http://localhost:3001` with reconnect backoff, per-tunnel rate limits, and connection quotas.
3. **Signature Verification & Replay Helpers**
   - Built-in inspectors/verifiers for common webhook schemes (Stripe `Stripe-Signature`, GitHub `X-Hub-Signature-256`, Standard Webhooks `webhook-signature`), letting users paste a signing secret locally in the browser/API to verify incoming signatures or re-sign edited replay payloads.
4. **Attempt Diff & Team Collaboration**
   - Side-by-side diff view comparing original request vs replay modifications and comparing Attempt A vs Attempt B responses.
   - `project_members` table (`owner`, `admin`, `member`, `viewer` roles) and invite flow.
   - Time-limited redacted public share links for an individual event (strips sensitive headers and capture token).

---

## 4. Cross-Cutting Engineering & Security Checklist

Apply these rules across every phase:

- **Secrets & Logs:** Never log raw endpoint tokens, session tokens, API keys, `Authorization`, or `Cookie` headers in Pino logs.
- **Database Integrity:** Always scope queries by `project_id` verified against `req.user.id` ownership; never trust client-supplied `projectId` without checking membership.
- **Bounded Resources:** Enforce `EVENT_BODY_MAX_BYTES` (default 1 MB) at Fastify parser level, `64 KB` cap on stored replay response previews, `10s` default outbound timeout, and max `100` items per paginated query.
- **No Fake UI:** Never render static/mocked dashboard numbers or non-functional buttons; hide or clearly gate Phase 5/6 navigation items until implemented.
- **Schema Migrations:** Every schema change goes through `drizzle-kit generate` + versioned SQL migration files; never use `drizzle-kit push` in production Docker entrypoints.

---

## 5. Immediate Next Step (Starting Phase 0)

To begin implementation cleanly:
1. Initialize git (`git init`) and create `.gitignore` + `.nvmrc` (`22`).
2. Scaffold root `package.json`, `pnpm-workspace.yaml`, `turbo.json`, and `packages/config`.
3. Scaffold `packages/shared`, `packages/database`, `apps/api`, `apps/web`, and `docker-compose.yml`.
4. Verify `docker compose up --build` and `/ready` health check before starting Phase 1.
