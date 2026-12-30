import {
  and,
  captureEndpoints,
  type Database,
  eq,
  eventBodies,
  events,
  sql,
  type StoredQuery,
} from '@hooklab/database';
import { ALLOWED_INGEST_METHODS, type ApiEnv, NOTIFY_CHANNEL } from '@hooklab/shared';
import rateLimit from '@fastify/rate-limit';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { inspectBody } from '../lib/body.js';
import { detectEventType } from '../lib/event-detector.js';
import { findRedactedHeaderKeys, getHeaderFirstValue, normalizeHeaders } from '../lib/headers.js';
import { hashToken } from '../lib/token.js';

interface IngestRouteOptions {
  db: Database;
  env: ApiEnv;
}

const ingestParamsSchema = z.object({
  endpointToken: z.string().min(1).max(256),
  '*': z.string().optional(),
});

const ingestAcceptedSchema = z.object({
  ok: z.literal(true),
  eventId: z.string().uuid(),
  receivedAt: z.string(),
});

const ingestErrorSchema = z.object({
  ok: z.literal(false),
  error: z.string(),
});

function normalizeQuery(rawQuery: unknown): StoredQuery {
  if (typeof rawQuery !== 'object' || rawQuery === null) {
    return {};
  }

  const normalized: StoredQuery = {};
  for (const [key, value] of Object.entries(rawQuery as Record<string, unknown>)) {
    if (typeof value === 'string') {
      normalized[key] = value;
    } else if (Array.isArray(value)) {
      normalized[key] = value.filter((item): item is string => typeof item === 'string');
    }
  }
  return normalized;
}

function resolveCapturedPath(wildcard: string | undefined): string {
  if (!wildcard) {
    return '/';
  }
  const trimmed = wildcard.replace(/^\/+/, '');
  return trimmed ? `/${trimmed}` : '/';
}

export const ingestRoutes: FastifyPluginAsyncZod<IngestRouteOptions> = async (app, opts) => {
  const { db, env } = opts;

  // Replace inherited JSON/text parsers within this encapsulated plugin so raw bytes are preserved verbatim.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    '*',
    { parseAs: 'buffer', bodyLimit: env.EVENT_BODY_MAX_BYTES },
    (_request, payload, done) => {
      done(null, payload);
    },
  );

  await app.register(rateLimit, {
    max: env.INGEST_RATE_LIMIT_MAX,
    timeWindow: env.INGEST_RATE_LIMIT_WINDOW_MS,
    keyGenerator: (request) => {
      const params = request.params as { endpointToken?: string } | undefined;
      const tokenKey = params?.endpointToken ? hashToken(params.endpointToken) : 'unknown';
      return `${tokenKey}:${request.ip}`;
    },
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      ok: false,
      error: `Rate limit exceeded. Retry in ${Math.ceil(context.ttl / 1000)}s.`,
    }),
  });

  const handleIngest = async (
    request: Parameters<Parameters<typeof app.route>[0]['handler']>[0],
    reply: Parameters<Parameters<typeof app.route>[0]['handler']>[1],
  ) => {
    const params = request.params as z.infer<typeof ingestParamsSchema>;
    const tokenHash = hashToken(params.endpointToken);

    const [endpoint] = await db
      .select({
        id: captureEndpoints.id,
        projectId: captureEndpoints.projectId,
      })
      .from(captureEndpoints)
      .where(and(eq(captureEndpoints.tokenHash, tokenHash), eq(captureEndpoints.isActive, true)))
      .limit(1);

    if (!endpoint) {
      return reply.code(404).send({
        ok: false as const,
        error: 'Endpoint not found',
      });
    }

    const rawBody = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const headers = normalizeHeaders(request.headers);
    const redactedHeaderKeys = findRedactedHeaderKeys(headers);
    const bodyInfo = inspectBody(rawBody);
    const detectedEventType = detectEventType(headers, rawBody, bodyInfo.isBinary);
    const contentType = getHeaderFirstValue(headers, 'content-type');
    const query = normalizeQuery(request.query);
    const path = resolveCapturedPath(params['*']);
    const sourceIp = env.CAPTURE_SOURCE_IP && request.ip ? request.ip : null;

    const createdEvent = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(events)
        .values({
          projectId: endpoint.projectId,
          endpointId: endpoint.id,
          method: request.method,
          path,
          query,
          headers,
          redactedHeaderKeys,
          detectedEventType,
          contentType,
          sourceIp,
          bodySize: bodyInfo.bodySize,
          bodySha256: bodyInfo.bodySha256,
          isBinary: bodyInfo.isBinary,
        })
        .returning({
          id: events.id,
          receivedAt: events.receivedAt,
        });

      if (!inserted) {
        throw new Error('Failed to insert captured event');
      }

      await tx.insert(eventBodies).values({
        eventId: inserted.id,
        rawBody,
        bodyPreview: bodyInfo.bodyPreview,
      });

      return inserted;
    });

    // Notify listeners only after the transaction commits so SSE consumers can query the committed row.
    const notifyPayload = JSON.stringify({
      type: 'event.created',
      eventId: createdEvent.id,
      projectId: endpoint.projectId,
      endpointId: endpoint.id,
    });

    try {
      await db.execute(sql`SELECT pg_notify(${NOTIFY_CHANNEL}, ${notifyPayload})`);
    } catch (err) {
      request.log.warn({ err, eventId: createdEvent.id }, 'Failed to emit event notification');
    }

    return reply.code(202).send({
      ok: true as const,
      eventId: createdEvent.id,
      receivedAt: createdEvent.receivedAt.toISOString(),
    });
  };

  for (const url of ['/ingest/:endpointToken', '/ingest/:endpointToken/*']) {
    app.route({
      method: [...ALLOWED_INGEST_METHODS],
      url,
      schema: {
        tags: ['ingest'],
        summary: 'Capture an incoming webhook request',
        params: ingestParamsSchema,
        response: {
          202: ingestAcceptedSchema,
          404: ingestErrorSchema,
          429: ingestErrorSchema,
        },
      },
      handler: handleIngest,
    });
  }
};
