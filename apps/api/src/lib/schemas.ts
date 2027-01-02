import type { DeliveryAttempt, StoredHeaders, StoredQuery } from '@hooklab/database';
import { maskSensitiveHeaders } from '@hooklab/delivery';
import {
  ALLOWED_INGEST_METHODS,
  ALLOWED_REPLAY_METHODS,
  DELIVERY_ATTEMPT_STATUSES,
  MAX_REPLAY_TIMEOUT_MS,
  REPLAY_ERROR_CATEGORIES,
} from '@hooklab/shared';
import { z } from 'zod';

export const apiErrorSchema = z.object({
  ok: z.literal(false),
  error: z.string(),
});

export const apiOkSchema = z.object({
  ok: z.literal(true),
});

export const userDtoSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string().nullable(),
  createdAt: z.string(),
});

export const projectDtoSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  redactSensitiveHeaders: z.boolean(),
  retentionDays: z.number().int(),
  createdAt: z.string(),
});

export const endpointDtoSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  name: z.string(),
  tokenPrefix: z.string(),
  captureUrl: z.string().nullable(),
  isActive: z.boolean(),
  eventCount: z.number().int(),
  createdAt: z.string(),
  revokedAt: z.string().nullable(),
});

const headerOrQueryValueSchema = z.union([z.string(), z.array(z.string())]);

export const eventSummaryDtoSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  endpointId: z.string().uuid(),
  endpointName: z.string(),
  method: z.string(),
  path: z.string(),
  detectedEventType: z.string().nullable(),
  contentType: z.string().nullable(),
  bodySize: z.number().int(),
  isBinary: z.boolean(),
  receivedAt: z.string(),
});

export const eventDetailDtoSchema = eventSummaryDtoSchema.extend({
  query: z.record(headerOrQueryValueSchema),
  headers: z.record(headerOrQueryValueSchema),
  redactedHeaderKeys: z.array(z.string()),
  sensitiveHeadersIncluded: z.boolean(),
  canRevealSensitiveHeaders: z.boolean(),
  sourceIp: z.string().nullable(),
  bodySha256: z.string(),
  bodyEncoding: z.enum(['utf-8', 'base64']),
  body: z.string(),
});

export const deliveryAttemptDtoSchema = z.object({
  id: z.string().uuid(),
  eventId: z.string().uuid(),
  projectId: z.string().uuid(),
  destinationUrlRedacted: z.string(),
  requestMethod: z.string(),
  requestHeaders: z.record(headerOrQueryValueSchema),
  requestBodySize: z.number().int(),
  status: z.enum(DELIVERY_ATTEMPT_STATUSES),
  httpStatus: z.number().int().nullable(),
  responseHeaders: z.record(headerOrQueryValueSchema).nullable(),
  responseBodyPreview: z.string().nullable(),
  durationMs: z.number().int().nullable(),
  errorCategory: z.enum(REPLAY_ERROR_CATEGORIES).nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
});

const replayBodyPayloadSchema = z.union([
  z.string(),
  z.null(),
  z.record(z.unknown()),
  z.array(z.unknown()),
  z.number(),
  z.boolean(),
]);

export const replayEventBodySchema = z.object({
  destinationUrl: z.string().trim().min(1).max(2048),
  method: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.enum(ALLOWED_REPLAY_METHODS))
    .optional(),
  headers: z.record(headerOrQueryValueSchema).optional(),
  body: replayBodyPayloadSchema.optional(),
  bodyEncoding: z.enum(['utf-8', 'base64']).optional(),
  timeoutMs: z.coerce.number().int().min(100).max(MAX_REPLAY_TIMEOUT_MS).optional(),
});

export const duplicateEventBodySchema = z.object({
  method: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.enum(ALLOWED_INGEST_METHODS))
    .optional(),
  path: z.string().trim().min(1).max(2048).optional(),
  query: z.record(headerOrQueryValueSchema).optional(),
  headers: z.record(headerOrQueryValueSchema).optional(),
  body: replayBodyPayloadSchema.optional(),
  bodyEncoding: z.enum(['utf-8', 'base64']).optional(),
});

export type UserDto = z.infer<typeof userDtoSchema>;
export type ProjectDto = z.infer<typeof projectDtoSchema>;
export type EndpointDto = z.infer<typeof endpointDtoSchema>;
export type EventSummaryDto = z.infer<typeof eventSummaryDtoSchema>;
export type EventDetailDto = z.infer<typeof eventDetailDtoSchema>;
export type DeliveryAttemptDto = z.infer<typeof deliveryAttemptDtoSchema>;
export type ReplayEventBody = z.infer<typeof replayEventBodySchema>;
export type DuplicateEventBody = z.infer<typeof duplicateEventBodySchema>;
export type { StoredHeaders, StoredQuery };

export function toUserDto(row: {
  id: string;
  email: string;
  name: string | null;
  createdAt: Date;
}): UserDto {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toProjectDto(row: {
  id: string;
  name: string;
  redactSensitiveHeaders: boolean;
  retentionDays: number;
  createdAt: Date;
}): ProjectDto {
  return {
    id: row.id,
    name: row.name,
    redactSensitiveHeaders: row.redactSensitiveHeaders,
    retentionDays: row.retentionDays,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toEventDetailDto(
  row: {
    id: string;
    projectId: string;
    endpointId: string;
    endpointName: string;
    method: string;
    path: string;
    query: StoredQuery;
    headers: StoredHeaders;
    redactedHeaderKeys: string[];
    detectedEventType: string | null;
    contentType: string | null;
    sourceIp: string | null;
    receivedAt: Date;
    bodySize: number;
    bodySha256: string;
    isBinary: boolean;
  },
  rawBody: Buffer,
  options: {
    canRevealSensitiveHeaders: boolean;
    includeSensitive?: boolean;
  },
): EventDetailDto {
  const sensitiveHeadersIncluded =
    options.canRevealSensitiveHeaders && Boolean(options.includeSensitive);
  const headers = sensitiveHeadersIncluded
    ? row.headers
    : maskSensitiveHeaders(row.headers, row.redactedHeaderKeys);
  const bodyEncoding = row.isBinary ? ('base64' as const) : ('utf-8' as const);
  const body = row.isBinary ? rawBody.toString('base64') : rawBody.toString('utf8');

  return {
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
    canRevealSensitiveHeaders: options.canRevealSensitiveHeaders,
    sourceIp: row.sourceIp,
    bodySha256: row.bodySha256,
    bodyEncoding,
    body,
  };
}

export function toDeliveryAttemptDto(
  row: DeliveryAttempt,
  options: { redactSensitiveHeaders?: boolean } = {},
): DeliveryAttemptDto {
  const requestHeaders = options.redactSensitiveHeaders
    ? maskSensitiveHeaders(row.requestHeaders)
    : row.requestHeaders;

  return {
    id: row.id,
    eventId: row.eventId,
    projectId: row.projectId,
    destinationUrlRedacted: row.destinationUrlRedacted,
    requestMethod: row.requestMethod,
    requestHeaders,
    requestBodySize: row.requestBodySize,
    status: row.status,
    httpStatus: row.httpStatus,
    responseHeaders: row.responseHeaders,
    responseBodyPreview: row.responseBodyPreview,
    durationMs: row.durationMs,
    errorCategory: row.errorCategory,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}
