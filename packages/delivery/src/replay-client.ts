import {
  DEFAULT_REPLAY_TIMEOUT_MS,
  HOP_BY_HOP_HEADERS,
  MAX_REPLAY_TIMEOUT_MS,
  type ReplayErrorCategory,
  type ReplayMethod,
  type ReplayPolicyMode,
  RESPONSE_PREVIEW_MAX_BYTES,
} from '@hooklab/shared';
import { request } from 'undici';
import { type DeliveryHeaders, maskSensitiveHeaders } from './headers.js';
import {
  createPinnedDispatcher,
  type DnsLookupAllFn,
  redactDestinationUrl,
  ReplayNetworkError,
  SsrfBlockedError,
  validateAndPinDestination,
} from './ssrf-guard.js';

export interface ReplayRequestInput {
  eventId: string;
  destinationUrl: string;
  method: ReplayMethod;
  headers?: DeliveryHeaders;
  body?: Buffer | string | null;
  timeoutMs?: number;
  policyMode: ReplayPolicyMode;
  allowlistHosts?: readonly string[];
  lookup?: DnsLookupAllFn;
  maxResponsePreviewBytes?: number;
  deliveryJobId?: string;
  attemptNumber?: number;
}

export interface ReplayExecutionResult {
  destinationUrlRedacted: string;
  requestMethod: ReplayMethod;
  requestHeaders: DeliveryHeaders;
  requestBodySize: number;
  status: 'succeeded' | 'failed';
  httpStatus: number | null;
  responseHeaders: DeliveryHeaders | null;
  responseBodyPreview: string | null;
  responseTruncated: boolean;
  durationMs: number;
  errorCategory: ReplayErrorCategory | null;
  errorMessage: string | null;
}

export interface SanitizeReplayHeaderOptions {
  deliveryJobId?: string;
  attemptNumber?: number;
}

class ReplayTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Replay request timed out after ${timeoutMs}ms`);
    this.name = 'ReplayTimeoutError';
  }
}

const HOP_BY_HOP_SET: ReadonlySet<string> = new Set(HOP_BY_HOP_HEADERS);

const RESPONSE_STRIPPED_HEADERS: ReadonlySet<string> = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'proxy-connection',
  'proxy-authenticate',
  'proxy-authorization',
]);

const TIMEOUT_ERROR_CODES = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'ETIMEDOUT',
]);

const TIMEOUT_ERROR_NAMES = new Set([
  'ReplayTimeoutError',
  'AbortError',
  'ConnectTimeoutError',
  'HeadersTimeoutError',
  'BodyTimeoutError',
]);

const CONTROL_CHAR_REGEX = /[\r\n\0]/g;

function clampTimeoutMs(timeoutMs?: number): number {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs)) {
    return DEFAULT_REPLAY_TIMEOUT_MS;
  }
  return Math.min(Math.max(Math.trunc(timeoutMs), 100), MAX_REPLAY_TIMEOUT_MS);
}

function collectConnectionNominatedHeaders(headers: DeliveryHeaders): Set<string> {
  const nominated = new Set<string>();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== 'connection') {
      continue;
    }
    const values = Array.isArray(value) ? value : [value];
    for (const raw of values) {
      for (const token of raw.split(',')) {
        const trimmed = token.trim().toLowerCase();
        if (trimmed) {
          nominated.add(trimmed);
        }
      }
    }
  }
  return nominated;
}

/**
 * Normalize and sanitize outgoing replay headers:
 * - Lowercase keys and strip control characters
 * - Strip hop-by-hop and Connection-nominated transport headers
 * - Inject `x-hooklab-replay` and `x-hooklab-event-id` (and optional delivery job/attempt metadata)
 */
export function sanitizeReplayRequestHeaders(
  rawHeaders: DeliveryHeaders | undefined,
  eventId: string,
  options: SanitizeReplayHeaderOptions = {},
): DeliveryHeaders {
  const source = rawHeaders ?? {};
  const connectionNominated = collectConnectionNominatedHeaders(source);
  const sanitized: DeliveryHeaders = {};

  for (const [rawKey, rawValue] of Object.entries(source)) {
    const key = rawKey.trim().toLowerCase().replace(CONTROL_CHAR_REGEX, '');
    if (!key || key.startsWith(':')) {
      continue;
    }
    if (HOP_BY_HOP_SET.has(key) || connectionNominated.has(key)) {
      continue;
    }
    if (
      key === 'x-hooklab-replay' ||
      key === 'x-hooklab-event-id' ||
      key === 'x-hooklab-delivery-id' ||
      key === 'x-hooklab-attempt'
    ) {
      continue;
    }

    if (Array.isArray(rawValue)) {
      const cleaned = rawValue.map((item) => item.replace(CONTROL_CHAR_REGEX, ''));
      if (cleaned.length > 0) {
        sanitized[key] = cleaned;
      }
    } else if (typeof rawValue === 'string') {
      sanitized[key] = rawValue.replace(CONTROL_CHAR_REGEX, '');
    }
  }

  sanitized['x-hooklab-replay'] = 'true';
  sanitized['x-hooklab-event-id'] = eventId;
  if (options.deliveryJobId) {
    sanitized['x-hooklab-delivery-id'] = options.deliveryJobId;
  }
  if (options.attemptNumber !== undefined) {
    sanitized['x-hooklab-attempt'] = String(options.attemptNumber);
  }

  return sanitized;
}

/**
 * Normalize, strip transport hop-by-hop headers, and mask sensitive values
 * on destination HTTP response headers.
 */
export function filterResponseHeaders(
  rawHeaders: Record<string, string | string[] | undefined>,
): DeliveryHeaders {
  const normalized: DeliveryHeaders = {};

  for (const [rawKey, rawValue] of Object.entries(rawHeaders)) {
    if (rawValue === undefined) {
      continue;
    }
    const key = rawKey.toLowerCase();
    if (RESPONSE_STRIPPED_HEADERS.has(key)) {
      continue;
    }
    normalized[key] = Array.isArray(rawValue) ? [...rawValue] : rawValue;
  }

  return maskSensitiveHeaders(normalized);
}

function toRequestBodyBuffer(
  method: ReplayMethod,
  body: Buffer | string | null | undefined,
): Buffer | null {
  if (method === 'GET' || body === null || body === undefined) {
    return null;
  }
  if (Buffer.isBuffer(body)) {
    return body;
  }
  return Buffer.from(body, 'utf8');
}

function sanitizeErrorMessage(message: string): string {
  const cleaned = message
    .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/@\s]+@/g, '$1[REDACTED]@')
    .trim();
  if (cleaned.length <= 500) {
    return cleaned;
  }
  return `${cleaned.slice(0, 497)}...`;
}

function findCauseOfType<T extends Error>(
  err: unknown,
  ctor: abstract new (...args: never[]) => T,
): T | null {
  let current: unknown = err;
  for (let depth = 0; depth < 6 && current !== null && current !== undefined; depth += 1) {
    if (current instanceof ctor) {
      return current;
    }
    if (typeof current === 'object' && 'cause' in current) {
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return null;
}

function isTimeoutError(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 6 && current !== null && current !== undefined; depth += 1) {
    if (current instanceof Error && TIMEOUT_ERROR_NAMES.has(current.name)) {
      return true;
    }
    if (typeof current === 'object' && 'code' in current) {
      const code = String((current as { code?: unknown }).code ?? '');
      if (TIMEOUT_ERROR_CODES.has(code)) {
        return true;
      }
    }
    if (typeof current === 'object' && 'cause' in current) {
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return false;
}

async function readBoundedResponseBody(
  bodyStream: AsyncIterable<Buffer | Uint8Array> & { destroy?: (err?: Error) => void },
  maxBytes: number,
): Promise<{ preview: string; truncated: boolean }> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let truncated = false;

  try {
    for await (const chunk of bodyStream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (buf.byteLength === 0) {
        continue;
      }

      if (totalBytes + buf.byteLength > maxBytes) {
        const remaining = maxBytes - totalBytes;
        if (remaining > 0) {
          chunks.push(buf.subarray(0, remaining));
          totalBytes += remaining;
        }
        truncated = true;
        if (typeof bodyStream.destroy === 'function') {
          bodyStream.destroy();
        }
        break;
      }

      chunks.push(buf);
      totalBytes += buf.byteLength;
    }
  } catch (err) {
    // Ignore stream close errors raised intentionally after truncating
    if (!truncated) {
      throw err;
    }
  }

  const rawText = Buffer.concat(chunks, totalBytes).toString('utf8').replace(/\0/g, '');
  return { preview: rawText, truncated };
}

/**
 * Execute an outbound replay HTTP request through the DNS-pinned SSRF guard
 * with strict timeouts, disabled automatic redirects, and bounded response buffering.
 */
export async function executeReplayRequest(
  input: ReplayRequestInput,
): Promise<ReplayExecutionResult> {
  const timeoutMs = clampTimeoutMs(input.timeoutMs);
  const maxResponsePreviewBytes = Math.max(
    1,
    input.maxResponsePreviewBytes ?? RESPONSE_PREVIEW_MAX_BYTES,
  );
  const requestHeaders = sanitizeReplayRequestHeaders(input.headers, input.eventId, {
    deliveryJobId: input.deliveryJobId,
    attemptNumber: input.attemptNumber,
  });
  const bodyBuffer = toRequestBodyBuffer(input.method, input.body);
  const requestBodySize = bodyBuffer ? bodyBuffer.byteLength : 0;

  const startedAt = performance.now();
  let destinationUrlRedacted = redactDestinationUrl(input.destinationUrl);

  let dispatcher: ReturnType<typeof createPinnedDispatcher> | null = null;
  let timeoutHandle: NodeJS.Timeout | null = null;

  try {
    const validated = await validateAndPinDestination(input.destinationUrl, {
      policyMode: input.policyMode,
      allowlistHosts: input.allowlistHosts,
      lookup: input.lookup,
    });
    destinationUrlRedacted = validated.redactedUrl;

    dispatcher = createPinnedDispatcher(validated, timeoutMs);
    const controller = new AbortController();
    timeoutHandle = setTimeout(() => {
      controller.abort(new ReplayTimeoutError(timeoutMs));
    }, timeoutMs);
    timeoutHandle.unref?.();

    // undici.request does not follow HTTP redirects unless a redirect interceptor is attached
    const response = await request(validated.url, {
      method: input.method,
      headers: requestHeaders,
      body: bodyBuffer ?? undefined,
      dispatcher,
      signal: controller.signal,
    });

    const filteredHeaders = filterResponseHeaders(response.headers);
    const { preview, truncated } = await readBoundedResponseBody(
      response.body as AsyncIterable<Buffer | Uint8Array> & { destroy?: (err?: Error) => void },
      maxResponsePreviewBytes,
    );

    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    const isSuccess = response.statusCode >= 200 && response.statusCode < 300;

    return {
      destinationUrlRedacted,
      requestMethod: input.method,
      requestHeaders,
      requestBodySize,
      status: isSuccess ? 'succeeded' : 'failed',
      httpStatus: response.statusCode,
      responseHeaders: filteredHeaders,
      responseBodyPreview: preview,
      responseTruncated: truncated,
      durationMs,
      errorCategory: isSuccess ? null : 'http_error',
      errorMessage: isSuccess ? null : `Destination responded with HTTP ${response.statusCode}`,
    };
  } catch (err) {
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));

    const ssrfErr = findCauseOfType(err, SsrfBlockedError);
    if (ssrfErr) {
      return {
        destinationUrlRedacted: ssrfErr.redactedUrl || destinationUrlRedacted,
        requestMethod: input.method,
        requestHeaders,
        requestBodySize,
        status: 'failed',
        httpStatus: null,
        responseHeaders: null,
        responseBodyPreview: null,
        responseTruncated: false,
        durationMs,
        errorCategory: ssrfErr.category,
        errorMessage: sanitizeErrorMessage(ssrfErr.message),
      };
    }

    if (isTimeoutError(err)) {
      return {
        destinationUrlRedacted,
        requestMethod: input.method,
        requestHeaders,
        requestBodySize,
        status: 'failed',
        httpStatus: null,
        responseHeaders: null,
        responseBodyPreview: null,
        responseTruncated: false,
        durationMs,
        errorCategory: 'timeout',
        errorMessage: `Replay request timed out after ${timeoutMs}ms`,
      };
    }

    const networkErr = findCauseOfType(err, ReplayNetworkError);
    const rawMessage = networkErr
      ? networkErr.message
      : err instanceof Error
        ? err.message
        : 'Outbound replay request failed';

    return {
      destinationUrlRedacted,
      requestMethod: input.method,
      requestHeaders,
      requestBodySize,
      status: 'failed',
      httpStatus: null,
      responseHeaders: null,
      responseBodyPreview: null,
      responseTruncated: false,
      durationMs,
      errorCategory: 'network_error',
      errorMessage: sanitizeErrorMessage(rawMessage),
    };
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
    if (dispatcher) {
      await dispatcher.destroy().catch(() => {});
    }
  }
}
