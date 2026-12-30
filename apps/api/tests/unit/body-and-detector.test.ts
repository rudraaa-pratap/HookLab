import { BODY_PREVIEW_MAX_BYTES, EVENT_DETECT_JSON_MAX_BYTES } from '@hooklab/shared';
import { describe, expect, it } from 'vitest';
import { inspectBody } from '../../src/lib/body.js';
import { detectEventType } from '../../src/lib/event-detector.js';

describe('body inspection', () => {
  it('handles empty bodies cleanly', () => {
    const result = inspectBody(Buffer.alloc(0));
    expect(result.bodySize).toBe(0);
    expect(result.bodySha256).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(result.isBinary).toBe(false);
    expect(result.bodyPreview).toBeNull();
  });

  it('preserves UTF-8 text and truncates preview cleanly on multi-byte boundaries', () => {
    const prefix = Buffer.from('a'.repeat(BODY_PREVIEW_MAX_BYTES - 2), 'utf8');
    const emoji = Buffer.from('🚀', 'utf8'); // 4-byte UTF-8 sequence straddling 4096 boundary
    const buf = Buffer.concat([prefix, emoji, Buffer.from('tail', 'utf8')]);

    const result = inspectBody(buf);
    expect(result.isBinary).toBe(false);
    expect(result.bodySize).toBe(buf.byteLength);
    expect(result.bodyPreview).not.toBeNull();
    expect(Buffer.byteLength(result.bodyPreview!, 'utf8')).toBeLessThanOrEqual(
      BODY_PREVIEW_MAX_BYTES,
    );
    expect(result.bodyPreview).toBe('a'.repeat(BODY_PREVIEW_MAX_BYTES - 2));
  });

  it('flags NUL bytes and invalid UTF-8 sequences as binary with null preview', () => {
    const nulResult = inspectBody(Buffer.from('hello\x00world', 'utf8'));
    expect(nulResult.isBinary).toBe(true);
    expect(nulResult.bodyPreview).toBeNull();

    const invalidUtf8 = inspectBody(Buffer.from([0xff, 0xfe, 0x80]));
    expect(invalidUtf8.isBinary).toBe(true);
    expect(invalidUtf8.bodyPreview).toBeNull();
  });
});

describe('event type detector', () => {
  it('prefers explicit webhook provider headers', () => {
    const buf = Buffer.from(JSON.stringify({ type: 'ignored.json' }));
    expect(detectEventType({ 'x-event-type': 'payment.succeeded' }, buf, false)).toBe(
      'payment.succeeded',
    );
    expect(detectEventType({ 'x-github-event': 'push' }, buf, false)).toBe('push');
    expect(detectEventType({ 'x-shopify-topic': 'orders/create' }, buf, false)).toBe(
      'orders/create',
    );
  });

  it('extracts JSON type or event fields when valid UTF-8 JSON', () => {
    const stripeBody = Buffer.from('{"id":"evt_1","type":"invoice.paid"}');
    expect(
      detectEventType(
        { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=abc' },
        stripeBody,
        false,
      ),
    ).toBe('invoice.paid');

    const genericBody = Buffer.from('  {"event":"user.created"}');
    expect(detectEventType({}, genericBody, false)).toBe('user.created');
  });

  it('returns null safely on malformed JSON, binary payloads, or oversized bodies', () => {
    expect(
      detectEventType({ 'content-type': 'application/json' }, Buffer.from('{"broken":'), false),
    ).toBeNull();

    expect(
      detectEventType({ 'content-type': 'application/json' }, Buffer.from('{"type":"x"}'), true),
    ).toBeNull();

    const oversized = Buffer.from(
      `{"type":"x","pad":"${'a'.repeat(EVENT_DETECT_JSON_MAX_BYTES)}"}`,
    );
    expect(detectEventType({ 'content-type': 'application/json' }, oversized, false)).toBeNull();
  });
});
