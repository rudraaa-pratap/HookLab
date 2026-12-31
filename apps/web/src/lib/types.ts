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
