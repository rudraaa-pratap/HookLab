import {
  and,
  captureEndpoints,
  count,
  type Database,
  desc,
  eq,
  events,
  projects,
} from '@hooklab/database';
import type { ApiEnv } from '@hooklab/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, type EndpointDto, endpointDtoSchema } from '../lib/schemas.js';
import {
  decryptToken,
  encryptToken,
  generateEndpointToken,
  getTokenPrefix,
  hashToken,
} from '../lib/token.js';
import { createAuthMiddleware } from '../middleware/auth.js';

interface EndpointRouteOptions {
  db: Database;
  env: ApiEnv;
}

const projectParamsSchema = z.object({
  projectId: z.string().uuid(),
});

const endpointParamsSchema = z.object({
  endpointId: z.string().uuid(),
});

const createEndpointBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
});

function buildCaptureUrl(
  apiBaseUrl: string,
  tokenEncrypted: string | null,
  isActive: boolean,
  encryptionKey: string,
  logger: FastifyBaseLogger,
): string | null {
  if (!isActive || !tokenEncrypted) {
    return null;
  }

  try {
    const rawToken = decryptToken(tokenEncrypted, encryptionKey);
    const base = apiBaseUrl.replace(/\/+$/, '');
    return `${base}/ingest/${rawToken}`;
  } catch (err) {
    logger.warn({ err }, 'Failed to decrypt endpoint token for captureUrl');
    return null;
  }
}

function toEndpointDto(
  row: typeof captureEndpoints.$inferSelect,
  eventCount: number,
  env: ApiEnv,
  logger: FastifyBaseLogger,
): EndpointDto {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    captureUrl: buildCaptureUrl(
      env.API_BASE_URL,
      row.tokenEncrypted,
      row.isActive,
      env.TOKEN_ENCRYPTION_KEY,
      logger,
    ),
    isActive: row.isActive,
    eventCount,
    createdAt: row.createdAt.toISOString(),
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
  };
}

