import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import swagger from '@fastify/swagger';
import { createDatabase, type DatabaseClient } from '@hooklab/database';
import {
  type ApiEnv,
  DEFAULT_RETENTION_BATCH_SIZE,
  DEFAULT_RETENTION_INTERVAL_MS,
} from '@hooklab/shared';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { authRoutes } from './routes/auth.js';
import { endpointRoutes } from './routes/endpoints.js';
import { eventRoutes } from './routes/events.js';
import { healthRoutes } from './routes/health.js';
import { ingestRoutes } from './routes/ingest.js';
import { projectRoutes } from './routes/projects.js';
import { replayRoutes } from './routes/replay.js';
import { EventBus } from './services/event-bus.js';
import { RetentionScheduler } from './services/retention.js';

export interface BuildAppOptions {
  env: ApiEnv;
  dbClient?: DatabaseClient;
  eventBus?: EventBus;
  enableRetention?: boolean;
  retentionScheduler?: RetentionScheduler;
}

export const PINO_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["set-cookie"]',
  'req.headers["proxy-authorization"]',
  'req.headers["x-api-key"]',
  'req.headers["x-auth-token"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.rawToken',
  '*.sessionToken',
  '*.tokenHash',
  '*.tokenEncrypted',
  '*.captureUrl',
  '*.secret',
  '*.authSecret',
  '*.encryptionKey',
  '*.databaseUrl',
  '*.AUTH_SECRET',
  '*.TOKEN_ENCRYPTION_KEY',
  '*.DATABASE_URL',
] as const;

export function redactIngestTokenInUrl(url: string | undefined): string | undefined {
  if (!url) {
    return url;
  }
  return url.replace(/^(\/ingest\/)([^/?]+)/, '$1[REDACTED]');
}

export function buildLoggerOptions(env: ApiEnv): FastifyServerOptions['logger'] {
  if (env.NODE_ENV === 'test') {
    return false;
  }

  return {
    level: env.LOG_LEVEL,
    serializers: {
      req(request) {
        return {
          method: request.method,
          url: redactIngestTokenInUrl(request.url),
          remoteAddress: request.ip,
        };
      },
    },
    redact: {
      paths: [...PINO_REDACT_PATHS],
      censor: '[REDACTED]',
    },
  };
}

export async function buildApp({
  env,
  dbClient,
  eventBus,
  enableRetention,
  retentionScheduler,
}: BuildAppOptions): Promise<FastifyInstance> {
  const ownedDbClient = dbClient ?? createDatabase(env.DATABASE_URL);
  const ownsDb = !dbClient;

  const app = Fastify({
    logger: buildLoggerOptions(env),
    trustProxy: true,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.setErrorHandler((error, request, reply) => {
    if (hasZodFastifySchemaValidationErrors(error)) {
      const firstIssue = error.validation[0];
      return reply.code(400).send({
        ok: false,
        error: firstIssue?.message ?? 'Validation error',
      });
    }

    const fastifyError = error as FastifyError;
    const statusCode =
      typeof fastifyError.statusCode === 'number' && fastifyError.statusCode >= 400
        ? fastifyError.statusCode
        : 500;

    if (statusCode >= 500) {
      request.log.error({ err: error }, 'Unhandled internal server error');
      return reply.code(statusCode).send({
        ok: false,
        error: 'Internal server error',
      });
    }

    return reply.code(statusCode).send({
      ok: false,
      error: fastifyError.message || 'Request error',
    });
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    hsts: env.API_BASE_URL.startsWith('https://')
      ? { maxAge: 31_536_000, includeSubDomains: true }
      : false,
  });

  await app.register(cookie, {
    secret: env.AUTH_SECRET,
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'HookLab API',
        description: 'Open-source webhook debugging, inspection, replay, and delivery API',
        version: '0.1.0',
      },
    },
    transform: jsonSchemaTransform,
  });

  app.get('/api/v1/openapi.json', { schema: { hide: true } }, async () => {
    return app.swagger();
  });

  const ownedEventBus =
    eventBus ??
    new EventBus({
      connectionString: env.DATABASE_URL,
      logger: app.log,
    });
  const ownsEventBus = !eventBus;

  const shouldEnableRetention = enableRetention ?? env.NODE_ENV !== 'test';
  const hasConnectablePool = typeof ownedDbClient.pool?.connect === 'function';
  const ownedRetentionScheduler =
    retentionScheduler ??
    (shouldEnableRetention && hasConnectablePool
      ? new RetentionScheduler({
          pool: ownedDbClient.pool,
          logger: app.log,
          intervalMs: env.RETENTION_INTERVAL_MS ?? DEFAULT_RETENTION_INTERVAL_MS,
          batchSize: env.RETENTION_BATCH_SIZE ?? DEFAULT_RETENTION_BATCH_SIZE,
          defaultRetentionDays: env.EVENT_RETENTION_DAYS,
        })
      : null);
  const ownsRetentionScheduler = !retentionScheduler && ownedRetentionScheduler !== null;

  await app.register(healthRoutes, { db: ownedDbClient.db });
  await app.register(authRoutes, { db: ownedDbClient.db, env });
  await app.register(projectRoutes, { db: ownedDbClient.db, env });
  await app.register(endpointRoutes, { db: ownedDbClient.db, env });
  await app.register(eventRoutes, { db: ownedDbClient.db, env, eventBus: ownedEventBus });
  await app.register(replayRoutes, { db: ownedDbClient.db, env });
  await app.register(ingestRoutes, { db: ownedDbClient.db, env });

  if (ownedRetentionScheduler) {
    app.addHook('onReady', async () => {
      ownedRetentionScheduler.start();
    });
  }

  app.addHook('onClose', async () => {
    if (ownsRetentionScheduler && ownedRetentionScheduler) {
      await ownedRetentionScheduler.stop();
    }
    if (ownsEventBus) {
      await ownedEventBus.close();
    }
    if (ownsDb) {
      await ownedDbClient.close();
    }
  });

  return app;
}
