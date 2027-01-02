import { z } from 'zod';
import {
  DEFAULT_EVENT_BODY_MAX_BYTES,
  DEFAULT_EVENT_RETENTION_DAYS,
  DEFAULT_INGEST_RATE_LIMIT_MAX,
  DEFAULT_INGEST_RATE_LIMIT_WINDOW_MS,
  DEFAULT_WORKER_CONCURRENCY,
  MAX_WORKER_CONCURRENCY,
  REPLAY_POLICY_MODES,
} from './constants.js';

const EXAMPLE_AUTH_SECRET = 'replace-with-a-long-random-secret-at-least-32-chars';
const EXAMPLE_TOKEN_ENCRYPTION_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const booleanStringSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.enum(['true', 'false', '1', '0']))
  .default('true')
  .transform((value) => value === 'true' || value === '1');

const optionalRedisUrlSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z
    .string()
    .url('REDIS_URL must be a valid URL')
    .refine(
      (value) => value.startsWith('redis://') || value.startsWith('rediss://'),
      'REDIS_URL must use the redis:// or rediss:// scheme',
    )
    .optional(),
);

const requiredRedisUrlSchema = z
  .string()
  .trim()
  .min(1, 'REDIS_URL is required')
  .url('REDIS_URL must be a valid URL')
  .refine(
    (value) => value.startsWith('redis://') || value.startsWith('rediss://'),
    'REDIS_URL must use the redis:// or rediss:// scheme',
  );

const allowlistHostsSchema = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  );

const logLevelSchema = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info');

export const apiEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    API_HOST: z.string().min(1).default('0.0.0.0'),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    REDIS_URL: optionalRedisUrlSchema,
    AUTH_SECRET: z.string().min(32, 'AUTH_SECRET must be at least 32 characters'),
    TOKEN_ENCRYPTION_KEY: z.string().min(32, 'TOKEN_ENCRYPTION_KEY must be at least 32 characters'),
    APP_BASE_URL: z.string().url().default('http://localhost:3000'),
    API_BASE_URL: z.string().url().default('http://localhost:4000'),
    EVENT_BODY_MAX_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024)
      .default(DEFAULT_EVENT_BODY_MAX_BYTES),
    EVENT_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .min(1)
      .max(365)
      .default(DEFAULT_EVENT_RETENTION_DAYS),
    RETENTION_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(7 * 24 * 60 * 60 * 1000)
      .optional(),
    RETENTION_BATCH_SIZE: z.coerce.number().int().min(10).max(10_000).optional(),
    INGEST_RATE_LIMIT_MAX: z.coerce
      .number()
      .int()
      .positive()
      .default(DEFAULT_INGEST_RATE_LIMIT_MAX),
    INGEST_RATE_LIMIT_WINDOW_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(DEFAULT_INGEST_RATE_LIMIT_WINDOW_MS),
    CAPTURE_SOURCE_IP: booleanStringSchema,
    REPLAY_POLICY_MODE: z.enum(REPLAY_POLICY_MODES).optional(),
    REPLAY_ALLOWLIST_HOSTS: allowlistHostsSchema,
    ALLOW_SIGNUP: booleanStringSchema,
    LOG_LEVEL: logLevelSchema,
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') {
      return;
    }

    if (env.AUTH_SECRET === EXAMPLE_AUTH_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AUTH_SECRET'],
        message: 'AUTH_SECRET must not use the example placeholder in production',
      });
    }

    if (env.TOKEN_ENCRYPTION_KEY === EXAMPLE_TOKEN_ENCRYPTION_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TOKEN_ENCRYPTION_KEY'],
        message: 'TOKEN_ENCRYPTION_KEY must not use the example placeholder in production',
      });
    }

    if (env.AUTH_SECRET === env.TOKEN_ENCRYPTION_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TOKEN_ENCRYPTION_KEY'],
        message: 'TOKEN_ENCRYPTION_KEY must differ from AUTH_SECRET in production',
      });
    }
  })
  .transform((env) => ({
    ...env,
    REPLAY_POLICY_MODE:
      env.REPLAY_POLICY_MODE ?? (env.NODE_ENV === 'production' ? 'strict' : 'local'),
  }));

export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const webEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  WEB_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  API_INTERNAL_URL: z.string().url().default('http://localhost:4000'),
  NEXT_PUBLIC_APP_NAME: z.string().min(1).default('HookLab'),
});

export type WebEnv = z.infer<typeof webEnvSchema>;

export const workerEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    REDIS_URL: requiredRedisUrlSchema,
    WORKER_CONCURRENCY: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_WORKER_CONCURRENCY)
      .default(DEFAULT_WORKER_CONCURRENCY),
    REPLAY_POLICY_MODE: z.enum(REPLAY_POLICY_MODES).optional(),
    REPLAY_ALLOWLIST_HOSTS: allowlistHostsSchema,
    LOG_LEVEL: logLevelSchema,
  })
  .transform((env) => ({
    ...env,
    REPLAY_POLICY_MODE:
      env.REPLAY_POLICY_MODE ?? (env.NODE_ENV === 'production' ? 'strict' : 'local'),
  }));

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

function parseEnvWithSchema<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  label: string,
  rawEnv: Record<string, string | undefined>,
): z.infer<TSchema> {
  const result = schema.safeParse(rawEnv);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid ${label} environment configuration:\n${formatted}`);
  }
  return result.data as z.infer<TSchema>;
}

export function parseApiEnv(rawEnv: Record<string, string | undefined> = process.env): ApiEnv {
  return parseEnvWithSchema(apiEnvSchema, 'API', rawEnv);
}

export function parseWebEnv(rawEnv: Record<string, string | undefined> = process.env): WebEnv {
  return parseEnvWithSchema(webEnvSchema, 'Web', rawEnv);
}

export function parseWorkerEnv(
  rawEnv: Record<string, string | undefined> = process.env,
): WorkerEnv {
  return parseEnvWithSchema(workerEnvSchema, 'Worker', rawEnv);
}
