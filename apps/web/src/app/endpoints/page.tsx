import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export default function EndpointsPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Endpoints</h1>
          <p className="mt-1 text-sm text-[var(--fg-muted)]">
            Create, copy, rotate, and revoke webhook capture URLs.
          </p>
        </div>
        <Badge>Phase 2</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Capture Endpoints</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-[var(--fg-muted)]">
          Endpoint management UI and token APIs are scheduled for Phases 1–2.
        </CardContent>
      </Card>
    </div>
  );
}
