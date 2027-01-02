import type { StoredHeaders } from '@hooklab/database';
import { getHeaderFirstValue } from '@hooklab/delivery';
import { EVENT_DETECT_JSON_MAX_BYTES } from '@hooklab/shared';

const HEADER_EVENT_KEYS = ['x-event-type', 'x-github-event', 'x-shopify-topic'] as const;
const MAX_DETECTED_EVENT_TYPE_LENGTH = 200;

function sanitizeEventType(candidate: unknown): string | null {
  if (typeof candidate !== 'string') {
    return null;
  }
  const trimmed = candidate.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.slice(0, MAX_DETECTED_EVENT_TYPE_LENGTH);
}

function shouldAttemptJsonParse(headers: StoredHeaders, rawBody: Buffer): boolean {
  if (rawBody.byteLength === 0 || rawBody.byteLength > EVENT_DETECT_JSON_MAX_BYTES) {
    return false;
  }

  const contentType = getHeaderFirstValue(headers, 'content-type')?.toLowerCase() ?? '';
  if (contentType.includes('json')) {
    return true;
  }

  // Allow JSON detection when content-type is omitted or generic if payload starts with `{`.
  for (let i = 0; i < Math.min(rawBody.byteLength, 64); i++) {
    const byte = rawBody[i];
    if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) {
      continue;
    }
    return byte === 0x7b; // '{'
  }

  return false;
}

/** Extract a best-effort event type from common webhook headers or small UTF-8 JSON payloads. */
export function detectEventType(
  headers: StoredHeaders,
  rawBody: Buffer,
  isBinary: boolean,
): string | null {
  for (const headerName of HEADER_EVENT_KEYS) {
    const headerEvent = sanitizeEventType(getHeaderFirstValue(headers, headerName));
    if (headerEvent) {
      return headerEvent;
    }
  }

  if (isBinary || !shouldAttemptJsonParse(headers, rawBody)) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(rawBody.toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }

    const record = parsed as Record<string, unknown>;
    return sanitizeEventType(record.type) ?? sanitizeEventType(record.event);
  } catch {
    return null;
  }
}
