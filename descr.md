# HookLab

## Open-source webhook debugging, testing, and delivery platform

**Working tagline:** Inspect, replay, test, and deliver webhooks ---
without paying for a hosted debugging service.

**Project type:** Developer infrastructure / open-source self-hostable
SaaS\
**Initial deployment model:** Local-first, Docker Compose\
**Primary users:** Backend developers, frontend developers integrating
third-party APIs, indie hackers, small engineering teams\
**License suggestion:** Apache-2.0 (or MIT if you want a simpler
permissive license)\
**Status:** Product specification and implementation blueprint

------------------------------------------------------------------------

## 1. Executive summary

HookLab is an open-source platform for receiving, inspecting, testing,
replaying, and delivering HTTP webhooks.

Developers often need to integrate services such as payment providers,
Git hosting platforms, commerce systems, and internal services. These
systems send HTTP requests to an application when an event occurs.
During development, debugging those requests can be frustrating: the
local application may not be publicly reachable, payloads may be
difficult to inspect, failed deliveries may be hard to reproduce, and
teams may lack a shared history of what happened.

HookLab gives developers a single workspace to:

1.  Create unique webhook endpoints.
2.  Receive HTTP requests and inspect their method, headers, query
    parameters, and body.
3.  View incoming events in real time.
4.  Replay an event to a configured destination.
5.  Edit a payload and send it again for testing.
6.  Track delivery attempts, responses, latency, and failures.
7.  Retry failed deliveries using configurable policies.
8.  Optionally expose a local development server through a secure tunnel
    in a later release.

The initial release should focus on **webhook inspection and manual
replay**. Reliable delivery queues, team collaboration, and tunneling
can follow once the core event pipeline is stable.

HookLab should be useful locally without requiring a paid third-party
API. Its core services should be self-hostable with Docker Compose.

------------------------------------------------------------------------

## 2. Problem statement

Webhook workflows create several recurring developer problems:

-   **Local development:** A service running on `localhost` cannot
    normally receive events from an external provider.
-   **Poor visibility:** Developers need to inspect raw request headers,
    payloads, query parameters, and response details.
-   **Difficult reproduction:** A bug may occur only for a particular
    event, but reproducing the same request manually is tedious.
-   **Failed delivery debugging:** A destination may time out, return an
    error, or be temporarily unavailable.
-   **Repeated manual work:** Developers often copy payloads into API
    clients and manually resend them.
-   **Fragmented workflows:** Request inspection, replay, endpoint
    configuration, and delivery logs may live in separate tools.

HookLab addresses these problems with a developer-focused event inbox
and delivery workbench.

### Product promise

> Give every webhook a place to land, make every request inspectable,
> and make every event reproducible.

------------------------------------------------------------------------

## 3. Goals and non-goals

### Goals for the MVP

-   Provide unique, hard-to-guess webhook capture URLs.
-   Accept common HTTP methods and preserve useful request metadata.
-   Store incoming events and show them in a dashboard.
-   Display event details in a readable raw/parsed view.
-   Stream new events to the dashboard in near real time.
-   Allow users to replay an event to a destination URL.
-   Allow users to edit the payload before replaying it.
-   Record replay attempts, status codes, response snippets, and
    duration.
-   Support a simple local Docker Compose installation.
-   Apply basic authentication, request limits, and retention controls.

### Not goals for the MVP

-   Replacing a full enterprise event bus.
-   Guaranteeing exactly-once delivery.
-   Supporting every webhook provider's signature format.
-   Building a sophisticated workflow automation builder.
-   Providing a globally distributed hosted service.
-   Supporting complex organization billing or usage metering.
-   Building AI features before the core event pipeline works.

------------------------------------------------------------------------

## 4. Target users and key use cases

### Persona A: Developer integrating a payment provider

They need to see payment events, inspect the payload, and resend a
captured event to a local or staging endpoint.

### Persona B: Developer building an API

They want a temporary endpoint to inspect what another service sends,
even before their own backend is ready.

### Persona C: Small engineering team

They want a shared event history to reproduce bugs and understand failed
webhook deliveries.

### Core user journeys

**Journey 1 --- Capture an event**

1.  User signs in to HookLab.
2.  User creates a project or uses the default project.
3.  HookLab generates a unique capture URL.
4.  User configures an external service or sends a test request to that
    URL.
5.  The request appears in the event inbox.
6.  User opens the event and inspects its details.

**Journey 2 --- Replay an event**

1.  User opens a captured event.
2.  User selects **Replay**.
3.  User enters a destination URL or chooses a saved destination.
4.  Optionally, user edits the body or selected headers.
5.  HookLab sends the request.
6.  HookLab records the response, status, duration, and outcome.

**Journey 3 --- Debug a failed delivery**

