'use client';

import { ArrowUpRight, Inbox, Plus, ShieldCheck, Terminal, Webhook } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { CreateEndpointDialog } from '@/components/endpoints/create-endpoint-dialog';
import { ZeroEndpointOnboarding } from '@/components/endpoints/zero-endpoint-onboarding';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { MethodBadge } from '@/components/ui/method-badge';
import { StatusDot } from '@/components/ui/status-dot';
import { formatBytes, formatExactTime, formatRelativeTime, maskCaptureUrl } from '@/lib/format';
import type { EndpointDto, OverviewResponse, ProjectDto } from '@/lib/types';

interface OverviewViewProps {
  project: ProjectDto;
  overview: OverviewResponse | null;
  endpoints: EndpointDto[];
}

export function OverviewView({ project, overview, endpoints }: OverviewViewProps) {
  const [createOpen, setCreateOpen] = React.useState(false);
  const [endpointsList, setEndpointsList] = React.useState<EndpointDto[]>(endpoints);

  React.useEffect(() => {
    setEndpointsList(endpoints);
  }, [endpoints]);

  const metrics = overview?.metrics ?? {
    totalEvents: 0,
    eventsLast24h: 0,
    activeEndpoints: endpointsList.filter((endpoint) => endpoint.isActive).length,
    revokedEndpoints: endpointsList.filter((endpoint) => !endpoint.isActive).length,
    totalAttempts: 0,
    succeededAttempts: 0,
    failedAttempts: 0,
  };
  const totalAttempts = metrics.totalAttempts ?? 0;
  const succeededAttempts = metrics.succeededAttempts ?? 0;
  const failedAttempts = metrics.failedAttempts ?? 0;
  const recentEvents = overview?.recentEvents ?? [];
  const activeEndpoints = endpointsList.filter((endpoint) => endpoint.isActive);
  const firstEndpointWithUrl = activeEndpoints.find((endpoint) => endpoint.captureUrl !== null);
  const maxEndpointEvents = Math.max(1, ...activeEndpoints.map((endpoint) => endpoint.eventCount));

  const share24h =
    metrics.totalEvents > 0
      ? Math.round((metrics.eventsLast24h / metrics.totalEvents) * 100)
      : null;
  const replaySuccessRate =
    totalAttempts > 0 ? Math.round((succeededAttempts / totalAttempts) * 100) : null;

  return (
    <div className="animate-fade-in mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-8 sm:py-7">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--fg)]">Overview</h1>
            <Badge variant="default">{project.name}</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--fg-muted)]">
            <span>Webhook capture &amp; delivery telemetry</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 font-mono">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              {project.redactSensitiveHeaders ? 'Headers redacted' : 'Unredacted headers'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{project.retentionDays}d retention</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/events">
              <Inbox className="h-3.5 w-3.5" />
              <span>Open Inbox</span>
            </Link>
          </Button>
          <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            <span>Create Endpoint</span>
          </Button>
        </div>
      </div>

      {/* Unified KPI Strip */}
      <section
        aria-label="Project metrics"
        className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--border)] sm:grid-cols-3 lg:grid-cols-6"
      >
        <div className="bg-[var(--bg-elevated)] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--fg-muted)]">
            Total Captured
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold tracking-tight text-[var(--fg)] tabular-nums">
              {metrics.totalEvents.toLocaleString()}
            </span>
            <span className="text-xs text-[var(--fg-muted)]">events</span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--fg-muted)]">
            Within {project.retentionDays}-day window
          </div>
        </div>

        <div className="bg-[var(--bg-elevated)] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--fg-muted)]">
            Last 24 Hours
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold tracking-tight text-[var(--fg)] tabular-nums">
              {metrics.eventsLast24h.toLocaleString()}
            </span>
            {share24h !== null ? (
              <Badge variant="success" className="text-[10px]">
                {share24h}%
              </Badge>
            ) : null}
          </div>
          <div className="mt-1 text-[11px] text-[var(--fg-muted)]">Rolling 24h ingest volume</div>
        </div>

        <div className="bg-[var(--bg-elevated)] p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--fg-muted)]">
            <StatusDot tone="live" />
            <span>Active Endpoints</span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold tracking-tight text-emerald-400 tabular-nums">
              {Math.max(metrics.activeEndpoints, activeEndpoints.length).toLocaleString()}
            </span>
            <span className="text-xs text-[var(--fg-muted)]">listening</span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--fg-muted)]">Ready for HTTP ingestion</div>
        </div>

        <div className="bg-[var(--bg-elevated)] p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--fg-muted)]">
            <StatusDot tone="muted" />
            <span>Revoked</span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold tracking-tight text-[var(--fg)] tabular-nums">
              {metrics.revokedEndpoints.toLocaleString()}
            </span>
            <span className="text-xs text-[var(--fg-muted)]">disabled</span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--fg-muted)]">Historical events retained</div>
        </div>

        <div className="bg-[var(--bg-elevated)] p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--fg-muted)]">
            <StatusDot tone="live" />
            <span>Replays Passed</span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold tracking-tight text-emerald-400 tabular-nums">
              {succeededAttempts.toLocaleString()}
            </span>
            {replaySuccessRate !== null ? (
              <Badge variant="success" className="text-[10px]">
                {replaySuccessRate}%
              </Badge>
            ) : null}
          </div>
          <div className="mt-1 text-[11px] text-[var(--fg-muted)]">
            of {totalAttempts.toLocaleString()} {totalAttempts === 1 ? 'attempt' : 'attempts'}
          </div>
        </div>

        <div className="bg-[var(--bg-elevated)] p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--fg-muted)]">
            <StatusDot tone={failedAttempts > 0 ? 'danger' : 'muted'} />
            <span>Replays Failed</span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`font-mono text-2xl font-semibold tracking-tight tabular-nums ${
                failedAttempts > 0 ? 'text-rose-400' : 'text-[var(--fg)]'
              }`}
            >
              {failedAttempts.toLocaleString()}
            </span>
            <span className="text-xs text-[var(--fg-muted)]">failed</span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--fg-muted)]">SSRF, timeout, or non-2xx</div>
        </div>
      </section>

      {endpointsList.length === 0 ? (
        <ZeroEndpointOnboarding
          projectId={project.id}
          projectName={project.name}
          variant="overview"
          onEndpointCreated={(created) => {
            setEndpointsList((prev) => [created, ...prev]);
          }}
        />
      ) : null}

      {/* Two-Column Operational Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Active Endpoints Panel */}
        <section className="flex flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] lg:col-span-5">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
            <div className="flex items-center gap-2">
              <Webhook className="h-4 w-4 text-emerald-400" />
              <h2 className="text-[13px] font-semibold tracking-tight">Capture Endpoints</h2>
            </div>
            <Link
              href="/endpoints"
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fg-muted)] transition-colors hover:text-[var(--fg)]"
            >
              <span>Manage all</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="flex-1">
            {activeEndpoints.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-muted)] text-[var(--fg-muted)]">
                  <Webhook className="h-4 w-4" />
                </span>
                <p className="mt-3 text-sm font-medium text-[var(--fg)]">
                  No active capture endpoints
                </p>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--fg-muted)]">
                  Generate a secret capture URL to receive webhooks from Stripe, GitHub, or any
                  service.
                </p>
                <Button
                  type="button"
                  size="sm"
                  className="mt-4"
                  onClick={() => setCreateOpen(true)}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Create Endpoint</span>
                </Button>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {activeEndpoints.slice(0, 6).map((endpoint) => {
                  const barWidth = Math.max(
                    endpoint.eventCount > 0 ? 8 : 0,
                    Math.round((endpoint.eventCount / maxEndpointEvents) * 100),
                  );

                  return (
                    <li
                      key={endpoint.id}
                      className="px-4 py-3 transition-colors hover:bg-[var(--bg-muted)]/40"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <StatusDot tone="live" />
                            <span className="truncate text-[13px] font-medium text-[var(--fg)]">
                              {endpoint.name}
                            </span>
                          </div>
                          <div className="mt-1 truncate font-mono text-[11px] text-[var(--fg-muted)]">
                            {endpoint.captureUrl
                              ? maskCaptureUrl(endpoint.captureUrl, endpoint.tokenPrefix)
                              : endpoint.tokenPrefix}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span className="font-mono text-xs text-[var(--fg-secondary)] tabular-nums">
                            {endpoint.eventCount.toLocaleString()}
                          </span>
                          {endpoint.captureUrl ? (
                            <CopyButton value={endpoint.captureUrl} title="Copy capture URL" />
                          ) : null}
                        </div>
                      </div>

                      <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]">
                        <div
                          className="h-full rounded-full bg-emerald-500/65 transition-all duration-300"
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Recent Activity Panel */}
        <section className="flex flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] lg:col-span-7">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
            <div className="flex items-center gap-2">
              <Inbox className="h-4 w-4 text-emerald-400" />
              <h2 className="text-[13px] font-semibold tracking-tight">Recent Deliveries</h2>
            </div>
            <Link
              href="/events"
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fg-muted)] transition-colors hover:text-[var(--fg)]"
            >
              <span>Inspect inbox</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="flex-1">
            {recentEvents.length === 0 ? (
              <div className="px-5 py-8">
                <div className="flex flex-col items-center text-center">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-muted)] text-[var(--fg-muted)]">
                    <Inbox className="h-4 w-4" />
                  </span>
                  <p className="mt-3 text-sm font-medium text-[var(--fg)]">
                    Waiting for incoming webhooks
                  </p>
                  <p className="mt-1 max-w-sm text-xs leading-relaxed text-[var(--fg-muted)]">
                    {firstEndpointWithUrl
                      ? 'Send a test POST request to your active endpoint to see live inspection in action.'
                      : 'Create an endpoint first, then send any HTTP request to inspect headers and JSON payloads.'}
                  </p>
                </div>
                {firstEndpointWithUrl?.captureUrl ? (
                  <div className="mt-5 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-[var(--fg-secondary)]">
                        <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                        <span>{firstEndpointWithUrl.name}</span>
                      </span>
                      <CopyButton
                        value={`curl -X POST "${firstEndpointWithUrl.captureUrl}" -H "Content-Type: application/json" -d '{"event":"invoice.paid","amount":4200}'`}
                        label="Copy cURL"
                        variant="ghost"
                      />
                    </div>
                    <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-[var(--fg-muted)]">
                      {`curl -X POST "${firstEndpointWithUrl.captureUrl}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"event":"invoice.paid","amount":4200}'`}
                    </pre>
                  </div>
                ) : null}
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {recentEvents.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={`/events?eventId=${encodeURIComponent(item.id)}`}
                      className="group flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-[var(--bg-muted)]/60"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <MethodBadge method={item.method} compact />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-[13px] font-medium text-[var(--fg)] group-hover:text-emerald-400">
                              {item.detectedEventType ?? item.path}
                            </span>
                            <span className="truncate font-mono text-[11px] text-[var(--fg-muted)]">
                              {item.endpointName}
                            </span>
                          </div>
                          <div className="truncate font-mono text-[11px] text-[var(--fg-muted)]">
                            {item.id.slice(0, 8)} · {item.path}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                        <div className="text-[var(--fg-secondary)]">
                          {formatBytes(item.bodySize)}
                        </div>
                        <div
                          className="text-[var(--fg-muted)]"
                          title={formatExactTime(item.receivedAt)}
                        >
                          {formatRelativeTime(item.receivedAt)}
                        </div>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      <CreateEndpointDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        projectId={project.id}
        onCreated={(created) => {
          setEndpointsList((prev) => [created, ...prev]);
        }}
      />
    </div>
  );
}
