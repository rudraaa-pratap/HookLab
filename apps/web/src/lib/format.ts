import {
  HOP_BY_HOP_HEADERS,
  type DeliveryAttemptStatus,
  type ReplayErrorCategory,
  type ReplayMethod,
} from '@hooklab/shared';
import type { EventDetailDto, HeaderOrQueryValue } from '@/lib/types';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRelativeTime(isoString: string): string {
  const date = new Date(isoString);
  const diffMs = Date.now() - date.getTime();
  if (Number.isNaN(diffMs)) {
    return isoString;
  }
  const diffSec = Math.max(0, Math.floor(diffMs / 1000));
  if (diffSec < 10) {
    return 'just now';
  }
  if (diffSec < 60) {
    return `${diffSec}s ago`;
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin}m ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) {
    return `${diffDays}d ago`;
  }
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatExactTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatPreciseUtc(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return date.toISOString().replace('T', ' ').replace('Z', ' UTC');
}

export function maskCaptureUrl(captureUrl: string, tokenPrefix: string): string {
  const ingestMarker = '/ingest/';
  const idx = captureUrl.indexOf(ingestMarker);
  if (idx === -1) {
    return `${tokenPrefix}••••••••••••`;
  }
  const base = captureUrl.slice(0, idx + ingestMarker.length);
  return `${base}${tokenPrefix}••••••••••••`;
}

export function tryParseJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown };
  } catch {
    return { ok: false };
  }
}

function decodeBase64Bytes(
  base64: string,
  maxBytes: number,
): { bytes: Uint8Array; totalBytes: number } {
  if (!base64) {
    return { bytes: new Uint8Array(0), totalBytes: 0 };
  }
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    return {
      bytes: buf.subarray(0, maxBytes),
      totalBytes: buf.length,
    };
  }
  const binary = atob(base64);
  const limit = Math.min(binary.length, maxBytes);
  const bytes = new Uint8Array(limit);
  for (let i = 0; i < limit; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { bytes, totalBytes: binary.length };
}

export function formatHexDump(
  base64: string,
  maxBytes = 8192,
): { lines: string[]; truncated: boolean; shownBytes: number; totalBytes: number } {
  try {
    const { bytes, totalBytes } = decodeBase64Bytes(base64, maxBytes);
    const lines: string[] = [];
    for (let offset = 0; offset < bytes.length; offset += 16) {
      const slice = bytes.subarray(offset, offset + 16);
      const addr = offset.toString(16).padStart(8, '0');
      const hexLeft: string[] = [];
      const hexRight: string[] = [];
      let ascii = '';

      for (let i = 0; i < 16; i += 1) {
        if (i < slice.length) {
          const byte = slice[i]!;
          const hex = byte.toString(16).padStart(2, '0');
          if (i < 8) {
            hexLeft.push(hex);
          } else {
            hexRight.push(hex);
          }
          ascii += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : '.';
        } else {
          if (i < 8) {
            hexLeft.push('  ');
          } else {
            hexRight.push('  ');
          }
          ascii += ' ';
        }
      }

      lines.push(`${addr}  ${hexLeft.join(' ')}  ${hexRight.join(' ')}  |${ascii}|`);
    }

    return {
      lines,
      truncated: totalBytes > maxBytes,
      shownBytes: bytes.length,
      totalBytes,
    };
  } catch {
    return { lines: [], truncated: false, shownBytes: 0, totalBytes: 0 };
  }
}

