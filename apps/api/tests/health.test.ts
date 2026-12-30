import type { DatabaseClient } from '@hooklab/database';
import type { ApiEnv } from '@hooklab/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

const testEnv: ApiEnv = {
  NODE_ENV: 'test',
  API_PORT: 4000,
  API_HOST: '127.0.0.1',
  DATABASE_URL: 'postgresql://hooklab:hooklab@localhost:5432/hooklab',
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
};

function createMockDbClient(healthy: boolean): DatabaseClient {
  return {
    db: {
      execute: async () => {
        if (!healthy) {
          throw new Error('DB connection failed');
        }
        return { rows: [{ '?column?': 1 }] };
      },
    } as unknown as DatabaseClient['db'],
    pool: {} as DatabaseClient['pool'],
    close: async () => {},
  };
}

describe('health routes', () => {
  it('GET /health returns 200 ok', async () => {
    const app = await buildApp({ env: testEnv, dbClient: createMockDbClient(true) });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(body.service).toBe('hooklab-api');
    await app.close();
  });

  it('GET /ready returns 200 when database responds', async () => {
    const app = await buildApp({ env: testEnv, dbClient: createMockDbClient(true) });
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      ok: true,
      checks: { database: 'ok' },
    });
    await app.close();
  });

  it('GET /ready returns 503 when database check fails', async () => {
    const app = await buildApp({ env: testEnv, dbClient: createMockDbClient(false) });
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      ok: false,
      checks: { database: 'error' },
    });
    await app.close();
  });
});
