import type {
  DuplicateEventRequest,
  DuplicateEventResponse,
  EventDetailDto,
  ListAttemptsResponse,
  ReplayEventRequest,
  ReplayEventResponse,
} from '@/lib/types';

export class ApiClientError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
  }
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errorMessage =
      typeof payload === 'object' &&
      payload !== null &&
      'error' in payload &&
      typeof (payload as { error?: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `Request failed (${response.status})`;
    throw new ApiClientError(response.status, errorMessage);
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
