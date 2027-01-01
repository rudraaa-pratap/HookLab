import { describe, expect, it, vi } from 'vitest';
import { parseRetentionCliArgs } from '../../src/scripts/run-retention.js';
import {
  RETENTION_ADVISORY_LOCK_KEY_1,
  RETENTION_ADVISORY_LOCK_KEY_2,
  type RetentionPool,
  type RetentionPoolClient,
  type RetentionQueryResult,
  RetentionScheduler,
  runRetentionCleanup,
} from '../../src/services/retention.js';

interface RecordedQuery {
  sql: string;
  values?: unknown[];
}

function createMockPool(
  handler: (sql: string, values?: unknown[]) => Promise<RetentionQueryResult>,
) {
  const queries: RecordedQuery[] = [];
  const releases: Array<boolean | undefined> = [];

  const client: RetentionPoolClient = {
    async query<TRow = Record<string, unknown>>(
      sqlText: string,
      values?: unknown[],
    ): Promise<RetentionQueryResult<TRow>> {
      queries.push({ sql: sqlText, values });
      return (await handler(sqlText, values)) as RetentionQueryResult<TRow>;
    },
    release(destroy?: boolean) {
      releases.push(destroy);
    },
  };

  const pool: RetentionPool = {
    async connect() {
      return client;
    },
  };

  return { pool, queries, releases };
}

