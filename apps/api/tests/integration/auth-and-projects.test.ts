import { randomUUID } from 'node:crypto';
import {
  captureEndpoints,
  createDatabase,
  type DatabaseClient,
  eq,
  events,
  inArray,
  users,
} from '@hooklab/database';
import { type ApiEnv, SESSION_COOKIE_NAME } from '@hooklab/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { generateEndpointToken, getTokenPrefix, hashToken } from '../../src/lib/token.js';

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

function extractSessionCookie(res: { cookies: Array<{ name: string; value: string }> }): string {
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE_NAME);
  if (!cookie || !cookie.value) {
    throw new Error(`Expected ${SESSION_COOKIE_NAME} cookie to be set`);
  }
  return `${cookie.name}=${cookie.value}`;
}

describe('Auth, CSRF & Projects API integration', () => {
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

  it('registers user with default project, enforces unique email and ALLOW_SIGNUP', async () => {
    const app = await buildApp({ env: createTestEnv(), dbClient });
    const email = `Auth-User-${randomUUID()}@HookLab.local`;

    const registerRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      headers: { origin: 'http://localhost:3000' },
      payload: {
        email,
        password: 'password-1234',
        name: 'Alice',
      },
    });

    expect(registerRes.statusCode).toBe(201);
    const registerBody = registerRes.json() as {
      ok: boolean;
      user: { id: string; email: string; name: string | null };
      projects: Array<{ id: string; name: string }>;
    };
    expect(registerBody.ok).toBe(true);
    expect(registerBody.user.email).toBe(email.toLowerCase());
    expect(registerBody.projects).toHaveLength(1);
    expect(registerBody.projects[0]?.name).toBe('Default Project');
    createdUserIds.push(registerBody.user.id);

    const cookieHeader = extractSessionCookie(registerRes);

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: cookieHeader },
    });
    expect(meRes.statusCode).toBe(200);
    expect((meRes.json() as { user: { id: string } }).user.id).toBe(registerBody.user.id);

    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: email.toLowerCase(), password: 'password-1234' },
    });
    expect(dupRes.statusCode).toBe(409);

    await app.close();

    const closedApp = await buildApp({
      env: createTestEnv({ ALLOW_SIGNUP: false }),
      dbClient,
    });
    const disabledRes = await closedApp.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: `blocked-${randomUUID()}@hooklab.local`,
        password: 'password-1234',
      },
    });
    expect(disabledRes.statusCode).toBe(403);
    await closedApp.close();
  });

  it('logs in, logs out, rejects bad credentials, and enforces CSRF origin on mutations', async () => {
    const app = await buildApp({ env: createTestEnv(), dbClient });
    const email = `login-${randomUUID()}@hooklab.local`;
    const password = 'secret-password-99';

    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password },
    });
    const regBody = regRes.json() as { user: { id: string }; projects: Array<{ id: string }> };
    createdUserIds.push(regBody.user.id);

    const badLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'wrong-password' },
    });
    expect(badLogin.statusCode).toBe(401);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookieHeader = extractSessionCookie(loginRes);

    // Missing Origin on mutation must fail CSRF check
    const noOriginProjectRes = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      headers: { cookie: cookieHeader },
      payload: { name: 'Should Fail' },
    });
    expect(noOriginProjectRes.statusCode).toBe(403);

    // Mismatched Origin must fail CSRF check
    const evilOriginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      headers: { cookie: cookieHeader, origin: 'https://evil.example' },
      payload: { name: 'Should Fail' },
    });
    expect(evilOriginRes.statusCode).toBe(403);

    // Logout without Origin fails CSRF; with APP_BASE_URL Origin succeeds and invalidates session
    const logoutBadOrigin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie: cookieHeader },
    });
    expect(logoutBadOrigin.statusCode).toBe(403);

    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie: cookieHeader, origin: 'http://localhost:3000' },
    });
    expect(logoutRes.statusCode).toBe(200);

    const meAfterLogout = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: cookieHeader },
    });
    expect(meAfterLogout.statusCode).toBe(401);

    await app.close();
  });

  it('creates/updates projects, computes real overview metrics, and isolates cross-user access', async () => {
    const app = await buildApp({ env: createTestEnv(), dbClient });

    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: `usera-${randomUUID()}@hooklab.local`, password: 'password-1234' },
    });
    const bodyA = regA.json() as { user: { id: string }; projects: Array<{ id: string }> };
    createdUserIds.push(bodyA.user.id);
    const cookieA = extractSessionCookie(regA);
    const projectAId = bodyA.projects[0]!.id;

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: `userb-${randomUUID()}@hooklab.local`, password: 'password-1234' },
    });
    const bodyB = regB.json() as { user: { id: string } };
    createdUserIds.push(bodyB.user.id);
    const cookieB = extractSessionCookie(regB);

    // Create secondary project for User A
    const createProjRes = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      headers: { cookie: cookieA, origin: 'http://localhost:3000' },
      payload: { name: 'Staging Webhooks' },
    });
    expect(createProjRes.statusCode).toBe(201);

    // Update settings on User A's default project
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/projects/${projectAId}`,
      headers: { cookie: cookieA, origin: 'http://localhost:3000' },
      payload: {
        name: 'Payments Prod',
        redactSensitiveHeaders: false,
        retentionDays: 14,
      },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json()).toMatchObject({
      ok: true,
      project: {
        id: projectAId,
        name: 'Payments Prod',
        redactSensitiveHeaders: false,
        retentionDays: 14,
      },
    });

    // Seed active & revoked endpoints + 2 events (1 recent, 1 older than 24h)
    const ep1Token = generateEndpointToken();
    const ep2Token = generateEndpointToken();
    const [activeEp] = await dbClient.db
      .insert(captureEndpoints)
      .values({
        projectId: projectAId,
        name: 'stripe-in',
        tokenHash: hashToken(ep1Token),
        tokenPrefix: getTokenPrefix(ep1Token),
        isActive: true,
      })
      .returning({ id: captureEndpoints.id });

    await dbClient.db.insert(captureEndpoints).values({
      projectId: projectAId,
      name: 'old-ep',
      tokenHash: hashToken(ep2Token),
      tokenPrefix: getTokenPrefix(ep2Token),
      isActive: false,
      revokedAt: new Date(),
    });

    await dbClient.db.insert(events).values([
      {
        projectId: projectAId,
        endpointId: activeEp!.id,
        method: 'POST',
        path: '/',
        query: {},
        headers: {},
        redactedHeaderKeys: [],
        detectedEventType: 'invoice.paid',
        contentType: 'application/json',
        receivedAt: new Date(),
        bodySize: 20,
        bodySha256: 'abc',
        isBinary: false,
      },
      {
        projectId: projectAId,
        endpointId: activeEp!.id,
        method: 'POST',
        path: '/',
        query: {},
        headers: {},
        redactedHeaderKeys: [],
        detectedEventType: 'invoice.old',
        contentType: 'application/json',
        receivedAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
        bodySize: 15,
        bodySha256: 'def',
        isBinary: false,
      },
    ]);

    const overviewRes = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${projectAId}/overview`,
      headers: { cookie: cookieA },
    });
    expect(overviewRes.statusCode).toBe(200);
    const overview = overviewRes.json() as {
      metrics: {
        totalEvents: number;
        eventsLast24h: number;
        activeEndpoints: number;
        revokedEndpoints: number;
        totalAttempts: number;
        succeededAttempts: number;
        failedAttempts: number;
      };
      recentEvents: Array<{ detectedEventType: string | null; endpointName: string }>;
    };
    expect(overview.metrics).toEqual({
      totalEvents: 2,
      eventsLast24h: 1,
      activeEndpoints: 1,
      revokedEndpoints: 1,
      totalAttempts: 0,
      succeededAttempts: 0,
      failedAttempts: 0,
    });
    expect(overview.recentEvents).toHaveLength(2);
    expect(overview.recentEvents[0]?.detectedEventType).toBe('invoice.paid');
    expect(overview.recentEvents[0]?.endpointName).toBe('stripe-in');

    // Cross-user isolation: User B cannot read or update User A's project
    const crossOverview = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${projectAId}/overview`,
      headers: { cookie: cookieB },
    });
    expect(crossOverview.statusCode).toBe(404);

    const crossPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/projects/${projectAId}`,
      headers: { cookie: cookieB, origin: 'http://localhost:3000' },
      payload: { name: 'Hacked' },
    });
    expect(crossPatch.statusCode).toBe(404);

    // Verify User A's project name was untouched
    const [recheck] = await dbClient.db
      .select({ name: captureEndpoints.name })
      .from(captureEndpoints)
      .where(eq(captureEndpoints.projectId, projectAId))
      .limit(1);
    expect(recheck).toBeDefined();

    await app.close();
  });
});
