'use client';

import { Activity, Inbox, LayoutDashboard, Radio, Settings, Webhook } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import * as React from 'react';
import { ThemeToggle } from '@/components/theme-toggle';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const primaryNav = [
  { href: '/overview', label: 'Overview', icon: LayoutDashboard },
  { href: '/endpoints', label: 'Endpoints', icon: Webhook },
  { href: '/events', label: 'Events', icon: Inbox },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

const upcomingNav = [{ label: 'Activity', icon: Activity, badge: 'Rel 2' }] as const;

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="flex min-h-screen bg-[var(--bg)] text-[var(--fg)]">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-elevated)] md:flex">
        <div className="flex h-14 items-center justify-between border-b border-[var(--border)] px-4">
          <Link
            href="/overview"
            className="flex items-center gap-2 font-mono text-sm font-semibold"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded bg-emerald-500/15 text-emerald-400">
              <Radio className="h-3.5 w-3.5" />
            </span>
            <span>HookLab</span>
          </Link>
          <Badge variant="default">v0.1</Badge>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Main navigation">
          {primaryNav.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors',
                  active
                    ? 'bg-[var(--bg-muted)] font-medium text-[var(--fg)]'
                    : 'text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]',
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}

          <div className="pt-4">
            <div className="px-2.5 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--fg-muted)]">
              Planned
            </div>
            {upcomingNav.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  aria-disabled="true"
                  className="flex cursor-not-allowed items-center justify-between rounded-md px-2.5 py-2 text-sm text-[var(--fg-muted)] opacity-60"
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  <Badge>{item.badge}</Badge>
                </div>
              );
            })}
          </div>
        </nav>

        <div className="flex items-center justify-between border-t border-[var(--border)] px-4 py-3 text-xs text-[var(--fg-muted)]">
          <span className="font-mono">Self-hosted</span>
          <ThemeToggle />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 md:hidden">
          <Link
            href="/overview"
            className="flex items-center gap-2 font-mono text-sm font-semibold"
          >
            <Radio className="h-4 w-4 text-emerald-400" />
            <span>HookLab</span>
          </Link>
          <div className="flex items-center gap-2">
            <nav className="flex items-center gap-1 text-xs">
              {primaryNav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'rounded px-2 py-1',
                    pathname === item.href
                      ? 'bg-[var(--bg-muted)] font-medium text-[var(--fg)]'
                      : 'text-[var(--fg-muted)]',
                  )}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
            <ThemeToggle />
          </div>
        </header>

        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
