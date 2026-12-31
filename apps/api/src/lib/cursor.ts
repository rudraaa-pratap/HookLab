import { z } from 'zod';

const ISO_TIMESTAMP_WITH_MICROSECONDS =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

const eventCursorPayloadSchema = z.object({
  receivedAt: z
    .string()
    .regex(ISO_TIMESTAMP_WITH_MICROSECONDS, 'Invalid cursor timestamp')
    .refine((value) => !Number.isNaN(Date.parse(value)), 'Invalid cursor timestamp'),
  id: z.string().uuid(),
});

export interface EventCursor {
  receivedAt: string;
  id: string;
}

/** Encode a `(receivedAt, id)` keyset position into an opaque base64url cursor. */
export function encodeEventCursor(receivedAt: string | Date, id: string): string {
  const timestamp = receivedAt instanceof Date ? receivedAt.toISOString() : receivedAt;
  return Buffer.from(
    JSON.stringify({
      receivedAt: timestamp,
      id,
    }),
    'utf8',
  ).toString('base64url');
}

/** Decode and validate a keyset pagination cursor; returns null when malformed. */
export function decodeEventCursor(cursor: string): EventCursor | null {
  if (!cursor || cursor.length > 512) {
    return null;
  }

  try {
    const rawJson = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(rawJson);
    const result = eventCursorPayloadSchema.safeParse(parsed);
    if (!result.success) {
      return null;
    }

    return {
      receivedAt: result.data.receivedAt,
      id: result.data.id,
    };
  } catch {
    return null;
  }
}

/** Escape `%`, `_`, and `\` so user search queries match literally inside PostgreSQL ILIKE. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}
