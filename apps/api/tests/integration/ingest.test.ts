import { createHash, randomUUID } from 'node:crypto';
import {
  captureEndpoints,
  createDatabase,
  type DatabaseClient,
  eq,
  eventBodies,
  events,
  projects,
  users,
} from '@hooklab/database';
import { type ApiEnv, NOTIFY_CHANNEL } from '@hooklab/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import {
  encryptToken,
  generateEndpointToken,
  getTokenPrefix,
  hashToken,
} from '../../src/lib/token.js';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://hooklab:hooklab@localhost:5432/hooklab';

function createTestEnv(overrides: Partial<ApiEnv> = {}): ApiEnv {
  return {
    NODE_ENV: 'test',
    API_PORT: 4000,
    API_HOST: '127.0.0.1',
    DATABASE_URL,
    AUTH_SECRET: 'test-auth-secret-minimum-32-characters-long',
    TOKEN_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    APP_BASE_URL: 'http://localhost:3000',
    API_BASE_URL: 'http://localhost:4000',
    EVENT_BODY_MAX_BYTES: 1_048_576,
    EVENT_RETENTION_DAYS: 7,
    INGEST_RATE_LIMIT_MAX: 120,
    INGEST_RATE_LIMIT_WINDOW_MS: 60_000,
    CAPTURE_SOURCE_IP: true,
    REPLAY_POLICY_MODE: 'local',
    REPLAY_ALLOWLIST_HOSTS: [],
    ALLOW_SIGNUP: true,
    LOG_LEVEL: 'error',
    ...overrides,
  };
}