function shellEscapeSingleQuotes(value: string): string {
  return value.replace(/'/g, `'\\''`);
}

export function buildEventCurlCommand(event: EventDetailDto): string {
  const parts: string[] = [`curl -X ${event.method}`];
  const queryEntries = Object.entries(event.query);
  let urlPath = event.path || '/';
  if (queryEntries.length > 0) {
    const search = new URLSearchParams();
    for (const [key, val] of queryEntries) {
      if (Array.isArray(val)) {
        for (const item of val) {
          search.append(key, item);
        }
      } else {
        search.append(key, val);
      }
    }
    urlPath = `${urlPath}?${search.toString()}`;
  }
  parts.push(`'http://localhost:4000${shellEscapeSingleQuotes(urlPath)}'`);

  const skipHeaders = new Set(['host', 'content-length', 'connection']);
  for (const [key, val] of Object.entries(event.headers)) {
    if (skipHeaders.has(key.toLowerCase())) {
      continue;
    }
    const values = Array.isArray(val) ? val : [val];
    for (const item of values) {
      parts.push(`-H '${shellEscapeSingleQuotes(`${key}: ${item}`)}'`);
    }
  }

  if (event.body.length > 0 && !event.isBinary && event.method !== 'GET') {
    parts.push(`--data-raw '${shellEscapeSingleQuotes(event.body)}'`);
  }

  return parts.join(' \\\n  ');
}

export interface ReplayCurlHeader {
  key: string;
  value: string;
  enabled?: boolean;
}

export interface BuildReplayCurlOptions {
  destinationUrl: string;
  method: ReplayMethod;
  headers: ReplayCurlHeader[] | Record<string, HeaderOrQueryValue>;
  body: string;
  bodyEncoding?: 'utf-8' | 'base64';
  eventId?: string;
  includeReplayHeaders?: boolean;
}

const HOP_BY_HOP_HEADER_SET: ReadonlySet<string> = new Set(HOP_BY_HOP_HEADERS);

export function buildReplayCurlCommand(options: BuildReplayCurlOptions): string {
  const targetUrl = options.destinationUrl.trim() || 'https://example.com/webhook';
  const parts: string[] = [`curl -X ${options.method}`, `'${shellEscapeSingleQuotes(targetUrl)}'`];

  const headerPairs: Array<[string, string]> = [];
  if (Array.isArray(options.headers)) {
    for (const row of options.headers) {
      if (row.enabled === false) {
        continue;
      }
      const key = row.key.trim();
      if (!key) {
        continue;
      }
      const lower = key.toLowerCase();
      if (
        HOP_BY_HOP_HEADER_SET.has(lower) ||
        lower === 'x-hooklab-replay' ||
        lower === 'x-hooklab-event-id'
      ) {
        continue;
      }
      headerPairs.push([key, row.value]);
    }
  } else {
    for (const [rawKey, rawVal] of Object.entries(options.headers)) {
      const key = rawKey.trim();
      if (!key) {
        continue;
      }
      const lower = key.toLowerCase();
      if (
        HOP_BY_HOP_HEADER_SET.has(lower) ||
        lower === 'x-hooklab-replay' ||
        lower === 'x-hooklab-event-id'
      ) {
        continue;
      }
      const values = Array.isArray(rawVal) ? rawVal : [rawVal];
      for (const value of values) {
        headerPairs.push([key, value]);
      }
    }
  }

  for (const [key, value] of headerPairs) {
    parts.push(`-H '${shellEscapeSingleQuotes(`${key}: ${value}`)}'`);
  }

  if (options.includeReplayHeaders !== false) {
    parts.push(`-H 'x-hooklab-replay: true'`);
    if (options.eventId) {
      parts.push(`-H 'x-hooklab-event-id: ${shellEscapeSingleQuotes(options.eventId)}'`);
    }
  }

  if (options.method !== 'GET' && options.body.length > 0) {
    if (options.bodyEncoding === 'base64') {
      const singleLineBase64 = options.body.replace(/\s+/g, '');
      const cmd = parts.join(' \\\n  ');
      return `printf '%s' '${shellEscapeSingleQuotes(singleLineBase64)}' | base64 -d | ${cmd} \\\n  --data-binary @-`;
    }
    parts.push(`--data-raw '${shellEscapeSingleQuotes(options.body)}'`);
  }

  return parts.join(' \\\n  ');
}

export function formatErrorCategoryLabel(category: ReplayErrorCategory): string {
  switch (category) {
    case 'ssrf_blocked':
      return 'SSRF Blocked';
    case 'timeout':
      return 'Timed Out';
    case 'http_error':
      return 'HTTP Error';
    case 'network_error':
      return 'Network Error';
    case 'invalid_url':
      return 'Invalid URL';
  }
}

export function getHttpStatusBadgeVariant(
  httpStatus: number | null,
  attemptStatus: DeliveryAttemptStatus,
): 'success' | 'warning' | 'danger' | 'info' | 'muted' {
  if (httpStatus === null) {
    if (attemptStatus === 'succeeded') {
      return 'success';
    }
    if (attemptStatus === 'pending') {
      return 'warning';
    }
    return 'danger';
  }
  if (httpStatus >= 200 && httpStatus < 300) {
    return 'success';
  }
  if (httpStatus >= 300 && httpStatus < 400) {
    return 'info';
  }
  if (httpStatus >= 400 && httpStatus < 500) {
    return 'warning';
  }
  return 'danger';
}
