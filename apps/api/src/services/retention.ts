import {
  DEFAULT_EVENT_RETENTION_DAYS,
  DEFAULT_RETENTION_BATCH_SIZE,
  DEFAULT_RETENTION_INTERVAL_MS,
} from '@hooklab/shared';
import type { FastifyBaseLogger } from 'fastify';

// Two signed 32-bit integers ("HLAB" / "RETN") used for session-scoped PostgreSQL advisory locks.
export const RETENTION_ADVISORY_LOCK_KEY_1 = 1_212_957_003;
export const RETENTION_ADVISORY_LOCK_KEY_2 = 1_380_275_278;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface RetentionQueryResult<TRow = Record<string, unknown>> {
  rows: TRow[];
  rowCount: number | null;
}

export interface RetentionPoolClient {
  query<TRow = Record<string, unknown>>(
    sqlText: string,
    values?: unknown[],
  ): Promise<RetentionQueryResult<TRow>>;
  release(destroy?: boolean): void;
}

export interface RetentionPool {
  connect(): Promise<RetentionPoolClient>;
}

export interface RunRetentionCleanupOptions {
  pool: RetentionPool;
  logger?: FastifyBaseLogger;
  batchSize?: number;
  defaultRetentionDays?: number;
  now?: () => Date;
  signal?: AbortSignal;
}

export interface RetentionCleanupSummary {
  acquiredLock: boolean;
  deletedEvents: number;
  deletedSessions: number;
  projectsScanned: number;
  batchesExecuted: number;
  durationMs: number;
  aborted: boolean;
}

function clampRetentionDays(rawDays: unknown, fallbackDays: number): number {
  const parsed = Number(rawDays);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallbackDays;
  }
  return Math.max(1, Math.min(365, Math.trunc(parsed)));
}

/**
 * Execute a single advisory-locked retention pass across all projects and expired sessions.
 * Uses a single dedicated pool client so PostgreSQL's session-scoped advisory lock stays bound
 * to the connection and is always released (or destroyed if unlock fails).
 */
export async function runRetentionCleanup(
  options: RunRetentionCleanupOptions,
): Promise<RetentionCleanupSummary> {
  const startedAt = Date.now();
  const batchSize = Math.max(1, Math.trunc(options.batchSize ?? DEFAULT_RETENTION_BATCH_SIZE));
  const defaultRetentionDays = clampRetentionDays(
    options.defaultRetentionDays ?? DEFAULT_EVENT_RETENTION_DAYS,
    DEFAULT_EVENT_RETENTION_DAYS,
  );
  const nowDate = (options.now ?? (() => new Date()))();

  const client = await options.pool.connect();
  let acquiredLock = false;
  let releaseWithDestroy = false;

  let deletedEvents = 0;
  let deletedSessions = 0;
  let projectsScanned = 0;
  let batchesExecuted = 0;
  let aborted = false;

  try {
    const lockResult = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock($1::int4, $2::int4) AS acquired',
      [RETENTION_ADVISORY_LOCK_KEY_1, RETENTION_ADVISORY_LOCK_KEY_2],
    );
    acquiredLock = Boolean(lockResult.rows[0]?.acquired);

    if (!acquiredLock) {
      options.logger?.debug('Retention cleanup skipped; advisory lock is held by another instance');
      return {
        acquiredLock: false,
        deletedEvents: 0,
        deletedSessions: 0,
        projectsScanned: 0,
        batchesExecuted: 0,
        durationMs: Date.now() - startedAt,
        aborted: false,
      };
    }

    const projectResult = await client.query<{ id: string; retention_days: number }>(
      'SELECT id, retention_days FROM projects ORDER BY id ASC',
    );

    for (const project of projectResult.rows) {
      if (options.signal?.aborted) {
        aborted = true;
        break;
      }

      projectsScanned += 1;
      const retentionDays = clampRetentionDays(project.retention_days, defaultRetentionDays);
      const cutoff = new Date(nowDate.getTime() - retentionDays * MS_PER_DAY);

      while (true) {
        if (options.signal?.aborted) {
          aborted = true;
          break;
        }

        const deleteEventsResult = await client.query(
          `WITH batch AS (
             SELECT id
             FROM events
             WHERE project_id = $1 AND received_at < $2
             ORDER BY received_at ASC, id ASC
             LIMIT $3
           )
           DELETE FROM events
           USING batch
           WHERE events.id = batch.id`,
          [project.id, cutoff, batchSize],
        );

        const batchDeleted = Number(deleteEventsResult.rowCount ?? 0);
        batchesExecuted += 1;
        deletedEvents += batchDeleted;

        if (batchDeleted < batchSize) {
          break;
        }
      }

      if (aborted) {
        break;
      }
    }

    while (!aborted) {
      if (options.signal?.aborted) {
        aborted = true;
        break;
      }

      const deleteSessionsResult = await client.query(
        `WITH batch AS (
           SELECT id
           FROM sessions
           WHERE expires_at <= $1
           ORDER BY expires_at ASC, id ASC
           LIMIT $2
         )
         DELETE FROM sessions
         USING batch
         WHERE sessions.id = batch.id`,
        [nowDate, batchSize],
      );

      const batchDeleted = Number(deleteSessionsResult.rowCount ?? 0);
      batchesExecuted += 1;
      deletedSessions += batchDeleted;

      if (batchDeleted < batchSize) {
        break;
      }
    }

    const summary: RetentionCleanupSummary = {
      acquiredLock: true,
      deletedEvents,
      deletedSessions,
      projectsScanned,
      batchesExecuted,
      durationMs: Date.now() - startedAt,
      aborted,
    };

    if (deletedEvents > 0 || deletedSessions > 0 || aborted) {
      options.logger?.info(summary, 'Retention cleanup pass completed');
    } else {
      options.logger?.debug(summary, 'Retention cleanup pass completed with nothing to prune');
    }

    return summary;
  } catch (err) {
    releaseWithDestroy = true;
    throw err;
  } finally {
    if (acquiredLock) {
      try {
        await client.query('SELECT pg_advisory_unlock($1::int4, $2::int4)', [
          RETENTION_ADVISORY_LOCK_KEY_1,
          RETENTION_ADVISORY_LOCK_KEY_2,
        ]);
      } catch (unlockErr) {
        releaseWithDestroy = true;
        options.logger?.warn({ err: unlockErr }, 'Failed to unlock retention advisory lock');
      }
    }

    client.release(releaseWithDestroy ? true : undefined);
  }
}