1.  User opens a failed replay attempt.
2.  User inspects the error and response.
3.  User adjusts the destination or payload.
4.  User replays the event.
5.  User compares the attempts.

------------------------------------------------------------------------

## 5. Product scope and roadmap

### MVP --- Capture, inspect, and manual replay

This is the first complete, useful release (matching the MVP goals and demo script). If shipping in two smaller increments, Capture & Inspect can ship first as Milestone 0.5, followed immediately by Manual Replay to complete the MVP.

-   User authentication for the dashboard.
-   Projects/workspaces (a single default project is created on signup).
-   Unique capture endpoint per project or endpoint.
-   Lossless HTTP request ingestion (raw bytes + headers + query).
-   Event persistence with retention controls.
-   Event inbox with newest-first keyset pagination.
-   Event detail inspector (JSON, raw, headers, query, attempts).
-   Search/filter by method, endpoint, text, and time.
-   Real-time event notification via SSE.
-   Manual replay workbench (destination URL, method, headers, JSON editor, copy as cURL, duplicate event).
-   Replay attempt history (status, headers, response preview, duration).
-   Destination validation and DNS-pinned SSRF protection (with local dev vs strict production policy modes).
-   Docker Compose setup.

**MVP success test:** A developer can start HookLab locally, send a request to a generated URL, inspect the full stored request in real time, and replay it to a permitted local or staging destination.

### Release 2 --- Reliable delivery

-   Redis-backed job queue.
-   Saved destinations and per-destination settings.
-   Configurable retry policy.
-   Exponential backoff with jitter.
-   Dead-letter queue.
-   Delivery attempt history.
-   Idempotency keys for internal job processing.
-   Queue health and worker metrics.

**Success test:** Temporary destination failures are retried according
to policy, and exhausted jobs are visible for manual recovery.

### Release 3 --- Developer power features

-   Localhost tunneling agent.
-   CLI for endpoint creation and tunnel management.
-   Saved destinations.
-   Webhook signature verification helpers.
-   Payload templates and fixtures.
-   Event diff between attempts.
-   Team members and shared projects.
-   Public or shareable redacted event views.

### Later / experimental

-   Provider-specific webhook simulators.
-   AI-assisted explanation of failed deliveries.
-   Visual event flow timeline.
-   SDKs and framework integrations.
-   Multi-node deployment and horizontal scaling.
-   Hosted HookLab offering, if desired.

------------------------------------------------------------------------

## 6. Feature specification

### 6.1 Authentication and projects

For the MVP, use email/password authentication or a simple local admin
account. Do not spend time building a full identity platform.

Each user belongs to one or more projects. A project owns its capture
endpoints, events, destinations, and delivery attempts.

Suggested entities:

-   User
-   Project
-   ProjectMember (later)
-   CaptureEndpoint
-   Event
-   Destination (Release 1)
-   DeliveryAttempt
-   ApiKey (later, for CLI and programmatic access)

### 6.2 Capture endpoints

Each endpoint receives a unique secret path, for example:

`POST /ingest/{endpoint_token}`

Requirements:

-   Support GET, POST, PUT, PATCH, DELETE, and OPTIONS where
    appropriate.
-   Preserve exact raw request bytes (do not eagerly JSON-parse during ingestion, so HMAC signatures and malformed payloads are preserved verbatim), plus method, path, query parameters, normalized multi-value headers, and content type.
-   Record received timestamp and source IP only if needed and
    disclosed.
-   Set maximum request body size.
-   Return a fast acknowledgement after safely persisting or enqueueing
    the event.
-   Never expose the endpoint's secret token in public event listings or
    logs.
-   Allow users to rotate or revoke endpoint tokens.

The token must be generated using a cryptographically secure random
generator (at least 256 bits of entropy, e.g. `hl_ep_<base64url>`). For
O(1) indexed lookup on `/ingest/:token`, store `token_hash = sha256(token)`
with a unique index and a short `token_prefix` for display; optionally store
`token_encrypted` (AES-256-GCM) if the dashboard supports re-copying the
capture URL after creation, whereas CLI `ApiKey` secrets must be strictly
`key_hash` + show-once.

### 6.3 Event inbox

The inbox is the main product screen.

Recommended columns:

-   Received time
-   HTTP method
-   Endpoint
-   Event type (if detected)
-   Body size
-   Capture result

Useful controls:

-   Search by event ID or text in stored payload.
-   Filter by endpoint, method, and date range.
-   Sort newest/oldest.
-   Pagination or cursor-based loading.
-   Mark/star an event (optional).
-   Delete an event.
-   Bulk delete (later).

### 6.4 Event detail inspector

Show the event in clearly separated tabs or panels:

-   **Overview:** event ID, received time, endpoint, method, content
    type, body size.
