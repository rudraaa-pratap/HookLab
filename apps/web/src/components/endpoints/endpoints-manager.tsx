'use client';

import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  Search,
  Terminal,
  Webhook,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { CreateEndpointDialog } from '@/components/endpoints/create-endpoint-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { StatusDot } from '@/components/ui/status-dot';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { formatExactTime, formatRelativeTime, maskCaptureUrl } from '@/lib/format';
import type { EndpointDto, ProjectDto } from '@/lib/types';
import { cn } from '@/lib/utils';

type StatusFilter = 'all' | 'active' | 'revoked';

interface EndpointsManagerProps {
  project: ProjectDto;
  initialEndpoints: EndpointDto[];
}

export function EndpointsManager({ project, initialEndpoints }: EndpointsManagerProps) {
  const router = useRouter();
  const [endpoints, setEndpoints] = React.useState<EndpointDto[]>(initialEndpoints);
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>('all');
  const [search, setSearch] = React.useState('');
  const [revealedIds, setRevealedIds] = React.useState<Record<string, boolean>>({});
  const [createOpen, setCreateOpen] = React.useState(false);

  const [rotateTarget, setRotateTarget] = React.useState<EndpointDto | null>(null);
  const [rotatedResult, setRotatedResult] = React.useState<EndpointDto | null>(null);
  const [rotateError, setRotateError] = React.useState<string | null>(null);
  const [rotating, setRotating] = React.useState(false);

  const [revokeTarget, setRevokeTarget] = React.useState<EndpointDto | null>(null);
  const [revokeError, setRevokeError] = React.useState<string | null>(null);
  const [revoking, setRevoking] = React.useState(false);

  React.useEffect(() => {
    setEndpoints(initialEndpoints);
  }, [initialEndpoints]);

  const activeCount = endpoints.filter((item) => item.isActive).length;
  const revokedCount = endpoints.length - activeCount;

  const filteredEndpoints = React.useMemo(() => {
    const query = search.trim().toLowerCase();
    return endpoints.filter((item) => {
      if (statusFilter === 'active' && !item.isActive) {
        return false;
      }
      if (statusFilter === 'revoked' && item.isActive) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        item.name.toLowerCase().includes(query) || item.tokenPrefix.toLowerCase().includes(query)
      );
    });
  }, [endpoints, statusFilter, search]);

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const openRotateDialog = (endpoint: EndpointDto) => {
    setRotateTarget(endpoint);
    setRotatedResult(null);
    setRotateError(null);
  };

  const closeRotateDialog = (open: boolean) => {
    if (!open) {
      setRotateTarget(null);
      setRotatedResult(null);
      setRotateError(null);
      setRotating(false);
    }
  };

  const handleConfirmRotate = async () => {
    if (!rotateTarget) {
      return;
    }
    setRotateError(null);
    setRotating(true);
    try {
      const data = await apiRequest<{ ok: true; endpoint: EndpointDto }>(
        `/api/v1/endpoints/${rotateTarget.id}/rotate`,
        { method: 'POST' },
      );
      setEndpoints((prev) =>
        prev.map((item) => (item.id === data.endpoint.id ? data.endpoint : item)),
      );
      setRotatedResult(data.endpoint);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setRotateError(err.message);
      } else {
        setRotateError('Failed to rotate endpoint token.');
      }
    } finally {
      setRotating(false);
    }
  };

  const openRevokeDialog = (endpoint: EndpointDto) => {
    setRevokeTarget(endpoint);
    setRevokeError(null);
  };

  const closeRevokeDialog = (open: boolean) => {
    if (!open) {
      setRevokeTarget(null);
      setRevokeError(null);
      setRevoking(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) {
      return;
    }
    setRevokeError(null);
    setRevoking(true);
    try {
      const data = await apiRequest<{ ok: true; endpoint: EndpointDto }>(
        `/api/v1/endpoints/${revokeTarget.id}/revoke`,
        { method: 'POST' },
      );
      setEndpoints((prev) =>
        prev.map((item) => (item.id === data.endpoint.id ? data.endpoint : item)),
      );
      closeRevokeDialog(false);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setRevokeError(err.message);
      } else {
        setRevokeError('Failed to revoke endpoint.');
      }
    } finally {
      setRevoking(false);
    }
  };

  const buildCurl = (url: string) =>
    `curl -X POST "${url}" -H "Content-Type: application/json" -d '{"event":"webhook.test"}'`;

  return (
    <div className="animate-fade-in mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-8 sm:py-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--fg)]">Endpoints</h1>
            <Badge>{project.name}</Badge>
          </div>
          <p className="text-xs text-[var(--fg-muted)]">
            <span className="font-mono tabular-nums">{activeCount}</span> active ·{' '}
            <span className="font-mono tabular-nums">{revokedCount}</span> revoked — Manage secret
            webhook ingestion URLs and token lifecycle.
          </p>
        </div>

        <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="h-3.5 w-3.5" />
          <span>New Endpoint</span>
        </Button>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-0.5 text-xs">
          {(
            [
              { key: 'all', label: 'All', count: endpoints.length },
              { key: 'active', label: 'Active', count: activeCount },
              { key: 'revoked', label: 'Revoked', count: revokedCount },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors',
                statusFilter === tab.key
                  ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                  : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
              )}
            >
              <span>{tab.label}</span>
              <span className="font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-2 left-2.5 h-4 w-4 text-[var(--fg-muted)]" />
          <Input
            type="text"
            placeholder="Filter by name or prefix..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="pr-7 pl-8"
            aria-label="Filter endpoints"
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear filter"
              className="absolute top-2 right-2 text-[var(--fg-muted)] hover:text-[var(--fg)]"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Structured Endpoints Table */}
      {filteredEndpoints.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-6 py-14 text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-muted)] text-[var(--fg-muted)]">
            <Webhook className="h-4 w-4" />
          </span>
          <h2 className="mt-3 text-sm font-medium text-[var(--fg)]">
            {endpoints.length === 0 ? 'No capture endpoints yet' : 'No matching endpoints'}
          </h2>
          <p className="mt-1 max-w-sm text-xs leading-relaxed text-[var(--fg-muted)]">
            {endpoints.length === 0
              ? 'Create your first endpoint to generate a 256-bit secret URL for receiving webhooks.'
              : 'Try clearing your search query or switching status filters.'}
          </p>
          {endpoints.length === 0 ? (
            <Button type="button" size="sm" className="mt-4" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              <span>Create Endpoint</span>
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--bg-muted)]/40 text-[11px] font-medium uppercase tracking-wider text-[var(--fg-muted)]">
                  <th className="px-4 py-2.5">Endpoint</th>
                  <th className="px-4 py-2.5">Capture URL</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Events</th>
                  <th className="px-4 py-2.5">Created</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filteredEndpoints.map((endpoint) => {
                  const revealed = Boolean(revealedIds[endpoint.id]);
                  const displayedUrl =
                    endpoint.captureUrl !== null
                      ? revealed
                        ? endpoint.captureUrl
                        : maskCaptureUrl(endpoint.captureUrl, endpoint.tokenPrefix)
                      : null;

                  return (
                    <tr
                      key={endpoint.id}
                      className="group transition-colors hover:bg-[var(--bg-muted)]/35"
                    >
                      <td className="px-4 py-3 align-middle">
                        <div className="flex items-center gap-2">
                          <StatusDot tone={endpoint.isActive ? 'live' : 'muted'} />
                          <div>
                            <div className="font-medium text-[var(--fg)]">{endpoint.name}</div>
                            <div className="font-mono text-[11px] text-[var(--fg-muted)]">
                              {endpoint.tokenPrefix}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3 align-middle">
                        {endpoint.isActive && displayedUrl && endpoint.captureUrl ? (
                          <div className="flex max-w-md items-center gap-1">
                            <code className="min-w-0 flex-1 truncate rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 font-mono text-xs text-[var(--fg-secondary)]">
                              {displayedUrl}
                            </code>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 shrink-0"
                              onClick={() => toggleReveal(endpoint.id)}
                              aria-label={revealed ? 'Hide capture URL' : 'Reveal capture URL'}
                              title={revealed ? 'Hide capture URL' : 'Reveal capture URL'}
                            >
                              {revealed ? (
                                <EyeOff className="h-3.5 w-3.5" />
                              ) : (
                                <Eye className="h-3.5 w-3.5" />
                              )}
                            </Button>
                            <CopyButton
                              value={endpoint.captureUrl}
                              title="Copy capture URL"
                              className="h-7 w-7 px-0"
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 shrink-0"
                              title="Copy test cURL command"
                              aria-label="Copy test cURL command"
                              onClick={() => {
                                if (endpoint.captureUrl) {
                                  void navigator.clipboard.writeText(
                                    buildCurl(endpoint.captureUrl),
                                  );
                                }
                              }}
                            >
                              <Terminal className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        ) : (
                          <span className="font-mono text-xs text-[var(--fg-muted)]">
                            Revoked — ingestion disabled
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3 align-middle">
                        {endpoint.isActive ? (
                          <Badge variant="success">Active</Badge>
                        ) : (
                          <div className="space-y-0.5">
                            <Badge variant="danger">Revoked</Badge>
                            {endpoint.revokedAt ? (
                              <div
                                className="font-mono text-[10px] text-[var(--fg-muted)]"
                                title={formatExactTime(endpoint.revokedAt)}
                              >
                                {formatRelativeTime(endpoint.revokedAt)}
                              </div>
                            ) : null}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right align-middle font-mono text-xs text-[var(--fg-secondary)] tabular-nums">
                        {endpoint.eventCount.toLocaleString()}
                      </td>

                      <td className="px-4 py-3 align-middle">
                        <span
                          className="font-mono text-xs text-[var(--fg-muted)]"
                          title={formatExactTime(endpoint.createdAt)}
                        >
                          {formatRelativeTime(endpoint.createdAt)}
                        </span>
                      </td>

                      <td className="px-4 py-3 text-right align-middle">
                        {endpoint.isActive ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => openRotateDialog(endpoint)}
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>Rotate</span>
                            </Button>
                            <Button
                              type="button"
                              variant="danger"
                              size="xs"
                              onClick={() => openRevokeDialog(endpoint)}
                            >
                              <Ban className="h-3 w-3" />
                              <span>Revoke</span>
                            </Button>
                          </div>
                        ) : (
                          <span className="font-mono text-xs text-[var(--fg-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked List */}
          <ul className="divide-y divide-[var(--border)] md:hidden">
            {filteredEndpoints.map((endpoint) => {
              const revealed = Boolean(revealedIds[endpoint.id]);
              const displayedUrl =
                endpoint.captureUrl !== null
                  ? revealed
                    ? endpoint.captureUrl
                    : maskCaptureUrl(endpoint.captureUrl, endpoint.tokenPrefix)
                  : null;

              return (
                <li key={endpoint.id} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <StatusDot tone={endpoint.isActive ? 'live' : 'muted'} />
                        <span className="truncate text-sm font-medium">{endpoint.name}</span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[var(--fg-muted)]">
                        {endpoint.tokenPrefix} · {endpoint.eventCount.toLocaleString()} events ·{' '}
                        {formatRelativeTime(endpoint.createdAt)}
                      </div>
                    </div>
                    {endpoint.isActive ? (
                      <Badge variant="success">Active</Badge>
                    ) : (
                      <Badge variant="danger">Revoked</Badge>
                    )}
                  </div>

                  {endpoint.isActive && displayedUrl && endpoint.captureUrl ? (
                    <div className="flex items-center gap-1.5">
                      <code className="min-w-0 flex-1 truncate rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-[11px] text-[var(--fg-secondary)]">
                        {displayedUrl}
                      </code>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 shrink-0"
                        onClick={() => toggleReveal(endpoint.id)}
                        aria-label={revealed ? 'Hide capture URL' : 'Reveal capture URL'}
                      >
                        {revealed ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      <CopyButton value={endpoint.captureUrl} label="Copy" />
                    </div>
                  ) : (
                    <div className="font-mono text-xs text-[var(--fg-muted)]">
                      Revoked — ingestion disabled
                    </div>
                  )}

                  {endpoint.isActive ? (
                    <div className="flex items-center gap-2 pt-0.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => openRotateDialog(endpoint)}
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Rotate</span>
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="xs"
                        onClick={() => openRevokeDialog(endpoint)}
                      >
                        <Ban className="h-3 w-3" />
                        <span>Revoke</span>
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <CreateEndpointDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        projectId={project.id}
        onCreated={(created) => {
          setEndpoints((prev) => [created, ...prev]);
        }}
      />

      <Dialog
        open={rotateTarget !== null}
        onOpenChange={closeRotateDialog}
        title={rotatedResult ? 'Endpoint token rotated' : 'Rotate endpoint token?'}
        description={
          rotatedResult
            ? 'Copy the updated capture URL and update your webhook producer.'
            : rotateTarget
              ? `Rotating "${rotateTarget.name}" immediately invalidates its current capture URL.`
              : undefined
        }
      >
        {rotatedResult ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-md border border-[var(--accent-border)] bg-[var(--accent-muted)] px-3 py-2 text-xs text-emerald-400">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>Previous URL invalidated. New URL is active immediately.</span>
            </div>
            {rotatedResult.captureUrl ? (
              <div className="flex items-center gap-2">
                <code className="block flex-1 overflow-x-auto rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 font-mono text-xs text-[var(--fg)]">
                  {rotatedResult.captureUrl}
                </code>
                <CopyButton value={rotatedResult.captureUrl} label="Copy" />
              </div>
            ) : null}
            <div className="flex justify-end">
              <Button type="button" onClick={() => closeRotateDialog(false)}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {rotateError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{rotateError}</span>
              </div>
            ) : null}
            <p className="text-xs leading-relaxed text-[var(--fg-muted)]">
              Requests sent to the old URL will return <code className="font-mono">404</code>.
              Existing captured events remain preserved in your inbox.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => closeRotateDialog(false)}
                disabled={rotating}
              >
                Cancel
              </Button>
              <Button type="button" onClick={handleConfirmRotate} disabled={rotating}>
                {rotating ? 'Rotating...' : 'Confirm Rotate'}
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog
        open={revokeTarget !== null}
        onOpenChange={closeRevokeDialog}
        title="Revoke capture endpoint?"
        description={
          revokeTarget
            ? `Revoking "${revokeTarget.name}" permanently disables webhook ingestion.`
            : undefined
        }
      >
        <div className="space-y-4">
          {revokeError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{revokeError}</span>
            </div>
          ) : null}
          <p className="text-xs leading-relaxed text-[var(--fg-muted)]">
            Future requests to this endpoint&apos;s URL will return{' '}
            <code className="font-mono">404</code>, and its token cannot be rotated or reactivated.
            Previously captured events remain inspectable until retention expires.
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => closeRevokeDialog(false)}
              disabled={revoking}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="dangerSolid"
              onClick={handleConfirmRevoke}
              disabled={revoking}
            >
              {revoking ? 'Revoking...' : 'Revoke Endpoint'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
