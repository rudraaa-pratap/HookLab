'use client';

import type { ReplayPolicyMode } from '@hooklab/shared';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { EventInspector } from '@/components/events/event-inspector';
import { useEventStream } from '@/hooks/use-event-stream';
import { ApiClientError, apiRequest, duplicateEvent, listEventAttempts } from '@/lib/api-client';
import type { DeliveryAttemptDto, EventDetailDto } from '@/lib/types';

interface StandaloneEventViewProps {
  initialEvent: EventDetailDto;
  initialAttempts?: DeliveryAttemptDto[];
  initialPolicyMode?: ReplayPolicyMode | null;
}

export function StandaloneEventView({
  initialEvent,
  initialAttempts = [],
  initialPolicyMode = null,
}: StandaloneEventViewProps) {
  const router = useRouter();
  const [event, setEvent] = React.useState<EventDetailDto>(initialEvent);
  const [attempts, setAttempts] = React.useState<DeliveryAttemptDto[]>(initialAttempts);
  const [attemptsLoading, setAttemptsLoading] = React.useState(false);
  const [attemptsError, setAttemptsError] = React.useState<string | null>(null);
  const [policyMode, setPolicyMode] = React.useState<ReplayPolicyMode | null>(initialPolicyMode);
  const [includeSensitive, setIncludeSensitive] = React.useState(
    initialEvent.sensitiveHeadersIncluded,
  );
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setEvent(initialEvent);
    setAttempts(initialAttempts);
    setPolicyMode(initialPolicyMode);
    setIncludeSensitive(initialEvent.sensitiveHeadersIncluded);
    setAttemptsError(null);
    setError(null);
  }, [initialEvent, initialAttempts, initialPolicyMode]);

  const refreshAttempts = React.useCallback(async () => {
    setAttemptsLoading(true);
    setAttemptsError(null);
    try {
      const data = await listEventAttempts(event.id);
      setAttempts(data.attempts);
      setPolicyMode(data.replayPolicyMode);
    } catch (err) {
      setAttemptsError(
        err instanceof ApiClientError ? err.message : 'Failed to load delivery attempts.',
      );
    } finally {
      setAttemptsLoading(false);
    }
  }, [event.id]);

  useEventStream({
    projectId: event.projectId,
    enabled: true,
    onAttemptUpdated: (payload) => {
      if (payload.eventId === event.id) {
        void refreshAttempts();
      }
    },
  });

  const handleToggleIncludeSensitive = async () => {
    const next = !includeSensitive;
    setLoading(true);
    setError(null);
    try {
      const qs = next ? '?includeSensitive=true' : '';
      const data = await apiRequest<{ ok: true; event: EventDetailDto }>(
        `/api/v1/events/${event.id}${qs}`,
      );
      setEvent(data.event);
      setIncludeSensitive(next);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to reload event.');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (eventId: string) => {
    await apiRequest(`/api/v1/events/${eventId}`, { method: 'DELETE' });
    router.push('/events');
    router.refresh();
  };

  const handleDuplicate = async (eventId: string) => {
    const res = await duplicateEvent(eventId);
    router.push(`/events/${res.event.id}`);
  };

  return (
    <div className="flex min-h-[calc(100vh-3.25rem)] flex-col lg:h-screen">
      <div className="flex items-center gap-1.5 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-5 py-2.5 text-xs text-[var(--fg-muted)]">
        <Link href="/events" className="hover:text-[var(--fg)]">
          Events
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="truncate font-mono text-[var(--fg-secondary)]">{event.id}</span>
      </div>
      <div className="min-h-0 flex-1">
        <EventInspector
          event={event}
          loading={loading}
          error={error}
          attempts={attempts}
          attemptsLoading={attemptsLoading}
          attemptsError={attemptsError}
          replayPolicyMode={policyMode}
          onRefreshAttempts={() => void refreshAttempts()}
          includeSensitive={includeSensitive}
          onToggleIncludeSensitive={() => void handleToggleIncludeSensitive()}
          onDelete={handleDelete}
          onDuplicate={handleDuplicate}
          onBack={() => router.push('/events')}
          layout="two-column"
        />
      </div>
    </div>
  );
}