-   **Body:** formatted JSON when valid, raw text otherwise.
-   **Headers:** searchable key/value list.
-   **Query:** parsed query parameters.
-   **Raw request:** sanitized request representation.
-   **Attempts:** replay and delivery history.

Provide copy actions for event ID, body, selected headers, and cURL
command.

Do not silently alter the stored original request. Keep the original
immutable; replay modifications should create a separate attempt record.

### 6.5 Replay workbench

Replay sends a captured request to a destination chosen by the user.

MVP controls:

-   Destination URL.
-   HTTP method (default to original method).
-   Body editor.
-   Header editor.
-   Timeout.
-   Send button.

Record for every attempt:

-   Destination URL (with credentials and sensitive query values
    redacted).
-   Start and completion timestamps.
-   HTTP status code, if received.
-   Response headers (filtered).
-   Response body preview with size cap.
-   Duration.
-   Error category and safe error message.
-   Whether the attempt succeeded.

Never forward hop-by-hop headers or unsafe transport headers blindly.
Rebuild the outgoing request using an allowlist/denylist policy.

### 6.6 Retry and queue system

Introduce this after manual replay is stable.

A delivery job should move through explicit states:

`queued → processing → succeeded`

or

`queued → processing → retry_wait → processing → failed`

After the retry limit is reached, move the job to a dead-letter state.

Suggested initial retry policy:

-   Retry network errors and selected 5xx responses.
-   Do not retry most 4xx responses by default.
-   Use exponential backoff with jitter.
-   Set a maximum attempt count.
-   Allow manual retry from the dashboard.

Do not promise exactly-once delivery. Network systems can deliver more
than once. Design for **at-least-once attempts** and use idempotency
keys where appropriate.

### 6.7 Real-time updates

Use Server-Sent Events (SSE) for the first version if the dashboard only
needs server-to-browser updates. Use WebSockets later if bidirectional
real-time communication is needed.

When a new event is stored, publish a small notification containing the
event ID and project ID. The dashboard can fetch the full event through
the authenticated API.

### 6.8 Local tunneling (later release)

A local agent connects outbound to the HookLab server and maintains a
secure tunnel. HookLab routes selected requests through that connection
to a developer's local application.

This is a substantial feature. It needs connection authentication,
reconnect logic, routing, rate limits, and abuse protection. Keep it out
of the initial MVP.

------------------------------------------------------------------------

## 7. Recommended technology stack

The stack below prioritizes a manageable TypeScript codebase, a strong
developer experience, and self-hosting.

  -----------------------------------------------------------------------
  Layer                   Technology              Purpose
  ----------------------- ----------------------- -----------------------
  Frontend                Next.js + React +       Dashboard and
                          TypeScript              application UI

  Styling                 Tailwind CSS            Utility-first styling

  UI primitives           shadcn/ui + Radix UI    Accessible interface
                                                  components

  Backend API             Node.js + Fastify       HTTP API and request
                                                  ingestion

  Validation              Zod                     Runtime validation

  Database                PostgreSQL              Durable application and
                                                  event data

  ORM / queries           Drizzle ORM             Typed database access
                                                  and migrations

  Queue (Release 2)       Redis + BullMQ          Background delivery and
                                                  retries

  Real-time               Server-Sent Events      Live inbox updates (backed by PostgreSQL `LISTEN/NOTIFY`)

  Authentication          Fastify-owned Postgres  Single-origin HTTP-only session
                          sessions + `scrypt`     cookies (proxied via Next.js `/api/*`)

  API Contracts           `fastify-type-provider-zod` + OpenAPI Shared Zod validation + API docs

  Monorepo                pnpm workspaces +       Fast cached builds and task
                          Turborepo               orchestration

  Logging                 Pino                    Structured application
                                                  logs

  Testing                 Vitest + Fastify        Unit and API tests
                          `inject()`              

  Browser testing         Playwright              End-to-end tests

  Packaging               Docker + Docker Compose Local and self-hosted
                                                  deployment

  CI                      GitHub Actions          Lint, test, build

  Documentation           Markdown + optionally   Developer documentation
                          Mintlify/Docusaurus     
  -----------------------------------------------------------------------

### Why Fastify instead of putting everything in Next.js?

Webhook ingestion is a backend infrastructure concern. A separate API
service makes request handling, body-size limits, timeouts, queue
processing, and scaling easier to reason about.

Next.js should focus on the dashboard. Fastify should own the API and
ingestion routes. They can live in the same monorepo.

### Why PostgreSQL first?

PostgreSQL is sufficient for the MVP and simplifies local installation.
Avoid adding multiple databases before there is a measured need.

### Why Redis later?

Manual capture and replay can initially use a direct background process
or synchronous replay with strict timeouts. Add Redis and BullMQ when
you implement durable retries and worker concurrency. Do not claim
reliable background processing until jobs are persisted and recoverable.

------------------------------------------------------------------------

## 8. High-level architecture

