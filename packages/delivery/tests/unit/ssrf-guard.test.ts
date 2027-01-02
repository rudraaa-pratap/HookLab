import { describe, expect, it, vi } from 'vitest';
import { filterResponseHeaders, sanitizeReplayRequestHeaders } from '../../src/replay-client.js';
import {
  isIpAddressAllowed,
  redactDestinationUrl,
  ReplayNetworkError,
  SsrfBlockedError,
  validateAndPinDestination,
} from '../../src/ssrf-guard.js';

describe('SSRF Guard & URL/Header Sanitization', () => {
  describe('redactDestinationUrl', () => {
    it('strips embedded credentials and redacts sensitive query parameters', () => {
      const redacted = redactDestinationUrl(
        'https://user:supersecret@api.example.com:8443/webhooks?env=staging&token=abc123&api_key=xyz&signature=deadbeef#frag',
      );
      expect(redacted).toBe(
        'https://api.example.com:8443/webhooks?env=staging&token=[REDACTED]&api_key=[REDACTED]&signature=[REDACTED]',
      );
    });

    it('sanitizes malformed or non-http URLs without leaking secrets', () => {
      expect(redactDestinationUrl('ftp://admin:pw@internal.host/secret?token=123')).toBe(
        'ftp://[REDACTED]',
      );
      expect(redactDestinationUrl('http://user:pw@not a valid host/path?secret=1')).toBe(
        'http://[REDACTED]@not a valid host/path?[REDACTED]',
      );
    });
  });

  describe('isIpAddressAllowed', () => {
    it('distinguishes loopback in local vs strict mode', () => {
      expect(isIpAddressAllowed('127.0.0.1', '127.0.0.1', 'local').allowed).toBe(true);
      expect(isIpAddressAllowed('::1', '::1', 'local').allowed).toBe(true);
      expect(isIpAddressAllowed('::ffff:127.0.0.1', '::ffff:127.0.0.1', 'local')).toEqual({
        allowed: true,
        normalizedIp: '127.0.0.1',
        family: 4,
      });

      expect(isIpAddressAllowed('127.0.0.1', '127.0.0.1', 'strict').allowed).toBe(false);
      expect(isIpAddressAllowed('::1', '::1', 'strict').allowed).toBe(false);
      expect(isIpAddressAllowed('::ffff:127.0.0.1', '::ffff:127.0.0.1', 'strict').allowed).toBe(
        false,
      );
    });

    it('always blocks cloud metadata, link-local, unspecified, and multicast in all modes', () => {
      const alwaysBlocked = [
        '169.254.169.254',
        '::ffff:169.254.169.254',
        '169.254.170.2',
        '169.254.1.1',
        'fd00:ec2::254',
        '100.100.100.200',
        'fe80::1',
        'fe80::1%eth0',
        '0.0.0.0',
        '::',
        '224.0.0.1',
        'ff02::1',
      ];

      for (const ip of alwaysBlocked) {
        expect(isIpAddressAllowed(ip, ip, 'local', [ip, '169.254.0.0/16']).allowed).toBe(false);
        expect(isIpAddressAllowed(ip, ip, 'strict', [ip, '169.254.0.0/16']).allowed).toBe(false);
      }
    });

    it('blocks RFC1918 private, CGNAT, and IPv6 ULA ranges by default', () => {
      const privateIps = ['10.0.0.1', '172.16.0.1', '192.168.1.1', '100.64.0.1', 'fc00::1'];
      for (const ip of privateIps) {
        expect(isIpAddressAllowed(ip, 'example.com', 'local').allowed).toBe(false);
        expect(isIpAddressAllowed(ip, 'example.com', 'strict').allowed).toBe(false);
      }

      // host.docker.internal is permitted in local mode only
      expect(isIpAddressAllowed('192.168.65.254', 'host.docker.internal', 'local').allowed).toBe(
        true,
      );
      expect(isIpAddressAllowed('192.168.65.254', 'host.docker.internal', 'strict').allowed).toBe(
        false,
      );
    });

    it('allows public unicast IPv4/IPv6 addresses and explicit REPLAY_ALLOWLIST_HOSTS', () => {
      expect(isIpAddressAllowed('93.184.216.34', 'example.com', 'strict').allowed).toBe(true);
      expect(isIpAddressAllowed('2606:4700:4700::1111', 'one.one.one.one', 'strict').allowed).toBe(
        true,
      );

      expect(
        isIpAddressAllowed('10.20.30.40', 'internal.hook.test', 'strict', ['internal.hook.test'])
          .allowed,
      ).toBe(true);
      expect(
        isIpAddressAllowed('10.20.30.40', '10.20.30.40', 'strict', ['10.20.0.0/16']).allowed,
      ).toBe(true);
      expect(isIpAddressAllowed('127.0.0.1', '127.0.0.1', 'strict', ['127.0.0.1']).allowed).toBe(
        true,
      );
    });
  });

  describe('validateAndPinDestination', () => {
    it('rejects invalid URLs, unsupported schemes, and embedded credentials as invalid_url', async () => {
      for (const badUrl of [
        '',
        'not-a-url',
        'file:///etc/passwd',
        'ftp://example.com/hook',
        'http://user:pass@example.com/hook',
      ]) {
        await expect(
          validateAndPinDestination(badUrl, { policyMode: 'local' }),
        ).rejects.toMatchObject({
          name: 'SsrfBlockedError',
          category: 'invalid_url',
        });
      }
    });

    it('blocks metadata.google.internal without performing DNS lookup', async () => {
      const lookup = vi.fn();
      await expect(
        validateAndPinDestination('http://metadata.google.internal/computeMetadata/v1/', {
          policyMode: 'local',
          lookup,
        }),
      ).rejects.toBeInstanceOf(SsrfBlockedError);
      expect(lookup).not.toHaveBeenCalled();
    });

    it('rejects DNS responses when any resolved IP violates policy', async () => {
      const lookup = vi.fn().mockResolvedValue([
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ]);

      await expect(
        validateAndPinDestination('https://dual-a.example.test/webhook', {
          policyMode: 'strict',
          lookup,
        }),
      ).rejects.toMatchObject({
        name: 'SsrfBlockedError',
        category: 'ssrf_blocked',
      });
    });

    it('throws ReplayNetworkError when DNS resolution fails', async () => {
      const lookup = vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
        );

      await expect(
        validateAndPinDestination('https://missing.example.invalid/webhook', {
          policyMode: 'strict',
          lookup,
        }),
      ).rejects.toBeInstanceOf(ReplayNetworkError);
    });
  });

  describe('header sanitization', () => {
    it('strips hop-by-hop and Connection-nominated headers and injects HookLab replay headers', () => {
      const sanitized = sanitizeReplayRequestHeaders(
        {
          Host: 'evil.example.com',
          'Content-Length': '999',
          Connection: 'keep-alive, x-custom-hop',
          'X-Custom-Hop': 'drop-me',
          'Transfer-Encoding': 'chunked',
          'Proxy-Authorization': 'Basic abc',
          'Content-Type': 'application/json',
          'X-Stripe-Signature': 't=1,v1=abc',
          'X-HookLab-Replay': 'false',
          'X-HookLab-Delivery-Id': 'spoofed-job',
          'X-HookLab-Attempt': '99',
        },
        'evt-123',
      );

      expect(sanitized).toEqual({
        'content-type': 'application/json',
        'x-stripe-signature': 't=1,v1=abc',
        'x-hooklab-replay': 'true',
        'x-hooklab-event-id': 'evt-123',
      });
    });

    it('injects delivery job and attempt headers when provided', () => {
      const sanitized = sanitizeReplayRequestHeaders(
        { 'Content-Type': 'application/json' },
        'evt-123',
        { deliveryJobId: 'job-456', attemptNumber: 2 },
      );

      expect(sanitized).toEqual({
        'content-type': 'application/json',
        'x-hooklab-replay': 'true',
        'x-hooklab-event-id': 'evt-123',
        'x-hooklab-delivery-id': 'job-456',
        'x-hooklab-attempt': '2',
      });
    });

    it('strips transport headers and masks sensitive headers in responses', () => {
      const filtered = filterResponseHeaders({
        'Content-Type': 'application/json',
        Connection: 'keep-alive',
        'Transfer-Encoding': 'chunked',
        'Set-Cookie': ['session=abc', 'csrf=xyz'],
        'X-Api-Key': 'secret-key',
        'X-Request-Id': 'req_42',
      });

      expect(filtered).toEqual({
        'content-type': 'application/json',
        'set-cookie': ['[REDACTED]', '[REDACTED]'],
        'x-api-key': '[REDACTED]',
        'x-request-id': 'req_42',
      });
    });
  });
});
