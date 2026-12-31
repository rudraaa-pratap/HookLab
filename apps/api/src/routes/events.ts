import {
  and,
  asc,
  captureEndpoints,
  type Database,
  desc,
  eq,
  eventBodies,
  events,
  gte,
  ilike,
  lte,
  or,
  projects,
  sql,
} from '@hooklab/database';
import { ALLOWED_INGEST_METHODS, type ApiEnv } from '@hooklab/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { decodeEventCursor, encodeEventCursor, escapeLikePattern } from '../lib/cursor.js';
import { maskSensitiveHeaders } from '../lib/headers.js';
import {
  apiErrorSchema,
  apiOkSchema,
  eventDetailDtoSchema,
  eventSummaryDtoSchema,
} from '../lib/schemas.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import type { EventBus, EventBusNotification } from '../services/event-bus.js';

interface EventRouteOptions {
  db: Database;
  env: ApiEnv;
  eventBus: EventBus;
}

const SSE_KEEPALIVE_INTERVAL_MS = 25_000;

const projectParamsSchema = z.object({
  projectId: z.string().uuid(),
});

const eventParamsSchema = z.object({
  eventId: z.string().uuid(),
});

const uuidSchema = z.string().uuid();

const listEventsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().optional(),
  endpointId: z.string().uuid().optional(),
  method: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.enum(ALLOWED_INGEST_METHODS))
    .optional(),
  q: z
    .string()
    .trim()
    .max(200)
    .transform((value) => (value.length > 0 ? value : undefined))
    .optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  sort: z.enum(['newest', 'oldest']).default('newest'),
});

const getEventQuerySchema = z.object({
  includeSensitive: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((value) => value === 'true' || value === '1'),
});