``` text
                    ┌─────────────────────────┐
                    │      Developer          │
                    │ Browser / Dashboard     │
                    └────────────┬────────────┘
                                 │ HTTPS
                                 ▼
                    ┌─────────────────────────┐
                    │      Next.js App        │
                    │ UI + authenticated API  │
                    └────────────┬────────────┘
                                 │
                                 ▼
┌──────────────┐      ┌─────────────────────────┐
│ External     │ HTTP │       Fastify API       │
│ Webhook      ├─────►│                         │
│ Provider     │      │ /ingest/:token          │
└──────────────┘      │ /api/events             │
                      │ /api/replay             │
                      └────────────┬────────────┘
                                   │
                         validate + persist
                                   │
                                   ▼
                      ┌─────────────────────────┐
                      │       PostgreSQL        │
                      │ events, users, projects │
                      │ endpoints, attempts     │
                      └────────────┬────────────┘
                                   │
                          event notification
                                   │
                                   ▼
                      ┌─────────────────────────┐
                      │       SSE stream        │
                      │   Dashboard updates     │
                      └─────────────────────────┘

       Release 2:
                      ┌─────────────────────────┐
                      │       Redis             │
                      │     BullMQ queue        │
                      └────────────┬────────────┘
                                   │
                                   ▼
                      ┌─────────────────────────┐
                      │     Worker process      │
                      │ retries + HTTP delivery│
                      └────────────┬────────────┘
                                   │
                                   ▼
                      ┌─────────────────────────┐
                      │ User's destination URL  │
                      └─────────────────────────┘
```

### Main components

**1. Dashboard** - Displays projects, endpoints, events, and attempts. -
Calls authenticated API routes. - Subscribes to SSE notifications. -
Never connects directly to PostgreSQL or Redis.

**2. API service** - Authenticates dashboard requests. - Validates
endpoint tokens. - Receives and normalizes webhook requests. - Persists
events. - Creates replay attempts. - Publishes event notifications.

**3. PostgreSQL** - Stores durable application records. - Stores
original event data and delivery history. - Enforces ownership and
relational integrity.

**4. Queue and worker (Release 2)** - Processes delivery jobs outside
the request lifecycle. - Applies retry policies and backoff. - Updates
attempt and job states.

**5. Optional tunnel agent (later)** - Establishes an authenticated
outbound connection. - Receives routed requests and forwards them to
localhost.

------------------------------------------------------------------------

## 9. Suggested monorepo structure

``` text
hooklab/
├── apps/
│   ├── web/                    # Next.js dashboard
│   │   ├── app/
│   │   ├── components/
│   │   ├── hooks/
│   │   └── lib/
│   │
│   ├── api/                    # Fastify API and ingestion
│   │   ├── src/
│   │   │   ├── routes/
│   │   │   ├── plugins/
│   │   │   ├── services/
│   │   │   ├── middleware/
│   │   │   └── server.ts
│   │   └── tests/
│   │
│   └── worker/                 # Release 2 queue worker
│       └── src/
│
├── packages/
│   ├── database/               # Drizzle schema and migrations
│   ├── shared/                 # Shared types and Zod schemas
│   ├── config/                 # Shared lint/TypeScript config
│   └── sdk/                    # Future client SDK
│
├── docker/
├── docs/
├── scripts/
├── docker-compose.yml
├── .env.example
├── package.json
├── pnpm-workspace.yaml
└── README.md
```

Use pnpm workspaces. Keep the web app, API, and worker logically
separate even if the first deployment runs them on one machine.

------------------------------------------------------------------------

## 10. Data model

A practical initial relational model:

### User

  Field           Type        Notes
  --------------- ----------- ------------------------
  id              UUID        Primary key
  email           text        Unique
  password_hash   text        If using password auth
  created_at      timestamp   Creation time

### Project

  Field        Type        Notes
  ------------ ----------- -----------------
  id           UUID        Primary key
  owner_id     UUID        References User
  name         text        Project name
  created_at   timestamp   Creation time

### CaptureEndpoint

  Field           Type        Notes
  --------------- ----------- ---------------------------------
  id              UUID        Primary key
  project_id      UUID        References Project
  name            text        User-defined name
  token_hash      text        Unique SHA-256 hash for O(1) lookup
  token_prefix    text        Short non-secret prefix for display
  token_encrypted text, null  AES-256-GCM encrypted token for copy URL
  is_active       boolean     Can be revoked
  created_at      timestamp   Creation time

