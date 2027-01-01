import Link from 'next/link';
import { EventsWorkspace } from '@/components/events/events-workspace';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getServerAuthContext, serverApiFetch } from '@/lib/server-api';
import type {
  DeliveryAttemptDto,
  EndpointDto,
  EventDetailDto,
  ListAttemptsResponse,
  ListEventsResponse,
} from '@/lib/types';

export const dynamic = 'force-dynamic';

interface EventsPageProps {
  searchParams: Promise<{
    eventId?: string;
    endpointId?: string;
    method?: string;
    q?: string;
    sort?: string;
    from?: string;
    to?: string;
  }>;
}

function normalizeIsoParam(value: string | undefined): string {
  if (!value) {
    return '';
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
}

export default async function EventsPage({ searchParams }: EventsPageProps) {
  const auth = await getServerAuthContext();
  if (auth.status !== 'authenticated') {
    return null;
  }

  if (!auth.activeProject) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <Card>
          <CardHeader>
            <CardTitle>No Project Selected</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-[var(--fg-muted)]">
            <p>Create a project in Settings before inspecting webhook events.</p>
            <Button asChild size="sm">
              <Link href="/settings">Open Settings</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const resolvedSearch = await searchParams;
  const endpointId = resolvedSearch.endpointId ?? '';
  const method = resolvedSearch.method ?? '';
  const q = resolvedSearch.q ?? '';
  const sort = resolvedSearch.sort === 'oldest' ? 'oldest' : 'newest';
  const from = normalizeIsoParam(resolvedSearch.from);
  const to = normalizeIsoParam(resolvedSearch.to);

  const query = new URLSearchParams();
  query.set('limit', '50');
  query.set('sort', sort);
  if (endpointId) {
    query.set('endpointId', endpointId);
  }
  if (method) {
    query.set('method', method);
  }
  if (q) {
    query.set('q', q);
  }
  if (from) {
    query.set('from', from);
  }
  if (to) {
    query.set('to', to);
  }

  const [eventsPayload, endpointsPayload] = await Promise.all([
    serverApiFetch<ListEventsResponse>(
      `/api/v1/projects/${auth.activeProject.id}/events?${query.toString()}`,
      auth.cookieHeader,
    ),
    serverApiFetch<{ ok: true; endpoints: EndpointDto[] }>(
      `/api/v1/projects/${auth.activeProject.id}/endpoints`,
      auth.cookieHeader,
    ),
  ]);

  const initialEvents = eventsPayload?.events ?? [];
  const requestedEventId = resolvedSearch.eventId ?? initialEvents[0]?.id ?? null;

  let initialEventDetail: EventDetailDto | null = null;
  let initialAttempts: DeliveryAttemptDto[] = [];
  let initialPolicyMode: ListAttemptsResponse['replayPolicyMode'] | null = null;

  if (requestedEventId) {
    const [detailPayload, attemptsPayload] = await Promise.all([
      serverApiFetch<{ ok: true; event: EventDetailDto }>(
        `/api/v1/events/${requestedEventId}`,
        auth.cookieHeader,
      ),
      serverApiFetch<ListAttemptsResponse>(
        `/api/v1/events/${requestedEventId}/attempts`,
        auth.cookieHeader,
      ),
    ]);
    initialEventDetail = detailPayload?.event ?? null;
    initialAttempts = attemptsPayload?.attempts ?? [];
    initialPolicyMode = attemptsPayload?.replayPolicyMode ?? null;
  }

  return (
    <EventsWorkspace
      project={auth.activeProject}
      endpoints={endpointsPayload?.endpoints ?? []}
      initialEvents={initialEvents}
      initialNextCursor={eventsPayload?.nextCursor ?? null}
      initialHasMore={eventsPayload?.hasMore ?? false}
      initialSelectedEventId={
        initialEventDetail?.id ?? (resolvedSearch.eventId ? requestedEventId : null)
      }
      initialEventDetail={initialEventDetail}
      initialAttempts={initialAttempts}
      initialPolicyMode={initialPolicyMode}
      initialFilters={{ endpointId, method, q, sort, from, to }}
    />
  );
}
