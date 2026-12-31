import type { StoredHeaders, StoredQuery } from '@hooklab/database';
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

export type UserDto = z.infer<typeof userDtoSchema>;
export type ProjectDto = z.infer<typeof projectDtoSchema>;
export type EndpointDto = z.infer<typeof endpointDtoSchema>;
export type EventSummaryDto = z.infer<typeof eventSummaryDtoSchema>;
export type EventDetailDto = z.infer<typeof eventDetailDtoSchema>;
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
