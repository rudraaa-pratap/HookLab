import { describe, expect, it } from 'vitest';
import {
  findRedactedHeaderKeys,
  getHeaderFirstValue,
  maskSensitiveHeaders,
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

  it('masks sensitive headers while preserving multi-value array shape and non-sensitive headers', () => {
    const masked = maskSensitiveHeaders(
      {
        authorization: 'Bearer secret',
        'set-cookie': ['a=1', 'b=2'],
        'x-custom-secret': 'custom_val',
        'x-event-type': 'invoice.paid',
      },
      ['x-custom-secret'],
    );

    expect(masked).toEqual({
      authorization: '[REDACTED]',
      'set-cookie': ['[REDACTED]', '[REDACTED]'],
      'x-custom-secret': '[REDACTED]',
      'x-event-type': 'invoice.paid',
    });
  });
});
