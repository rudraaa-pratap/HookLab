import { desc } from 'drizzle-orm';
import {
  boolean,
  customType,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { projects } from './core.js';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export type StoredQuery = Record<string, string | string[]>;
export type StoredHeaders = Record<string, string | string[]>;

export const captureEndpoints = pgTable(
  'capture_endpoints',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    tokenPrefix: text('token_prefix').notNull(),
    tokenEncrypted: text('token_encrypted'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [index('capture_endpoints_project_id_idx').on(table.projectId)],
);

export const events = pgTable(
  'events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => captureEndpoints.id, { onDelete: 'cascade' }),
    method: text('method').notNull(),
    path: text('path').notNull(),
    query: jsonb('query').$type<StoredQuery>().notNull(),
    headers: jsonb('headers').$type<StoredHeaders>().notNull(),
    redactedHeaderKeys: text('redacted_header_keys').array().notNull().default([]),
    detectedEventType: text('detected_event_type'),
    contentType: text('content_type'),
    sourceIp: inet('source_ip'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    bodySize: integer('body_size').notNull(),
    bodySha256: text('body_sha256').notNull(),
    isBinary: boolean('is_binary').notNull().default(false),
  },
  (table) => [
    index('events_project_received_id_idx').on(
      table.projectId,
      desc(table.receivedAt),
      desc(table.id),
    ),
    index('events_endpoint_received_id_idx').on(
      table.endpointId,
      desc(table.receivedAt),
      desc(table.id),
    ),
  ],
);

export const eventBodies = pgTable(
  'event_bodies',
  {
    eventId: uuid('event_id')
      .primaryKey()
      .references(() => events.id, { onDelete: 'cascade' }),
    rawBody: bytea('raw_body').notNull(),
    bodyPreview: text('body_preview'),
  },
  (table) => [
    index('event_bodies_preview_trgm_idx').using('gin', table.bodyPreview.op('gin_trgm_ops')),
  ],
);

export type CaptureEndpoint = typeof captureEndpoints.$inferSelect;
export type NewCaptureEndpoint = typeof captureEndpoints.$inferInsert;
export type Event = typeof events.$inferSelect;
export type NewEvent = typeof events.$inferInsert;
export type EventBody = typeof eventBodies.$inferSelect;
export type NewEventBody = typeof eventBodies.$inferInsert;
