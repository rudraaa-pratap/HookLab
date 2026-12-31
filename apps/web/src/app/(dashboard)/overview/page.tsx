import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { OverviewView } from '@/components/overview/overview-view';
import { getServerAuthContext, serverApiFetch } from '@/lib/server-api';
import type { EndpointDto, OverviewResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function OverviewPage() {
  const auth = await getServerAuthContext();
  if (auth.status !== 'authenticated') {
    return null;
  }

  if (!auth.activeProject) {
    return (
      <div className="mx-auto max-w-4xl">
        <Card>
          <CardHeader>
            <CardTitle>No Project Selected</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-[var(--fg-muted)]">
            <p>Create your first project in Settings to start capturing webhook events.</p>
            <Button asChild size="sm">
              <Link href="/settings">Open Settings</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const [overview, endpointsPayload] = await Promise.all([
    serverApiFetch<OverviewResponse>(
      `/api/v1/projects/${auth.activeProject.id}/overview`,
      auth.cookieHeader,
    ),
    serverApiFetch<{ ok: true; endpoints: EndpointDto[] }>(
      `/api/v1/projects/${auth.activeProject.id}/endpoints`,
      auth.cookieHeader,
    ),
  ]);

  return (
    <OverviewView
      project={overview?.project ?? auth.activeProject}
      overview={overview}
      endpoints={endpointsPayload?.endpoints ?? []}
    />
  );
}
