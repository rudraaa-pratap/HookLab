import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { executeReplayRequest } from '../../src/services/replay-client.js';

interface RecordedRequest {
  method: string | undefined;
  url: string | undefined;
  headers: http.IncomingHttpHeaders;
  body: string;
}

describe('Outbound Replay Client (ephemeral HTTP receiver)', () => {
  let server: http.Server;
  let baseUrl: string;
  let port: number;
  let recordedRequests: RecordedRequest[] = [];
  let secretHits = 0;

  beforeAll(async () => {
    server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const body = Buffer.concat(chunks).toString('utf8');

      recordedRequests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });

      const reqPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;

      if (reqPath === '/ok') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Set-Cookie', 'session=sensitive_value');
        res.setHeader('X-Receiver-Ack', 'accepted');
        res.end(JSON.stringify({ received: true, echo: body }));
        return;
      }

      if (reqPath === '/error-500') {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'text/plain');
        res.end('upstream internal failure');
        return;
      }

      if (reqPath === '/slow') {
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (!res.destroyed) {
          res.statusCode = 200;
          res.end('too late');
        }
        return;
      }

      if (reqPath === '/oversized') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain');
        const chunk = Buffer.alloc(16 * 1024, 'A');
        for (let i = 0; i < 8; i += 1) {
          res.write(chunk);
        }
        res.end();
        return;
      }

      if (reqPath === '/redirect') {
        res.statusCode = 302;
        res.setHeader('Location', `${baseUrl}/secret`);
        res.end('redirecting');
        return;
      }

      if (reqPath === '/secret') {
        secretHits += 1;
        res.statusCode = 200;
        res.end('should never be reached');
        return;
      }

      res.statusCode = 404;
      res.end('not found');
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address() as AddressInfo;
    port = address.port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('sends a replay request, strips hop-by-hop headers, injects HookLab headers, and records 200 OK', async () => {
    recordedRequests = [];
    const result = await executeReplayRequest({
      eventId: '11111111-1111-4111-8111-111111111111',
      destinationUrl: `${baseUrl}/ok?env=dev&token=supersecret`,
      method: 'POST',
      headers: {
        Host: 'original-webhook.example.com',
        Connection: 'keep-alive',
        'Content-Length': '9999',
        'Content-Type': 'application/json',
        'X-Custom-Header': 'hooklab-test',
      },
      body: '{"event":"invoice.paid"}',
      policyMode: 'local',
    });

    expect(result.status).toBe('succeeded');
    expect(result.httpStatus).toBe(200);
    expect(result.errorCategory).toBeNull();
    expect(result.errorMessage).toBeNull();
    expect(result.destinationUrlRedacted).toBe(`${baseUrl}/ok?env=dev&token=[REDACTED]`);
    expect(result.requestBodySize).toBe(Buffer.byteLength('{"event":"invoice.paid"}'));
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.responseTruncated).toBe(false);
    expect(result.responseHeaders?.['x-receiver-ack']).toBe('accepted');
    expect(result.responseHeaders?.['set-cookie']).toBe('[REDACTED]');
    expect(JSON.parse(result.responseBodyPreview ?? '{}')).toEqual({
      received: true,
      echo: '{"event":"invoice.paid"}',
    });

    expect(recordedRequests).toHaveLength(1);
    const req = recordedRequests[0]!;
    expect(req.method).toBe('POST');
    expect(req.headers.host).toBe(`127.0.0.1:${port}`);
    expect(req.headers['x-hooklab-replay']).toBe('true');
    expect(req.headers['x-hooklab-event-id']).toBe('11111111-1111-4111-8111-111111111111');
    expect(req.headers['x-custom-header']).toBe('hooklab-test');
    expect(req.body).toBe('{"event":"invoice.paid"}');
  });

  it('records 500 responses as failed with http_error category', async () => {
    const result = await executeReplayRequest({
      eventId: '22222222-2222-4222-8222-222222222222',
      destinationUrl: `${baseUrl}/error-500`,
      method: 'POST',
      body: 'payload',
      policyMode: 'local',
    });

    expect(result.status).toBe('failed');
    expect(result.httpStatus).toBe(500);
    expect(result.errorCategory).toBe('http_error');
    expect(result.responseBodyPreview).toBe('upstream internal failure');
  });

  it('aborts slow responses and records timeout error category', async () => {
    const result = await executeReplayRequest({
      eventId: '33333333-3333-4333-8333-333333333333',
      destinationUrl: `${baseUrl}/slow`,
      method: 'GET',
      timeoutMs: 120,
      policyMode: 'local',
    });

    expect(result.status).toBe('failed');
    expect(result.httpStatus).toBeNull();
    expect(result.errorCategory).toBe('timeout');
  });

  it('caps oversized responses at 64 KB without OOM and marks truncated', async () => {
    const result = await executeReplayRequest({
      eventId: '44444444-4444-4444-8444-444444444444',
      destinationUrl: `${baseUrl}/oversized`,
      method: 'GET',
      policyMode: 'local',
    });

    expect(result.status).toBe('succeeded');
    expect(result.httpStatus).toBe(200);
    expect(result.responseTruncated).toBe(true);
    expect(Buffer.byteLength(result.responseBodyPreview ?? '', 'utf8')).toBe(65_536);
  });

  it('does not follow HTTP 302 redirects automatically', async () => {
    secretHits = 0;
    const result = await executeReplayRequest({
      eventId: '55555555-5555-4555-8555-555555555555',
      destinationUrl: `${baseUrl}/redirect`,
      method: 'POST',
      body: '{}',
      policyMode: 'local',
    });

    expect(result.status).toBe('failed');
    expect(result.httpStatus).toBe(302);
    expect(result.errorCategory).toBe('http_error');
    expect(result.responseHeaders?.location).toBe(`${baseUrl}/secret`);
    expect(secretHits).toBe(0);
  });

  it('pins DNS resolution once to prevent DNS rebinding TOCTOU', async () => {
    recordedRequests = [];
    const lookup = vi
      .fn()
      .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }])
      .mockResolvedValueOnce([{ address: '169.254.169.254', family: 4 }]);

    const result = await executeReplayRequest({
      eventId: '66666666-6666-4666-8666-666666666666',
      destinationUrl: `http://rebind.example.test:${port}/ok`,
      method: 'POST',
      body: '{"pinned":true}',
      policyMode: 'local',
      lookup,
    });

    expect(lookup).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('succeeded');
    expect(result.httpStatus).toBe(200);
    expect(recordedRequests).toHaveLength(1);
    expect(recordedRequests[0]?.headers.host).toBe(`rebind.example.test:${port}`);
  });

  it('blocks loopback requests in strict mode without dialing the socket', async () => {
    recordedRequests = [];
    const result = await executeReplayRequest({
      eventId: '77777777-7777-4777-8777-777777777777',
      destinationUrl: `${baseUrl}/ok`,
      method: 'POST',
      body: '{}',
      policyMode: 'strict',
    });

    expect(result.status).toBe('failed');
    expect(result.httpStatus).toBeNull();
    expect(result.errorCategory).toBe('ssrf_blocked');
    expect(recordedRequests).toHaveLength(0);
  });

  it('categorizes closed ports as network_error and malformed/credential URLs as invalid_url', async () => {
    const invalidResult = await executeReplayRequest({
      eventId: '88888888-8888-4888-8888-888888888888',
      destinationUrl: `http://user:pass@127.0.0.1:${port}/ok`,
      method: 'POST',
      body: '{}',
      policyMode: 'local',
    });
    expect(invalidResult.status).toBe('failed');
    expect(invalidResult.errorCategory).toBe('invalid_url');
    expect(invalidResult.destinationUrlRedacted).toBe(`${baseUrl}/ok`);

    // Bind and immediately close an ephemeral port to trigger ECONNREFUSED
    const closedServer = http.createServer();
    await new Promise<void>((resolve) => closedServer.listen(0, '127.0.0.1', () => resolve()));
    const closedPort = (closedServer.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closedServer.close(() => resolve()));

    const networkResult = await executeReplayRequest({
      eventId: '99999999-9999-4999-8999-999999999999',
      destinationUrl: `http://127.0.0.1:${closedPort}/ok`,
      method: 'POST',
      body: '{}',
      policyMode: 'local',
    });
    expect(networkResult.status).toBe('failed');
    expect(networkResult.errorCategory).toBe('network_error');
  });
});
