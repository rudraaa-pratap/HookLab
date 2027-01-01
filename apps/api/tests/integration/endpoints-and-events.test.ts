import { randomUUID } from 'node:crypto';
import { createDatabase, type DatabaseClient, inArray, users } from '@hooklab/database';
import { type ApiEnv, SESSION_COOKIE_NAME } from '@hooklab/shared';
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

describe('Capture Endpoints, Events Query & SSE Stream integration', () => {
  let dbClient: DatabaseClient;
  const createdUserIds: string[] = [];

  beforeAll(() => {
    dbClient = createDatabase(DATABASE_URL);
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await dbClient.db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await dbClient.close();
  });

  async function registerTestUser(app: Awaited<ReturnType<typeof buildApp>>, prefix: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      headers: { origin: APP_ORIGIN },
      payload: {
        email: `${prefix}-${randomUUID()}@hooklab.local`,
        password: 'password-1234',
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as {
      user: { id: string };
      projects: Array<{ id: string }>;
    };
    createdUserIds.push(body.user.id);
    return {
      userId: body.user.id,
      projectId: body.projects[0]!.id,
      cookie: extractSessionCookie(res),
    };
  }

  it('creates, lists, rotates, and revokes endpoints while enforcing ownership and CSRF', async () => {
    const app = await buildApp({ env: createTestEnv(), dbClient });
    const userA = await registerTestUser(app, 'ep-a');
    const userB = await registerTestUser(app, 'ep-b');

    // CSRF origin required on endpoint creation
    const noOriginCreate = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${userA.projectId}/endpoints`,
      headers: { cookie: userA.cookie },
      payload: { name: 'should-fail' },
    });
    expect(noOriginCreate.statusCode).toBe(403);

    const createRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${userA.projectId}/endpoints`,
      headers: { cookie: userA.cookie, origin: APP_ORIGIN },
      payload: { name: 'payments-dev' },
    });
    expect(createRes.statusCode).toBe(201);
    const created = (
      createRes.json() as {
        ok: true;
        endpoint: {
          id: string;
          name: string;
          tokenPrefix: string;
          captureUrl: string | null;
          isActive: boolean;
          eventCount: number;
          revokedAt: string | null;
        };
      }
    ).endpoint;
    expect(created.name).toBe('payments-dev');
    expect(created.tokenPrefix.startsWith('hl_ep_')).toBe(true);
    expect(created.captureUrl).toMatch(/^http:\/\/localhost:4000\/ingest\/hl_ep_/);
    expect(created.isActive).toBe(true);
    expect(created.eventCount).toBe(0);
    expect(created.revokedAt).toBeNull();

    const initialIngestPath = extractIngestPath(created.captureUrl!);
    const ingest1 = await app.inject({
      method: 'POST',
      url: initialIngestPath,
      headers: { 'content-type': 'application/json' },
      payload: '{"ok":1}',
    });
    expect(ingest1.statusCode).toBe(202);

    // List endpoints shows updated eventCount and decrypted captureUrl
    const listRes = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${userA.projectId}/endpoints`,
      headers: { cookie: userA.cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listed = (listRes.json() as { endpoints: Array<typeof created> }).endpoints;
    expect(listed).toHaveLength(1);
    expect(listed[0]?.eventCount).toBe(1);
    expect(listed[0]?.captureUrl).toBe(created.captureUrl);

    // Cross-user isolation on endpoints
    const bListA = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${userA.projectId}/endpoints`,
      headers: { cookie: userB.cookie },
    });
    expect(bListA.statusCode).toBe(404);

    const bRotateA = await app.inject({
      method: 'POST',
      url: `/api/v1/endpoints/${created.id}/rotate`,
      headers: { cookie: userB.cookie, origin: APP_ORIGIN },
    });
    expect(bRotateA.statusCode).toBe(404);

    // Rotate token -> old URL immediately returns 404, new URL captures
    const rotateRes = await app.inject({
      method: 'POST',
      url: `/api/v1/endpoints/${created.id}/rotate`,
      headers: { cookie: userA.cookie, origin: APP_ORIGIN },
    });
    expect(rotateRes.statusCode).toBe(200);
    const rotated = (rotateRes.json() as { endpoint: typeof created }).endpoint;
    expect(rotated.captureUrl).not.toBe(created.captureUrl);
    expect(rotated.eventCount).toBe(1);

    const oldTokenAfterRotate = await app.inject({
      method: 'POST',
      url: initialIngestPath,
      payload: '{"stale":true}',
    });
    expect(oldTokenAfterRotate.statusCode).toBe(404);

    const rotatedIngestPath = extractIngestPath(rotated.captureUrl!);
    const newTokenIngest = await app.inject({
      method: 'POST',
      url: rotatedIngestPath,
      headers: { 'content-type': 'application/json' },
      payload: '{"fresh":true}',
    });
    expect(newTokenIngest.statusCode).toBe(202);

    // Revoke endpoint -> captureUrl becomes null, ingest returns 404, rotate returns 409
    const revokeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/endpoints/${created.id}/revoke`,
      headers: { cookie: userA.cookie, origin: APP_ORIGIN },
    });
    expect(revokeRes.statusCode).toBe(200);
    const revoked = (revokeRes.json() as { endpoint: typeof created }).endpoint;
    expect(revoked.isActive).toBe(false);
    expect(revoked.captureUrl).toBeNull();
    expect(revoked.revokedAt).not.toBeNull();
    expect(revoked.eventCount).toBe(2);

    const revokedIngest = await app.inject({
      method: 'POST',
      url: rotatedIngestPath,
      payload: '{"afterRevoke":true}',
    });
    expect(revokedIngest.statusCode).toBe(404);

    const rotateRevoked = await app.inject({
      method: 'POST',
      url: `/api/v1/endpoints/${created.id}/rotate`,
      headers: { cookie: userA.cookie, origin: APP_ORIGIN },
    });
    expect(rotateRevoked.statusCode).toBe(409);

    await app.close();
  });

  it('paginates events with keyset cursors, filters, respects sensitive-header policy, and deletes events', async () => {
    const app = await buildApp({ env: createTestEnv(), dbClient });
    const userA = await registerTestUser(app, 'ev-a');
    const userB = await registerTestUser(app, 'ev-b');

    const ep1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${userA.projectId}/endpoints`,
      headers: { cookie: userA.cookie, origin: APP_ORIGIN },
      payload: { name: 'stripe-hooks' },
    });
    const ep1 = (ep1Res.json() as { endpoint: { id: string; captureUrl: string } }).endpoint;

    const ep2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${userA.projectId}/endpoints`,
      headers: { cookie: userA.cookie, origin: APP_ORIGIN },
      payload: { name: 'github-hooks' },
    });
    const ep2 = (ep2Res.json() as { endpoint: { id: string; captureUrl: string } }).endpoint;

    const ep1Path = extractIngestPath(ep1.captureUrl);
    const ep2Path = extractIngestPath(ep2.captureUrl);

    const createdIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const targetPath = i < 3 ? ep1Path : ep2Path;
      const method = i === 4 ? 'PUT' : 'POST';
      const ingestRes = await app.inject({
        method,
        url: `${targetPath}?seq=${i}`,
        headers: {
          'content-type': 'application/json',
          'x-event-type': i === 2 ? 'invoice.paid' : `event.step_${i}`,
          authorization: 'Bearer secret_header_token',
          'set-cookie': ['s1=abc', 's2=def'],
        },
        payload: JSON.stringify({ seq: i, marker: i === 2 ? '100%_special_needle' : `item-${i}` }),
      });
      expect(ingestRes.statusCode).toBe(202);
      createdIds.push((ingestRes.json() as { eventId: string }).eventId);
    }

    // Binary event to verify base64 detail response
    const binaryBuf = Buffer.from([0x00, 0xfe, 0x42, 0x00]);
    const binIngestRes = await app.inject({
      method: 'POST',
      url: ep1Path,
      headers: { 'content-type': 'application/octet-stream' },
      payload: binaryBuf,
    });
    expect(binIngestRes.statusCode).toBe(202);
    const binaryEventId = (binIngestRes.json() as { eventId: string }).eventId;
    createdIds.push(binaryEventId);

    // Traverse all 6 events via keyset pagination (limit=2) newest-first
    const collectedNewest: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const qs = new URLSearchParams({ limit: '2', sort: 'newest' });
      if (cursor) qs.set('cursor', cursor);

      const pageRes = await app.inject({
        method: 'GET',
        url: `/api/v1/projects/${userA.projectId}/events?${qs.toString()}`,
        headers: { cookie: userA.cookie },
      });
      expect(pageRes.statusCode).toBe(200);
      const pageBody = pageRes.json() as {
        events: Array<{ id: string }>;
        nextCursor: string | null;
        hasMore: boolean;
      };
      collectedNewest.push(...pageBody.events.map((e) => e.id));
      cursor = pageBody.nextCursor;
      if (!pageBody.hasMore) break;
    }

    expect(collectedNewest).toHaveLength(6);
    expect(new Set(collectedNewest).size).toBe(6);

    // Traverse oldest-first with limit=4
    const oldestRes1 = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${userA.projectId}/events?limit=4&sort=oldest`,
      headers: { cookie: userA.cookie },
    });
    const oldestBody1 = oldestRes1.json() as {
      events: Array<{ id: string }>;
      nextCursor: string | null;
      hasMore: boolean;
    };
    expect(oldestBody1.hasMore).toBe(true);

    const oldestRes2 = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${userA.projectId}/events?limit=4&sort=oldest&cursor=${encodeURIComponent(oldestBody1.nextCursor!)}`,
      headers: { cookie: userA.cookie },
    });
    const oldestBody2 = oldestRes2.json() as {
      events: Array<{ id: string }>;
      nextCursor: string | null;
      hasMore: boolean;
    };
    expect(oldestBody2.hasMore).toBe(false);
    const collectedOldest = [
      ...oldestBody1.events.map((e) => e.id),
      ...oldestBody2.events.map((e) => e.id),
    ];
    expect(collectedOldest).toEqual([...collectedNewest].reverse());

    // Invalid cursor returns 400
    const badCursorRes = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${userA.projectId}/events?cursor=invalid`,
      headers: { cookie: userA.cookie },
    });
    expect(badCursorRes.statusCode).toBe(400);

    // Filters: endpointId, method, q (literal ILIKE & UUID)
    const byEndpointRes = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${userA.projectId}/events?endpointId=${ep2.id}`,
      headers: { cookie: userA.cookie },
    });
    expect((byEndpointRes.json() as { events: unknown[] }).events).toHaveLength(2);

    const byMethodRes = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${userA.projectId}/events?method=PUT`,
      headers: { cookie: userA.cookie },
    });
    expect((byMethodRes.json() as { events: unknown[] }).events).toHaveLength(1);

    const byLiteralSpecialSearch = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${userA.projectId}/events?q=${encodeURIComponent('100%_special_needle')}`,
      headers: { cookie: userA.cookie },
    });
    const needleMatches = (byLiteralSpecialSearch.json() as { events: Array<{ id: string }> })
      .events;
    expect(needleMatches).toHaveLength(1);
    expect(needleMatches[0]?.id).toBe(createdIds[2]);

    const byUuidSearch = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${userA.projectId}/events?q=${createdIds[0]}`,
      headers: { cookie: userA.cookie },
    });
    expect(
      (byUuidSearch.json() as { events: Array<{ id: string }> }).events.map((e) => e.id),
    ).toEqual([createdIds[0]]);

    // Detail endpoint masks sensitive headers by default & blocks includeSensitive when project disallows
    const detailMasked = await app.inject({
      method: 'GET',
      url: `/api/v1/events/${createdIds[2]}?includeSensitive=true`,
      headers: { cookie: userA.cookie },
    });
    expect(detailMasked.statusCode).toBe(200);
    const detailBody1 = (
      detailMasked.json() as {
        event: {
          headers: Record<string, string | string[]>;
          sensitiveHeadersIncluded: boolean;
          canRevealSensitiveHeaders: boolean;
          bodyEncoding: string;
          body: string;
        };
      }
    ).event;
    expect(detailBody1.canRevealSensitiveHeaders).toBe(false);
    expect(detailBody1.sensitiveHeadersIncluded).toBe(false);
    expect(detailBody1.headers.authorization).toBe('[REDACTED]');
    expect(detailBody1.headers['set-cookie']).toEqual(['[REDACTED]', '[REDACTED]']);
    expect(detailBody1.bodyEncoding).toBe('utf-8');
    expect(detailBody1.body).toContain('100%_special_needle');

    // Allow sensitive header reveal in project settings
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/projects/${userA.projectId}`,
      headers: { cookie: userA.cookie, origin: APP_ORIGIN },
      payload: { redactSensitiveHeaders: false },
    });

    // Still masked by default without ?includeSensitive=true
    const detailDefaultMasked = await app.inject({
      method: 'GET',
      url: `/api/v1/events/${createdIds[2]}`,
      headers: { cookie: userA.cookie },
    });
    expect(
      (
        detailDefaultMasked.json() as {
          event: { headers: Record<string, string>; canRevealSensitiveHeaders: boolean };
        }
      ).event.headers.authorization,
    ).toBe('[REDACTED]');
    expect(
      (detailDefaultMasked.json() as { event: { canRevealSensitiveHeaders: boolean } }).event
        .canRevealSensitiveHeaders,
    ).toBe(true);

    // Revealed when ?includeSensitive=true and project allows
    const detailRevealed = await app.inject({
      method: 'GET',
      url: `/api/v1/events/${createdIds[2]}?includeSensitive=true`,
      headers: { cookie: userA.cookie },
    });
    const revealedEvent = (
      detailRevealed.json() as {
        event: { headers: Record<string, string | string[]>; sensitiveHeadersIncluded: boolean };
      }
    ).event;
    expect(revealedEvent.sensitiveHeadersIncluded).toBe(true);
    expect(revealedEvent.headers.authorization).toBe('Bearer secret_header_token');
    expect(revealedEvent.headers['set-cookie']).toEqual(['s1=abc', 's2=def']);

    // Binary event detail returns base64
    const binaryDetail = await app.inject({
      method: 'GET',
      url: `/api/v1/events/${binaryEventId}`,
      headers: { cookie: userA.cookie },
    });
    const binaryDto = (
      binaryDetail.json() as { event: { isBinary: boolean; bodyEncoding: string; body: string } }
    ).event;
    expect(binaryDto.isBinary).toBe(true);
    expect(binaryDto.bodyEncoding).toBe('base64');
    expect(Buffer.from(binaryDto.body, 'base64').equals(binaryBuf)).toBe(true);

    // Cross-user isolation on event detail & delete
    const bReadA = await app.inject({
      method: 'GET',
      url: `/api/v1/events/${createdIds[0]}`,
      headers: { cookie: userB.cookie },
    });
    expect(bReadA.statusCode).toBe(404);

    const bDeleteA = await app.inject({
      method: 'DELETE',
      url: `/api/v1/events/${createdIds[0]}`,
      headers: { cookie: userB.cookie, origin: APP_ORIGIN },
    });
    expect(bDeleteA.statusCode).toBe(404);

    // Delete event as owner
    const deleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/events/${createdIds[0]}`,
      headers: { cookie: userA.cookie, origin: APP_ORIGIN },
    });
    expect(deleteRes.statusCode).toBe(200);

    const readAfterDelete = await app.inject({
      method: 'GET',
      url: `/api/v1/events/${createdIds[0]}`,
      headers: { cookie: userA.cookie },
    });
    expect(readAfterDelete.statusCode).toBe(404);

    await app.close();
  });

  it('streams real-time event.created notifications over SSE for the authorized project only', async () => {
    const app = await buildApp({ env: createTestEnv(), dbClient });
    const userA = await registerTestUser(app, 'sse-a');
    const userB = await registerTestUser(app, 'sse-b');

    // Auth & cross-project checks on stream route
    const unauthStream = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${userA.projectId}/events/stream`,
    });
    expect(unauthStream.statusCode).toBe(401);

    const crossProjectStream = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${userA.projectId}/events/stream`,
      headers: { cookie: userB.cookie },
    });
    expect(crossProjectStream.statusCode).toBe(404);

    const epARes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${userA.projectId}/endpoints`,
      headers: { cookie: userA.cookie, origin: APP_ORIGIN },
      payload: { name: 'sse-ep-a' },
    });
    const epA = (epARes.json() as { endpoint: { id: string; captureUrl: string } }).endpoint;

    const epBRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${userB.projectId}/endpoints`,
      headers: { cookie: userB.cookie, origin: APP_ORIGIN },
      payload: { name: 'sse-ep-b' },
    });
    const epB = (epBRes.json() as { endpoint: { id: string; captureUrl: string } }).endpoint;

    const baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
    const abortController = new AbortController();

    try {
      const sseRes = await fetch(`${baseUrl}/api/v1/projects/${userA.projectId}/events/stream`, {
        headers: { cookie: userA.cookie },
        signal: abortController.signal,
      });

      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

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

      // Trigger webhook for User B first -> must NOT appear on User A's stream
      const ingestB = await fetch(`${baseUrl}${extractIngestPath(epB.captureUrl)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secretForB: true }),
      });
      expect(ingestB.status).toBe(202);

      // Trigger webhook for User A -> must appear on User A's stream without payload secrets
      const ingestA = await fetch(`${baseUrl}${extractIngestPath(epA.captureUrl)}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer never-in-sse',
        },
        body: JSON.stringify({ secretPayload: 'never-in-sse-body' }),
      });
      expect(ingestA.status).toBe(202);
      const { eventId: eventAId } = (await ingestA.json()) as { eventId: string };

      await readUntil((text) => text.includes(eventAId));

      expect(buffer).toContain('event: event.created');
      expect(buffer).toContain(eventAId);
      expect(buffer).not.toContain('secretForB');
      expect(buffer).not.toContain(epB.id);
      expect(buffer).not.toContain('never-in-sse');
      expect(buffer).not.toContain('never-in-sse-body');
    } finally {
      abortController.abort();
      await app.close();
    }
  });
});
