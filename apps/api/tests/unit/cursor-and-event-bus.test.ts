import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { NOTIFY_CHANNEL } from '@hooklab/shared';
import { describe, expect, it } from 'vitest';
import { decodeEventCursor, encodeEventCursor, escapeLikePattern } from '../../src/lib/cursor.js';
import {
  EventBus,
  type EventBusNotification,
  type PgListenClient,
} from '../../src/services/event-bus.js';

class MockPgListenClient extends EventEmitter implements PgListenClient {
  public connectCalls = 0;
  public queries: string[] = [];
  public ended = false;

  async connect(): Promise<void> {
    this.connectCalls += 1;
  }

  async query(sqlText: string): Promise<unknown> {
    this.queries.push(sqlText);
    return {};
  }

  async end(): Promise<void> {
    this.ended = true;
  }
}

describe('cursor and ILIKE helpers', () => {
  it('encodes and decodes microsecond ISO timestamps and UUIDs', () => {
    const id = randomUUID();
    const preciseIso = '2026-12-31T10:15:30.123456Z';
    const encoded = encodeEventCursor(preciseIso, id);
    const decoded = decodeEventCursor(encoded);

    expect(decoded).toEqual({
      receivedAt: preciseIso,
      id,
    });
  });

  it('rejects malformed or oversized cursors', () => {
    expect(decodeEventCursor('')).toBeNull();
    expect(decodeEventCursor('not-valid-base64-json')).toBeNull();
    expect(
      decodeEventCursor(
        Buffer.from(JSON.stringify({ receivedAt: 'bad', id: 'nope' })).toString('base64url'),
      ),
    ).toBeNull();
    expect(decodeEventCursor('a'.repeat(600))).toBeNull();
  });

  it('escapes ILIKE special characters', () => {
    expect(escapeLikePattern('100%_done\\test')).toBe('100\\%\\_done\\\\test');
  });
});

describe('EventBus service', () => {
  it('lazily connects once, filters notifications by projectId, and ignores bad payloads', async () => {
    const clients: MockPgListenClient[] = [];
    const bus = new EventBus({
      connectionString: 'postgresql://unused',
      clientFactory: () => {
        const client = new MockPgListenClient();
        clients.push(client);
        return client;
      },
    });

    expect(clients).toHaveLength(0);

    const projectA = randomUUID();
    const projectB = randomUUID();
    const receivedA: EventBusNotification[] = [];
    const receivedB: EventBusNotification[] = [];

    const [unsubA, unsubB] = await Promise.all([
      bus.subscribe(projectA, (msg) => {
        receivedA.push(msg);
      }),
      bus.subscribe(projectB, (msg) => {
        receivedB.push(msg);
      }),
    ]);

    expect(clients).toHaveLength(1);
    expect(clients[0]?.connectCalls).toBe(1);
    expect(clients[0]?.queries).toEqual([`LISTEN ${NOTIFY_CHANNEL}`]);

    const eventId = randomUUID();
    const endpointId = randomUUID();

    clients[0]?.emit('notification', {
      channel: NOTIFY_CHANNEL,
      payload: JSON.stringify({
        type: 'event.created',
        eventId,
        projectId: projectA,
        endpointId,
      }),
    });

    // Wrong channel and malformed JSON should be ignored silently
    clients[0]?.emit('notification', { channel: 'other_channel', payload: '{}' });
    clients[0]?.emit('notification', { channel: NOTIFY_CHANNEL, payload: '{broken-json' });
    clients[0]?.emit('notification', { channel: NOTIFY_CHANNEL, payload: '{"type":"unknown"}' });

    expect(receivedA).toEqual([
      {
        type: 'event.created',
        eventId,
        projectId: projectA,
        endpointId,
      },
    ]);
    expect(receivedB).toEqual([]);

    unsubA();
    clients[0]?.emit('notification', {
      channel: NOTIFY_CHANNEL,
      payload: JSON.stringify({
        type: 'event.created',
        eventId: randomUUID(),
        projectId: projectA,
        endpointId,
      }),
    });
    expect(receivedA).toHaveLength(1);

    unsubB();
    expect(bus.subscriberCount).toBe(0);
    await bus.close();
    expect(clients[0]?.ended).toBe(true);
  });

  it('reconnects automatically when PgClient ends with active subscribers', async () => {
    const clients: MockPgListenClient[] = [];
    const bus = new EventBus({
      connectionString: 'postgresql://unused',
      reconnectBaseDelayMs: 10,
      reconnectMaxDelayMs: 20,
      clientFactory: () => {
        const client = new MockPgListenClient();
        clients.push(client);
        return client;
      },
    });

    const projectId = randomUUID();
    const received: EventBusNotification[] = [];
    await bus.subscribe(projectId, (msg) => {
      received.push(msg);
    });

    expect(clients).toHaveLength(1);
    clients[0]?.emit('end');

    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(clients.length).toBeGreaterThanOrEqual(2);

    const eventId = randomUUID();
    const endpointId = randomUUID();
    clients[clients.length - 1]?.emit('notification', {
      channel: NOTIFY_CHANNEL,
      payload: JSON.stringify({
        type: 'event.created',
        eventId,
        projectId,
        endpointId,
      }),
    });

    expect(received).toHaveLength(1);
    await bus.close();
  });
});