### Event

  Field                Type             Notes
  -------------------- ---------------- ----------------------------------------
  id                   UUID             Primary key
  project_id           UUID             References Project
  endpoint_id          UUID             References CaptureEndpoint
  method               text             HTTP method
  path                 text             Received path
  query                JSONB            Parsed query parameters
  headers              JSONB            Normalized lowercase multi-value headers
  redacted_header_keys text[]           Header names masked on display/export
  detected_event_type  text, nullable   Extracted from common headers/JSON keys
  content_type         text             Original content type
  source_ip            inet, nullable   Store only with a clear privacy policy
  received_at          timestamp        Server receive time
  body_size            integer          Size in bytes
  body_sha256          text             SHA-256 digest of raw bytes
  is_binary            boolean          True if raw body is non-UTF-8

### EventBody (1:1 with Event)

  Field        Type        Notes
  ------------ ----------- ----------------------------------------
  event_id     UUID        Primary key, references Event (ON DELETE CASCADE)
  raw_body     bytea       Exact raw request bytes within size limit
  body_preview text, null  Truncated UTF-8 preview for search/inbox

Keeping `raw_body` in `event_bodies` ensures inbox list queries and
vacuuming remain fast without scanning large blobs, while `bytea`
prevents UTF-8 / NUL-byte failures on arbitrary webhook payloads.

### Destination (Release 2)

  Field        Type        Notes
  ------------ ----------- --------------------
  id           UUID        Primary key
  project_id   UUID        References Project
  name         text        Friendly name
  url          text        Destination URL
  created_at   timestamp   Creation time

### DeliveryAttempt

  Field                      Type                  Notes
  -------------------------- --------------------- ----------------------------
  id                         UUID                  Primary key
  event_id                   UUID                  References Event
  destination_id             UUID, nullable        Saved destination if used
  destination_url_redacted   text                  Safe display value
  status                     text                  pending, succeeded, failed
  http_status                integer, nullable     Destination response
  response_headers           JSONB                 Filtered response headers
  response_body_preview      text                  Size-limited preview
  duration_ms                integer, nullable     Delivery duration
  error_message              text, nullable        Sanitized error
  created_at                 timestamp             Attempt start
  completed_at               timestamp, nullable   Attempt completion

### QueueJob (Release 2)

Use BullMQ/Redis for job execution, but keep durable delivery state and
attempt history in PostgreSQL. Redis should not be the only record of
whether a delivery happened.

------------------------------------------------------------------------

## 11. API design

Use versioned API routes for dashboard and management operations.

### Capture endpoint

`POST /ingest/:endpointToken`

Accepts webhook requests. The route should support the allowed methods
and preserve the raw body safely.

Example:

``` bash
curl -X POST http://localhost:4000/ingest/YOUR_ENDPOINT_TOKEN \
  -H "Content-Type: application/json" \
  -H "X-Event-Type: payment.succeeded" \
  -d '{"paymentId":"pay_123","amount":499}'
```

Expected behavior: - Validate token and endpoint state. - Enforce
request size and rate limits. - Store the event. - Publish an event
notification. - Return a small acknowledgement and event ID.

### List events

`GET /api/v1/projects/:projectId/events?limit=50&cursor=...`

Returns a paginated list of events owned by the authenticated user.

### Get event

`GET /api/v1/events/:eventId`

Returns the event detail after ownership checks.

### Replay event

`POST /api/v1/events/:eventId/replay`

Example request:

``` json
{
  "destinationUrl": "https://example.com/webhooks/test",
  "method": "POST",
  "headers": {
    "Content-Type": "application/json",
    "X-Test-Mode": "true"
  },
  "body": {
    "paymentId": "pay_123",
    "amount": 499
  }
}
```

Returns an attempt ID and current status. In the MVP, the API may wait
for a bounded request and return the completed result. In Release 2, it
should enqueue a durable job and return an accepted response.

### List attempts

`GET /api/v1/events/:eventId/attempts`

Returns replay and delivery history.

### SSE stream

`GET /api/v1/projects/:projectId/events/stream`

Sends notifications such as:

``` text
event: event.created
data: {"eventId":"...","projectId":"..."}
```

Do not send full sensitive payloads over the notification stream. The
client should fetch the event through the authenticated API.

------------------------------------------------------------------------

## 12. User interface and pages

The dashboard should feel like a polished developer tool, not a generic
admin template.

### Main navigation

-   Overview
-   Endpoints
-   Events
-   Destinations
-   Activity
-   Settings

Hide or mark features that are not yet implemented. Do not show fake
metrics or non-functional controls.

### Page 1 --- Overview

Show: - Total events captured. - Events received today. - Replay
success/failure counts. - Recent activity. - Active endpoints. - Quick
action to create endpoint.

Only show metrics that are actually computed from stored data.

### Page 2 --- Endpoints

Show: - Endpoint name. - Capture URL with copy action. - Active/revoked
state. - Event count. - Created date. - Rotate/revoke controls.

### Page 3 --- Event inbox

A compact, high-density table/list: - Method badge. - Endpoint. - Event
type. - Received time. - Body size. - Search and filters.

Clicking a row opens the event inspector.

