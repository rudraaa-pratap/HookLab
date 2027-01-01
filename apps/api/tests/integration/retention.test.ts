import { randomUUID } from 'node:crypto';
import {
  captureEndpoints,
  createDatabase,
  createPgClient,
  type DatabaseClient,
  deliveryAttempts,
  eq,
  eventBodies,
  events,
  inArray,
  projects,
  sessions,
  users,
} from '@hooklab/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  RETENTION_ADVISORY_LOCK_KEY_1,
  RETENTION_ADVISORY_LOCK_KEY_2,
  runRetentionCleanup,
} from '../../src/services/retention.js';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://hooklab:hooklab@localhost:5432/hooklab';

describe('Retention cleanup integration', () => {
  let dbClient: DatabaseClient;
  const createdUserIds: string[] = [];

  beforeAll(() => {
    dbClient = createDatabase(DATABASE_URL);
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await dbClient.db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await dbClient.close();
  });

  it('prunes expired events per project retentionDays (cascading bodies & attempts) and expired sessions in bounded batches', async () => {
    const now = new Date('2027-01-15T12:00:00.000Z');
    const [user] = await dbClient.db
      .insert(users)
      .values({
        email: `retention-${randomUUID()}@hooklab.local`,
        passwordHash: 'scrypt:test:hash',
        name: 'Retention Test User',
      })
      .returning();
    expect(user).toBeDefined();
    createdUserIds.push(user!.id);

    const [shortProject, longProject] = await dbClient.db
      .insert(projects)
      .values([
        { ownerId: user!.id, name: 'Short Retention', retentionDays: 2 },
        { ownerId: user!.id, name: 'Long Retention', retentionDays: 10 },
      ])
      .returning();
    expect(shortProject).toBeDefined();
    expect(longProject).toBeDefined();

    const [shortEp, longEp] = await dbClient.db
      .insert(captureEndpoints)
      .values([
        {
          projectId: shortProject!.id,
          name: 'ep-short',
          tokenHash: randomUUID().replaceAll('-', ''),
          tokenPrefix: 'hl_ep_short',
        },
        {
          projectId: longProject!.id,
          name: 'ep-long',
          tokenHash: randomUUID().replaceAll('-', ''),
          tokenPrefix: 'hl_ep_long',
        },
      ])
      .returning();
    expect(shortEp).toBeDefined();
    expect(longEp).toBeDefined();

    const fiveDaysAgo = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000);
    const oneDayAgo = new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000);

    // 5 expired events in shortProject (retention 2d), 1 fresh event in shortProject, 1 5-day-old event in longProject (retention 10d)
    const expiredShortEvents = await dbClient.db
      .insert(events)
      .values(
        Array.from({ length: 5 }, (_, idx) => ({
          projectId: shortProject!.id,
          endpointId: shortEp!.id,
          method: 'POST',
          path: `/expired-${idx}`,
          query: {},
          headers: {},
          redactedHeaderKeys: [],
          bodySize: 2,
          bodySha256: `sha-${idx}`,
          receivedAt: fiveDaysAgo,
        })),
      )
      .returning();

    const [freshShortEvent] = await dbClient.db
      .insert(events)
      .values({
        projectId: shortProject!.id,
        endpointId: shortEp!.id,
        method: 'POST',
        path: '/fresh',
        query: {},
        headers: {},
        redactedHeaderKeys: [],
        bodySize: 2,
        bodySha256: 'sha-fresh',
        receivedAt: oneDayAgo,
      })
      .returning();

    const [longProjectEvent] = await dbClient.db
      .insert(events)
      .values({
        projectId: longProject!.id,
        endpointId: longEp!.id,
        method: 'POST',
        path: '/kept-by-10d',
        query: {},
        headers: {},
        redactedHeaderKeys: [],
        bodySize: 2,
        bodySha256: 'sha-long',
        receivedAt: fiveDaysAgo,
      })
      .returning();

    const allTestEvents = [...expiredShortEvents, freshShortEvent!, longProjectEvent!];
    await dbClient.db.insert(eventBodies).values(
      allTestEvents.map((ev) => ({
        eventId: ev.id,
        rawBody: Buffer.from('{}'),
        bodyPreview: '{}',
      })),
    );

    await dbClient.db.insert(deliveryAttempts).values({
      eventId: expiredShortEvents[0]!.id,
      projectId: shortProject!.id,
      destinationUrlRedacted: 'https://example.com/hook',
      requestMethod: 'POST',
      requestHeaders: {},
      requestBodySize: 2,
      status: 'succeeded',
      httpStatus: 200,
    });

    const expiredSessionIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const [sess] = await dbClient.db
        .insert(sessions)
        .values({
          userId: user!.id,
          tokenHash: `expired-${randomUUID()}`,
          expiresAt: new Date(now.getTime() - 60_000),
        })
        .returning({ id: sessions.id });
      expiredSessionIds.push(sess!.id);
    }

    const [activeSession] = await dbClient.db
      .insert(sessions)
      .values({
        userId: user!.id,
        tokenHash: `active-${randomUUID()}`,
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      })
      .returning({ id: sessions.id });

    // Hold advisory lock from an external client first to verify contention handling.
    const lockHolder = createPgClient(DATABASE_URL);
    await lockHolder.connect();
    try {
      const lockRes = await lockHolder.query<{ acquired: boolean }>(
        'SELECT pg_try_advisory_lock($1::int4, $2::int4) AS acquired',
        [RETENTION_ADVISORY_LOCK_KEY_1, RETENTION_ADVISORY_LOCK_KEY_2],
      );
      expect(lockRes.rows[0]?.acquired).toBe(true);

      const skipped = await runRetentionCleanup({
        pool: dbClient.pool,
        batchSize: 2,
        now: () => now,
      });
      expect(skipped.acquiredLock).toBe(false);
      expect(skipped.deletedEvents).toBe(0);
      expect(skipped.deletedSessions).toBe(0);
    } finally {
      await lockHolder.end();
    }

    // Now advisory lock is released; run cleanup with batchSize=2 to exercise bounded batch loops.
    const summary = await runRetentionCleanup({
      pool: dbClient.pool,
      batchSize: 2,
      now: () => now,
    });

    expect(summary.acquiredLock).toBe(true);
    expect(summary.deletedEvents).toBeGreaterThanOrEqual(5);
    expect(summary.deletedSessions).toBeGreaterThanOrEqual(3);
    expect(summary.aborted).toBe(false);

    const remainingShortEvents = await dbClient.db
      .select({ id: events.id })
      .from(events)
      .where(eq(events.projectId, shortProject!.id));
    expect(remainingShortEvents.map((e) => e.id)).toEqual([freshShortEvent!.id]);

    const remainingLongEvents = await dbClient.db
      .select({ id: events.id })
      .from(events)
      .where(eq(events.projectId, longProject!.id));
    expect(remainingLongEvents.map((e) => e.id)).toEqual([longProjectEvent!.id]);

    // Verify cascade to event_bodies & delivery_attempts
    const cascadedBodies = await dbClient.db
      .select({ eventId: eventBodies.eventId })
      .from(eventBodies)
      .where(
        inArray(
          eventBodies.eventId,
          expiredShortEvents.map((e) => e.id),
        ),
      );
    expect(cascadedBodies).toHaveLength(0);

    const cascadedAttempts = await dbClient.db
      .select({ id: deliveryAttempts.id })
      .from(deliveryAttempts)
      .where(eq(deliveryAttempts.eventId, expiredShortEvents[0]!.id));
    expect(cascadedAttempts).toHaveLength(0);

    // Verify expired sessions pruned and active session retained
    const remainingUserSessions = await dbClient.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, user!.id));
    expect(remainingUserSessions.map((s) => s.id)).toEqual([activeSession!.id]);
  });
});
