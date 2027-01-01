import { ArrowLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { ReplayWorkbench } from '@/components/events/replay-workbench';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getServerAuthContext, serverApiFetch } from '@/lib/server-api';
import type { EventDetailDto, ListAttemptsResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function EventReplayPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const auth = await getServerAuthContext();
  if (auth.status !== 'authenticated') {
    return null;
  }

  const { eventId } = await params;
  const [eventPayload, attemptsPayload] = await Promise.all([
    serverApiFetch<{ ok: true; event: EventDetailDto }>(
      `/api/v1/events/${eventId}`,
      auth.cookieHeader,
    ),
    serverApiFetch<ListAttemptsResponse>(`/api/v1/events/${eventId}/attempts`, auth.cookieHeader),
  ]);

  if (!eventPayload?.event) {
    return (
      <div className="mx-auto max-w-xl p-6">
        <Card>
          <CardHeader>
            <CardTitle>Event Not Found</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-xs text-[var(--fg-muted)]">
            <p>
              This event may have been deleted, expired by retention policy, or belong to another
              account.
            </p>
            <Button asChild variant="outline" size="sm">
              <Link href="/events">
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Events</span>
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-[calc(100vh-3.25rem)] flex-col lg:h-screen">
      <div className="flex items-center gap-1.5 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-5 py-2.5 text-xs text-[var(--fg-muted)]">
        <Link href="/events" className="hover:text-[var(--fg)]">
          Events
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <Link
          href={`/events/${eventPayload.event.id}`}
          className="truncate font-mono hover:text-[var(--fg)]"
        >
          {eventPayload.event.id}
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="font-medium text-[var(--fg-secondary)]">Replay</span>
      </div>

      <ReplayWorkbench
        initialEvent={eventPayload.event}
        initialAttempts={attemptsPayload?.attempts ?? []}
        initialPolicyMode={attemptsPayload?.replayPolicyMode ?? 'local'}
      />
    </div>
  );
}
