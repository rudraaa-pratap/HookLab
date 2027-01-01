import type {
  DuplicateEventRequest,
  DuplicateEventResponse,
  EventDetailDto,
  ListAttemptsResponse,
  ReplayEventRequest,
  ReplayEventResponse,
} from '@/lib/types';

export type ApiErrorKind = 'rate_limited' | 'network_error' | 'offline' | 'http_error';

export class ApiClientError extends Error {
  readonly status: number;
  readonly kind: ApiErrorKind;
  readonly retryAfterSeconds: number | null;

  constructor(
    status: number,
    message: string,
    options?: {
      kind?: ApiErrorKind;
      retryAfterSeconds?: number | null;
    },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.kind = options?.kind ?? (status === 429 ? 'rate_limited' : 'http_error');
    this.retryAfterSeconds = options?.retryAfterSeconds ?? null;
  }
}

function parseRetryAfterSeconds(headerValue: string | null): number | null {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diff = Math.ceil((dateMs - Date.now()) / 1000);
    return diff > 0 ? diff : null;
  }
  return null;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers,
      credentials: 'same-origin',
    });
  } catch {
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      throw new ApiClientError(
        0,
        'You appear to be offline. Reconnect to the network and try again.',
        { kind: 'offline' },
      );
    }
    throw new ApiClientError(
      0,
      'Unable to reach the HookLab API. Check that the server is running and try again.',
      { kind: 'network_error' },
    );
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const retryAfterSeconds =
      response.status === 429 ? parseRetryAfterSeconds(response.headers.get('retry-after')) : null;
    const extractedMessage =
      typeof payload === 'object' &&
      payload !== null &&
      'error' in payload &&
      typeof (payload as { error?: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : null;

    const fallbackMessage =
      response.status === 429
        ? retryAfterSeconds
          ? `Rate limit exceeded. Retry in ${retryAfterSeconds}s.`
          : 'Too many requests. Please wait a moment before retrying.'
        : `Request failed (${response.status})`;

    throw new ApiClientError(response.status, extractedMessage ?? fallbackMessage, {
      kind: response.status === 429 ? 'rate_limited' : 'http_error',
      retryAfterSeconds,
    });
  }

  return payload as T;
}

export const PROJECT_COOKIE_NAME = 'hooklab_project_id';

export function setActiveProjectCookie(projectId: string): void {
  document.cookie = `${PROJECT_COOKIE_NAME}=${encodeURIComponent(projectId)}; Path=/; SameSite=Lax; Max-Age=2592000`;
}

export function getEventDetail(
  eventId: string,
  options?: { includeSensitive?: boolean },
): Promise<{ ok: true; event: EventDetailDto }> {
  const qs = options?.includeSensitive ? '?includeSensitive=true' : '';
  return apiRequest<{ ok: true; event: EventDetailDto }>(`/api/v1/events/${eventId}${qs}`);
}

export function replayEvent(
  eventId: string,
  payload: ReplayEventRequest,
): Promise<ReplayEventResponse> {
  return apiRequest<ReplayEventResponse>(`/api/v1/events/${eventId}/replay`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function listEventAttempts(eventId: string): Promise<ListAttemptsResponse> {
  return apiRequest<ListAttemptsResponse>(`/api/v1/events/${eventId}/attempts`);
}

export function duplicateEvent(
  eventId: string,
  payload?: DuplicateEventRequest,
): Promise<DuplicateEventResponse> {
  return apiRequest<DuplicateEventResponse>(`/api/v1/events/${eventId}/duplicate`, {
    method: 'POST',
    body: payload ? JSON.stringify(payload) : undefined,
  });
}
