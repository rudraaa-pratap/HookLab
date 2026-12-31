import { AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import * as React from 'react';
import { AppShell } from '@/components/app-shell';
import { DashboardProvider } from '@/components/dashboard-context';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getServerAuthContext } from '@/lib/server-api';

export const dynamic = 'force-dynamic';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const auth = await getServerAuthContext();

  if (auth.status === 'unauthenticated') {
    redirect('/login');
  }

  if (auth.status === 'error') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6 text-[var(--fg)]">
        <Card className="w-full max-w-md">
          <CardHeader className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            <CardTitle>API Service Unavailable</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-[var(--fg-muted)]">
            <p>{auth.message}</p>
            <div className="flex items-center gap-2">
              <Button asChild size="sm">
                <Link href="/overview">Retry</Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href="/login">Back to Sign In</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <DashboardProvider user={auth.user} projects={auth.projects} activeProject={auth.activeProject}>
      <AppShell>{children}</AppShell>
    </DashboardProvider>
  );
}
