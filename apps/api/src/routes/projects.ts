import {
  and,
  asc,
  captureEndpoints,
  count,
  type Database,
  deliveryAttempts,
  desc,
  eq,
  events,
  gte,
  projects,
} from '@hooklab/database';
import type { ApiEnv } from '@hooklab/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, projectDtoSchema, toProjectDto } from '../lib/schemas.js';
import { createAuthMiddleware } from '../middleware/auth.js';

interface ProjectRouteOptions {
  db: Database;
  env: ApiEnv;
}

const projectParamsSchema = z.object({
  projectId: z.string().uuid(),
});

const createProjectBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
});

const updateProjectBodySchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    redactSensitiveHeaders: z.boolean().optional(),
    retentionDays: z.number().int().min(1).max(365).optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.redactSensitiveHeaders !== undefined ||
      value.retentionDays !== undefined,
    { message: 'At least one field must be provided' },
  );

const recentEventSummarySchema = z.object({
  id: z.string().uuid(),
  endpointId: z.string().uuid(),
  endpointName: z.string(),
  method: z.string(),
  path: z.string(),
  detectedEventType: z.string().nullable(),
  bodySize: z.number().int(),
  receivedAt: z.string(),
});

const overviewResponseSchema = z.object({
  ok: z.literal(true),
  project: projectDtoSchema,
  metrics: z.object({
    totalEvents: z.number().int(),
    eventsLast24h: z.number().int(),
    activeEndpoints: z.number().int(),
    revokedEndpoints: z.number().int(),
    totalAttempts: z.number().int(),
    succeededAttempts: z.number().int(),
    failedAttempts: z.number().int(),
  }),
  recentEvents: z.array(recentEventSummarySchema),
});

export const projectRoutes: FastifyPluginAsyncZod<ProjectRouteOptions> = async (app, opts) => {
  const { db, env } = opts;
  const { requireAuth, requireCsrfOrigin, findOwnedProject } = createAuthMiddleware(db, env);

  app.get(
    '/api/v1/projects',
    {
      preHandler: [requireAuth],
      schema: {
        tags: ['projects'],
        summary: 'List projects owned by the authenticated user',
        response: {
          200: z.object({
            ok: z.literal(true),
            projects: z.array(projectDtoSchema),
          }),
          401: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const rows = await db
        .select()
        .from(projects)
        .where(eq(projects.ownerId, request.authUser!.id))
        .orderBy(asc(projects.createdAt));

      return reply.code(200).send({
        ok: true as const,
        projects: rows.map(toProjectDto),
      });
    },
  );

  app.post(
    '/api/v1/projects',
    {
      preHandler: [requireAuth, requireCsrfOrigin],
      schema: {
        tags: ['projects'],
        summary: 'Create a new project',
        body: createProjectBodySchema,
        response: {
          201: z.object({
            ok: z.literal(true),
            project: projectDtoSchema,
          }),
          401: apiErrorSchema,
          403: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const [created] = await db
        .insert(projects)
        .values({
          ownerId: request.authUser!.id,
          name: request.body.name,
          retentionDays: env.EVENT_RETENTION_DAYS,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create project');
      }

      return reply.code(201).send({
        ok: true as const,
        project: toProjectDto(created),
      });
    },
  );

  app.patch(
    '/api/v1/projects/:projectId',
    {
      preHandler: [requireAuth, requireCsrfOrigin],
      schema: {
        tags: ['projects'],
        summary: 'Update project settings',
        params: projectParamsSchema,
        body: updateProjectBodySchema,
        response: {
          200: z.object({
            ok: z.literal(true),
            project: projectDtoSchema,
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

      const [updated] = await db
        .update(projects)
        .set({
          ...(request.body.name !== undefined ? { name: request.body.name } : {}),
          ...(request.body.redactSensitiveHeaders !== undefined
            ? { redactSensitiveHeaders: request.body.redactSensitiveHeaders }
            : {}),
          ...(request.body.retentionDays !== undefined
            ? { retentionDays: request.body.retentionDays }
            : {}),
        })
        .where(and(eq(projects.id, owned.id), eq(projects.ownerId, request.authUser!.id)))
        .returning();

      if (!updated) {
        return reply.code(404).send({
          ok: false as const,
          error: 'Project not found',
        });
      }

      return reply.code(200).send({
        ok: true as const,
        project: toProjectDto(updated),
      });
    },
  );

  app.get(
    '/api/v1/projects/:projectId/overview',
    {
      preHandler: [requireAuth],
      schema: {
        tags: ['projects'],
        summary: 'Compute project overview metrics and recent captured events',
        params: projectParamsSchema,
        response: {
          200: overviewResponseSchema,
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

      const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

      const [totalEventsRow, events24hRow, endpointRows, attemptRows, recentEventRows] =
        await Promise.all([
          db
            .select({ value: count() })
            .from(events)
            .where(eq(events.projectId, owned.id)),
          db
            .select({ value: count() })
            .from(events)
            .where(and(eq(events.projectId, owned.id), gte(events.receivedAt, since24h))),
          db
            .select({
              isActive: captureEndpoints.isActive,
              value: count(),
            })
            .from(captureEndpoints)
            .where(eq(captureEndpoints.projectId, owned.id))
            .groupBy(captureEndpoints.isActive),
          db
            .select({
              status: deliveryAttempts.status,
              value: count(),
            })
            .from(deliveryAttempts)
            .where(eq(deliveryAttempts.projectId, owned.id))
            .groupBy(deliveryAttempts.status),
          db
            .select({
              id: events.id,
              endpointId: events.endpointId,
              endpointName: captureEndpoints.name,
              method: events.method,
              path: events.path,
              detectedEventType: events.detectedEventType,
              bodySize: events.bodySize,
              receivedAt: events.receivedAt,
            })
            .from(events)
            .innerJoin(captureEndpoints, eq(events.endpointId, captureEndpoints.id))
            .where(eq(events.projectId, owned.id))
            .orderBy(desc(events.receivedAt), desc(events.id))
            .limit(10),
        ]);

      let activeEndpoints = 0;
      let revokedEndpoints = 0;
      for (const row of endpointRows) {
        if (row.isActive) {
          activeEndpoints = Number(row.value);
        } else {
          revokedEndpoints = Number(row.value);
        }
      }

      let succeededAttempts = 0;
      let failedAttempts = 0;
      let pendingAttempts = 0;
      for (const row of attemptRows) {
        if (row.status === 'succeeded') {
          succeededAttempts = Number(row.value);
        } else if (row.status === 'failed') {
          failedAttempts = Number(row.value);
        } else if (row.status === 'pending') {
          pendingAttempts = Number(row.value);
        }
      }
      const totalAttempts = succeededAttempts + failedAttempts + pendingAttempts;

      return reply.code(200).send({
        ok: true as const,
        project: toProjectDto(owned),
        metrics: {
          totalEvents: Number(totalEventsRow[0]?.value ?? 0),
          eventsLast24h: Number(events24hRow[0]?.value ?? 0),
          activeEndpoints,
          revokedEndpoints,
          totalAttempts,
          succeededAttempts,
          failedAttempts,
        },
        recentEvents: recentEventRows.map((row) => ({
          id: row.id,
          endpointId: row.endpointId,
          endpointName: row.endpointName,
          method: row.method,
          path: row.path,
          detectedEventType: row.detectedEventType,
          bodySize: row.bodySize,
          receivedAt: row.receivedAt.toISOString(),
        })),
      });
    },
  );
};
