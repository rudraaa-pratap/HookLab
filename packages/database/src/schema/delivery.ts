import { desc } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { events, type StoredHeaders } from './capture.js';
import { projects } from './core.js';

export type DeliveryAttemptStatus = 'pending' | 'succeeded' | 'failed';

export type ReplayErrorCategory =
  | 'ssrf_blocked'
  | 'timeout'
  | 'network_error'
  | 'http_error'
  | 'invalid_url';

export const deliveryAttempts = pgTable(
  'delivery_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    destinationUrlRedacted: text('destination_url_redacted').notNull(),
    requestMethod: text('request_method').notNull(),
    requestHeaders: jsonb('request_headers').$type<StoredHeaders>().notNull(),
    requestBodySize: integer('request_body_size').notNull(),
    status: text('status').$type<DeliveryAttemptStatus>().notNull(),
    httpStatus: integer('http_status'),
    responseHeaders: jsonb('response_headers').$type<StoredHeaders>(),
    responseBodyPreview: text('response_body_preview'),
    durationMs: integer('duration_ms'),
    errorCategory: text('error_category').$type<ReplayErrorCategory>(),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('delivery_attempts_event_created_idx').on(table.eventId, desc(table.createdAt)),
    index('delivery_attempts_project_created_idx').on(table.projectId, desc(table.createdAt)),
  ],
);

export type DeliveryAttempt = typeof deliveryAttempts.$inferSelect;
export type NewDeliveryAttempt = typeof deliveryAttempts.$inferInsert;