describe('POST /ingest/:endpointToken integration', () => {
  let dbClient: DatabaseClient;
  let testUserId: string;
  let testProjectId: string;
  let activeEndpointId: string;
  let activeToken: string;
  let revokedToken: string;

  beforeAll(async () => {
    dbClient = createDatabase(DATABASE_URL);
    const env = createTestEnv();

    const [user] = await dbClient.db
      .insert(users)
      .values({
        email: `ingest-test-${randomUUID()}@hooklab.local`,
        passwordHash: 'scrypt:test:hash',
        name: 'Ingest Test User',
      })
      .returning({ id: users.id });
    if (!user) throw new Error('Failed to create test user');
    testUserId = user.id;

    const [project] = await dbClient.db
      .insert(projects)
      .values({
        ownerId: testUserId,
        name: 'Ingest Test Project',
      })
      .returning({ id: projects.id });
    if (!project) throw new Error('Failed to create test project');
    testProjectId = project.id;

    activeToken = generateEndpointToken();
    const [activeEp] = await dbClient.db
      .insert(captureEndpoints)
      .values({
        projectId: testProjectId,
        name: 'active-ep',
        tokenHash: hashToken(activeToken),
        tokenPrefix: getTokenPrefix(activeToken),
        tokenEncrypted: encryptToken(activeToken, env.TOKEN_ENCRYPTION_KEY),
        isActive: true,
      })
      .returning({ id: captureEndpoints.id });
    if (!activeEp) throw new Error('Failed to create active endpoint');
    activeEndpointId = activeEp.id;

    revokedToken = generateEndpointToken();
    await dbClient.db.insert(captureEndpoints).values({
      projectId: testProjectId,
      name: 'revoked-ep',
      tokenHash: hashToken(revokedToken),
      tokenPrefix: getTokenPrefix(revokedToken),
      tokenEncrypted: null,
      isActive: false,
      revokedAt: new Date(),
    });
  });

  afterAll(async () => {
    if (testUserId) {
      await dbClient.db.delete(users).where(eq(users.id, testUserId));
    }
    await dbClient.close();
  });

  it('captures raw JSON verbatim with normalized headers, query params, and SHA-256 parity', async () => {
    const app = await buildApp({ env: createTestEnv(), dbClient });
    const rawPayload = '{  "z": 1,  "a": "two", "type": "payment.succeeded" }\n';
    const rawBuffer = Buffer.from(rawPayload, 'utf8');
    const expectedSha = createHash('sha256').update(rawBuffer).digest('hex');

    const res = await app.inject({
      method: 'POST',
      url: `/ingest/${activeToken}?attempt=1&tag=a&tag=b`,
      headers: {
        'content-type': 'application/json',
        Authorization: 'Bearer top_secret_value',
        'X-Api-Key': 'api_key_secret',
        'Set-Cookie': ['a=1', 'b=2'],
      },
      payload: rawBuffer,
    });

    expect(res.statusCode).toBe(202);
    const body = res.json() as { ok: boolean; eventId: string; receivedAt: string };
    expect(body.ok).toBe(true);
    expect(body.eventId).toBeTruthy();

    const [storedEvent] = await dbClient.db
      .select()
      .from(events)
      .where(eq(events.id, body.eventId))
      .limit(1);
    const [storedBody] = await dbClient.db
      .select()
      .from(eventBodies)
      .where(eq(eventBodies.eventId, body.eventId))
      .limit(1);

    expect(storedEvent).toBeDefined();
    expect(storedBody).toBeDefined();
    expect(storedEvent?.projectId).toBe(testProjectId);
    expect(storedEvent?.endpointId).toBe(activeEndpointId);
    expect(storedEvent?.method).toBe('POST');
    expect(storedEvent?.path).toBe('/');
    expect(storedEvent?.query).toEqual({ attempt: '1', tag: ['a', 'b'] });
    expect(storedEvent?.detectedEventType).toBe('payment.succeeded');
    expect(storedEvent?.bodySize).toBe(rawBuffer.byteLength);
    expect(storedEvent?.bodySha256).toBe(expectedSha);
    expect(storedEvent?.isBinary).toBe(false);
    expect(storedEvent?.redactedHeaderKeys).toEqual(['authorization', 'x-api-key', 'set-cookie']);
    expect(storedEvent?.headers['set-cookie']).toEqual(['a=1', 'b=2']);
    expect(storedBody?.rawBody.equals(rawBuffer)).toBe(true);
    expect(storedBody?.bodyPreview).toBe(rawPayload);

    await app.close();
  });

  it('captures wildcard subpath, form-urlencoded, malformed JSON, and empty GET requests', async () => {
    const app = await buildApp({ env: createTestEnv(), dbClient });

    const formPayload = 'event=charge.captured&amount=500';
    const formRes = await app.inject({
      method: 'POST',
      url: `/ingest/${activeToken}/stripe/v1`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: formPayload,
    });
    expect(formRes.statusCode).toBe(202);
    const formEventId = (formRes.json() as { eventId: string }).eventId;
    const [formEvent] = await dbClient.db
      .select()
      .from(events)
      .where(eq(events.id, formEventId))
      .limit(1);
    expect(formEvent?.path).toBe('/stripe/v1');
    expect(formEvent?.contentType).toBe('application/x-www-form-urlencoded');

    const malformedPayload = '{"broken":';
    const malformedRes = await app.inject({
      method: 'POST',
      url: `/ingest/${activeToken}`,
      headers: { 'content-type': 'application/json' },
      payload: malformedPayload,
    });
    expect(malformedRes.statusCode).toBe(202);
    const malformedEventId = (malformedRes.json() as { eventId: string }).eventId;
    const [malformedBody] = await dbClient.db
      .select()
      .from(eventBodies)
      .where(eq(eventBodies.eventId, malformedEventId))
      .limit(1);
    expect(malformedBody?.rawBody.toString('utf8')).toBe(malformedPayload);

    const getRes = await app.inject({
      method: 'GET',
      url: `/ingest/${activeToken}`,
    });
    expect(getRes.statusCode).toBe(202);
    const getEventId = (getRes.json() as { eventId: string }).eventId;
    const [getEvent] = await dbClient.db
      .select()
      .from(events)
      .where(eq(events.id, getEventId))
      .limit(1);
    expect(getEvent?.method).toBe('GET');
    expect(getEvent?.bodySize).toBe(0);

    await app.close();
  });

  it('stores arbitrary binary payloads with NUL bytes without UTF-8 errors', async () => {
    const app = await buildApp({ env: createTestEnv(), dbClient });
    const binaryPayload = Buffer.from([0x00, 0x01, 0xff, 0xfe, 0x41, 0x00]);
    const expectedSha = createHash('sha256').update(binaryPayload).digest('hex');

    const res = await app.inject({
      method: 'POST',
      url: `/ingest/${activeToken}`,
      headers: { 'content-type': 'application/octet-stream' },
      payload: binaryPayload,
    });

    expect(res.statusCode).toBe(202);
    const { eventId } = res.json() as { eventId: string };

    const [storedEvent] = await dbClient.db
      .select()
      .from(events)
      .where(eq(events.id, eventId))
      .limit(1);
    const [storedBody] = await dbClient.db
      .select()
      .from(eventBodies)
      .where(eq(eventBodies.eventId, eventId))
      .limit(1);

    expect(storedEvent?.isBinary).toBe(true);
    expect(storedEvent?.bodySha256).toBe(expectedSha);
    expect(storedBody?.bodyPreview).toBeNull();
    expect(storedBody?.rawBody.equals(binaryPayload)).toBe(true);

    await app.close();
  });

  it('returns uniform 404 for unknown and revoked tokens', async () => {
    const app = await buildApp({ env: createTestEnv(), dbClient });

    const unknownRes = await app.inject({
      method: 'POST',
      url: '/ingest/hl_ep_unknown_token_does_not_exist',
      headers: { 'content-type': 'application/json' },
      payload: '{"ok":true}',
    });
    const revokedRes = await app.inject({
      method: 'POST',
      url: `/ingest/${revokedToken}`,
      headers: { 'content-type': 'application/json' },
      payload: '{"ok":true}',
    });

    expect(unknownRes.statusCode).toBe(404);
    expect(revokedRes.statusCode).toBe(404);
    expect(unknownRes.json()).toEqual(revokedRes.json());

    await app.close();
  });

  it('rejects payloads exceeding EVENT_BODY_MAX_BYTES with 413', async () => {
    const app = await buildApp({
      env: createTestEnv({ EVENT_BODY_MAX_BYTES: 64 }),
      dbClient,
    });

    const res = await app.inject({
      method: 'POST',
      url: `/ingest/${activeToken}`,
      headers: { 'content-type': 'application/json' },
      payload: 'x'.repeat(65),
    });

    expect(res.statusCode).toBe(413);
    await app.close();
  });

  it('enforces per-endpoint rate limits with 429', async () => {
    const app = await buildApp({
      env: createTestEnv({
        INGEST_RATE_LIMIT_MAX: 2,
        INGEST_RATE_LIMIT_WINDOW_MS: 60_000,
      }),
      dbClient,
    });

    const first = await app.inject({ method: 'POST', url: `/ingest/${activeToken}` });
    const second = await app.inject({ method: 'POST', url: `/ingest/${activeToken}` });
    const third = await app.inject({ method: 'POST', url: `/ingest/${activeToken}` });

    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(202);
    expect(third.statusCode).toBe(429);

    await app.close();
  });

  it('emits post-commit NOTIFY with IDs only and zero secrets', async () => {
    const app = await buildApp({ env: createTestEnv(), dbClient });
    const listener = await dbClient.pool.connect();

    try {
      const notifications: string[] = [];
      listener.on('notification', (msg) => {
        if (msg.channel === NOTIFY_CHANNEL && msg.payload) {
          notifications.push(msg.payload);
        }
      });
      await listener.query(`LISTEN ${NOTIFY_CHANNEL}`);

      const res = await app.inject({
        method: 'POST',
        url: `/ingest/${activeToken}`,
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ultra-secret-header',
        },
        payload: '{"secretPayloadField":"must-not-appear-in-notify"}',
      });

      expect(res.statusCode).toBe(202);
      const { eventId } = res.json() as { eventId: string };

      // Allow the notification event loop tick to arrive.
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(notifications.length).toBeGreaterThanOrEqual(1);
      const rawNotification = notifications.find((entry) => entry.includes(eventId));
      expect(rawNotification).toBeDefined();
      expect(rawNotification).not.toContain('ultra-secret-header');
      expect(rawNotification).not.toContain('must-not-appear-in-notify');
      expect(rawNotification).not.toContain(activeToken);

      expect(JSON.parse(rawNotification!)).toEqual({
        type: 'event.created',
        eventId,
        projectId: testProjectId,
        endpointId: activeEndpointId,
      });
    } finally {
      await listener.query('UNLISTEN *').catch(() => {});
      listener.release();
      await app.close();
    }
  });
});