export const eventRoutes: FastifyPluginAsyncZod<EventRouteOptions> = async (app, opts) => {
  const { db, env, eventBus } = opts;
  const { requireAuth, requireCsrfOrigin, findOwnedProject } = createAuthMiddleware(db, env);

  app.get(
    '/api/v1/projects/:projectId/events',
    {
      preHandler: [requireAuth],
      schema: {
        tags: ['events'],
        summary: 'List captured events for an owned project with keyset pagination and filters',
        params: projectParamsSchema,
        querystring: listEventsQuerySchema,
        response: {
          200: z.object({
            ok: z.literal(true),
            events: z.array(eventSummaryDtoSchema),
            nextCursor: z.string().nullable(),
            hasMore: z.boolean(),
          }),
          400: apiErrorSchema,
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

      const { limit, cursor, endpointId, method, q, from, to, sort } = request.query;

      let decodedCursor: ReturnType<typeof decodeEventCursor> = null;
      if (cursor !== undefined) {
        decodedCursor = decodeEventCursor(cursor);
        if (!decodedCursor) {
          return reply.code(400).send({
            ok: false as const,
            error: 'Invalid pagination cursor',
          });
        }
      }

      const conditions = [eq(events.projectId, owned.id)];

      if (endpointId) {
        conditions.push(eq(events.endpointId, endpointId));
      }
      if (method) {
        conditions.push(eq(events.method, method));
      }
      if (from) {
        conditions.push(gte(events.receivedAt, new Date(from)));
      }
      if (to) {
        conditions.push(lte(events.receivedAt, new Date(to)));
      }

      if (q) {
        const pattern = `%${escapeLikePattern(q)}%`;
        const searchFilters = [
          ilike(events.detectedEventType, pattern),
          ilike(eventBodies.bodyPreview, pattern),
        ];
        if (uuidSchema.safeParse(q).success) {
          searchFilters.push(eq(events.id, q));
        }
        const searchCondition = or(...searchFilters);
        if (searchCondition) {
          conditions.push(searchCondition);
        }
      }

      if (decodedCursor) {
        const cursorTs = sql`${decodedCursor.receivedAt}::timestamptz`;
        const cursorCondition =
          sort === 'newest'
            ? or(
                sql`${events.receivedAt} < ${cursorTs}`,
                and(sql`${events.receivedAt} = ${cursorTs}`, sql`${events.id} < ${decodedCursor.id}::uuid`),
              )
            : or(
                sql`${events.receivedAt} > ${cursorTs}`,
                and(sql`${events.receivedAt} = ${cursorTs}`, sql`${events.id} > ${decodedCursor.id}::uuid`),
              );
        if (cursorCondition) {
          conditions.push(cursorCondition);
        }
      }

      const baseQuery = db
        .select({
          id: events.id,
          projectId: events.projectId,
          endpointId: events.endpointId,
          endpointName: captureEndpoints.name,
          method: events.method,
          path: events.path,
          detectedEventType: events.detectedEventType,
          contentType: events.contentType,
          bodySize: events.bodySize,
          isBinary: events.isBinary,
          receivedAt: events.receivedAt,
          receivedAtPrecise: sql<string>`to_char(${events.receivedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        })
        .from(events)
        .innerJoin(captureEndpoints, eq(events.endpointId, captureEndpoints.id));

      const queryWithOptionalBody = q
        ? baseQuery.leftJoin(eventBodies, eq(events.id, eventBodies.eventId))
        : baseQuery;

      const orderClauses =
        sort === 'newest'
          ? [desc(events.receivedAt), desc(events.id)]
          : [asc(events.receivedAt), asc(events.id)];

      const rows = await queryWithOptionalBody
        .where(and(...conditions))
        .orderBy(...orderClauses)
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const lastRow = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && lastRow ? encodeEventCursor(lastRow.receivedAtPrecise, lastRow.id) : null;

      return reply.code(200).send({
        ok: true as const,
        events: pageRows.map((row) => ({
          id: row.id,
          projectId: row.projectId,
          endpointId: row.endpointId,
          endpointName: row.endpointName,
          method: row.method,
          path: row.path,
          detectedEventType: row.detectedEventType,
          contentType: row.contentType,
          bodySize: row.bodySize,
          isBinary: row.isBinary,
          receivedAt: row.receivedAt.toISOString(),
        })),
        nextCursor,
        hasMore,
      });
    },
  );

  app.get(
    '/api/v1/events/:eventId',
    {
      preHandler: [requireAuth],
      schema: {
        tags: ['events'],
        summary: 'Retrieve full event metadata, headers, and decoded body for an owned event',
        params: eventParamsSchema,
        querystring: getEventQuerySchema,
        response: {
          200: z.object({
            ok: z.literal(true),
            event: eventDetailDtoSchema,
          }),
          401: apiErrorSchema,
          404: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const [row] = await db
        .select({
          id: events.id,
          projectId: events.projectId,
          endpointId: events.endpointId,
          endpointName: captureEndpoints.name,
          method: events.method,
          path: events.path,
          query: events.query,
          headers: events.headers,
          redactedHeaderKeys: events.redactedHeaderKeys,
          detectedEventType: events.detectedEventType,
          contentType: events.contentType,
          sourceIp: events.sourceIp,
          receivedAt: events.receivedAt,
          bodySize: events.bodySize,
          bodySha256: events.bodySha256,
          isBinary: events.isBinary,
          projectRedactSensitiveHeaders: projects.redactSensitiveHeaders,
        })
        .from(events)
        .innerJoin(projects, eq(events.projectId, projects.id))
        .innerJoin(captureEndpoints, eq(events.endpointId, captureEndpoints.id))
        .where(and(eq(events.id, request.params.eventId), eq(projects.ownerId, request.authUser!.id)))
        .limit(1);

      if (!row) {
        return reply.code(404).send({
          ok: false as const,
          error: 'Event not found',
        });
      }

      const [bodyRow] = await db
        .select({ rawBody: eventBodies.rawBody })
        .from(eventBodies)
        .where(eq(eventBodies.eventId, row.id))
        .limit(1);

      const canRevealSensitiveHeaders = !row.projectRedactSensitiveHeaders;
      const sensitiveHeadersIncluded =
        canRevealSensitiveHeaders && request.query.includeSensitive;

      const headers = sensitiveHeadersIncluded
        ? row.headers
        : maskSensitiveHeaders(row.headers, row.redactedHeaderKeys);

      const rawBuffer = bodyRow?.rawBody ?? Buffer.alloc(0);
      const bodyEncoding = row.isBinary ? ('base64' as const) : ('utf-8' as const);
      const body = row.isBinary ? rawBuffer.toString('base64') : rawBuffer.toString('utf8');

      return reply.code(200).send({
        ok: true as const,
        event: {
          id: row.id,
          projectId: row.projectId,
          endpointId: row.endpointId,
          endpointName: row.endpointName,
          method: row.method,
          path: row.path,
          detectedEventType: row.detectedEventType,
          contentType: row.contentType,
          bodySize: row.bodySize,
          isBinary: row.isBinary,
          receivedAt: row.receivedAt.toISOString(),
          query: row.query,
          headers,
          redactedHeaderKeys: row.redactedHeaderKeys,
          sensitiveHeadersIncluded,
          canRevealSensitiveHeaders,
          sourceIp: row.sourceIp,
          bodySha256: row.bodySha256,
          bodyEncoding,
          body,
        },
      });
    },
  );

  app.delete(
    '/api/v1/events/:eventId',
    {
      preHandler: [requireAuth, requireCsrfOrigin],
      schema: {
        tags: ['events'],
        summary: 'Delete an owned event and its stored raw body',
        params: eventParamsSchema,
        response: {
          200: apiOkSchema,
          401: apiErrorSchema,
          403: apiErrorSchema,
          404: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const [ownedEvent] = await db
        .select({
          id: events.id,
          projectId: events.projectId,
        })
        .from(events)
        .innerJoin(projects, eq(events.projectId, projects.id))
        .where(and(eq(events.id, request.params.eventId), eq(projects.ownerId, request.authUser!.id)))
        .limit(1);

      if (!ownedEvent) {
        return reply.code(404).send({
          ok: false as const,
          error: 'Event not found',
        });
      }

      await db
        .delete(events)
        .where(and(eq(events.id, ownedEvent.id), eq(events.projectId, ownedEvent.projectId)));

      return reply.code(200).send({ ok: true as const });
    },
  );

  app.get(
    '/api/v1/projects/:projectId/events/stream',
    {
      preHandler: [requireAuth],
      schema: {
        tags: ['events'],
        summary: 'Subscribe to real-time event notifications for an owned project via SSE',
        params: projectParamsSchema,
        response: {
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

      let closed = false;
      const markClosed = () => {
        closed = true;
      };
      request.raw.once('close', markClosed);

      let unsubscribe: (() => void) | null = null;
      let keepaliveTimer: NodeJS.Timeout | null = null;

      const cleanup = () => {
        if (closed && !unsubscribe && !keepaliveTimer) {
          return;
        }
        closed = true;
        if (keepaliveTimer) {
          clearInterval(keepaliveTimer);
          keepaliveTimer = null;
        }
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
      };

      const sendNotification = (notification: EventBusNotification) => {
        if (closed || reply.raw.writableEnded || reply.raw.destroyed) {
          cleanup();
          return;
        }
        reply.raw.write(`event: ${notification.type}\ndata: ${JSON.stringify(notification)}\n\n`);
      };

      try {
        unsubscribe = await eventBus.subscribe(owned.id, sendNotification);
      } catch (err) {
        request.raw.off('close', markClosed);
        throw err;
      }

      request.raw.off('close', markClosed);
      if (closed || request.raw.destroyed) {
        cleanup();
        return;
      }

      reply.hijack();
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      reply.raw.write(': connected\n\n');

      keepaliveTimer = setInterval(() => {
        if (closed || reply.raw.writableEnded || reply.raw.destroyed) {
          cleanup();
          return;
        }
        reply.raw.write(': keepalive\n\n');
      }, SSE_KEEPALIVE_INTERVAL_MS);
      keepaliveTimer.unref();

      request.raw.once('close', cleanup);
      reply.raw.once('close', cleanup);
      reply.raw.once('error', cleanup);
    },
  );
};
