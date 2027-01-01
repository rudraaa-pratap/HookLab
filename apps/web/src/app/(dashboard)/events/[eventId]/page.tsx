import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { StandaloneEventView } from '@/components/events/standalone-event-view';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getServerAuthContext, serverApiFetch } from '@/lib/server-api';
import type { EventDetailDto, ListAttemptsResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function EventDetailPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const auth = await getServerAuthContext();
  if (auth.status !== 'authenticated') {
    return null;
  }

  const { eventId } = await params;
  const [payload, attemptsPayload] = await Promise.all([
    serverApiFetch<{ ok: true; event: EventDetailDto }>(
      `/api/v1/events/${eventId}`,
      auth.cookieHeader,
    ),
    serverApiFetch<ListAttemptsResponse>(`/api/v1/events/${eventId}/attempts`, auth.cookieHeader),
  ]);

  if (!payload?.event) {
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
    <StandaloneEventView
      initialEvent={payload.event}
      initialAttempts={attemptsPayload?.attempts ?? []}
      initialPolicyMode={attemptsPayload?.replayPolicyMode ?? null}
    />
  );
}
