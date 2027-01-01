'use client';

import type { ReplayPolicyMode } from '@hooklab/shared';
import {
  AlertCircle,
  ArrowLeft,
  Binary,
  CheckCircle2,
  CopyPlus,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  Lock,
  Play,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { DeliveryAttemptsTimeline } from '@/components/events/delivery-attempts-timeline';
import { JsonTreeViewer } from '@/components/events/json-tree-viewer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { MethodBadge } from '@/components/ui/method-badge';
import {
  buildEventCurlCommand,
  formatBytes,
  formatExactTime,
  formatHexDump,
  formatPreciseUtc,
  formatRelativeTime,
  tryParseJson,
} from '@/lib/format';
import type { DeliveryAttemptDto, EventDetailDto } from '@/lib/types';
import { cn } from '@/lib/utils';

type InspectorTab = 'body' | 'headers' | 'query' | 'attempts' | 'metadata';
type BinaryViewMode = 'hex' | 'base64';

interface EventInspectorProps {
  event: EventDetailDto | null;
  loading: boolean;
  error: string | null;
  attempts?: DeliveryAttemptDto[];
  attemptsLoading?: boolean;
  attemptsError?: string | null;
  replayPolicyMode?: ReplayPolicyMode | null;
  onRefreshAttempts?: () => void;
  includeSensitive: boolean;
  onToggleIncludeSensitive: () => void;
  onDelete: (eventId: string) => Promise<void>;
  onDuplicate?: (eventId: string) => Promise<void>;
  onBack?: () => void;
  standaloneHref?: string;
  layout?: 'stacked' | 'two-column';
}

export function EventInspector({
  event,
  loading,
  error,
  attempts = [],
  attemptsLoading = false,
  attemptsError = null,
  replayPolicyMode = null,
  onRefreshAttempts,
  includeSensitive,
  onToggleIncludeSensitive,
  onDelete,
  onDuplicate,
  onBack,
  standaloneHref,
  layout = 'stacked',
}: EventInspectorProps) {
  const [activeTab, setActiveTab] = React.useState<InspectorTab>('body');
  const [binaryViewMode, setBinaryViewMode] = React.useState<BinaryViewMode>('hex');
  const [headerSearch, setHeaderSearch] = React.useState('');
  const [deleteDialogOpen, setDeleteDialogOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [duplicating, setDuplicating] = React.useState(false);
  const [duplicateError, setDuplicateError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setHeaderSearch('');
    setDeleteError(null);
    setDuplicateError(null);
  }, [event?.id]);

  React.useEffect(() => {
    if (layout === 'two-column' && activeTab === 'attempts') {
      setActiveTab('body');
    }
  }, [layout, activeTab]);

  const parsedJson = React.useMemo(() => {
    if (!event || event.isBinary) {
      return { ok: false as const };
    }
    return tryParseJson(event.body);
  }, [event]);

  const hexDump = React.useMemo(() => {
    if (!event || !event.isBinary) {
      return null;
    }
    return formatHexDump(event.body);
  }, [event]);

  const headerEntries = React.useMemo(() => {
    if (!event) {
      return [];
    }
    const entries = Object.entries(event.headers).sort(([a], [b]) => a.localeCompare(b));
    const q = headerSearch.trim().toLowerCase();
    if (!q) {
      return entries;
    }
    return entries.filter(([key, val]) => {
      const joined = Array.isArray(val) ? val.join(' ') : val;
      return key.toLowerCase().includes(q) || joined.toLowerCase().includes(q);
    });
  }, [event, headerSearch]);

  const queryEntries = React.useMemo(() => {
    if (!event) {
      return [];
    }
    return Object.entries(event.query).sort(([a], [b]) => a.localeCompare(b));
  }, [event]);

  const redactedKeySet = React.useMemo(() => {
    return new Set((event?.redactedHeaderKeys ?? []).map((key) => key.toLowerCase()));
  }, [event]);

  const rawHttpPreview = React.useMemo(() => {
    if (!event) {
      return '';
    }
    const querySearch = new URLSearchParams();
    for (const [k, v] of Object.entries(event.query)) {
      if (Array.isArray(v)) {
        v.forEach((item) => querySearch.append(k, item));
      } else {
        querySearch.append(k, v);
      }
    }
    const qs = querySearch.toString();
    const target = qs ? `${event.path}?${qs}` : event.path;
    const headerLines = Object.entries(event.headers).flatMap(([k, v]) =>
      (Array.isArray(v) ? v : [v]).map((val) => `${k}: ${val}`),
    );
    const bodyText = event.isBinary
      ? `[binary payload: ${event.bodySize} bytes, base64]\n${event.body}`
      : event.body;
    return [`${event.method} ${target} HTTP/1.1`, ...headerLines, '', bodyText].join('\n');
  }, [event]);

  const handleConfirmDelete = async () => {
    if (!event) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDelete(event.id);
      setDeleteDialogOpen(false);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete event.');
    } finally {
      setDeleting(false);
    }
  };

  const handleDuplicate = async () => {
    if (!event || !onDuplicate) {
      return;
    }
    setDuplicating(true);
    setDuplicateError(null);
    try {
      await onDuplicate(event.id);
    } catch (err) {
      setDuplicateError(err instanceof Error ? err.message : 'Failed to duplicate event.');
    } finally {
      setDuplicating(false);
    }
  };

  if (loading && !event) {
    return (
      <div className="flex h-full min-h-[420px] flex-col p-6">
        <div className="space-y-3">
          <div className="h-5 w-48 animate-pulse rounded bg-[var(--bg-muted)]" />
          <div className="h-4 w-72 animate-pulse rounded bg-[var(--bg-muted)]" />
          <div className="mt-6 h-64 w-full animate-pulse rounded-lg border border-[var(--border)] bg-[var(--bg-muted)]/40" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full min-h-[420px] flex-col items-center justify-center p-6 text-center">
        {onBack ? (
          <Button type="button" variant="outline" size="sm" onClick={onBack} className="mb-4">
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to events</span>
          </Button>
        ) : null}
        <AlertCircle className="h-7 w-7 text-rose-400" />
        <p className="mt-3 text-sm font-medium text-[var(--fg)]">Unable to load event</p>
        <p className="mt-1 max-w-sm text-xs text-[var(--fg-muted)]">{error}</p>
      </div>
    );
  }

  if (!event) {
    return (
      <div className="flex h-full min-h-[420px] flex-col items-center justify-center p-8 text-center">
        <span className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-muted)] text-[var(--fg-muted)]">
          <FileCode2 className="h-5 w-5" />
        </span>
        <p className="mt-3 text-sm font-medium text-[var(--fg)]">Select an event to inspect</p>
        <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--fg-muted)]">
          Choose any captured webhook from the inbox to explore its JSON tree, headers, query
          parameters, and metadata.
        </p>
      </div>
    );
  }

  const curlCommand = buildEventCurlCommand(event);
  const headerCount = Object.keys(event.headers).length;
  const queryCount = queryEntries.length;

  return (
    <div className="flex h-full flex-col">
      {/* Inspector Header */}
      <div className="border-b border-[var(--border)] bg-[var(--bg-elevated)] px-5 py-4">
        {onBack ? (
          <div className="mb-3 lg:hidden">
            <Button type="button" variant="ghost" size="xs" onClick={onBack} className="-ml-2">
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to inbox</span>
            </Button>
          </div>
        ) : null}

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <MethodBadge method={event.method} />
              <h2 className="truncate text-base font-semibold tracking-tight text-[var(--fg)]">
                {event.detectedEventType ?? event.path}
              </h2>
              {event.isBinary ? (
                <Badge variant="warning">
                  <Binary className="h-3 w-3" />
                  <span>Binary</span>
                </Badge>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--fg-muted)]">
              <span className="font-medium text-[var(--fg-secondary)]">{event.endpointName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums" title={formatPreciseUtc(event.receivedAt)}>
                {formatExactTime(event.receivedAt)} ({formatRelativeTime(event.receivedAt)})
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatBytes(event.bodySize)}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <code className="rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--fg-muted)]">
                {event.id}
              </code>
              <CopyButton value={event.id} title="Copy Event ID" variant="ghost" />
              {event.contentType ? (
                <Badge variant="muted" className="max-w-[220px] truncate">
                  {event.contentType}
                </Badge>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {event.body.length > 0 ? <CopyButton value={event.body} label="Copy Body" /> : null}
            <CopyButton value={curlCommand} label="Copy cURL" />
            {onDuplicate ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => void handleDuplicate()}
                disabled={duplicating}
                title="Create an editable synthetic copy of this event"
              >
                <CopyPlus className="h-3 w-3" />
                <span>{duplicating ? 'Duplicating...' : 'Duplicate'}</span>
              </Button>
            ) : null}
            <Button asChild size="xs" title="Open Replay Workbench">
              <Link href={`/events/${event.id}/replay`}>
                <Play className="h-3 w-3" />
                <span>Replay</span>
              </Link>
            </Button>
            {standaloneHref ? (
              <Button
                asChild
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                title="Open permalink"
              >
                <Link href={standaloneHref} aria-label="Open event permalink">
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-[var(--fg-muted)] hover:text-rose-400"
              onClick={() => setDeleteDialogOpen(true)}
              aria-label="Delete event"
              title="Delete event"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {duplicateError ? (
          <div
            role="alert"
            className="mt-3 flex items-center justify-between gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-400"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{duplicateError}</span>
            </span>
            <button
              type="button"
              onClick={() => setDuplicateError(null)}
              aria-label="Dismiss duplicate error"
              className="text-rose-400 hover:text-rose-300"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        {/* Segmented Inspector Tabs (shown in header when stacked) */}
        {layout === 'stacked' ? (
          <div className="mt-4 flex flex-wrap items-center gap-1 border-t border-[var(--border)] pt-3">
            {(
              [
                {
                  key: 'body',
                  label: 'Body',
                  badge: parsedJson.ok ? 'JSON' : event.isBinary ? 'BIN' : 'TEXT',
                },
                { key: 'headers', label: 'Headers', badge: String(headerCount) },
                { key: 'query', label: 'Query', badge: String(queryCount) },
                {
                  key: 'attempts',
                  label: 'Attempts',
                  badge: attemptsLoading && attempts.length === 0 ? '…' : String(attempts.length),
                },
                { key: 'metadata', label: 'Raw & Metadata' },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                    active
                      ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                      : 'text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]',
                  )}
                >
                  <span>{tab.label}</span>
                  {'badge' in tab ? (
                    <span className="rounded bg-[var(--bg)] px-1 py-0.2 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                      {tab.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Main Content Area */}
      {(() => {
        const metadataRows = [
          ['Event ID', event.id],
          ['Endpoint', `${event.endpointName} (${event.endpointId})`],
          ['Method & Path', `${event.method} ${event.path}`],
          ['Detected Event Type', event.detectedEventType ?? '—'],
          ['Content-Type', event.contentType ?? '—'],
          ['Source IP', event.sourceIp ?? 'Not recorded'],
          [
            'Body Size',
            `${event.bodySize.toLocaleString()} bytes (${formatBytes(event.bodySize)})`,
          ],
          ['Body Encoding', event.bodyEncoding],
          ['Body SHA-256', event.bodySha256],
          ['Received (UTC)', formatPreciseUtc(event.receivedAt)],
        ] as const;

        const rawRequestPanel = (
          <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
            <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-muted)]/40 px-3.5 py-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-[var(--fg-secondary)]">
                <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                <span>Sanitized HTTP Request Preview</span>
              </span>
              <CopyButton value={rawHttpPreview} label="Copy Raw" />
            </div>
            <pre className="max-h-96 overflow-auto p-3.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-[var(--fg-muted)]">
              {rawHttpPreview}
            </pre>
          </div>
        );

        const tabPanels = (
          <>
            {activeTab === 'body' ? (
              <div className="space-y-3">
                {event.isBinary ? (
                  <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg-muted)]/40 px-3 py-2">
                      <div className="flex items-center gap-2 text-xs text-amber-400">
                        <Binary className="h-4 w-4 shrink-0" />
                        <span>Binary payload ({formatBytes(event.bodySize)})</span>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] p-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => setBinaryViewMode('hex')}
                            className={cn(
                              'rounded px-2 py-0.5 font-medium transition-colors',
                              binaryViewMode === 'hex'
                                ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                                : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
                            )}
                          >
                            Hex Dump
                          </button>
                          <button
                            type="button"
                            onClick={() => setBinaryViewMode('base64')}
                            className={cn(
                              'rounded px-2 py-0.5 font-medium transition-colors',
                              binaryViewMode === 'base64'
                                ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                                : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
                            )}
                          >
                            Base64
                          </button>
                        </div>
                        <CopyButton value={event.body} label="Copy Base64" />
                      </div>
                    </div>

                    {binaryViewMode === 'hex' && hexDump ? (
                      <div className="p-3">
                        <pre className="max-h-96 overflow-auto font-mono text-[11px] leading-[1.6] text-[var(--fg-secondary)]">
                          {hexDump.lines.length > 0 ? hexDump.lines.join('\n') : '(empty)'}
                        </pre>
                        {hexDump.truncated ? (
                          <p className="mt-2 font-mono text-[11px] text-[var(--fg-muted)]">
                            Showing first {formatBytes(hexDump.shownBytes)} of{' '}
                            {formatBytes(hexDump.totalBytes)}.
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <pre className="max-h-96 overflow-auto p-3 font-mono text-xs break-all text-[var(--fg-secondary)]">
                        {event.body || '(empty)'}
                      </pre>
                    )}
                  </div>
                ) : event.body.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--border-strong)] p-8 text-center">
                    <p className="text-xs font-medium text-[var(--fg-secondary)]">
                      Empty request body
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-[var(--fg-muted)]">
                      0 bytes received on {event.method} {event.path}
                    </p>
                  </div>
                ) : parsedJson.ok ? (
                  <JsonTreeViewer value={parsedJson.value} rawText={event.body} />
                ) : (
                  <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
                    <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-muted)]/40 px-3 py-2">
                      <span className="font-mono text-[11px] text-[var(--fg-muted)]">
                        Raw {event.contentType ?? 'text/plain'} · {formatBytes(event.bodySize)}
                      </span>
                      <CopyButton value={event.body} label="Copy Body" />
                    </div>
                    <pre className="max-h-[540px] overflow-auto p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all text-[var(--fg-secondary)]">
                      {event.body}
                    </pre>
                  </div>
                )}
              </div>
            ) : null}

            {activeTab === 'headers' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative w-full sm:w-72">
                    <Search className="pointer-events-none absolute top-2 left-2.5 h-4 w-4 text-[var(--fg-muted)]" />
                    <Input
                      type="text"
                      placeholder="Filter headers..."
                      value={headerSearch}
                      onChange={(e) => setHeaderSearch(e.target.value)}
                      className="pr-7 pl-8"
                    />
                    {headerSearch ? (
                      <button
                        type="button"
                        onClick={() => setHeaderSearch('')}
                        aria-label="Clear header search"
                        className="absolute top-2 right-2 text-[var(--fg-muted)] hover:text-[var(--fg)]"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    ) : null}
                  </div>

                  {event.redactedHeaderKeys.length > 0 ? (
                    event.canRevealSensitiveHeaders ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={onToggleIncludeSensitive}
                      >
                        {includeSensitive ? (
                          <>
                            <EyeOff className="h-3.5 w-3.5" />
                            <span>Mask sensitive headers</span>
                          </>
                        ) : (
                          <>
                            <Eye className="h-3.5 w-3.5" />
                            <span>Reveal sensitive headers</span>
                          </>
                        )}
                      </Button>
                    ) : (
                      <Link
                        href="/settings"
                        className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-[11px] text-[var(--fg-muted)] transition-colors hover:text-[var(--fg)]"
                      >
                        <Lock className="h-3 w-3 text-emerald-400" />
                        <span>Sensitive headers masked by project policy</span>
                      </Link>
                    )
                  ) : null}
                </div>

                {headerEntries.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--border-strong)] p-8 text-center text-xs text-[var(--fg-muted)]">
                    {headerCount === 0
                      ? 'No HTTP headers recorded.'
                      : 'No headers match your search filter.'}
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--border)] bg-[var(--bg-muted)]/40 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                          <th className="w-1/3 px-3.5 py-2">Header</th>
                          <th className="px-3.5 py-2">Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]">
                        {headerEntries.map(([key, val]) => {
                          const values = Array.isArray(val) ? val : [val];
                          const isRedactedKey = redactedKeySet.has(key.toLowerCase());

                          return (
                            <tr key={key} className="hover:bg-[var(--bg-muted)]/30">
                              <td className="px-3.5 py-2 align-top font-mono text-[var(--json-key)]">
                                <div className="flex items-center gap-1.5">
                                  <span className="break-all">{key}</span>
                                  {isRedactedKey ? (
                                    <span title="Sensitive header key">
                                      <Lock className="h-3 w-3 shrink-0 text-[var(--fg-muted)]" />
                                    </span>
                                  ) : null}
                                </div>
                              </td>
                              <td className="px-3.5 py-2 align-top font-mono text-[var(--fg-secondary)]">
                                <div className="space-y-1">
                                  {values.map((item, idx) => (
                                    <div
                                      key={idx}
                                      className="flex items-start justify-between gap-2"
                                    >
                                      <span className="break-all">
                                        {item === '[REDACTED]' ? (
                                          <Badge variant="muted">[REDACTED]</Badge>
                                        ) : (
                                          item
                                        )}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : null}

            {activeTab === 'query' ? (
              queryEntries.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--border-strong)] p-8 text-center text-xs text-[var(--fg-muted)]">
                  No query parameters were sent with this request.
                </div>
              ) : (
                <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border)] bg-[var(--bg-muted)]/40 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                        <th className="w-1/3 px-3.5 py-2">Parameter</th>
                        <th className="px-3.5 py-2">Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {queryEntries.map(([key, val]) => {
                        const values = Array.isArray(val) ? val : [val];
                        return (
                          <tr key={key} className="hover:bg-[var(--bg-muted)]/30">
                            <td className="px-3.5 py-2 align-top font-mono text-[var(--json-key)] break-all">
                              {key}
                            </td>
                            <td className="px-3.5 py-2 align-top font-mono text-[var(--fg-secondary)]">
                              {values.map((item, idx) => (
                                <div key={idx} className="break-all">
                                  {item}
                                </div>
                              ))}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            ) : null}

            {activeTab === 'attempts' && layout === 'stacked' ? (
              <DeliveryAttemptsTimeline
                eventId={event.id}
                attempts={attempts}
                loading={attemptsLoading}
                error={attemptsError}
                policyMode={replayPolicyMode}
                onRefresh={onRefreshAttempts}
                variant="full"
              />
            ) : null}

            {activeTab === 'metadata' ? (
              layout === 'two-column' ? (
                rawRequestPanel
              ) : (
                <div className="space-y-5">
                  <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
                    <dl className="divide-y divide-[var(--border)] text-xs">
                      {metadataRows.map(([label, val]) => (
                        <div
                          key={label}
                          className="grid grid-cols-1 gap-1 px-3.5 py-2.5 sm:grid-cols-3"
                        >
                          <dt className="font-medium text-[var(--fg-muted)]">{label}</dt>
                          <dd className="font-mono text-[var(--fg-secondary)] break-all sm:col-span-2">
                            {val}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>

                  {rawRequestPanel}

                  <div className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-xs text-[var(--fg-muted)]">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span>
                      Raw request bytes are stored losslessly and preserved immutably for future
                      replay attempts.
                    </span>
                  </div>
                </div>
              )
            ) : null}
          </>
        );

        if (layout === 'two-column') {
          return (
            <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] xl:grid-cols-[380px_minmax(0,1fr)]">
              {/* Left Column: Overview Metadata + Attempts */}
              <aside
                aria-label="Event metadata and attempts"
                className="space-y-4 overflow-y-auto border-b border-[var(--border)] bg-[var(--bg-sidebar)] p-4 lg:border-r lg:border-b-0"
              >
                <div className="space-y-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    Overview Metadata
                  </h3>
                  <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
                    <dl className="divide-y divide-[var(--border)] text-xs">
                      {metadataRows.map(([label, val]) => (
                        <div
                          key={label}
                          className="grid grid-cols-[110px_minmax(0,1fr)] items-baseline gap-2 px-3 py-1.5"
                        >
                          <dt className="text-[11px] font-medium text-[var(--fg-muted)]">
                            {label}
                          </dt>
                          <dd className="font-mono text-[11px] text-[var(--fg-secondary)] break-all">
                            {val}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                        Delivery Attempts
                      </h3>
                      <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
                        {attempts.length}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-1">
                      {onRefreshAttempts ? (
                        <button
                          type="button"
                          onClick={onRefreshAttempts}
                          disabled={attemptsLoading}
                          aria-label="Refresh delivery attempts"
                          title="Refresh delivery attempts"
                          className="rounded p-1 text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--fg)] disabled:opacity-50"
                        >
                          <RefreshCw className={cn('h-3 w-3', attemptsLoading && 'animate-spin')} />
                        </button>
                      ) : null}
                      <Link
                        href={`/events/${event.id}/replay`}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-emerald-400 transition-colors hover:bg-emerald-500/10"
                      >
                        <Play className="h-2.5 w-2.5" />
                        <span>Replay</span>
                      </Link>
                    </div>
                  </div>
                  <DeliveryAttemptsTimeline
                    eventId={event.id}
                    attempts={attempts}
                    loading={attemptsLoading}
                    error={attemptsError}
                    policyMode={replayPolicyMode}
                    onRefresh={onRefreshAttempts}
                    variant="compact"
                  />
                </div>

                <div className="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-[11px] leading-relaxed text-[var(--fg-muted)]">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>
                    Raw request bytes are stored losslessly and preserved immutably for replay.
                  </span>
                </div>
              </aside>

              {/* Right Column: Body / Headers / Query / Raw Tabs */}
              <div className="flex min-h-0 flex-col bg-[var(--bg)]">
                <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-5 py-2.5">
                  {(
                    [
                      {
                        key: 'body',
                        label: 'Body',
                        badge: parsedJson.ok ? 'JSON' : event.isBinary ? 'BIN' : 'TEXT',
                      },
                      { key: 'headers', label: 'Headers', badge: String(headerCount) },
                      { key: 'query', label: 'Query', badge: String(queryCount) },
                      { key: 'metadata', label: 'Raw' },
                    ] as const
                  ).map((tab) => {
                    const active = activeTab === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setActiveTab(tab.key)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                          active
                            ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                            : 'text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]',
                        )}
                      >
                        <span>{tab.label}</span>
                        {'badge' in tab ? (
                          <span className="rounded bg-[var(--bg)] px-1 py-0.2 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                            {tab.badge}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                <div className="flex-1 overflow-y-auto p-5">{tabPanels}</div>
              </div>
            </div>
          );
        }

        return <div className="flex-1 overflow-y-auto p-5">{tabPanels}</div>;
      })()}

      <Dialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          if (!deleting) {
            setDeleteDialogOpen(open);
          }
        }}
        title="Delete captured event?"
        description="This permanently removes the event record and stored raw payload."
      >
        <div className="space-y-4">
          {deleteError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{deleteError}</span>
            </div>
          ) : null}
          <p className="font-mono text-xs text-[var(--fg-muted)]">
            {event.method} {event.detectedEventType ?? event.path} ({event.id.slice(0, 8)})
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteDialogOpen(false)}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="dangerSolid"
              onClick={handleConfirmDelete}
              disabled={deleting}
            >
              {deleting ? 'Deleting...' : 'Delete Event'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
