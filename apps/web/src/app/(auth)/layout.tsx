import * as React from 'react';
import { redirect } from 'next/navigation';
import { HookLabLogo } from '@/components/hooklab-logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { getServerAuthContext } from '@/lib/server-api';

export const dynamic = 'force-dynamic';

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const auth = await getServerAuthContext();
  if (auth.status === 'authenticated') {
    redirect('/overview');
  }

  return (
    <div className="relative flex min-h-screen flex-col bg-[var(--bg)] text-[var(--fg)]">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.06),transparent_70%)]"
      />

      <header className="relative flex h-14 items-center justify-between border-b border-[var(--border)] px-6">
        <HookLabLogo size="sm" />
        <ThemeToggle />
      </header>

      <main className="relative flex flex-1 items-center justify-center p-4 sm:p-6">
        <div className="animate-fade-in w-full max-w-[380px]">{children}</div>
      </main>

      <footer className="relative border-t border-[var(--border)] px-6 py-3.5 text-center font-mono text-[11px] text-[var(--fg-muted)]">
        HookLab · Open-source webhook inspection &amp; debugging
      </footer>
    </div>
  );
}
