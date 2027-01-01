import {
  and,
  captureEndpoints,
  type Database,
  deliveryAttempts,
  desc,
  eq,
  eventBodies,
  events,
  projects,
  type StoredHeaders,
} from '@hooklab/database';
import {
  ALLOWED_REPLAY_METHODS,
  type ApiEnv,
  REPLAY_POLICY_MODES,
  type ReplayMethod,
} from '@hooklab/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { inspectBody } from '../lib/body.js';
import { detectEventType } from '../lib/event-detector.js';
import {
  findRedactedHeaderKeys,
  getHeaderFirstValue,
  maskSensitiveHeaders,
} from '../lib/headers.js';
import {
  apiErrorSchema,
  deliveryAttemptDtoSchema,
  duplicateEventBodySchema,
  eventDetailDtoSchema,
  replayEventBodySchema,
  toDeliveryAttemptDto,
  toEventDetailDto,
} from '../lib/schemas.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { emitEventBusNotification } from '../services/event-bus.js';
import { executeReplayRequest, sanitizeReplayRequestHeaders } from '../services/replay-client.js';
import { type DnsLookupAllFn, redactDestinationUrl } from '../services/ssrf-guard.js';

interface ReplayRouteOptions {
  db: Database;
  env: ApiEnv;
  lookup?: DnsLookupAllFn;
}

const eventParamsSchema = z.object({
  eventId: z.string().uuid(),
});

const ALLOWED_REPLAY_METHOD_SET: ReadonlySet<string> = new Set(ALLOWED_REPLAY_METHODS);
const STRICT_BASE64_REGEX = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function normalizeInputHeaders(rawHeaders: StoredHeaders): StoredHeaders {
  const normalized: StoredHeaders = {};
  for (const [key, value] of Object.entries(rawHeaders)) {
    const lowerKey = key.trim().toLowerCase();
    if (!lowerKey) {
      continue;
    }
    normalized[lowerKey] = Array.isArray(value) ? [...value] : value;
  }
  return normalized;
}

type ResolvedBodyResult =
  { ok: true; buffer: Buffer | null } | { ok: false; statusCode: 400 | 413; error: string };

function resolveBodyBuffer(
  body: unknown,
  bodyEncoding: 'utf-8' | 'base64' | undefined,
  fallbackRawBody: Buffer,
  maxBytes: number,
): ResolvedBodyResult {
  let resolved: Buffer | null;

  if (body === undefined) {
    resolved = fallbackRawBody;
  } else if (body === null) {
    resolved = null;
  } else if (typeof body === 'string') {
    if (bodyEncoding === 'base64') {
      const cleaned = body.replace(/\s+/g, '');
      if (!STRICT_BASE64_REGEX.test(cleaned)) {
        return {
          ok: false,
          statusCode: 400,
          error: 'Invalid base64 body payload',
        };
      }
      resolved = Buffer.from(cleaned, 'base64');
    } else {
      resolved = Buffer.from(body, 'utf8');
    }
  } else {
    resolved = Buffer.from(JSON.stringify(body), 'utf8');
  }

  if (resolved && resolved.byteLength > maxBytes) {
    return {
      ok: false,
      statusCode: 413,
      error: `Request body exceeds maximum size of ${maxBytes} bytes`,
    };
  }

  return { ok: true, buffer: resolved };
}

