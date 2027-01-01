import http, { type IncomingMessage, type ServerResponse } from 'node:http';

export interface RecordedWebhookRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  receivedAt: number;
}

export class MockWebhookReceiver {
  private server: http.Server | null = null;
  private requests: RecordedWebhookRequest[] = [];
  private waiters: Array<{
    predicate: (req: RecordedWebhookRequest) => boolean;
    resolve: (req: RecordedWebhookRequest) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private port = 0;

  get baseUrl(): string {
    if (!this.server || this.port === 0) {
      throw new Error('MockWebhookReceiver has not been started yet');
    }
    return `http://127.0.0.1:${this.port}`;
  }

  get receivedRequests(): readonly RecordedWebhookRequest[] {
    return this.requests;
  }

  clear(): void {
    this.requests = [];
  }

  async start(): Promise<void> {
    if (this.server) {
      return;
    }

    this.server = http.createServer((req, res) => {
      this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      const server = this.server!;
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (!addr || typeof addr === 'string') {
          reject(new Error('Failed to bind mock webhook receiver'));
          return;
        }
        this.port = addr.port;
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('MockWebhookReceiver stopped before request arrived'));
    }
    this.waiters = [];

    if (!this.server) {
      return;
    }
    const srv = this.server;
    this.server = null;
    this.port = 0;
    await new Promise<void>((resolve, reject) => {
      srv.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
  }

  waitForRequest(
    predicate: (req: RecordedWebhookRequest) => boolean = () => true,
    timeoutMs = 10_000,
  ): Promise<RecordedWebhookRequest> {
    const existing = this.requests.find(predicate);
    if (existing) {
      return Promise.resolve(existing);
    }

    return new Promise<RecordedWebhookRequest>((resolve, reject) => {
      const entry = {
        predicate,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((w) => w !== entry);
          reject(new Error(`Timed out after ${timeoutMs}ms waiting for mock receiver request`));
        }, timeoutMs),
      };
      this.waiters.push(entry);
    });
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const recorded: RecordedWebhookRequest = {
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        body,
        receivedAt: Date.now(),
      };
      this.requests.push(recorded);

      for (let i = this.waiters.length - 1; i >= 0; i -= 1) {
        const waiter = this.waiters[i];
        if (waiter && waiter.predicate(recorded)) {
          clearTimeout(waiter.timer);
          this.waiters.splice(i, 1);
          waiter.resolve(recorded);
        }
      }

      const path = (req.url ?? '/').split('?')[0];
      if (path === '/webhook/fail') {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Downstream receiver failure' }));
        return;
      }

      let parsedBody: unknown = body;
      try {
        parsedBody = body ? JSON.parse(body) : null;
      } catch {
        // Keep raw text echo if not JSON
      }

      res.writeHead(200, {
        'content-type': 'application/json',
        'x-mock-receiver': 'hooklab-e2e',
      });
      res.end(
        JSON.stringify({
          ok: true,
          status: 'processed',
          receivedMethod: recorded.method,
          echo: parsedBody,
        }),
      );
    });
  }
}
