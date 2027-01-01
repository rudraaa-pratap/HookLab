import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createDatabase, type DatabaseClient, inArray, users } from '@hooklab/database';
import { type ApiEnv, RESPONSE_PREVIEW_MAX_BYTES, SESSION_COOKIE_NAME } from '@hooklab/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://hooklab:hooklab@localhost:5432/hooklab';

const APP_ORIGIN = 'http://localhost:3000';

function createTestEnv(overrides: Partial<ApiEnv> = {}): ApiEnv {
  return {
    NODE_ENV: 'test',
    API_PORT: 4000,
    API_HOST: '127.0.0.1',
    DATABASE_URL,
    AUTH_SECRET: 'test-auth-secret-minimum-32-characters-long',
    TOKEN_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    APP_BASE_URL: APP_ORIGIN,
    API_BASE_URL: 'http://localhost:4000',
    EVENT_BODY_MAX_BYTES: 1_048_576,
    EVENT_RETENTION_DAYS: 7,
    INGEST_RATE_LIMIT_MAX: 500,
    INGEST_RATE_LIMIT_WINDOW_MS: 60_000,
    CAPTURE_SOURCE_IP: true,
    REPLAY_POLICY_MODE: 'local',
    REPLAY_ALLOWLIST_HOSTS: [],
    ALLOW_SIGNUP: true,
    LOG_LEVEL: 'error',
    ...overrides,
  };
}

function extractSessionCookie(res: { cookies: Array<{ name: string; value: string }> }): string {
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE_NAME);
  if (!cookie || !cookie.value) {
    throw new Error(`Expected ${SESSION_COOKIE_NAME} cookie to be set`);
  }
  return `${cookie.name}=${cookie.value}`;
}

function extractIngestPath(captureUrl: string): string {
  return new URL(captureUrl).pathname;
}

interface RecordedReceiverHit {
  method: string | undefined;
  url: string | undefined;
  headers: http.IncomingHttpHeaders;
  body: string;
}

