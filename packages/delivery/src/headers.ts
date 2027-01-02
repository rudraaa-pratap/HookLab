import type { IncomingHttpHeaders } from 'node:http';
import { REDACTED_HEADER_KEYS } from '@hooklab/shared';

export type DeliveryHeaders = Record<string, string | string[]>;

const REDACTED_KEY_SET: ReadonlySet<string> = new Set(REDACTED_HEADER_KEYS);

/** Normalize HTTP header names to lowercase while preserving string and multi-value array values. */
export function normalizeHeaders(rawHeaders: IncomingHttpHeaders): DeliveryHeaders {
  const normalized: DeliveryHeaders = {};

  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value === undefined) {
      continue;
    }
    const lowerKey = key.toLowerCase();
    normalized[lowerKey] = Array.isArray(value) ? [...value] : value;
  }

  return normalized;
}

/** Identify which normalized headers match the sensitive-header redaction policy. */
export function findRedactedHeaderKeys(normalizedHeaders: DeliveryHeaders): string[] {
  return Object.keys(normalizedHeaders).filter((key) => REDACTED_KEY_SET.has(key));
}

/** Return the first string value for a normalized lowercase header name. */
export function getHeaderFirstValue(headers: DeliveryHeaders, name: string): string | null {
  const value = headers[name.toLowerCase()];
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && value.length > 0) {
    return value[0] ?? null;
  }
  return null;
}

/** Mask sensitive header values in-place copy while preserving single vs multi-value shape. */
export function maskSensitiveHeaders(
  headers: DeliveryHeaders,
  redactedKeys: readonly string[] = [],
): DeliveryHeaders {
  const redactSet = new Set(REDACTED_KEY_SET);
  for (const key of redactedKeys) {
    redactSet.add(key.toLowerCase());
  }

  const masked: DeliveryHeaders = {};
  for (const [key, value] of Object.entries(headers)) {
    if (redactSet.has(key.toLowerCase())) {
      masked[key] = Array.isArray(value) ? value.map(() => '[REDACTED]') : '[REDACTED]';
    } else {
      masked[key] = Array.isArray(value) ? [...value] : value;
    }
  }
  return masked;
}