### Page 4 --- Event inspector

Use a two-column layout on wide screens: - Left: event metadata and
attempts. - Right: Body / Headers / Query / Raw tabs.

Include a prominent Replay action.

### Page 5 --- Replay workbench

-   Destination URL input.
-   Method selector.
-   Headers editor.
-   JSON editor with validation.
-   Timeout control.
-   Send button.
-   Result panel with status, latency, and response preview.

### Design direction

Suggested visual language: - Dark-first developer dashboard with a clean
light theme option. - Neutral background, subtle borders, restrained
accent color. - Monospaced typography for IDs, headers, JSON, and
URLs. - Clear method/status badges. - Fast keyboard-friendly
interactions. - Responsive layout, while optimizing the event inspector
for desktop.

Avoid excessive gradients, oversized cards, and decorative charts that
do not help debugging.

------------------------------------------------------------------------

## 13. Security, privacy, and abuse prevention

Security is a core product requirement because HookLab receives
arbitrary HTTP requests and can send requests to arbitrary destinations.

### Capture endpoint security

-   Generate endpoint tokens using cryptographically secure randomness.
-   Store only token hashes where practical.
-   Support token rotation and revocation.
-   Enforce maximum body size and request duration.
-   Apply per-endpoint and per-IP rate limits.
-   Avoid logging authorization headers, cookies, or secrets.
-   Sanitize headers before displaying or exporting them.
-   Set event retention and deletion controls.

### Replay security --- critical

Replay creates an SSRF risk: a malicious user could ask HookLab to send
requests to internal services or cloud metadata endpoints. At the same
time, local developers frequently need to replay events to `localhost`
or `host.docker.internal` during development.

Resolve this explicitly with configurable policy modes (`REPLAY_POLICY_MODE`):
-   **`local` mode (default in `NODE_ENV=development`):** Permits
    explicitly local targets (`localhost`, `127.0.0.1`, `::1`,
    `host.docker.internal`) for dev receivers, while **always** blocking
    cloud metadata endpoints (`169.254.169.254`, `fd00:ec2::254`,
    `metadata.google.internal`) and link-local ranges (`169.254.0.0/16`,
    `fe80::/10`).
-   **`strict` mode (default in `NODE_ENV=production`):** Blocks all
    loopback, RFC1918 private, link-local, multicast, CGNAT
    (`100.64.0.0/10`), IPv6 ULA (`fc00::/7`), and IPv4-mapped IPv6
    (`::ffff:127.0.0.1`) ranges unless a host/CIDR is explicitly added
    to `REPLAY_ALLOWLIST_HOSTS`.

Mandatory technical controls across all modes:
-   Resolve DNS and validate every resolved IP address before opening a
    socket.
-   Prevent DNS rebinding (TOCTOU) by passing a custom IP-pinned
    `lookup` / `undici` dispatcher so the outbound connection uses the
    exact validated IP rather than re-resolving DNS.
-   Disable automatic HTTP redirects (`redirect: 'manual'`), or
    revalidate every redirect hop under the same IP-pinned rules.
-   Restrict schemes strictly to `http:` and `https:`.
-   Apply strict connection and total request timeouts.
-   Stream and cap response body bytes (e.g., 64 KB preview cap).
-   Never forward the original `Host`, `Content-Length`, `Connection`,
    `Transfer-Encoding`, or other hop-by-hop headers blindly.

A simple hostname string check is not sufficient. SSRF defenses need to
validate actual resolved addresses and pin the address used for the
connection.

### Dashboard security

-   Hash passwords using a modern password-hashing algorithm if password
    auth is implemented.
-   Use secure, HTTP-only, SameSite cookies.
-   Enforce project ownership checks on every resource endpoint.
-   Add CSRF protection where relevant.
-   Rate-limit login and sensitive actions.
-   Keep secrets out of client-side bundles.
-   Use TLS for public deployments.

### Privacy

-   Clearly explain what request data is stored.
-   Provide deletion and retention controls.
-   Redact common secret headers by default.
-   Avoid collecting source IP unless needed.
-   Do not use captured customer payloads for analytics or model
    training.
-   Make self-hosted data ownership clear.

------------------------------------------------------------------------

## 14. Local development and Docker deployment

The first installation should be straightforward.

### Services in Docker Compose

MVP: - `web`: Next.js dashboard. - `api`: Fastify API. - `db`:
PostgreSQL.

Release 2: - `redis`: Redis queue backend. - `worker`: BullMQ worker.

### Example `.env.example`

