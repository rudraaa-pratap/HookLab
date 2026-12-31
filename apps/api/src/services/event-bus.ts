import { createPgClient, type Database, sql } from '@hooklab/database';
import { NOTIFY_CHANNEL } from '@hooklab/shared';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';

const notificationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('event.created'),
    eventId: z.string().uuid(),
    projectId: z.string().uuid(),
    endpointId: z.string().uuid(),
  }),
  z.object({
    type: z.literal('attempt.updated'),
    attemptId: z.string().uuid(),
    eventId: z.string().uuid(),
    projectId: z.string().uuid(),
  }),
]);

export type EventBusNotification = z.infer<typeof notificationSchema>;
export type EventBusListener = (notification: EventBusNotification) => void;

/**
 * Emit a post-commit notification on `hooklab_events` without exposing payload data.
 * Logs and swallows notification failures so primary request/replay flows still succeed.
 */
export async function emitEventBusNotification(
  db: Database,
  notification: EventBusNotification,
  logger?: FastifyBaseLogger,
): Promise<void> {
  const notifyPayload = JSON.stringify(notification);
  try {
    await db.execute(sql`SELECT pg_notify(${NOTIFY_CHANNEL}, ${notifyPayload})`);
  } catch (err) {
    logger?.warn(
      { err, type: notification.type, eventId: notification.eventId },
      'Failed to emit EventBus notification',
    );
  }
}

export interface PgListenClient {
  connect(): Promise<void>;
  query(sqlText: string): Promise<unknown>;
  end(): Promise<void>;
  on(event: 'notification', listener: (msg: { channel: string; payload?: string }) => void): this;
  on(event: 'error', listener: (err: Error) => void): this;
  on(event: 'end', listener: () => void): this;
}

export interface EventBusOptions {
  connectionString: string;
  logger?: FastifyBaseLogger;
  clientFactory?: (connectionString: string) => PgListenClient;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
}

/**
 * Multi-process event bus backed by PostgreSQL LISTEN/NOTIFY on `hooklab_events`.
 * Connects lazily on the first active subscriber and reconnects with exponential backoff.
 */
export class EventBus {
  private readonly connectionString: string;
  private readonly logger?: FastifyBaseLogger;
  private readonly clientFactory: (connectionString: string) => PgListenClient;
  private readonly reconnectBaseDelayMs: number;
  private readonly reconnectMaxDelayMs: number;

  private readonly subscribersByProject = new Map<string, Set<EventBusListener>>();
  private client: PgListenClient | null = null;
  private connectPromise: Promise<void> | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempt = 0;
  private isStarted = false;
  private isClosed = false;

  constructor(options: EventBusOptions) {
    this.connectionString = options.connectionString;
    this.logger = options.logger;
    this.clientFactory =
      options.clientFactory ?? ((connStr) => createPgClient(connStr) as unknown as PgListenClient);
    this.reconnectBaseDelayMs = options.reconnectBaseDelayMs ?? 500;
    this.reconnectMaxDelayMs = options.reconnectMaxDelayMs ?? 10_000;
  }

  /** Subscribe to notifications for a specific project; resolves once LISTEN is active. */
  async subscribe(projectId: string, listener: EventBusListener): Promise<() => void> {
    if (this.isClosed) {
      throw new Error('EventBus has been closed');
    }

    await this.ensureStarted();

    let listeners = this.subscribersByProject.get(projectId);
    if (!listeners) {
      listeners = new Set();
      this.subscribersByProject.set(projectId, listeners);
    }
    listeners.add(listener);

    let unsubscribed = false;
    return () => {
      if (unsubscribed) {
        return;
      }
      unsubscribed = true;
      const current = this.subscribersByProject.get(projectId);
      if (!current) {
        return;
      }
      current.delete(listener);
      if (current.size === 0) {
        this.subscribersByProject.delete(projectId);
      }
    };
  }

  get subscriberCount(): number {
    let total = 0;
    for (const listeners of this.subscribersByProject.values()) {
      total += listeners.size;
    }
    return total;
  }

  /** Parse and dispatch a raw PostgreSQL notification payload (exposed for unit tests). */
  handleRawNotification(channel: string, payload: string | undefined): void {
    if (channel !== NOTIFY_CHANNEL || !payload) {
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(payload);
    } catch {
      this.logger?.warn({ channel }, 'Ignoring malformed JSON payload on EventBus channel');
      return;
    }

    const result = notificationSchema.safeParse(parsedJson);
    if (!result.success) {
      this.logger?.warn({ channel }, 'Ignoring unrecognized notification payload on EventBus');
      return;
    }

    const notification = result.data;
    const listeners = this.subscribersByProject.get(notification.projectId);
    if (!listeners || listeners.size === 0) {
      return;
    }

    for (const listener of [...listeners]) {
      try {
        listener(notification);
      } catch (err) {
        this.logger?.error(
          { err, projectId: notification.projectId, type: notification.type },
          'EventBus listener threw an error',
        );
      }
    }
  }

  async ensureStarted(): Promise<void> {
    if (this.isClosed || this.isStarted) {
      return;
    }

    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = this.connectAndListen().finally(() => {
      this.connectPromise = null;
    });

    return this.connectPromise;
  }

  private async connectAndListen(): Promise<void> {
    if (this.isClosed) {
      return;
    }

    const client = this.clientFactory(this.connectionString);
    this.client = client;

    client.on('notification', (msg) => {
      this.handleRawNotification(msg.channel, msg.payload);
    });

    client.on('error', (err) => {
      this.logger?.warn({ err }, 'PostgreSQL EventBus listener connection error');
    });

    client.on('end', () => {
      if (this.client === client) {
        this.client = null;
        this.isStarted = false;
        this.scheduleReconnect();
      }
    });

    try {
      await client.connect();
      await client.query(`LISTEN ${NOTIFY_CHANNEL}`);
      this.isStarted = true;
      this.reconnectAttempt = 0;
    } catch (err) {
      this.client = null;
      this.isStarted = false;
      await client.end().catch(() => {});
      throw err;
    }
  }

  private scheduleReconnect(): void {
    if (this.isClosed || this.reconnectTimer || this.subscriberCount === 0) {
      return;
    }

    const delay = Math.min(
      this.reconnectBaseDelayMs * 2 ** this.reconnectAttempt,
      this.reconnectMaxDelayMs,
    );
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.isClosed || this.subscriberCount === 0) {
        return;
      }
      void this.ensureStarted().catch((err) => {
        this.logger?.warn({ err }, 'EventBus reconnect failed, scheduling retry');
        this.scheduleReconnect();
      });
    }, delay);
    this.reconnectTimer.unref();
  }

  async close(): Promise<void> {
    this.isClosed = true;
    this.isStarted = false;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.subscribersByProject.clear();

    const activeClient = this.client;
    this.client = null;
    if (activeClient) {
      await activeClient.query('UNLISTEN *').catch(() => {});
      await activeClient.end().catch(() => {});
    }
  }
}
