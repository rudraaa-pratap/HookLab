import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import swagger from '@fastify/swagger';
import { createDatabase, type DatabaseClient } from '@hooklab/database';
import type { ApiEnv } from '@hooklab/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import {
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

export interface BuildAppOptions {
  env: ApiEnv;
  dbClient?: DatabaseClient;
  eventBus?: EventBus;
}

function redactIngestTokenInUrl(url: string | undefined): string | undefined {
  if (!url) {
    return url;
  }
  return url.replace(/^(\/ingest\/)([^/?]+)/, '$1[REDACTED]');
}

export async function buildApp({ env, dbClient, eventBus }: BuildAppOptions): Promise<FastifyInstance> {
  const ownedDbClient = dbClient ?? createDatabase(env.DATABASE_URL);
  const ownsDb = !dbClient;

  const app = Fastify({
    logger:
      env.NODE_ENV === 'test'
        ? false
        : {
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
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'req.headers["set-cookie"]',
                'req.headers["x-api-key"]',
                '*.password',
                '*.passwordHash',
                '*.token',
                '*.tokenEncrypted',
              ],
              censor: '[REDACTED]',
            },
          },
    trustProxy: true,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(helmet, {
    contentSecurityPolicy: false,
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

  await app.register(healthRoutes, { db: ownedDbClient.db });
  await app.register(authRoutes, { db: ownedDbClient.db, env });
  await app.register(projectRoutes, { db: ownedDbClient.db, env });
  await app.register(endpointRoutes, { db: ownedDbClient.db, env });
  await app.register(eventRoutes, { db: ownedDbClient.db, env, eventBus: ownedEventBus });
  await app.register(replayRoutes, { db: ownedDbClient.db, env });
  await app.register(ingestRoutes, { db: ownedDbClient.db, env });

  app.addHook('onClose', async () => {
    if (ownsEventBus) {
      await ownedEventBus.close();
    }
    if (ownsDb) {
      await ownedDbClient.close();
    }
  });

  return app;
}