``` env
NODE_ENV=development

WEB_PORT=3000
API_PORT=4000

DATABASE_URL=postgresql://hooklab:hooklab@db:5432/hooklab

AUTH_SECRET=replace-with-a-long-random-secret
TOKEN_ENCRYPTION_KEY=replace-with-32-byte-hex-or-base64-secret
APP_BASE_URL=http://localhost:3000
API_BASE_URL=http://localhost:4000

EVENT_BODY_MAX_BYTES=1048576
EVENT_RETENTION_DAYS=7
REPLAY_POLICY_MODE=local
REPLAY_ALLOWLIST_HOSTS=

# Release 2
REDIS_URL=redis://redis:6379
```

Use non-default generated secrets for any shared or production
deployment. The example credentials above are only for local
development.

### Expected local workflow

``` bash
git clone https://github.com/your-org/hooklab.git
cd hooklab

cp .env.example .env
# Edit secrets if needed

docker compose up --build
```

Then: - Dashboard: `http://localhost:3000` - API health:
`http://localhost:4000/health`

The README should explain migrations, creating the first user/project,
generating an endpoint, and sending a test request.

------------------------------------------------------------------------

## 15. Testing strategy

### Unit tests

-   Endpoint token generation and validation.
-   Header sanitization.
-   Body-size validation.
-   Event normalization.
-   Replay request construction.
-   Retry/backoff calculations.
-   SSRF address validation.

### Integration tests

-   Capture a webhook and verify it is stored.
-   Reject invalid or revoked endpoint tokens.
-   Enforce body-size limits.
-   Verify project ownership.
-   Replay an event to a local test server.
-   Record destination status and response.
-   Verify failed replay attempts are visible.

### End-to-end tests

1.  Sign in.
2.  Create an endpoint.
3.  Send a webhook.
4.  See it appear in the inbox.
5.  Open the event.
6.  Replay it to a test destination.
7.  Verify the attempt result.

### Reliability tests

-   Destination timeout.
-   Connection refused.
-   4xx and 5xx responses.
-   Large response body.
-   Malformed JSON.
-   Duplicate incoming events.
-   Worker restart during processing (Release 2).
-   Database unavailable.
-   Redis unavailable (Release 2).

------------------------------------------------------------------------

## 16. Performance and reliability considerations

Do not optimize prematurely, but establish sensible limits:

-   Use pagination for event lists.
-   Index `project_id`, `endpoint_id`, and `received_at`.
-   Avoid loading large bodies in inbox queries.
-   Store body size separately.
-   Cap stored request and response bodies.
-   Use database transactions for related state changes.
-   Use bounded concurrency for outbound delivery.
-   Apply timeouts to all network calls.
-   Add database cleanup for expired events.
-   Monitor queue depth and worker health when queues are introduced.

For a single-machine self-hosted installation, PostgreSQL should be
enough for the initial product. Add partitioning, object storage, or
more advanced retention only when real usage requires it.

------------------------------------------------------------------------

## 17. Open-source strategy and pricing philosophy

HookLab can be free to self-host while a future hosted offering pays for
managed infrastructure.

### Community/self-hosted edition

-   Core capture and inspection.
-   Manual replay.
-   Event history.
-   Docker Compose.
-   Basic retry support when implemented.
-   Documentation and API.

### Possible future hosted edition

Only consider charging for operational convenience, not for arbitrary
restrictions on the self-hosted core.

Potential paid value: - Managed hosting and uptime. - Longer
retention. - Higher event volume. - Team administration. - Managed
tunnels. - Advanced access controls. - Support and compliance features.

Do not advertise "free forever" until hosting costs, abuse controls, and
sustainability have been thought through. A more accurate early promise
is:

> Free and open-source to self-host. No paid API key required for local
> use.

------------------------------------------------------------------------

## 18. MVP acceptance criteria

The MVP is ready when all of the following work:

-   [x] A developer can launch the full stack with Docker Compose.
-   [x] A first user and project can be created.
-   [x] A capture endpoint can be generated.
-   [x] An external HTTP request can reach the endpoint.
-   [x] The request is stored with method, headers, query, body, and
    timestamp.
-   [x] The event appears in the dashboard without a manual page
    refresh.
-   [x] The event detail view shows readable JSON and raw content.
-   [x] Invalid and revoked endpoint tokens are rejected.
-   [x] Request size and rate limits are enforced.
-   [x] Users cannot access another project's events.
-   [x] Events can be deleted and expire according to retention
    settings.
-   [x] The app has basic unit, integration, and end-to-end tests.
-   [x] The README explains setup and a complete test workflow.

**MVP demo script:**

1.  Start HookLab with Docker Compose.
2.  Open the dashboard and create an endpoint named `payments-dev`.
3.  Copy its capture URL.
4.  Send a sample `payment.succeeded` JSON request using cURL.
5.  Show the event arriving in the inbox.
6.  Open it and inspect its headers and JSON body.
7.  Replay it to a local test receiver.
8.  Show the delivery status and response.

------------------------------------------------------------------------

## 19. Suggested implementation plan