export const endpointRoutes: FastifyPluginAsyncZod<EndpointRouteOptions> = async (app, opts) => {
  const { db, env } = opts;
  const { requireAuth, requireCsrfOrigin, findOwnedProject } = createAuthMiddleware(db, env);

  const findOwnedEndpoint = async (endpointId: string, userId: string) => {
    const [row] = await db
      .select({ endpoint: captureEndpoints })
      .from(captureEndpoints)
      .innerJoin(projects, eq(captureEndpoints.projectId, projects.id))
      .where(and(eq(captureEndpoints.id, endpointId), eq(projects.ownerId, userId)))
      .limit(1);

    return row?.endpoint ?? null;
  };

  const getEndpointEventCount = async (endpointId: string): Promise<number> => {
    const [row] = await db
      .select({ value: count() })
      .from(events)
      .where(eq(events.endpointId, endpointId));
    return Number(row?.value ?? 0);
  };

  app.get(
    '/api/v1/projects/:projectId/endpoints',
    {
      preHandler: [requireAuth],
      schema: {
        tags: ['endpoints'],
        summary: 'List capture endpoints for an owned project',
        params: projectParamsSchema,
        response: {
          200: z.object({
            ok: z.literal(true),
            endpoints: z.array(endpointDtoSchema),
          }),
          401: apiErrorSchema,
          404: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const owned = await findOwnedProject(request.params.projectId, request.authUser!.id);
      if (!owned) {
        return reply.code(404).send({
          ok: false as const,
          error: 'Project not found',
        });
      }

      const [endpointRows, countRows] = await Promise.all([
        db
          .select()
          .from(captureEndpoints)
          .where(eq(captureEndpoints.projectId, owned.id))
          .orderBy(desc(captureEndpoints.createdAt), desc(captureEndpoints.id)),
        db
          .select({
            endpointId: events.endpointId,
            value: count(),
          })
          .from(events)
          .where(eq(events.projectId, owned.id))
          .groupBy(events.endpointId),
      ]);

      const countByEndpointId = new Map<string, number>();
      for (const row of countRows) {
        countByEndpointId.set(row.endpointId, Number(row.value));
      }

      return reply.code(200).send({
        ok: true as const,
        endpoints: endpointRows.map((row) =>
          toEndpointDto(row, countByEndpointId.get(row.id) ?? 0, env, request.log),
        ),
      });
    },
  );

  app.post(
    '/api/v1/projects/:projectId/endpoints',
    {
      preHandler: [requireAuth, requireCsrfOrigin],
      schema: {
        tags: ['endpoints'],
        summary: 'Create a new capture endpoint in an owned project',
        params: projectParamsSchema,
        body: createEndpointBodySchema,
        response: {
          201: z.object({
            ok: z.literal(true),
            endpoint: endpointDtoSchema,
          }),
          401: apiErrorSchema,
          403: apiErrorSchema,
          404: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const owned = await findOwnedProject(request.params.projectId, request.authUser!.id);
      if (!owned) {
        return reply.code(404).send({
          ok: false as const,
          error: 'Project not found',
        });
      }

      const rawToken = generateEndpointToken();
      const tokenHash = hashToken(rawToken);
      const tokenPrefix = getTokenPrefix(rawToken);
      const tokenEncrypted = encryptToken(rawToken, env.TOKEN_ENCRYPTION_KEY);

      const [created] = await db
        .insert(captureEndpoints)
        .values({
          projectId: owned.id,
          name: request.body.name,
          tokenHash,
          tokenPrefix,
          tokenEncrypted,
          isActive: true,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create capture endpoint');
      }

      return reply.code(201).send({
        ok: true as const,
        endpoint: toEndpointDto(created, 0, env, request.log),
      });
    },
  );

  app.post(
    '/api/v1/endpoints/:endpointId/rotate',
    {
      preHandler: [requireAuth, requireCsrfOrigin],
      schema: {
        tags: ['endpoints'],
        summary:
          'Rotate an active capture endpoint token, immediately invalidating the previous token',
        params: endpointParamsSchema,
        response: {
          200: z.object({
            ok: z.literal(true),
            endpoint: endpointDtoSchema,
          }),
          401: apiErrorSchema,
          403: apiErrorSchema,
          404: apiErrorSchema,
          409: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const existing = await findOwnedEndpoint(request.params.endpointId, request.authUser!.id);
      if (!existing) {
        return reply.code(404).send({
          ok: false as const,
          error: 'Endpoint not found',
        });
      }

      if (!existing.isActive) {
        return reply.code(409).send({
          ok: false as const,
          error: 'Cannot rotate a revoked endpoint',
        });
      }

      const rawToken = generateEndpointToken();
      const tokenHash = hashToken(rawToken);
      const tokenPrefix = getTokenPrefix(rawToken);
      const tokenEncrypted = encryptToken(rawToken, env.TOKEN_ENCRYPTION_KEY);

      const [updated] = await db
        .update(captureEndpoints)
        .set({
          tokenHash,
          tokenPrefix,
          tokenEncrypted,
        })
        .where(eq(captureEndpoints.id, existing.id))
        .returning();

      if (!updated) {
        return reply.code(404).send({
          ok: false as const,
          error: 'Endpoint not found',
        });
      }

      const eventCount = await getEndpointEventCount(updated.id);

      return reply.code(200).send({
        ok: true as const,
        endpoint: toEndpointDto(updated, eventCount, env, request.log),
      });
    },
  );

  app.post(
    '/api/v1/endpoints/:endpointId/revoke',
    {
      preHandler: [requireAuth, requireCsrfOrigin],
      schema: {
        tags: ['endpoints'],
        summary: 'Revoke a capture endpoint so it can no longer ingest events',
        params: endpointParamsSchema,
        response: {
          200: z.object({
            ok: z.literal(true),
            endpoint: endpointDtoSchema,
          }),
          401: apiErrorSchema,
          403: apiErrorSchema,
          404: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const existing = await findOwnedEndpoint(request.params.endpointId, request.authUser!.id);
      if (!existing) {
        return reply.code(404).send({
          ok: false as const,
          error: 'Endpoint not found',
        });
      }

      let target = existing;
      if (existing.isActive) {
        const [updated] = await db
          .update(captureEndpoints)
          .set({
            isActive: false,
            revokedAt: new Date(),
            tokenEncrypted: null,
          })
          .where(eq(captureEndpoints.id, existing.id))
          .returning();

        if (updated) {
          target = updated;
        }
      }

      const eventCount = await getEndpointEventCount(target.id);

      return reply.code(200).send({
        ok: true as const,
        endpoint: toEndpointDto(target, eventCount, env, request.log),
      });
    },
  );
};
