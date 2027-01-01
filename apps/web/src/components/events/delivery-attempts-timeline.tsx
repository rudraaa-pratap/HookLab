'use client';

import { type ReplayPolicyMode, RESPONSE_PREVIEW_MAX_BYTES } from '@hooklab/shared';
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Clock,
  History,
  Play,
  RefreshCw,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { JsonTreeViewer } from '@/components/events/json-tree-viewer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { MethodBadge } from '@/components/ui/method-badge';
import {
  formatBytes,
  formatErrorCategoryLabel,
  formatExactTime,
  formatPreciseUtc,
  formatRelativeTime,
  getHttpStatusBadgeVariant,
  tryParseJson,
} from '@/lib/format';
import type { DeliveryAttemptDto } from '@/lib/types';
import { cn } from '@/lib/utils';

type AttemptDetailTab = 'body' | 'responseHeaders' | 'sentHeaders';

interface DeliveryAttemptsTimelineProps {
  eventId: string;
  attempts: DeliveryAttemptDto[];
  loading: boolean;
  error: string | null;
  policyMode?: ReplayPolicyMode | null;
  onRefresh?: () => void;
  variant?: 'full' | 'compact';
}

function getUtf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).byteLength;
  }
  return value.length;
}

function AttemptDetailBody({
  attempt,
  compact,
}: {
  attempt: DeliveryAttemptDto;
  compact: boolean;
}) {
  const [detailTab, setDetailTab] = React.useState<AttemptDetailTab>('body');

  const responseParsed = React.useMemo(() => {
    if (!attempt.responseBodyPreview) {
      return { ok: false as const };
    }
    return tryParseJson(attempt.responseBodyPreview);
  }, [attempt.responseBodyPreview]);

  const responseHeaderEntries = React.useMemo(() => {
    if (!attempt.responseHeaders) {
      return [];
    }
    return Object.entries(attempt.responseHeaders).sort(([a], [b]) => a.localeCompare(b));
  }, [attempt.responseHeaders]);

  const sentHeaderEntries = React.useMemo(() => {
    return Object.entries(attempt.requestHeaders).sort(([a], [b]) => a.localeCompare(b));
  }, [attempt.requestHeaders]);

  const isResponseTruncated = Boolean(
    attempt.responseBodyPreview &&
    getUtf8ByteLength(attempt.responseBodyPreview) >= RESPONSE_PREVIEW_MAX_BYTES,
  );

  return (
    <div className="space-y-3 border-t border-[var(--border)] bg-[var(--bg-elevated)]/40 p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[var(--fg-muted)] tabular-nums">
        <span>Req: {formatBytes(attempt.requestBodySize)}</span>
        {attempt.durationMs !== null ? (
          <>
            <span aria-hidden="true">·</span>
            <span>Latency: {attempt.durationMs} ms</span>
          </>
        ) : null}
        <span aria-hidden="true">·</span>
        <span title={formatPreciseUtc(attempt.createdAt)}>
          {formatExactTime(attempt.createdAt)}
        </span>
        <span aria-hidden="true">·</span>
        <span>{attempt.id.slice(0, 8)}</span>
      </div>

      {attempt.errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="break-words">{attempt.errorMessage}</span>
        </div>
      ) : null}

      {isResponseTruncated ? (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Response preview capped at {formatBytes(RESPONSE_PREVIEW_MAX_BYTES)} and truncated.
          </span>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-md border border-[var(--border)] bg-[var(--bg)]">
        <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
          {(
            [
              { key: 'body', label: compact ? 'Response' : 'Response Body' },
              {
                key: 'responseHeaders',
                label: compact ? 'Res Headers' : 'Response Headers',
                count: responseHeaderEntries.length,
              },
              {
                key: 'sentHeaders',
                label: compact ? 'Sent' : 'Sent Headers',
                count: sentHeaderEntries.length,
              },
            ] as const
          ).map((tab) => {
            const active = detailTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setDetailTab(tab.key)}
                className={cn(
                  'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                  active
                    ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                    : 'text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]',
                )}
              >
                <span>{tab.label}</span>
                {'count' in tab ? (
                  <span className="rounded bg-[var(--bg)] px-1 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                    {tab.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="p-2.5">
          {detailTab === 'body' ? (
            !attempt.responseBodyPreview ? (
              <div className="rounded border border-dashed border-[var(--border)] p-4 text-center text-[11px] text-[var(--fg-muted)]">
                No response body captured for this attempt.
              </div>
            ) : responseParsed.ok ? (
              <JsonTreeViewer value={responseParsed.value} rawText={attempt.responseBodyPreview} />
            ) : (
              <div className="overflow-hidden rounded border border-[var(--border)] bg-[var(--bg-elevated)]">
                <div className="flex items-center justify-between border-b border-[var(--border)] px-2.5 py-1">
                  <span className="font-mono text-[10px] text-[var(--fg-muted)]">
                    Response Preview
                  </span>
                  <CopyButton value={attempt.responseBodyPreview} label="Copy" variant="ghost" />
                </div>
                <pre className="max-h-64 overflow-auto p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-[var(--fg-secondary)]">
                  {attempt.responseBodyPreview}
                </pre>
              </div>
            )
          ) : null}

          {detailTab === 'responseHeaders' ? (
            responseHeaderEntries.length === 0 ? (
              <div className="rounded border border-dashed border-[var(--border)] p-4 text-center text-[11px] text-[var(--fg-muted)]">
                No response headers recorded.
              </div>
            ) : (
              <div className="overflow-hidden rounded border border-[var(--border)]">
                <table className="w-full border-collapse text-left text-[11px]">
                  <tbody className="divide-y divide-[var(--border)]">
                    {responseHeaderEntries.map(([key, val]) => {
                      const values = Array.isArray(val) ? val : [val];
                      return (
                        <tr key={key}>
                          <td className="w-2/5 px-2.5 py-1.5 align-top font-mono text-[var(--json-key)] break-all">
                            {key}
                          </td>
                          <td className="px-2.5 py-1.5 align-top font-mono text-[var(--fg-secondary)] break-all">
                            {values.join(', ')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : null}

          {detailTab === 'sentHeaders' ? (
            sentHeaderEntries.length === 0 ? (
              <div className="rounded border border-dashed border-[var(--border)] p-4 text-center text-[11px] text-[var(--fg-muted)]">
                No outbound headers recorded.
              </div>
            ) : (
              <div className="overflow-hidden rounded border border-[var(--border)]">
                <table className="w-full border-collapse text-left text-[11px]">
                  <tbody className="divide-y divide-[var(--border)]">
                    {sentHeaderEntries.map(([key, val]) => {
                      const values = Array.isArray(val) ? val : [val];
                      return (
                        <tr key={key}>
                          <td className="w-2/5 px-2.5 py-1.5 align-top font-mono text-[var(--json-key)] break-all">
                            {key}
                          </td>
                          <td className="px-2.5 py-1.5 align-top font-mono text-[var(--fg-secondary)] break-all">
                            {values.map((item, idx) => (
                              <span key={idx} className="mr-1.5">
                                {item === '[REDACTED]' ? (
                                  <Badge variant="muted">[REDACTED]</Badge>
                                ) : (
                                  item
                                )}
                              </span>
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
        </div>
      </div>
    </div>
  );
}

export function DeliveryAttemptsTimeline({
  eventId,
  attempts,
  loading,
  error,
  policyMode,
  onRefresh,
  variant = 'full',
}: DeliveryAttemptsTimelineProps) {
  const compact = variant === 'compact';
  const [expandedIds, setExpandedIds] = React.useState<Record<string, boolean>>({});
  const newestAttemptId = attempts[0]?.id ?? null;

  React.useEffect(() => {
    if (!compact && newestAttemptId) {
      setExpandedIds((prev) =>
        Object.keys(prev).length === 0 ? { [newestAttemptId]: true } : prev,
      );
    }
  }, [compact, newestAttemptId]);

  React.useEffect(() => {
    setExpandedIds({});
  }, [eventId]);

  const toggleAttempt = (attemptId: string) => {
    setExpandedIds((prev) => ({
      ...prev,
      [attemptId]: !prev[attemptId],
    }));
  };

  if (loading && attempts.length === 0) {
    return (
      <div className="space-y-2">
        {Array.from({ length: compact ? 2 : 3 }).map((_, idx) => (
          <div
            key={idx}
            className="h-14 animate-pulse rounded-lg border border-[var(--border)] bg-[var(--bg-muted)]/40"
          />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {!compact ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-[var(--fg-muted)]">
            <History className="h-3.5 w-3.5 text-emerald-400" />
            <span>
              {attempts.length === 0
                ? 'No replay attempts recorded yet'
                : `${attempts.length} ${attempts.length === 1 ? 'attempt' : 'attempts'} recorded (newest first)`}
            </span>
            {policyMode ? (
              <Badge variant="muted" className="text-[10px]">
                policy: {policyMode}
              </Badge>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            {onRefresh ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={onRefresh}
                disabled={loading}
                title="Refresh attempts"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
                <span>Refresh</span>
              </Button>
            ) : null}
            <Button asChild variant="outline" size="xs">
              <Link href={`/events/${eventId}/replay`}>
                <Play className="h-3 w-3 text-emerald-400" />
                <span>New Replay</span>
              </Link>
            </Button>
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </span>
          {onRefresh ? (
            <button
              type="button"
              onClick={onRefresh}
              className="font-medium underline underline-offset-2 hover:text-rose-300"
            >
              Retry
            </button>
          ) : null}
        </div>
      ) : null}

      {attempts.length === 0 ? (
        <div
          className={cn(
            'rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg)] text-center',
            compact ? 'p-3.5' : 'p-8',
          )}
        >
          <span className="mx-auto flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-muted)] text-[var(--fg-muted)]">
            <History className="h-4 w-4" />
          </span>
          <p className="mt-2 text-xs font-medium text-[var(--fg-secondary)]">
            No delivery attempts yet
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--fg-muted)]">
            Send this captured webhook to a destination URL in the Replay Workbench to record
            latency and response details.
          </p>
          <Button asChild variant="outline" size="xs" className="mt-3">
            <Link href={`/events/${eventId}/replay`}>
              <Play className="h-3 w-3 text-emerald-400" />
              <span>Open Replay Workbench</span>
            </Link>
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {attempts.map((attempt) => {
            const expanded = Boolean(expandedIds[attempt.id]);
            const statusVariant = getHttpStatusBadgeVariant(attempt.httpStatus, attempt.status);
            const statusLabel =
              attempt.httpStatus !== null
                ? `HTTP ${attempt.httpStatus}`
                : attempt.errorCategory
                  ? formatErrorCategoryLabel(attempt.errorCategory)
                  : attempt.status === 'pending'
                    ? 'Pending'
                    : attempt.status === 'succeeded'
                      ? 'Succeeded'
                      : 'Failed';

            return (
              <div
                key={attempt.id}
                className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]"
              >
                <button
                  type="button"
                  onClick={() => toggleAttempt(attempt.id)}
                  aria-expanded={expanded}
                  className="flex w-full items-start justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-[var(--bg-muted)]/50"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <span className="mt-0.5 text-[var(--fg-muted)]">
                      {expanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </span>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={statusVariant}>{statusLabel}</Badge>
                        {attempt.status === 'succeeded' ? (
                          <Badge variant="success" className="text-[10px]">
                            OK
                          </Badge>
                        ) : attempt.status === 'failed' && attempt.httpStatus !== null ? (
                          <Badge variant="danger" className="text-[10px]">
                            Failed
                          </Badge>
                        ) : null}
                        <MethodBadge method={attempt.requestMethod} compact />
                      </div>

                      <div className="truncate font-mono text-[11px] text-[var(--fg-secondary)]">
                        {attempt.destinationUrlRedacted}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 text-right font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                    {attempt.durationMs !== null ? (
                      <div className="inline-flex items-center gap-1 text-[var(--fg-secondary)]">
                        <Clock className="h-3 w-3 text-[var(--fg-muted)]" />
                        <span>{attempt.durationMs} ms</span>
                      </div>
                    ) : null}
                    <div title={formatExactTime(attempt.createdAt)}>
                      {formatRelativeTime(attempt.createdAt)}
                    </div>
                  </div>
                </button>

                {expanded ? <AttemptDetailBody attempt={attempt} compact={compact} /> : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
