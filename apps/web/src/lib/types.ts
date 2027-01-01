import type {
  DeliveryAttemptStatus,
  ReplayErrorCategory,
  ReplayMethod,
  ReplayPolicyMode,
} from '@hooklab/shared';

export interface UserDto {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
}

export interface ProjectDto {
  id: string;
  name: string;
  redactSensitiveHeaders: boolean;
  retentionDays: number;
  createdAt: string;
}

export interface EndpointDto {
  id: string;
  projectId: string;
  name: string;
  tokenPrefix: string;
  captureUrl: string | null;
  isActive: boolean;
  eventCount: number;
  createdAt: string;
  revokedAt: string | null;
}

export interface OverviewMetrics {
  totalEvents: number;
  eventsLast24h: number;
  activeEndpoints: number;
  revokedEndpoints: number;
  totalAttempts?: number;
  succeededAttempts?: number;
  failedAttempts?: number;
}

export interface RecentEventSummary {
  id: string;
  endpointId: string;
  endpointName: string;
  method: string;
  path: string;
  detectedEventType: string | null;
  bodySize: number;
  receivedAt: string;
}

export interface OverviewResponse {
  ok: true;
  project: ProjectDto;
  metrics: OverviewMetrics;
  recentEvents: RecentEventSummary[];
}

export interface AuthSessionResponse {
  ok: true;
  user: UserDto;
  projects: ProjectDto[];
  allowSignup: boolean;
}

export type HeaderOrQueryValue = string | string[];

export interface EventSummaryDto {
  id: string;
  projectId: string;
  endpointId: string;
  endpointName: string;
  method: string;
  path: string;
  detectedEventType: string | null;
  contentType: string | null;
  bodySize: number;
  isBinary: boolean;
  receivedAt: string;
}

export interface EventDetailDto extends EventSummaryDto {
  query: Record<string, HeaderOrQueryValue>;
  headers: Record<string, HeaderOrQueryValue>;
  redactedHeaderKeys: string[];
  sensitiveHeadersIncluded: boolean;
  canRevealSensitiveHeaders: boolean;
  sourceIp: string | null;
  bodySha256: string;
  bodyEncoding: 'utf-8' | 'base64';
  body: string;
}

export interface ListEventsResponse {
  ok: true;
  events: EventSummaryDto[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface DeliveryAttemptDto {
  id: string;
  eventId: string;
  projectId: string;
  destinationUrlRedacted: string;
  requestMethod: string;
  requestHeaders: Record<string, HeaderOrQueryValue>;
  requestBodySize: number;
  status: DeliveryAttemptStatus;
  httpStatus: number | null;
  responseHeaders: Record<string, HeaderOrQueryValue> | null;
  responseBodyPreview: string | null;
  durationMs: number | null;
  errorCategory: ReplayErrorCategory | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ReplayEventRequest {
  destinationUrl: string;
  method?: ReplayMethod;
  headers?: Record<string, HeaderOrQueryValue>;
  body?: string | null;
  bodyEncoding?: 'utf-8' | 'base64';
  timeoutMs?: number;
}

export interface ReplayEventResponse {
  ok: true;
  attempt: DeliveryAttemptDto;
  responseTruncated: boolean;
}

export interface ListAttemptsResponse {
  ok: true;
  attempts: DeliveryAttemptDto[];
  replayPolicyMode: ReplayPolicyMode;
}

export interface DuplicateEventRequest {
  method?: string;
  path?: string;
  query?: Record<string, HeaderOrQueryValue>;
  headers?: Record<string, HeaderOrQueryValue>;
  body?: string | null;
  bodyEncoding?: 'utf-8' | 'base64';
}

export interface DuplicateEventResponse {
  ok: true;
  event: EventDetailDto;
}