export interface RetentionSchedulerOptions {
  pool: RetentionPool;
  logger?: FastifyBaseLogger;
  intervalMs?: number;
  batchSize?: number;
  defaultRetentionDays?: number;
  runOnStart?: boolean;
  now?: () => Date;
}

/**
 * Periodic single-flight scheduler that invokes `runRetentionCleanup` on a timer
 * and shuts down cleanly via AbortController on Fastify `onClose`.
 */
export class RetentionScheduler {
  private readonly pool: RetentionPool;
  private readonly logger?: FastifyBaseLogger;
  private readonly intervalMs: number;
  private readonly batchSize: number;
  private readonly defaultRetentionDays: number;
  private readonly runOnStart: boolean;
  private readonly now?: () => Date;

  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<RetentionCleanupSummary> | null = null;
  private abortController: AbortController | null = null;
  private isStarted = false;
  private isStopped = false;

  constructor(options: RetentionSchedulerOptions) {
    this.pool = options.pool;
    this.logger = options.logger;
    this.intervalMs = Math.max(
      1_000,
      Math.trunc(options.intervalMs ?? DEFAULT_RETENTION_INTERVAL_MS),
    );
    this.batchSize = Math.max(1, Math.trunc(options.batchSize ?? DEFAULT_RETENTION_BATCH_SIZE));
    this.defaultRetentionDays = clampRetentionDays(
      options.defaultRetentionDays ?? DEFAULT_EVENT_RETENTION_DAYS,
      DEFAULT_EVENT_RETENTION_DAYS,
    );
    this.runOnStart = options.runOnStart ?? true;
    this.now = options.now;
  }

  start(): void {
    if (this.isStarted || this.isStopped) {
      return;
    }
    this.isStarted = true;

    this.timer = setInterval(() => {
      void this.runOnceSafe();
    }, this.intervalMs);
    this.timer.unref();

    if (this.runOnStart) {
      void this.runOnceSafe();
    }
  }

  async runOnce(): Promise<RetentionCleanupSummary> {
    if (this.inFlight) {
      return this.inFlight;
    }

    const controller = new AbortController();
    this.abortController = controller;

    const task = runRetentionCleanup({
      pool: this.pool,
      logger: this.logger,
      batchSize: this.batchSize,
      defaultRetentionDays: this.defaultRetentionDays,
      now: this.now,
      signal: controller.signal,
    }).finally(() => {
      if (this.abortController === controller) {
        this.abortController = null;
      }
      if (this.inFlight === task) {
        this.inFlight = null;
      }
    });

    this.inFlight = task;
    return task;
  }

  private async runOnceSafe(): Promise<RetentionCleanupSummary | null> {
    if (this.isStopped) {
      return null;
    }
    try {
      return await this.runOnce();
    } catch (err) {
      this.logger?.error({ err }, 'Scheduled retention cleanup pass failed');
      return null;
    }
  }

  async stop(): Promise<void> {
    this.isStopped = true;
    this.isStarted = false;

    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    if (this.abortController) {
      this.abortController.abort();
    }

    if (this.inFlight) {
      await this.inFlight.catch(() => null);
    }
  }
}
