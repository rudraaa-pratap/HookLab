import type {
  DeliveryAttemptStatus,
  DeliveryJobState,
  ReplayErrorCategory,
  RetryPolicy,
} from '@hooklab/shared';
import { desc } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { events, type StoredHeaders } from './capture.js';
import { projects } from './core.js';
import { bytea } from './custom-types.js';

export type { DeliveryAttemptStatus, DeliveryJobState, ReplayErrorCategory, RetryPolicy };

export const destinations = pgTable(
  'destinations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    url: text('url').notNull(),
    defaultHeaders: jsonb('default_headers').$type<StoredHeaders>().notNull().default({}),
    retryPolicy: jsonb('retry_policy').$type<RetryPolicy>().notNull(),
    isEnabled: boolean('is_enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('destinations_project_created_idx').on(table.projectId, desc(table.createdAt))],
);

export const deliveryJobs = pgTable(
  'delivery_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    destinationId: uuid('destination_id').references(() => destinations.id, {
      onDelete: 'set null',
    }),
    destinationUrl: text('destination_url').notNull(),
    destinationUrlRedacted: text('destination_url_redacted').notNull(),
    requestMethod: text('request_method').notNull(),
    requestHeaders: jsonb('request_headers').$type<StoredHeaders>().notNull(),
    requestBodyOverride: bytea('request_body_override'),
    hasBodyOverride: boolean('has_body_override').notNull().default(false),
    retryPolicy: jsonb('retry_policy').$type<RetryPolicy>().notNull(),
    state: text('state').$type<DeliveryJobState>().notNull().default('queued'),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    enqueuedAt: timestamp('enqueued_at', { withTimezone: true }),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    lastErrorCategory: text('last_error_category').$type<ReplayErrorCategory>(),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('delivery_jobs_project_state_created_idx').on(
      table.projectId,
      table.state,
      desc(table.createdAt),
    ),
    index('delivery_jobs_event_created_idx').on(table.eventId, desc(table.createdAt)),
    index('delivery_jobs_unenqueued_idx').on(table.state, table.enqueuedAt, table.createdAt),
    uniqueIndex('delivery_jobs_project_idempotency_uidx').on(table.projectId, table.idempotencyKey),
  ],
);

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
    jobId: uuid('job_id').references(() => deliveryJobs.id, { onDelete: 'set null' }),
    destinationId: uuid('destination_id').references(() => destinations.id, {
      onDelete: 'set null',
    }),
    attemptNumber: integer('attempt_number'),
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
    index('delivery_attempts_job_created_idx').on(table.jobId, desc(table.createdAt)),
    uniqueIndex('delivery_attempts_job_attempt_uidx').on(table.jobId, table.attemptNumber),
  ],
);

export type Destination = typeof destinations.$inferSelect;
export type NewDestination = typeof destinations.$inferInsert;
export type DeliveryJob = typeof deliveryJobs.$inferSelect;
export type NewDeliveryJob = typeof deliveryJobs.$inferInsert;
export type DeliveryAttempt = typeof deliveryAttempts.$inferSelect;
export type NewDeliveryAttempt = typeof deliveryAttempts.$inferInsert;
