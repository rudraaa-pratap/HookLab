'use client';

import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { EventInspector } from '@/components/events/event-inspector';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import type { EventDetailDto } from '@/lib/types';

export function StandaloneEventView({ initialEvent }: { initialEvent: EventDetailDto }) {
  const router = useRouter();
  const [event, setEvent] = React.useState<EventDetailDto>(initialEvent);
  const [includeSensitive, setIncludeSensitive] = React.useState(
    initialEvent.sensitiveHeadersIncluded,
  );
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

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
          includeSensitive={includeSensitive}
          onToggleIncludeSensitive={() => void handleToggleIncludeSensitive()}
          onDelete={handleDelete}
          onBack={() => router.push('/events')}
          layout="two-column"
        />
      </div>
    </div>
  );
}
