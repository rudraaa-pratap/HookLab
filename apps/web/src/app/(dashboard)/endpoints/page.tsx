import Link from 'next/link';
import { EndpointsManager } from '@/components/endpoints/endpoints-manager';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getServerAuthContext, serverApiFetch } from '@/lib/server-api';
import type { EndpointDto } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function EndpointsPage() {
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
            <p>Create a project in Settings before creating capture endpoints.</p>
            <Button asChild size="sm">
              <Link href="/settings">Open Settings</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const payload = await serverApiFetch<{ ok: true; endpoints: EndpointDto[] }>(
    `/api/v1/projects/${auth.activeProject.id}/endpoints`,
    auth.cookieHeader,
  );

  return (
    <EndpointsManager project={auth.activeProject} initialEndpoints={payload?.endpoints ?? []} />
  );
}
