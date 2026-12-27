import { checkDatabaseHealth, type Database } from '@hooklab/database';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

interface HealthRouteOptions {
  db: Database;
}

const healthResponseSchema = z.object({
  ok: z.boolean(),
  service: z.literal('hooklab-api'),
  uptimeSeconds: z.number(),
  timestamp: z.string(),
});

const readyResponseSchema = z.object({
  ok: z.boolean(),
  service: z.literal('hooklab-api'),
  checks: z.object({
    database: z.enum(['ok', 'error']),
  }),
  timestamp: z.string(),
});

export const healthRoutes: FastifyPluginAsyncZod<HealthRouteOptions> = async (app, opts) => {
  app.get(
    '/health',
    {
      schema: {
        tags: ['system'],
        summary: 'Liveness probe',
        response: {
          200: healthResponseSchema,
        },
      },
    },
    async () => {
      return {
        ok: true,
        service: 'hooklab-api' as const,
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      };
    },
  );

  app.get(
    '/ready',
    {
      schema: {
        tags: ['system'],
        summary: 'Readiness probe including PostgreSQL connectivity',
        response: {
          200: readyResponseSchema,
          503: readyResponseSchema,
        },
      },
    },
    async (_request, reply) => {
      const dbOk = await checkDatabaseHealth(opts.db);
      const payload = {
        ok: dbOk,
        service: 'hooklab-api' as const,
        checks: {
          database: (dbOk ? 'ok' : 'error') as 'ok' | 'error',
        },
        timestamp: new Date().toISOString(),
      };

      if (!dbOk) {
        return reply.code(503).send(payload);
      }
      return reply.code(200).send(payload);
    },
  );
};