A realistic solo-developer plan is approximately 4--6 weeks for a
polished MVP, depending on prior backend experience and time available.
This is a planning estimate, not a guarantee.

### Week 1 --- Foundation

-   Create pnpm monorepo.
-   Set up Next.js and Fastify.
-   Configure PostgreSQL and Drizzle.
-   Add Docker Compose.
-   Implement health checks and environment validation.
-   Create initial schema and migrations.

### Week 2 --- Capture pipeline

-   Implement secure endpoint token generation.
-   Build ingestion route.
-   Preserve request metadata and raw body.
-   Add size limits and validation.
-   Persist events.
-   Write capture integration tests.

### Week 3 --- Dashboard

-   Implement authentication and project ownership.
-   Build overview and endpoint pages.
-   Build event inbox and filters.
-   Build event detail inspector.
-   Add SSE live updates.

### Week 4 --- Replay

-   Build replay workbench.
-   Implement outbound request construction.
-   Add SSRF protections.
-   Store attempts and response metadata.
-   Add timeout and response-size limits.
-   Test against a local mock receiver.

### Weeks 5--6 --- Polish and release

-   Add retention cleanup.
-   Add rate limits and security review.
-   Improve error handling and empty/loading states.
-   Add end-to-end tests.
-   Write installation and API documentation.
-   Publish GitHub repository and demo video.
-   Ask developers to test real integration workflows.

If time is limited, release the capture-and-inspect MVP first and move
replay to the next milestone.

------------------------------------------------------------------------

## 20. Risks and difficult engineering problems

  -----------------------------------------------------------------------
  Risk                    Why it matters          Mitigation
  ----------------------- ----------------------- -----------------------
  SSRF through replay     Users can target        Strict DNS/IP
                          internal services       validation, redirect
                                                  controls, egress
                                                  restrictions

  Sensitive payload       Webhooks can contain    Redaction, retention,
  storage                 personal or payment     access controls, clear
                          data                    privacy policy

  Large request bodies    Can exhaust memory and  Streaming/size limits,
                          disk                    bounded storage

  Duplicate events        Providers may retry     Preserve each received
                          delivery                request; optionally
                                                  detect duplicates
                                                  without silently
                                                  dropping them

  Queue job duplication   Workers can restart or  Idempotent state
                          retry                   transitions and attempt
                                                  IDs

  High event volume       Database and storage    Retention, pagination,
                          grow quickly            indexing, quotas

  Tunnel abuse            Public tunnels can be   Authentication, rate
                          misused                 limits, connection
                                                  limits, abuse controls

  "Free forever"          Public hosting has real Keep self-hosting free;
  sustainability          operating costs         price managed
                                                  operations only if
                                                  needed
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 21. What makes HookLab different?

There are established products in webhook inspection, delivery, and
event infrastructure. HookLab should not claim to invent webhook
debugging.

Its differentiators should be:

1.  **Self-host-first:** One Docker Compose command gives developers a
    working local installation.
2.  **Transparent event history:** Original requests and every replay
    attempt are easy to compare.
3.  **Practical replay workflow:** Edit, send, inspect, and repeat
    without leaving the event inspector.
4.  **Simple developer experience:** Clear API, cURL examples, and
    useful documentation.
5.  **Extensible architecture:** Queue workers, CLI, tunnels, and team
    features can be added without rewriting the capture pipeline.

The strongest product angle is not "another webhook dashboard." It is:

> A self-hosted webhook debugging workbench that makes every event easy
> to inspect, reproduce, and troubleshoot.

------------------------------------------------------------------------

## 22. Recommended build order --- avoid scope creep

Build in this exact order:

1.  Health endpoint and database connection.
2.  Create project and capture endpoint.
3.  Receive and persist a webhook.
4.  List events in the dashboard.
5.  Inspect one event in detail.
6.  Add real-time inbox updates.
7.  Replay an event to a destination.
8.  Record and display replay results.
9.  Add SSRF and abuse protections before public deployment.
10. Add Redis/BullMQ retries.
11. Add CLI and tunneling only after the core product is reliable.

Do not start with AI, a workflow builder, analytics charts, billing, or
microservices. Those features will not compensate for an unreliable
capture and replay pipeline.

------------------------------------------------------------------------

## 23. Final product definition

**HookLab is an open-source, self-hostable webhook debugging and
delivery platform.** It provides developers with unique endpoints to
capture HTTP webhooks, a real-time dashboard to inspect requests, and a
replay workbench to reproduce events against development or staging
services. Its architecture uses Next.js, Fastify, PostgreSQL, and Docker
Compose for the MVP, with Redis and BullMQ added for durable
asynchronous retries in a later release.

The first milestone is deliberately focused: **capture a request,
inspect it, and replay it successfully.** If that workflow is reliable,
HookLab will already be useful. Everything else should grow from that
foundation.
