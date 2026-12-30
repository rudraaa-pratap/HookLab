import { describe, expect, it } from 'vitest';
import {
  findRedactedHeaderKeys,
  getHeaderFirstValue,
  normalizeHeaders,
} from '../../src/lib/headers.js';

describe('header normalization and redaction detection', () => {
  it('lowercases header keys and preserves multi-value arrays', () => {
    const normalized = normalizeHeaders({
      'Content-Type': 'application/json',
      'X-Custom-Multi': ['one', 'two'],
      'X-Empty': undefined,
    });

    expect(normalized).toEqual({
      'content-type': 'application/json',
      'x-custom-multi': ['one', 'two'],
    });
    expect(getHeaderFirstValue(normalized, 'X-Custom-Multi')).toBe('one');
    expect(getHeaderFirstValue(normalized, 'missing')).toBeNull();
  });

  it('detects sensitive headers for redaction without mutating stored values', () => {
    const normalized = normalizeHeaders({
      Authorization: 'Bearer secret_token',
      Cookie: 'session=abc',
      'X-Api-Key': 'key_123',
      'X-Webhook-Id': 'evt_1',
    });

    const redacted = findRedactedHeaderKeys(normalized);
    expect(redacted).toEqual(['authorization', 'cookie', 'x-api-key']);
    expect(normalized.authorization).toBe('Bearer secret_token');
  });
});
