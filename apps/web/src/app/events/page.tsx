import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export default function EventsPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Events</h1>
          <p className="mt-1 text-sm text-[var(--fg-muted)]">
            Real-time incoming webhook inbox with keyset pagination and payload inspection.
          </p>
        </div>
        <Badge>Phase 2</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Event Inbox</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-[var(--fg-muted)]">
          Live SSE event streaming and the two-column Event Detail Inspector are scheduled for Phase
          2.
        </CardContent>
      </Card>
    </div>
  );
}