describe('Replay, Attempts, Duplicate & Overview Metrics integration', () => {
  let dbClient: DatabaseClient;
  let receiverServer: http.Server;
  let receiverBaseUrl: string;
  let recordedHits: RecordedReceiverHit[] = [];
  let secretHits = 0;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    dbClient = createDatabase(DATABASE_URL);

    receiverServer = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const body = Buffer.concat(chunks).toString('utf8');
      recordedHits.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });

      const reqPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;

      if (reqPath === '/ok') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Set-Cookie', 'session=receiver-secret');
        res.setHeader('X-Receiver-Status', 'ok');
        res.end(JSON.stringify({ ok: true, echoedMethod: req.method, echoedBody: body }));
        return;
      }

      if (reqPath === '/error-500') {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'text/plain');
        res.end('downstream crashed');
        return;
      }

      if (reqPath === '/slow') {
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (!res.destroyed) {
          res.statusCode = 200;
          res.end('too slow');
        }
        return;
      }

      if (reqPath === '/oversized') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain');
        const chunk = Buffer.alloc(16 * 1024, 'Z');
        for (let i = 0; i < 8; i += 1) {
          res.write(chunk);
        }
        res.end();
        return;
      }

      if (reqPath === '/redirect') {
        res.statusCode = 302;
        res.setHeader('Location', `${receiverBaseUrl}/secret`);
        res.end('redirecting');
        return;
      }

      if (reqPath === '/secret') {
        secretHits += 1;
        res.statusCode = 200;
        res.end('secret reached');
        return;
      }

      res.statusCode = 404;
      res.end('not found');
    });

    await new Promise<void>((resolve) => {
      receiverServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = receiverServer.address() as AddressInfo;
    receiverBaseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await dbClient.db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await new Promise<void>((resolve, reject) => {
      receiverServer.close((err) => (err ? reject(err) : resolve()));
    });
    await dbClient.close();
  });

  async function registerUserWithEvent(
    app: Awaited<ReturnType<typeof buildApp>>,
    prefix: string,
    payload: { body?: string; headers?: Record<string, string> } = {},
  ) {
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      headers: { origin: APP_ORIGIN },
      payload: {
        email: `${prefix}-${randomUUID()}@hooklab.local`,
        password: 'password-1234',
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regBody = regRes.json() as {
      user: { id: string };
      projects: Array<{ id: string }>;
    };
    createdUserIds.push(regBody.user.id);
    const cookie = extractSessionCookie(regRes);
    const projectId = regBody.projects[0]!.id;

    const epRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/endpoints`,
      headers: { cookie, origin: APP_ORIGIN },
      payload: { name: `${prefix}-ep` },
    });
    expect(epRes.statusCode).toBe(201);
    const endpoint = (epRes.json() as { endpoint: { id: string; captureUrl: string } }).endpoint;

    const ingestRes = await app.inject({
      method: 'POST',
      url: extractIngestPath(endpoint.captureUrl),
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer original-secret-token',
        'x-event-type': 'payment.captured',
        ...payload.headers,
      },
      payload: payload.body ?? JSON.stringify({ type: 'payment.captured', amount: 4200 }),
    });
    expect(ingestRes.statusCode).toBe(202);
    const { eventId } = ingestRes.json() as { eventId: string };

    return {
      userId: regBody.user.id,
      projectId,
      endpointId: endpoint.id,
      eventId,
      cookie,
    };
  }

  it('enforces auth, CSRF origin, and cross-user isolation on replay, attempts, and duplicate routes', async () => {
    const app = await buildApp({ env: createTestEnv(), dbClient });
    const userA = await registerUserWithEvent(app, 'replay-iso-a');
    const userB = await registerUserWithEvent(app, 'replay-iso-b');

    // Unauthenticated -> 401
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/events/${userA.eventId}/replay`,
          headers: { origin: APP_ORIGIN },
          payload: { destinationUrl: `${receiverBaseUrl}/ok` },
        })
      ).statusCode,
    ).toBe(401);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/events/${userA.eventId}/attempts`,
        })
      ).statusCode,
    ).toBe(401);

    const unauthDupRes = await app.inject({
      method: 'POST',
      url: `/api/v1/events/${userA.eventId}/duplicate`,
      headers: { origin: APP_ORIGIN },
    });
    expect(unauthDupRes.statusCode, unauthDupRes.body).toBe(401);

    // Missing CSRF Origin -> 403
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/events/${userA.eventId}/replay`,
          headers: { cookie: userA.cookie },
          payload: { destinationUrl: `${receiverBaseUrl}/ok` },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/events/${userA.eventId}/duplicate`,
          headers: { cookie: userA.cookie },
        })
      ).statusCode,
    ).toBe(403);

    // Cross-user isolation -> 404
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/events/${userA.eventId}/replay`,
          headers: { cookie: userB.cookie, origin: APP_ORIGIN },
          payload: { destinationUrl: `${receiverBaseUrl}/ok` },
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/events/${userA.eventId}/attempts`,
          headers: { cookie: userB.cookie },
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/events/${userA.eventId}/duplicate`,
          headers: { cookie: userB.cookie, origin: APP_ORIGIN },
        })
      ).statusCode,
    ).toBe(404);

    await app.close();
  });

  it('replays 200/500/timeout/oversized/redirect/invalid_url, preserves original event, and updates overview metrics', async () => {
    const app = await buildApp({ env: createTestEnv({ REPLAY_POLICY_MODE: 'local' }), dbClient });
    const user = await registerUserWithEvent(app, 'replay-outcomes');

    const beforeDetailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/events/${user.eventId}`,
      headers: { cookie: user.cookie },
    });
    expect(beforeDetailRes.statusCode).toBe(200);
    const originalEvent = (
      beforeDetailRes.json() as {
        event: { method: string; body: string; bodySha256: string };
      }
    ).event;

    recordedHits = [];
    secretHits = 0;

    // 1. 200 OK with modified method, headers, and JSON object body
    const okRes = await app.inject({
      method: 'POST',
      url: `/api/v1/events/${user.eventId}/replay`,
      headers: { cookie: user.cookie, origin: APP_ORIGIN },
      payload: {
        destinationUrl: `${receiverBaseUrl}/ok?token=topsecret&env=staging`,
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer replay-secret',
          Connection: 'keep-alive',
          'X-Custom-Replay': 'yes',
        },
        body: { edited: true, count: 99 },
      },
    });
    expect(okRes.statusCode).toBe(200);
    const okBody = okRes.json() as {
      ok: true;
      responseTruncated: boolean;
      attempt: {
        id: string;
        status: string;
        httpStatus: number | null;
        destinationUrlRedacted: string;
        requestMethod: string;
        requestHeaders: Record<string, string | string[]>;
        responseHeaders: Record<string, string | string[]> | null;
        responseBodyPreview: string | null;
        durationMs: number | null;
        errorCategory: string | null;
      };
    };
    expect(okBody.responseTruncated).toBe(false);
    expect(okBody.attempt.status).toBe('succeeded');
    expect(okBody.attempt.httpStatus).toBe(200);
    expect(okBody.attempt.requestMethod).toBe('PUT');
    expect(okBody.attempt.errorCategory).toBeNull();
    expect(okBody.attempt.durationMs).toBeTypeOf('number');
    expect(okBody.attempt.destinationUrlRedacted).toContain('token=[REDACTED]');
    expect(okBody.attempt.destinationUrlRedacted).toContain('env=staging');
    // Sensitive request header is masked when project.redactSensitiveHeaders is true
    expect(okBody.attempt.requestHeaders.authorization).toBe('[REDACTED]');
    expect(okBody.attempt.requestHeaders['x-hooklab-replay']).toBe('true');
    expect(okBody.attempt.requestHeaders['x-hooklab-event-id']).toBe(user.eventId);
    expect(okBody.attempt.responseHeaders?.['set-cookie']).toBe('[REDACTED]');
    expect(okBody.attempt.responseHeaders?.['x-receiver-status']).toBe('ok');
    expect(recordedHits[0]?.headers.authorization).toBe('Bearer replay-secret');
    expect(recordedHits[0]?.body).toBe('{"edited":true,"count":99}');

    // 2. 500 response -> HTTP 200 with persisted failed http_error attempt
    const err500Res = await app.inject({
      method: 'POST',
      url: `/api/v1/events/${user.eventId}/replay`,
      headers: { cookie: user.cookie, origin: APP_ORIGIN },
      payload: { destinationUrl: `${receiverBaseUrl}/error-500` },
    });
    expect(err500Res.statusCode).toBe(200);
    const err500Body = err500Res.json() as {
      attempt: {
        status: string;
        httpStatus: number | null;
        errorCategory: string | null;
        responseBodyPreview: string | null;
      };
    };
    expect(err500Body.attempt.status).toBe('failed');
    expect(err500Body.attempt.httpStatus).toBe(500);
    expect(err500Body.attempt.errorCategory).toBe('http_error');
    expect(err500Body.attempt.responseBodyPreview).toBe('downstream crashed');

    // 3. Timeout -> HTTP 200 with persisted failed timeout attempt
    const timeoutRes = await app.inject({
      method: 'POST',
      url: `/api/v1/events/${user.eventId}/replay`,
      headers: { cookie: user.cookie, origin: APP_ORIGIN },
      payload: { destinationUrl: `${receiverBaseUrl}/slow`, timeoutMs: 100 },
    });
    expect(timeoutRes.statusCode).toBe(200);
    const timeoutBody = timeoutRes.json() as {
      attempt: { status: string; httpStatus: number | null; errorCategory: string | null };
    };
    expect(timeoutBody.attempt.status).toBe('failed');
    expect(timeoutBody.attempt.httpStatus).toBeNull();
    expect(timeoutBody.attempt.errorCategory).toBe('timeout');

    // 4. Oversized > 64 KB response -> truncated cleanly
    const oversizedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/events/${user.eventId}/replay`,
      headers: { cookie: user.cookie, origin: APP_ORIGIN },
      payload: { destinationUrl: `${receiverBaseUrl}/oversized` },
    });
    expect(oversizedRes.statusCode).toBe(200);
    const oversizedBody = oversizedRes.json() as {
      responseTruncated: boolean;
      attempt: { status: string; httpStatus: number | null; responseBodyPreview: string | null };
    };
    expect(oversizedBody.responseTruncated).toBe(true);
    expect(oversizedBody.attempt.status).toBe('succeeded');
    expect(oversizedBody.attempt.httpStatus).toBe(200);
    expect(Buffer.byteLength(oversizedBody.attempt.responseBodyPreview ?? '', 'utf8')).toBe(
      RESPONSE_PREVIEW_MAX_BYTES,
    );

    // 5. 302 redirect is NOT followed automatically
    const redirectRes = await app.inject({
      method: 'POST',
      url: `/api/v1/events/${user.eventId}/replay`,
      headers: { cookie: user.cookie, origin: APP_ORIGIN },
      payload: { destinationUrl: `${receiverBaseUrl}/redirect` },
    });
    expect(redirectRes.statusCode).toBe(200);
    const redirectBody = redirectRes.json() as {
      attempt: { status: string; httpStatus: number | null; errorCategory: string | null };
    };
    expect(redirectBody.attempt.status).toBe('failed');
    expect(redirectBody.attempt.httpStatus).toBe(302);
    expect(redirectBody.attempt.errorCategory).toBe('http_error');
    expect(secretHits).toBe(0);

    // 6. Invalid URL with credentials -> persisted invalid_url attempt with redacted URL
    const invalidUrlRes = await app.inject({
      method: 'POST',
      url: `/api/v1/events/${user.eventId}/replay`,
      headers: { cookie: user.cookie, origin: APP_ORIGIN },
      payload: { destinationUrl: 'https://user:pass123@example.com/hook' },
    });
    expect(invalidUrlRes.statusCode).toBe(200);
    const invalidUrlBody = invalidUrlRes.json() as {
      attempt: { status: string; errorCategory: string | null; destinationUrlRedacted: string };
    };
    expect(invalidUrlBody.attempt.status).toBe('failed');
    expect(invalidUrlBody.attempt.errorCategory).toBe('invalid_url');
    expect(invalidUrlBody.attempt.destinationUrlRedacted).not.toContain('pass123');

    // Original event remains completely immutable
    const afterDetailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/events/${user.eventId}`,
      headers: { cookie: user.cookie },
    });
    expect(afterDetailRes.statusCode).toBe(200);
    const afterEvent = (
      afterDetailRes.json() as {
        event: { method: string; body: string; bodySha256: string };
      }
    ).event;
    expect(afterEvent).toEqual(originalEvent);

    // GET /attempts returns all 6 attempts newest-first
    const attemptsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/events/${user.eventId}/attempts`,
      headers: { cookie: user.cookie },
    });
    expect(attemptsRes.statusCode).toBe(200);
    const attemptsBody = attemptsRes.json() as {
      replayPolicyMode: string;
      attempts: Array<{ id: string; status: string }>;
    };
    expect(attemptsBody.replayPolicyMode).toBe('local');
    expect(attemptsBody.attempts).toHaveLength(6);
    expect(attemptsBody.attempts[0]?.id).toBe(
      (invalidUrlRes.json() as { attempt: { id: string } }).attempt.id,
    );
    expect(attemptsBody.attempts[5]?.id).toBe(okBody.attempt.id);

    // Overview metrics reflect 2 succeeded + 4 failed = 6 total attempts
    const overviewRes = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${user.projectId}/overview`,
      headers: { cookie: user.cookie },
    });
    expect(overviewRes.statusCode).toBe(200);
    const overviewBody = overviewRes.json() as {
      metrics: {
        totalAttempts: number;
        succeededAttempts: number;
        failedAttempts: number;
      };
    };
    expect(overviewBody.metrics.totalAttempts).toBe(6);
    expect(overviewBody.metrics.succeededAttempts).toBe(2);
    expect(overviewBody.metrics.failedAttempts).toBe(4);

    await app.close();
  });

  it('persists ssrf_blocked attempts in strict mode without dialing sockets', async () => {
    const app = await buildApp({ env: createTestEnv({ REPLAY_POLICY_MODE: 'strict' }), dbClient });
    const user = await registerUserWithEvent(app, 'replay-ssrf');
    recordedHits = [];

    const ssrfRes = await app.inject({
      method: 'POST',
      url: `/api/v1/events/${user.eventId}/replay`,
      headers: { cookie: user.cookie, origin: APP_ORIGIN },
      payload: { destinationUrl: `${receiverBaseUrl}/ok` },
    });
    expect(ssrfRes.statusCode).toBe(200);
    const ssrfBody = ssrfRes.json() as {
      attempt: {
        status: string;
        httpStatus: number | null;
        errorCategory: string | null;
      };
    };
    expect(ssrfBody.attempt.status).toBe('failed');
    expect(ssrfBody.attempt.httpStatus).toBeNull();
    expect(ssrfBody.attempt.errorCategory).toBe('ssrf_blocked');
    expect(recordedHits).toHaveLength(0);

    const metadataRes = await app.inject({
      method: 'POST',
      url: `/api/v1/events/${user.eventId}/replay`,
      headers: { cookie: user.cookie, origin: APP_ORIGIN },
      payload: { destinationUrl: 'http://169.254.169.254/latest/meta-data/' },
    });
    expect(metadataRes.statusCode).toBe(200);
    expect(
      (metadataRes.json() as { attempt: { errorCategory: string | null } }).attempt.errorCategory,
    ).toBe('ssrf_blocked');

    await app.close();
  });

  it('duplicates an event as a synthetic event and emits attempt.updated and event.created over SSE', async () => {
    const app = await buildApp({ env: createTestEnv({ REPLAY_POLICY_MODE: 'local' }), dbClient });
    const user = await registerUserWithEvent(app, 'replay-sse');

    const baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
    const abortController = new AbortController();

    try {
      const sseRes = await fetch(`${baseUrl}/api/v1/projects/${user.projectId}/events/stream`, {
        headers: { cookie: user.cookie },
        signal: abortController.signal,
      });
      expect(sseRes.status).toBe(200);

      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const readUntil = async (predicate: (text: string) => boolean, timeoutMs = 3000) => {
        const deadline = Date.now() + timeoutMs;
        while (!predicate(buffer)) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) {
            throw new Error(`Timed out waiting for SSE chunk. Buffer so far:\n${buffer}`);
          }
          const chunk = await Promise.race([
            reader.read(),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('SSE read timeout')), remaining),
            ),
          ]);
          if (chunk.done) {
            throw new Error('SSE stream ended unexpectedly');
          }
          buffer += decoder.decode(chunk.value, { stream: true });
        }
      };

      await readUntil((text) => text.includes(': connected'));

      // 1. Trigger replay -> expect attempt.updated SSE event
      const replayRes = await app.inject({
        method: 'POST',
        url: `/api/v1/events/${user.eventId}/replay`,
        headers: { cookie: user.cookie, origin: APP_ORIGIN },
        payload: {
          destinationUrl: `${receiverBaseUrl}/ok`,
          body: JSON.stringify({ secretShouldNotAppearInSse: 'super-secret-sse-check' }),
        },
      });
      expect(replayRes.statusCode).toBe(200);
      const attemptId = (replayRes.json() as { attempt: { id: string } }).attempt.id;

      await readUntil((text) => text.includes(attemptId));
      expect(buffer).toContain('event: attempt.updated');
      expect(buffer).toContain(attemptId);
      expect(buffer).not.toContain('super-secret-sse-check');

      // 2. Duplicate event (empty body clone) -> expect 201 + event.created SSE event
      const dupRes = await app.inject({
        method: 'POST',
        url: `/api/v1/events/${user.eventId}/duplicate`,
        headers: { cookie: user.cookie, origin: APP_ORIGIN },
      });
      expect(dupRes.statusCode).toBe(201);
      const dupBody = dupRes.json() as {
        ok: true;
        event: {
          id: string;
          endpointId: string;
          method: string;
          body: string;
          sourceIp: string | null;
          detectedEventType: string | null;
        };
      };
      expect(dupBody.event.id).not.toBe(user.eventId);
      expect(dupBody.event.endpointId).toBe(user.endpointId);
      expect(dupBody.event.sourceIp).toBeNull();
      expect(dupBody.event.detectedEventType).toBe('payment.captured');
      expect(JSON.parse(dupBody.event.body)).toEqual({ type: 'payment.captured', amount: 4200 });

      await readUntil((text) => text.includes(dupBody.event.id));
      expect(buffer).toContain('event: event.created');
      expect(buffer).toContain(dupBody.event.id);

      // 3. Duplicate with overrides -> recalculates body & detectedEventType
      const dupOverrideRes = await app.inject({
        method: 'POST',
        url: `/api/v1/events/${user.eventId}/duplicate`,
        headers: { cookie: user.cookie, origin: APP_ORIGIN },
        payload: {
          method: 'PATCH',
          path: 'custom/hook',
          headers: { 'content-type': 'application/json' },
          body: { type: 'invoice.updated', total: 900 },
        },
      });
      expect(dupOverrideRes.statusCode).toBe(201);
      const dupOverride = (
        dupOverrideRes.json() as {
          event: { method: string; path: string; detectedEventType: string | null; body: string };
        }
      ).event;
      expect(dupOverride.method).toBe('PATCH');
      expect(dupOverride.path).toBe('/custom/hook');
      expect(dupOverride.detectedEventType).toBe('invoice.updated');
      expect(JSON.parse(dupOverride.body)).toEqual({ type: 'invoice.updated', total: 900 });
    } finally {
      abortController.abort();
      await app.close();
    }
  });
});
