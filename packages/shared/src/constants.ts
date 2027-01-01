export const ALLOWED_INGEST_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;

export type IngestMethod = (typeof ALLOWED_INGEST_METHODS)[number];

export const ALLOWED_REPLAY_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

export type ReplayMethod = (typeof ALLOWED_REPLAY_METHODS)[number];

export const REPLAY_POLICY_MODES = ['local', 'strict'] as const;

export type ReplayPolicyMode = (typeof REPLAY_POLICY_MODES)[number];

export const DELIVERY_ATTEMPT_STATUSES = ['pending', 'succeeded', 'failed'] as const;

export type DeliveryAttemptStatus = (typeof DELIVERY_ATTEMPT_STATUSES)[number];

export const REPLAY_ERROR_CATEGORIES = [
  'ssrf_blocked',
  'timeout',
  'network_error',
  'http_error',
  'invalid_url',
] as const;

export type ReplayErrorCategory = (typeof REPLAY_ERROR_CATEGORIES)[number];

export const DEFAULT_EVENT_BODY_MAX_BYTES = 1_048_576; // 1 MiB
export const BODY_PREVIEW_MAX_BYTES = 4_096; // 4 KiB
export const RESPONSE_PREVIEW_MAX_BYTES = 65_536; // 64 KiB
export const EVENT_DETECT_JSON_MAX_BYTES = 262_144; // 256 KiB
export const DEFAULT_EVENT_RETENTION_DAYS = 7;
export const DEFAULT_RETENTION_INTERVAL_MS = 60 * 60 * 1000; // 60 minutes
export const DEFAULT_RETENTION_BATCH_SIZE = 1_000;

export const DEFAULT_INGEST_RATE_LIMIT_MAX = 120;
export const DEFAULT_INGEST_RATE_LIMIT_WINDOW_MS = 60_000;
export const NOTIFY_CHANNEL = 'hooklab_events';

export const DEFAULT_REPLAY_TIMEOUT_MS = 10_000;
export const MAX_REPLAY_TIMEOUT_MS = 30_000;

export const REDACTED_HEADER_KEYS = [
  'authorization',
  'cookie',
  'set-cookie',
  'proxy-authorization',
  'x-api-key',
  'x-auth-token',
] as const;

export const HOP_BY_HOP_HEADERS = [
  'host',
  'content-length',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'proxy-connection',
  'proxy-authenticate',
  'proxy-authorization',
] as const;

export const ENDPOINT_TOKEN_PREFIX = 'hl_ep_';
export const API_KEY_PREFIX = 'hl_key_';

export const SESSION_COOKIE_NAME = 'hooklab_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
