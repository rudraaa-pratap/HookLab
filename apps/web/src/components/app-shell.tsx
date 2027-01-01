'use client';

import {
  Activity,
  Check,
  CheckCircle2,
  ChevronsUpDown,
  FolderPlus,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  Send,
  Settings,
  Webhook,
  WifiOff,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import * as React from 'react';
import { useDashboard } from '@/components/dashboard-context';
import { HookLabLogo } from '@/components/hooklab-logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dropdown } from '@/components/ui/dropdown';
import { apiRequest } from '@/lib/api-client';
import { cn } from '@/lib/utils';

const primaryNav = [
  { href: '/overview', label: 'Overview', icon: LayoutDashboard },
  { href: '/endpoints', label: 'Endpoints', icon: Webhook },
  { href: '/events', label: 'Events', icon: Inbox },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

const upcomingNav = [
  { label: 'Destinations', icon: Send, badge: 'Rel 2' },
  { label: 'Activity', icon: Activity, badge: 'Rel 2' },
] as const;

function getInitials(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) {
    return 'H';
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return trimmed.slice(0, 2).toUpperCase();
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, projects, activeProject, switchProject } = useDashboard();
  const [signingOut, setSigningOut] = React.useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [isOnline, setIsOnline] = React.useState(true);
  const [reconnectedNotice, setReconnectedNotice] = React.useState(false);
  const wasOfflineRef = React.useRef(false);

  React.useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  React.useEffect(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOnline(false);
      wasOfflineRef.current = true;
    }

    let restoreTimer: number | null = null;

    const handleOffline = () => {
      if (restoreTimer !== null) {
        window.clearTimeout(restoreTimer);
        restoreTimer = null;
      }
      wasOfflineRef.current = true;
      setReconnectedNotice(false);
      setIsOnline(false);
    };

    const handleOnline = () => {
      setIsOnline(true);
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false;
        setReconnectedNotice(true);
        restoreTimer = window.setTimeout(() => {
          setReconnectedNotice(false);
          restoreTimer = null;
        }, 4000);
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      if (restoreTimer !== null) {
        window.clearTimeout(restoreTimer);
      }
    };
  }, []);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await apiRequest('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Redirect even if session already expired.
    } finally {
      router.push('/login');
      router.refresh();
    }
  };

  const renderProjectSelector = (compact = false) => {
    if (projects.length === 0) {
      return null;
    }

    const activeName = activeProject?.name ?? 'Select project';

    return (
      <Dropdown
        align={compact ? 'right' : 'left'}
        className={compact ? '' : 'w-full'}
        trigger={
          <button
            type="button"
            aria-label="Switch project"
            className={cn(
              'group flex items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50',
              compact ? 'h-8 max-w-[160px] px-2' : 'h-9 w-full px-2.5',
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[var(--bg-subtle)] font-mono text-[10px] font-semibold text-emerald-400">
                {getInitials(activeName)}
              </span>
              <span className="truncate text-[13px] font-medium text-[var(--fg)]">
                {activeName}
              </span>
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)] transition-colors group-hover:text-[var(--fg)]" />
          </button>
        }
      >
        {(close) => (
          <div className="space-y-1">
            <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-[var(--fg-muted)]">
              Workspaces
            </div>
            <div className="max-h-56 space-y-0.5 overflow-y-auto">
              {projects.map((project) => {
                const selected = project.id === activeProject?.id;
                return (
                  <button
                    key={project.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      if (!selected) {
                        switchProject(project.id);
                      }
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors',
                      selected
                        ? 'bg-[var(--bg-subtle)] font-medium text-[var(--fg)]'
                        : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[var(--bg-muted)] font-mono text-[10px] font-semibold text-[var(--fg-secondary)]">
                        {getInitials(project.name)}
                      </span>
                      <span className="truncate">{project.name}</span>
                    </span>
                    {selected ? <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" /> : null}
                  </button>
                );
              })}
            </div>
            <div className="border-t border-[var(--border)] pt-1">
              <Link
                href="/settings#projects"
                onClick={close}
                className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>Manage & create projects</span>
              </Link>
            </div>
          </div>
        )}
      </Dropdown>
    );
  };

  const renderNavItems = () => (
    <>
      <div className="space-y-0.5">
        <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
          Workspace
        </div>
        {primaryNav.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'group relative flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] transition-all duration-150',
                active
                  ? 'bg-[var(--bg-subtle)] font-medium text-[var(--fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
                  : 'text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]',
              )}
            >
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 bottom-1.5 left-0 w-[2px] rounded-full bg-emerald-400"
                />
              ) : null}
              <Icon
                className={cn(
                  'h-[15px] w-[15px] shrink-0 transition-colors',
                  active
                    ? 'text-emerald-400'
                    : 'text-[var(--fg-muted)] group-hover:text-[var(--fg-secondary)]',
                )}
              />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>

      <div className="pt-5">
        <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
          Planned
        </div>
        <div className="space-y-0.5">
          {upcomingNav.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.label}
                aria-disabled="true"
                className="flex cursor-not-allowed items-center justify-between rounded-md px-2.5 py-1.5 text-[13px] text-[var(--fg-muted)] opacity-50"
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-[15px] w-[15px] shrink-0" />
                  <span>{item.label}</span>
                </span>
                <Badge variant="muted" className="text-[10px]">
                  {item.badge}
                </Badge>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );

  const userDisplay = user.name ?? user.email;

  return (
    <div className="flex min-h-screen bg-[var(--bg)] text-[var(--fg)]">
      {/* Desktop Linear-inspired sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-sidebar)] md:flex">
        <div className="flex h-13 items-center justify-between px-3.5">
          <Link
            href="/overview"
            className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
          >
            <HookLabLogo size="sm" />
          </Link>
          <Badge variant="muted" className="text-[10px]">
            v0.1
          </Badge>
        </div>

        <div className="px-3 pb-3">{renderProjectSelector(false)}</div>

        <nav className="flex-1 overflow-y-auto px-3 py-1" aria-label="Main navigation">
          {renderNavItems()}
        </nav>

        <div className="border-t border-[var(--border)] p-3">
          <div className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono text-[11px] font-medium text-[var(--fg-secondary)]">
                {getInitials(userDisplay)}
              </span>
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-[var(--fg)]">{userDisplay}</div>
                {user.name ? (
                  <div className="truncate font-mono text-[10px] text-[var(--fg-muted)]">
                    {user.email}
                  </div>
                ) : null}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <ThemeToggle />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={handleSignOut}
                disabled={signingOut}
                aria-label="Sign out"
                title="Sign out"
                className="h-7 w-7"
              >
                <LogOut className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile header */}
        <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg-sidebar)]/95 backdrop-blur-sm md:hidden">
          <div className="flex h-13 items-center justify-between gap-2 px-4">
            <Link href="/overview">
              <HookLabLogo size="sm" />
            </Link>

            <div className="flex items-center gap-1.5">
              {renderProjectSelector(true)}
              <ThemeToggle />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
                aria-expanded={mobileMenuOpen}
              >
                {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </Button>
            </div>
          </div>

          {mobileMenuOpen ? (
            <div className="animate-fade-in border-t border-[var(--border)] bg-[var(--bg-sidebar)] px-3 py-3">
              <nav aria-label="Mobile navigation">{renderNavItems()}</nav>
              <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3">
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-[var(--fg)]">{userDisplay}</div>
                  <div className="truncate font-mono text-[10px] text-[var(--fg-muted)]">
                    {user.email}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="danger"
                  size="xs"
                  onClick={handleSignOut}
                  disabled={signingOut}
                >
                  <LogOut className="h-3 w-3" />
                  <span>Sign out</span>
                </Button>
              </div>
            </div>
          ) : null}
        </header>

        {!isOnline ? (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/35 bg-amber-500/10 px-4 py-2 text-xs text-amber-300"
          >
            <div className="flex items-center gap-2">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              <span>
                <strong className="font-semibold">You are offline.</strong> Live webhook streaming
                and replay requests are paused until your connection returns.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                if (typeof navigator !== 'undefined' && navigator.onLine) {
                  setIsOnline(true);
                  router.refresh();
                }
              }}
              className="inline-flex items-center gap-1 rounded border border-amber-500/40 px-2 py-0.5 text-[11px] font-medium text-amber-200 transition-colors hover:bg-amber-500/15"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Check connection</span>
            </button>
          </div>
        ) : reconnectedNotice ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-2 border-b border-emerald-500/35 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-300"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>Back online — live updates and replay actions are active again.</span>
            </div>
            <button
              type="button"
              onClick={() => setReconnectedNotice(false)}
              aria-label="Dismiss online notice"
              className="rounded p-0.5 text-emerald-300 hover:text-emerald-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