export const replayRoutes: FastifyPluginAsyncZod<ReplayRouteOptions> = async (app, opts) => {
  const { db, env, lookup } = opts;
  const { requireAuth, requireCsrfOrigin } = createAuthMiddleware(db, env);

  const findOwnedEvent = async (eventId: string, userId: string) => {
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
      .where(and(eq(events.id, eventId), eq(projects.ownerId, userId)))
      .limit(1);

    return row ?? null;
  };

  app.post(
    '/api/v1/events/:eventId/replay',
    {
      preHandler: [requireAuth, requireCsrfOrigin],
      schema: {
        tags: ['replay'],
        summary: 'Replay an owned event to a destination URL with SSRF protection',
        params: eventParamsSchema,
        body: replayEventBodySchema,
        response: {
          200: z.object({
            ok: z.literal(true),
            attempt: deliveryAttemptDtoSchema,
            responseTruncated: z.boolean(),
          }),
          400: apiErrorSchema,
          401: apiErrorSchema,
          403: apiErrorSchema,
          404: apiErrorSchema,
          413: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const ownedEvent = await findOwnedEvent(request.params.eventId, request.authUser!.id);
      if (!ownedEvent) {
        return reply.code(404).send({
          ok: false as const,
          error: 'Event not found',
        });
      }

      let originalRawBody: Buffer = Buffer.alloc(0);
      if (request.body.body === undefined) {
        const [bodyRow] = await db
          .select({ rawBody: eventBodies.rawBody })
          .from(eventBodies)
          .where(eq(eventBodies.eventId, ownedEvent.id))
          .limit(1);
        originalRawBody = bodyRow?.rawBody ?? Buffer.alloc(0);
      }

      const resolvedBody = resolveBodyBuffer(
        request.body.body,
        request.body.bodyEncoding,
        originalRawBody,
        env.EVENT_BODY_MAX_BYTES,
      );
      if (!resolvedBody.ok) {
        return reply.code(resolvedBody.statusCode).send({
          ok: false as const,
          error: resolvedBody.error,
        });
      }

      const effectiveMethod: ReplayMethod =
        request.body.method ??
        (ALLOWED_REPLAY_METHOD_SET.has(ownedEvent.method)
          ? (ownedEvent.method as ReplayMethod)
          : 'POST');
      const effectiveHeaders = request.body.headers ?? ownedEvent.headers;
      const sanitizedInitialHeaders = sanitizeReplayRequestHeaders(effectiveHeaders, ownedEvent.id);
      const persistedInitialHeaders = ownedEvent.projectRedactSensitiveHeaders
        ? maskSensitiveHeaders(sanitizedInitialHeaders)
        : sanitizedInitialHeaders;
      const initialBodySize =
        effectiveMethod === 'GET' || !resolvedBody.buffer ? 0 : resolvedBody.buffer.byteLength;
      const initialRedactedUrl = redactDestinationUrl(request.body.destinationUrl);

      const [pendingAttempt] = await db
        .insert(deliveryAttempts)
        .values({
          eventId: ownedEvent.id,
          projectId: ownedEvent.projectId,
          destinationUrlRedacted: initialRedactedUrl,
          requestMethod: effectiveMethod,
          requestHeaders: persistedInitialHeaders,
          requestBodySize: initialBodySize,
          status: 'pending',
        })
        .returning();

      if (!pendingAttempt) {
        throw new Error('Failed to create pending delivery attempt');
      }

      let replayResult;
      try {
        replayResult = await executeReplayRequest({
          eventId: ownedEvent.id,
          destinationUrl: request.body.destinationUrl,
          method: effectiveMethod,
          headers: effectiveHeaders,
          body: resolvedBody.buffer,
          timeoutMs: request.body.timeoutMs,
          policyMode: env.REPLAY_POLICY_MODE,
          allowlistHosts: env.REPLAY_ALLOWLIST_HOSTS,
          lookup,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unexpected replay execution failure';
        const [failedAttempt] = await db
          .update(deliveryAttempts)
          .set({
            status: 'failed',
            errorCategory: 'network_error',
            errorMessage: message.slice(0, 500),
            completedAt: new Date(),
          })
          .where(eq(deliveryAttempts.id, pendingAttempt.id))
          .returning();

        if (failedAttempt) {
          await emitEventBusNotification(
            db,
            {
              type: 'attempt.updated',
              attemptId: failedAttempt.id,
              eventId: ownedEvent.id,
              projectId: ownedEvent.projectId,
            },
            request.log,
          );
          return reply.code(200).send({
            ok: true as const,
            attempt: toDeliveryAttemptDto(failedAttempt, {
              redactSensitiveHeaders: ownedEvent.projectRedactSensitiveHeaders,
            }),
            responseTruncated: false,
          });
        }
        throw err;
      }

      const persistedRequestHeaders = ownedEvent.projectRedactSensitiveHeaders
        ? maskSensitiveHeaders(replayResult.requestHeaders)
        : replayResult.requestHeaders;

      const [updatedAttempt] = await db
        .update(deliveryAttempts)
        .set({
          destinationUrlRedacted: replayResult.destinationUrlRedacted,
          requestMethod: replayResult.requestMethod,
          requestHeaders: persistedRequestHeaders,
          requestBodySize: replayResult.requestBodySize,
          status: replayResult.status,
          httpStatus: replayResult.httpStatus,
          responseHeaders: replayResult.responseHeaders,
          responseBodyPreview: replayResult.responseBodyPreview,
          durationMs: replayResult.durationMs,
          errorCategory: replayResult.errorCategory,
          errorMessage: replayResult.errorMessage,
          completedAt: new Date(),
        })
        .where(eq(deliveryAttempts.id, pendingAttempt.id))
        .returning();

      if (!updatedAttempt) {
        throw new Error('Failed to update delivery attempt');
      }

      await emitEventBusNotification(
        db,
        {
          type: 'attempt.updated',
          attemptId: updatedAttempt.id,
          eventId: ownedEvent.id,
          projectId: ownedEvent.projectId,
        },
        request.log,
      );

      return reply.code(200).send({
        ok: true as const,
        attempt: toDeliveryAttemptDto(updatedAttempt, {
          redactSensitiveHeaders: ownedEvent.projectRedactSensitiveHeaders,
        }),
        responseTruncated: replayResult.responseTruncated,
      });
    },
  );

  app.get(
    '/api/v1/events/:eventId/attempts',
    {
      preHandler: [requireAuth],
      schema: {
        tags: ['replay'],
        summary: 'List delivery attempts for an owned event newest-first',
        params: eventParamsSchema,
        response: {
          200: z.object({
            ok: z.literal(true),
            attempts: z.array(deliveryAttemptDtoSchema),
            replayPolicyMode: z.enum(REPLAY_POLICY_MODES),
          }),
          401: apiErrorSchema,
          404: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const ownedEvent = await findOwnedEvent(request.params.eventId, request.authUser!.id);
      if (!ownedEvent) {
        return reply.code(404).send({
          ok: false as const,
          error: 'Event not found',
        });
      }

      const rows = await db
        .select()
        .from(deliveryAttempts)
        .where(eq(deliveryAttempts.eventId, ownedEvent.id))
        .orderBy(desc(deliveryAttempts.createdAt), desc(deliveryAttempts.id));

      return reply.code(200).send({
        ok: true as const,
        attempts: rows.map((row) =>
          toDeliveryAttemptDto(row, {
            redactSensitiveHeaders: ownedEvent.projectRedactSensitiveHeaders,
          }),
        ),
        replayPolicyMode: env.REPLAY_POLICY_MODE,
      });
    },
  );

  app.post(
    '/api/v1/events/:eventId/duplicate',
    {
      preHandler: [requireAuth, requireCsrfOrigin],
      schema: {
        tags: ['replay'],
        summary: 'Duplicate an owned event as a new synthetic captured event',
        params: eventParamsSchema,
        body: duplicateEventBodySchema.nullish(),
        response: {
          201: z.object({
            ok: z.literal(true),
            event: eventDetailDtoSchema,
          }),
          400: apiErrorSchema,
          401: apiErrorSchema,
          403: apiErrorSchema,
          404: apiErrorSchema,
          413: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const ownedEvent = await findOwnedEvent(request.params.eventId, request.authUser!.id);
      if (!ownedEvent) {
        return reply.code(404).send({
          ok: false as const,
          error: 'Event not found',
        });
      }

      const [originalBodyRow] = await db
        .select({
          rawBody: eventBodies.rawBody,
          bodyPreview: eventBodies.bodyPreview,
        })
        .from(eventBodies)
        .where(eq(eventBodies.eventId, ownedEvent.id))
        .limit(1);

      const originalRawBody = originalBodyRow?.rawBody ?? Buffer.alloc(0);
      const overrides = request.body;

      const resolvedBody = resolveBodyBuffer(
        overrides?.body,
        overrides?.bodyEncoding,
        originalRawBody,
        env.EVENT_BODY_MAX_BYTES,
      );
      if (!resolvedBody.ok) {
        return reply.code(resolvedBody.statusCode).send({
          ok: false as const,
          error: resolvedBody.error,
        });
      }

      const nextRawBody = resolvedBody.buffer ?? Buffer.alloc(0);
      const nextHeaders = overrides?.headers
        ? normalizeInputHeaders(overrides.headers)
        : ownedEvent.headers;
      const nextRedactedHeaderKeys = overrides?.headers
        ? findRedactedHeaderKeys(nextHeaders)
        : ownedEvent.redactedHeaderKeys;
      const bodyOverridden = overrides?.body !== undefined;
      const headersOverridden = overrides?.headers !== undefined;

      const nextBodyInfo = bodyOverridden
        ? inspectBody(nextRawBody)
        : {
            bodySize: ownedEvent.bodySize,
            bodySha256: ownedEvent.bodySha256,
            isBinary: ownedEvent.isBinary,
            bodyPreview: originalBodyRow?.bodyPreview ?? inspectBody(nextRawBody).bodyPreview,
          };

      const nextDetectedEventType =
        bodyOverridden || headersOverridden
          ? detectEventType(nextHeaders, nextRawBody, nextBodyInfo.isBinary)
          : ownedEvent.detectedEventType;

      const nextContentType = headersOverridden
        ? getHeaderFirstValue(nextHeaders, 'content-type')
        : ownedEvent.contentType;

      const nextMethod = overrides?.method ?? ownedEvent.method;
      const nextPath = overrides?.path
        ? overrides.path.startsWith('/')
          ? overrides.path
          : `/${overrides.path}`
        : ownedEvent.path;
      const nextQuery = overrides?.query ?? ownedEvent.query;

      const duplicatedEvent = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(events)
          .values({
            projectId: ownedEvent.projectId,
            endpointId: ownedEvent.endpointId,
            method: nextMethod,
            path: nextPath,
            query: nextQuery,
            headers: nextHeaders,
            redactedHeaderKeys: nextRedactedHeaderKeys,
            detectedEventType: nextDetectedEventType,
            contentType: nextContentType,
            sourceIp: null,
            bodySize: nextBodyInfo.bodySize,
            bodySha256: nextBodyInfo.bodySha256,
            isBinary: nextBodyInfo.isBinary,
          })
          .returning();

        if (!inserted) {
          throw new Error('Failed to duplicate captured event');
        }

        await tx.insert(eventBodies).values({
          eventId: inserted.id,
          rawBody: nextRawBody,
          bodyPreview: nextBodyInfo.bodyPreview,
        });

        return inserted;
      });

      await emitEventBusNotification(
        db,
        {
          type: 'event.created',
          eventId: duplicatedEvent.id,
          projectId: ownedEvent.projectId,
          endpointId: ownedEvent.endpointId,
        },
        request.log,
      );

      return reply.code(201).send({
        ok: true as const,
        event: toEventDetailDto(
          {
            ...duplicatedEvent,
            endpointName: ownedEvent.endpointName,
          },
          nextRawBody,
          {
            canRevealSensitiveHeaders: !ownedEvent.projectRedactSensitiveHeaders,
            includeSensitive: false,
          },
        ),
      });
    },
  );
};
