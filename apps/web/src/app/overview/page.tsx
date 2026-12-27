import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getWebEnv } from '@/lib/env';

export const dynamic = 'force-dynamic';

interface ReadyPayload {
  ok: boolean;
  service: string;
  checks?: {
    database?: 'ok' | 'error';
  };
  timestamp?: string;
}

async function fetchApiReadiness(): Promise<{
  reachable: boolean;
  ready: ReadyPayload | null;
}> {
  const { API_INTERNAL_URL } = getWebEnv();
  try {
    const res = await fetch(`${API_INTERNAL_URL}/ready`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    const data = (await res.json()) as ReadyPayload;
    return { reachable: true, ready: data };
  } catch {
    return { reachable: false, ready: null };
  }
}

export default async function OverviewPage() {
  const { reachable, ready } = await fetchApiReadiness();
  const dbStatus = ready?.checks?.database === 'ok' ? 'ok' : 'unavailable';

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Overview</h1>
          <p className="mt-1 text-sm text-[var(--fg-muted)]">
            HookLab Phase 0 foundation shell — API and PostgreSQL health status.
          </p>
        </div>
        <Badge variant={reachable && ready?.ok ? 'success' : 'warning'}>
          {reachable && ready?.ok ? 'System Ready' : 'API Unreachable / Degraded'}
        </Badge>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Fastify API</CardTitle>
          </CardHeader>
          <CardContent className="flex items-center justify-between">
            <span className="font-mono text-sm text-[var(--fg-muted)]">/ready</span>
            <Badge variant={reachable ? 'success' : 'danger'}>
              {reachable ? 'Connected' : 'Offline'}
            </Badge>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>PostgreSQL</CardTitle>
          </CardHeader>
          <CardContent className="flex items-center justify-between">
            <span className="font-mono text-sm text-[var(--fg-muted)]">SELECT 1</span>
            <Badge variant={dbStatus === 'ok' ? 'success' : 'danger'}>
              {dbStatus === 'ok' ? 'Healthy' : 'Unavailable'}
            </Badge>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Current Milestone</CardTitle>
          </CardHeader>
          <CardContent className="flex items-center justify-between">
            <span className="text-sm text-[var(--fg-muted)]">Foundation</span>
            <Badge>Phase 0</Badge>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Next Phases</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-[var(--fg-muted)]">
          <p>
            <span className="font-mono text-[var(--fg)]">Phase 1:</span> Capture endpoints, lossless
            raw-body ingestion (<code className="font-mono">/ingest/:token</code>), and rate/size
            limits.
          </p>
          <p>
            <span className="font-mono text-[var(--fg)]">Phase 2:</span> Session authentication,
            endpoint management, live SSE inbox, and Event Detail Inspector.
          </p>
          <p>
            <span className="font-mono text-[var(--fg)]">Phase 3:</span> Manual Replay Workbench
            with DNS-pinned SSRF protection and attempt history.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