describe('retention service unit tests', () => {
  it('skips cleanup and releases client cleanly when advisory lock is already held', async () => {
    const { pool, queries, releases } = createMockPool(async (sql) => {
      if (sql.includes('pg_try_advisory_lock')) {
        return { rows: [{ acquired: false }], rowCount: 1 };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });

    const summary = await runRetentionCleanup({ pool });

    expect(summary.acquiredLock).toBe(false);
    expect(summary.deletedEvents).toBe(0);
    expect(summary.deletedSessions).toBe(0);
    expect(queries).toHaveLength(1);
    expect(queries[0]?.values).toEqual([
      RETENTION_ADVISORY_LOCK_KEY_1,
      RETENTION_ADVISORY_LOCK_KEY_2,
    ]);
    expect(releases).toEqual([undefined]);
  });

  it('deletes expired project events and sessions in bounded batches then unlocks', async () => {
    const now = new Date('2027-01-10T12:00:00.000Z');
    let eventBatchCalls = 0;
    let sessionBatchCalls = 0;

    const { pool, queries, releases } = createMockPool(async (sql) => {
      if (sql.includes('pg_try_advisory_lock')) {
        return { rows: [{ acquired: true }], rowCount: 1 };
      }
      if (sql.includes('FROM projects')) {
        return {
          rows: [{ id: 'proj-1', retention_days: 3 }],
          rowCount: 1,
        };
      }
      if (sql.includes('DELETE FROM events')) {
        eventBatchCalls += 1;
        return { rows: [], rowCount: eventBatchCalls === 1 ? 2 : 1 };
      }
      if (sql.includes('DELETE FROM sessions')) {
        sessionBatchCalls += 1;
        return { rows: [], rowCount: sessionBatchCalls === 1 ? 2 : 0 };
      }
      if (sql.includes('pg_advisory_unlock')) {
        return { rows: [{ unlocked: true }], rowCount: 1 };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });

    const summary = await runRetentionCleanup({
      pool,
      batchSize: 2,
      now: () => now,
    });

    expect(summary).toMatchObject({
      acquiredLock: true,
      deletedEvents: 3,
      deletedSessions: 2,
      projectsScanned: 1,
      batchesExecuted: 4,
      aborted: false,
    });
    expect(releases).toEqual([undefined]);

    const firstEventDelete = queries.find((q) => q.sql.includes('DELETE FROM events'));
    expect(firstEventDelete?.values?.[0]).toBe('proj-1');
    expect((firstEventDelete?.values?.[1] as Date).toISOString()).toBe('2027-01-07T12:00:00.000Z');
    expect(firstEventDelete?.values?.[2]).toBe(2);
  });

  it('destroys pool client when cleanup throws or unlock fails', async () => {
    const { pool, releases } = createMockPool(async (sql) => {
      if (sql.includes('pg_try_advisory_lock')) {
        return { rows: [{ acquired: true }], rowCount: 1 };
      }
      if (sql.includes('FROM projects')) {
        throw new Error('Simulated query error');
      }
      if (sql.includes('pg_advisory_unlock')) {
        return { rows: [{ unlocked: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    await expect(runRetentionCleanup({ pool })).rejects.toThrow('Simulated query error');
    expect(releases).toEqual([true]);

    const unlockFailPool = createMockPool(async (sql) => {
      if (sql.includes('pg_try_advisory_lock')) {
        return { rows: [{ acquired: true }], rowCount: 1 };
      }
      if (sql.includes('FROM projects')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('DELETE FROM sessions')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('pg_advisory_unlock')) {
        throw new Error('Unlock failed');
      }
      return { rows: [], rowCount: 0 };
    });

    const summary = await runRetentionCleanup({ pool: unlockFailPool.pool });
    expect(summary.acquiredLock).toBe(true);
    expect(unlockFailPool.releases).toEqual([true]);
  });

  it('stops cleanly when aborted mid-run and still unlocks', async () => {
    const controller = new AbortController();
    let unlocked = false;

    const { pool, releases } = createMockPool(async (sql) => {
      if (sql.includes('pg_try_advisory_lock')) {
        return { rows: [{ acquired: true }], rowCount: 1 };
      }
      if (sql.includes('FROM projects')) {
        return { rows: [{ id: 'proj-1', retention_days: 7 }], rowCount: 1 };
      }
      if (sql.includes('DELETE FROM events')) {
        controller.abort();
        return { rows: [], rowCount: 2 };
      }
      if (sql.includes('pg_advisory_unlock')) {
        unlocked = true;
        return { rows: [{ unlocked: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const summary = await runRetentionCleanup({
      pool,
      batchSize: 2,
      signal: controller.signal,
    });

    expect(summary.aborted).toBe(true);
    expect(summary.deletedEvents).toBe(2);
    expect(summary.deletedSessions).toBe(0);
    expect(unlocked).toBe(true);
    expect(releases).toEqual([undefined]);
  });

  it('deduplicates concurrent RetentionScheduler runs and stops cleanly', async () => {
    let lockQueries = 0;
    let releaseWaiter: (() => void) | null = null;

    const { pool } = createMockPool(async (sql) => {
      if (sql.includes('pg_try_advisory_lock')) {
        lockQueries += 1;
        await new Promise<void>((resolve) => {
          releaseWaiter = resolve;
        });
        return { rows: [{ acquired: true }], rowCount: 1 };
      }
      if (sql.includes('FROM projects')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });

    const scheduler = new RetentionScheduler({
      pool,
      intervalMs: 60_000,
      runOnStart: false,
    });

    const run1 = scheduler.runOnce();
    const run2 = scheduler.runOnce();

    // Yield a microtask so connect() and query() enter the pending lock query
    await vi.waitFor(() => {
      expect(releaseWaiter).not.toBeNull();
    });
    releaseWaiter!();

    const [res1, res2] = await Promise.all([run1, run2]);
    expect(lockQueries).toBe(1);
    expect(res1).toEqual(res2);

    await scheduler.stop();
  });

  it('parses valid CLI --batch-size flags and rejects invalid ones', () => {
    expect(parseRetentionCliArgs(['--batch-size=250'])).toEqual({ batchSize: 250 });
    expect(parseRetentionCliArgs(['--batch-size', '500'])).toEqual({ batchSize: 500 });
    expect(() => parseRetentionCliArgs(['--batch-size=0'])).toThrow();
    expect(() => parseRetentionCliArgs(['--batch-size', 'abc'])).toThrow();
  });
});
