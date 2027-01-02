import type { DatabaseClient } from '@hooklab/database';
import { type ApiEnv, parseApiEnv, parseWorkerEnv } from '@hooklab/shared';
import { describe, expect, it } from 'vitest';
import {
  buildApp,
  buildLoggerOptions,
  PINO_REDACT_PATHS,
  redactIngestTokenInUrl,
} from '../../src/app.js';

function createBaseRawEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://hooklab:hooklab@localhost:5432/hooklab',
    AUTH_SECRET: 'dev-auth-secret-minimum-32-characters-long',
    TOKEN_ENCRYPTION_KEY: 'dev-token-encryption-key-32-chars-min',
    ...overrides,
  };
}

function createTestEnv(overrides: Partial<ApiEnv> = {}): ApiEnv {
  return {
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
    ...overrides,
  };
}

function createMockDbClient(): DatabaseClient {
  return {
    db: {
      execute: async () => ({ rows: [{ '?column?': 1 }] }),
    } as unknown as DatabaseClient['db'],
    pool: {} as DatabaseClient['pool'],
    close: async () => {},
  };
}

describe('Environment validation & API security hardening', () => {
  it('rejects example placeholder secrets and identical keys in production', () => {
    expect(() =>
      parseApiEnv(
        createBaseRawEnv({
          NODE_ENV: 'production',
          AUTH_SECRET: 'replace-with-a-long-random-secret-at-least-32-chars',
          TOKEN_ENCRYPTION_KEY: 'prod-distinct-encryption-key-32-chars-minimum',
        }),
      ),
    ).toThrow(/AUTH_SECRET must not use the example placeholder in production/);

    expect(() =>
      parseApiEnv(
        createBaseRawEnv({
          NODE_ENV: 'production',
          AUTH_SECRET: 'prod-distinct-auth-secret-32-chars-minimum',
          TOKEN_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        }),
      ),
    ).toThrow(/TOKEN_ENCRYPTION_KEY must not use the example placeholder in production/);

    expect(() =>
      parseApiEnv(
        createBaseRawEnv({
          NODE_ENV: 'production',
          AUTH_SECRET: 'identical-production-secret-at-least-32-chars',
          TOKEN_ENCRYPTION_KEY: 'identical-production-secret-at-least-32-chars',
        }),
      ),
    ).toThrow(/TOKEN_ENCRYPTION_KEY must differ from AUTH_SECRET in production/);

    const validProd = parseApiEnv(
      createBaseRawEnv({
        NODE_ENV: 'production',
        AUTH_SECRET: 'prod-distinct-auth-secret-32-chars-minimum',
        TOKEN_ENCRYPTION_KEY: 'prod-distinct-encryption-key-32-chars-minimum',
        ALLOW_SIGNUP: ' FALSE ',
        CAPTURE_SOURCE_IP: '0',
        RETENTION_INTERVAL_MS: '120000',
        RETENTION_BATCH_SIZE: '500',
      }),
    );

    expect(validProd.REPLAY_POLICY_MODE).toBe('strict');
    expect(validProd.ALLOW_SIGNUP).toBe(false);
    expect(validProd.CAPTURE_SOURCE_IP).toBe(false);
    expect(validProd.RETENTION_INTERVAL_MS).toBe(120_000);
    expect(validProd.RETENTION_BATCH_SIZE).toBe(500);
  });

  it('handles optional REDIS_URL on API env and validates worker env schema', () => {
    const apiWithoutRedis = parseApiEnv(createBaseRawEnv({ REDIS_URL: '' }));
    expect(apiWithoutRedis.REDIS_URL).toBeUndefined();

    const apiWithRedis = parseApiEnv(
      createBaseRawEnv({ REDIS_URL: 'rediss://default:pass@redis.example.com:6380' }),
    );
    expect(apiWithRedis.REDIS_URL).toBe('rediss://default:pass@redis.example.com:6380');

    expect(() => parseApiEnv(createBaseRawEnv({ REDIS_URL: 'http://not-redis:6379' }))).toThrow(
      /REDIS_URL must use the redis:\/\/ or rediss:\/\/ scheme/,
    );

    expect(() =>
      parseWorkerEnv({
        NODE_ENV: 'development',
        DATABASE_URL: 'postgresql://hooklab:hooklab@localhost:5432/hooklab',
      }),
    ).toThrow(/REDIS_URL/);

    const validWorker = parseWorkerEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://hooklab:hooklab@localhost:5432/hooklab',
      REDIS_URL: 'redis://redis:6379',
    });
    expect(validWorker.WORKER_CONCURRENCY).toBe(5);
    expect(validWorker.REPLAY_POLICY_MODE).toBe('strict');
  });

  it('redacts ingest tokens in logged URLs and configures sensitive Pino redaction paths', () => {
    expect(redactIngestTokenInUrl('/ingest/hl_ep_secret123/stripe?foo=bar')).toBe(
      '/ingest/[REDACTED]/stripe?foo=bar',
    );
    expect(redactIngestTokenInUrl('/api/v1/events')).toBe('/api/v1/events');

    const loggerConfig = buildLoggerOptions(createTestEnv({ NODE_ENV: 'production' }));
    expect(loggerConfig).not.toBe(false);
    if (loggerConfig && typeof loggerConfig === 'object' && 'redact' in loggerConfig) {
      expect(loggerConfig.redact).toEqual({
        paths: [...PINO_REDACT_PATHS],
        censor: '[REDACTED]',
      });
    }
    expect(PINO_REDACT_PATHS).toContain('req.headers.authorization');
    expect(PINO_REDACT_PATHS).toContain('req.headers.cookie');
    expect(PINO_REDACT_PATHS).toContain('*.tokenEncrypted');
    expect(PINO_REDACT_PATHS).toContain('*.captureUrl');
  });

  it('applies hardened Helmet headers, sanitizes 500 errors, and exposes ALLOW_SIGNUP config', async () => {
    const app = await buildApp({
      env: createTestEnv({ ALLOW_SIGNUP: false }),
      dbClient: createMockDbClient(),
    });

    app.get('/test-internal-error', async () => {
      throw new Error('Sensitive database connection string leak');
    });

    const configRes = await app.inject({ method: 'GET', url: '/api/v1/auth/config' });
    expect(configRes.statusCode).toBe(200);
    expect(configRes.json()).toEqual({ ok: true, allowSignup: false });
    expect(configRes.headers['x-content-type-options']).toBe('nosniff');
    expect(configRes.headers['x-frame-options']).toBe('DENY');
    expect(configRes.headers['referrer-policy']).toBe('no-referrer');
    expect(configRes.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(configRes.headers['content-security-policy']).toContain("default-src 'none'");
    expect(configRes.headers['strict-transport-security']).toBeUndefined();

    const errorRes = await app.inject({ method: 'GET', url: '/test-internal-error' });
    expect(errorRes.statusCode).toBe(500);
    expect(errorRes.json()).toEqual({
      ok: false,
      error: 'Internal server error',
    });

    await app.close();
  });

  it('starts and stops the RetentionScheduler on Fastify ready and close hooks when enabled', async () => {
    let connectCalls = 0;
    const mockDbClient: DatabaseClient = {
      db: {
        execute: async () => ({ rows: [{ '?column?': 1 }] }),
      } as unknown as DatabaseClient['db'],
      pool: {
        connect: async () => {
          connectCalls += 1;
          return {
            query: async (sql: string) => {
              if (sql.includes('pg_try_advisory_lock')) {
                return { rows: [{ acquired: true }], rowCount: 1 };
              }
              return { rows: [], rowCount: 0 };
            },
            release: () => {},
          };
        },
      } as unknown as DatabaseClient['pool'],
      close: async () => {},
    };

    const app = await buildApp({
      env: createTestEnv({ RETENTION_INTERVAL_MS: 60_000 }),
      dbClient: mockDbClient,
      enableRetention: true,
    });

    await app.ready();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(connectCalls).toBe(1);

    await app.close();
  });
});
