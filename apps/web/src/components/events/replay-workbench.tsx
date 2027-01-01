'use client';

import {
  ALLOWED_REPLAY_METHODS,
  DEFAULT_REPLAY_TIMEOUT_MS,
  HOP_BY_HOP_HEADERS,
  type ReplayErrorCategory,
  type ReplayMethod,
  type ReplayPolicyMode,
  RESPONSE_PREVIEW_MAX_BYTES,
} from '@hooklab/shared';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Binary,
  CheckCircle2,
  Clock,
  Code2,
  Eye,
  History,
  Info,
  Lock,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { CodeEditor, type CodeEditorMode } from '@/components/events/code-editor';
import { JsonTreeViewer } from '@/components/events/json-tree-viewer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { Input } from '@/components/ui/input';
import { MethodBadge } from '@/components/ui/method-badge';
import { ApiClientError, getEventDetail, replayEvent } from '@/lib/api-client';
import {
  buildReplayCurlCommand,
  formatBytes,
  formatExactTime,
  formatRelativeTime,
  tryParseJson,
} from '@/lib/format';
import type { DeliveryAttemptDto, EventDetailDto, HeaderOrQueryValue } from '@/lib/types';
import { cn } from '@/lib/utils';

interface ReplayWorkbenchProps {
  initialEvent: EventDetailDto;
  initialAttempts: DeliveryAttemptDto[];
  initialPolicyMode: ReplayPolicyMode;
}

interface EditableHeaderRow {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
  sensitiveKey: boolean;
}

type ComposerTab = 'body' | 'headers';
type ResponseTab = 'body' | 'headers' | 'sent';

const TIMEOUT_OPTIONS = [
  { label: '5s', value: 5_000 },
  { label: '10s', value: 10_000 },
  { label: '15s', value: 15_000 },
  { label: '30s', value: 30_000 },
] as const;

const ALLOWED_REPLAY_METHOD_SET: ReadonlySet<string> = new Set(ALLOWED_REPLAY_METHODS);
const HOP_BY_HOP_SET: ReadonlySet<string> = new Set(HOP_BY_HOP_HEADERS);

function getDefaultReplayMethod(eventMethod: string): ReplayMethod {
  const upper = eventMethod.toUpperCase();
  return ALLOWED_REPLAY_METHOD_SET.has(upper) ? (upper as ReplayMethod) : 'POST';
}

function buildEditableHeaders(event: EventDetailDto): EditableHeaderRow[] {
  const redactedSet = new Set(event.redactedHeaderKeys.map((key) => key.toLowerCase()));
  const rows: EditableHeaderRow[] = [];
  let seq = 0;

  for (const [key, rawValue] of Object.entries(event.headers)) {
    const lower = key.toLowerCase();
    if (
      HOP_BY_HOP_SET.has(lower) ||
      lower === 'x-hooklab-replay' ||
      lower === 'x-hooklab-event-id'
    ) {
      continue;
    }

    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    for (const value of values) {
      seq += 1;
      rows.push({
        id: `hdr-${seq}-${lower}`,
        key,
        value,
        enabled: true,
        sensitiveKey: redactedSet.has(lower) || value === '[REDACTED]',
      });
    }
  }

  return rows;
}

function inferEditorMode(event: EventDetailDto): CodeEditorMode {
  if (event.isBinary) {
    return 'text';
  }
  if (tryParseJson(event.body).ok) {
    return 'json';
  }
  if (event.contentType?.toLowerCase().includes('json')) {
    return 'json';
  }
  return 'text';
}

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return (
    normalized === 'localhost' ||
    normalized === '::1' ||
    normalized === '0.0.0.0' ||
    normalized === 'host.docker.internal' ||
    normalized.startsWith('127.')
  );
}

function isMetadataOrLinkLocalHost(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return (
    normalized === '169.254.169.254' ||
    normalized === '169.254.170.2' ||
    normalized === 'metadata.google.internal' ||
    normalized === '100.100.100.200' ||
    normalized === 'fd00:ec2::254' ||
    normalized.startsWith('169.254.') ||
    normalized.startsWith('fe80:')
  );
}

function isPrivateIpv4Literal(hostname: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!match) {
    return false;
  }
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (a === 10) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  return false;
}

interface UrlPolicyNotice {
  tone: 'info' | 'warning' | 'error';
  message: string;
}

function analyzeDestinationUrl(
  rawUrl: string,
  policyMode: ReplayPolicyMode,
): UrlPolicyNotice | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      tone: 'error',
      message: 'Enter a valid http:// or https:// destination URL.',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      tone: 'error',
      message: `Unsupported scheme "${parsed.protocol}". Only http:// and https:// are allowed.`,
    };
  }

  if (isMetadataOrLinkLocalHost(parsed.hostname)) {
    return {
      tone: 'warning',
      message:
        'Cloud metadata and link-local addresses are always blocked by HookLab SSRF protection.',
    };
  }

  if (isLoopbackHost(parsed.hostname)) {
    if (policyMode === 'strict') {
      return {
        tone: 'warning',
        message:
          'REPLAY_POLICY_MODE=strict blocks localhost/loopback targets unless explicitly allowlisted in REPLAY_ALLOWLIST_HOSTS.',
      };
    }
    return {
      tone: 'info',
      message: 'Loopback target permitted under REPLAY_POLICY_MODE=local.',
    };
  }

  if (isPrivateIpv4Literal(parsed.hostname)) {
    return {
      tone: 'warning',
      message:
        'Private RFC1918/CGNAT IP ranges are blocked by SSRF protection unless allowlisted in REPLAY_ALLOWLIST_HOSTS.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      tone: 'info',
      message: 'Embedded URL credentials will be redacted from stored attempt logs.',
    };
  }

  return null;
}

function formatErrorCategoryLabel(category: ReplayErrorCategory): string {
  switch (category) {
    case 'ssrf_blocked':
      return 'SSRF Blocked';
    case 'timeout':
      return 'Timed Out';
    case 'http_error':
      return 'HTTP Error';
    case 'network_error':
      return 'Network Error';
    case 'invalid_url':
      return 'Invalid URL';
  }
}

function getHttpStatusBadgeVariant(
  httpStatus: number | null,
  attemptStatus: DeliveryAttemptDto['status'],
): 'success' | 'warning' | 'danger' | 'info' | 'muted' {
  if (httpStatus === null) {
    return attemptStatus === 'succeeded' ? 'success' : 'danger';
  }
  if (httpStatus >= 200 && httpStatus < 300) {
    return 'success';
  }
  if (httpStatus >= 300 && httpStatus < 400) {
    return 'info';
  }
  if (httpStatus >= 400 && httpStatus < 500) {
    return 'warning';
  }
  return 'danger';
}

export function ReplayWorkbench({
  initialEvent,
  initialAttempts,
  initialPolicyMode,
}: ReplayWorkbenchProps) {
  const [event, setEvent] = React.useState<EventDetailDto>(initialEvent);
  const [policyMode] = React.useState<ReplayPolicyMode>(initialPolicyMode);

  const [destinationUrl, setDestinationUrl] = React.useState('');
  const [method, setMethod] = React.useState<ReplayMethod>(() =>
    getDefaultReplayMethod(initialEvent.method),
  );
  const [timeoutMs, setTimeoutMs] = React.useState<number>(DEFAULT_REPLAY_TIMEOUT_MS);
  const [headers, setHeaders] = React.useState<EditableHeaderRow[]>(() =>
    buildEditableHeaders(initialEvent),
  );
  const [body, setBody] = React.useState<string>(initialEvent.body);
  const [bodyEncoding, setBodyEncoding] = React.useState<'utf-8' | 'base64'>(
    initialEvent.bodyEncoding,
  );
  const [editorMode, setEditorMode] = React.useState<CodeEditorMode>(() =>
    inferEditorMode(initialEvent),
  );

  const [composerTab, setComposerTab] = React.useState<ComposerTab>('body');
  const [responseTab, setResponseTab] = React.useState<ResponseTab>('body');
  const [showCurlPreview, setShowCurlPreview] = React.useState(false);

  const [attempts, setAttempts] = React.useState<DeliveryAttemptDto[]>(initialAttempts);
  const [selectedAttemptId, setSelectedAttemptId] = React.useState<string | null>(
    initialAttempts[0]?.id ?? null,
  );
  const [truncatedAttemptIds, setTruncatedAttemptIds] = React.useState<Record<string, boolean>>({});

  const [sending, setSending] = React.useState(false);
  const [sendError, setSendError] = React.useState<string | null>(null);
  const [revealingHeaders, setRevealingHeaders] = React.useState(false);
  const [headerActionError, setHeaderActionError] = React.useState<string | null>(null);

  const headerSeqRef = React.useRef(1000);

  const selectedAttempt = React.useMemo(
    () => attempts.find((item) => item.id === selectedAttemptId) ?? attempts[0] ?? null,
    [attempts, selectedAttemptId],
  );

  const urlNotice = React.useMemo(
    () => analyzeDestinationUrl(destinationUrl, policyMode),
    [destinationUrl, policyMode],
  );

  const jsonValidation = React.useMemo(() => {
    if (editorMode !== 'json' || bodyEncoding === 'base64') {
      return { applicable: false as const, valid: true, error: null as string | null };
    }
    const trimmed = body.trim();
    if (!trimmed) {
      return { applicable: true as const, valid: true, error: null as string | null };
    }
    try {
      JSON.parse(trimmed);
      return { applicable: true as const, valid: true, error: null as string | null };
    } catch (err) {
      return {
        applicable: true as const,
        valid: false,
        error: err instanceof Error ? err.message : 'Invalid JSON syntax',
      };
    }
  }, [body, bodyEncoding, editorMode]);

  const curlCommand = React.useMemo(
    () =>
      buildReplayCurlCommand({
        destinationUrl,
        method,
        headers,
        body,
        bodyEncoding,
        eventId: event.id,
      }),
    [destinationUrl, method, headers, body, bodyEncoding, event.id],
  );

  const enabledHeaderCount = React.useMemo(
    () => headers.filter((row) => row.enabled && row.key.trim().length > 0).length,
    [headers],
  );

  const hasRedactedHeaderValue = React.useMemo(
    () => headers.some((row) => row.value === '[REDACTED]'),
    [headers],
  );

  const selectedResponseParsed = React.useMemo(() => {
    if (!selectedAttempt?.responseBodyPreview) {
      return { ok: false as const };
    }
    return tryParseJson(selectedAttempt.responseBodyPreview);
  }, [selectedAttempt]);

  const isResponseTruncated = React.useMemo(() => {
    if (!selectedAttempt) {
      return false;
    }
    if (truncatedAttemptIds[selectedAttempt.id]) {
      return true;
    }
    if (!selectedAttempt.responseBodyPreview) {
      return false;
    }
    return new Blob([selectedAttempt.responseBodyPreview]).size >= RESPONSE_PREVIEW_MAX_BYTES;
  }, [selectedAttempt, truncatedAttemptIds]);

  const handleFormatJson = () => {
    const trimmed = body.trim();
    if (!trimmed) {
      return;
    }
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      setBody(JSON.stringify(parsed, null, 2));
    } catch {
      // Validation banner already surfaces the syntax error.
    }
  };

  const handleResetToOriginal = () => {
    setMethod(getDefaultReplayMethod(event.method));
    setHeaders(buildEditableHeaders(event));
    setBody(event.body);
    setBodyEncoding(event.bodyEncoding);
    setEditorMode(inferEditorMode(event));
    setSendError(null);
  };

  const handleSwitchBinaryToText = () => {
    setBodyEncoding('utf-8');
    setEditorMode('json');
    setBody('{\n  \n}');
  };

  const handleAddHeader = () => {
    headerSeqRef.current += 1;
    setHeaders((prev) => [
      ...prev,
      {
        id: `hdr-custom-${headerSeqRef.current}`,
        key: '',
        value: '',
        enabled: true,
        sensitiveKey: false,
      },
    ]);
  };

  const handleUpdateHeader = (
    id: string,
    patch: Partial<Pick<EditableHeaderRow, 'key' | 'value' | 'enabled'>>,
  ) => {
    setHeaders((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const handleRemoveHeader = (id: string) => {
    setHeaders((prev) => prev.filter((row) => row.id !== id));
  };

  const handleRevealSensitiveHeaders = async () => {
    setRevealingHeaders(true);
    setHeaderActionError(null);
    try {
      const res = await getEventDetail(event.id, { includeSensitive: true });
      setEvent(res.event);
      setHeaders((prev) => {
        const revealedMap = new Map<string, string[]>();
        for (const [k, v] of Object.entries(res.event.headers)) {
          revealedMap.set(k.toLowerCase(), Array.isArray(v) ? [...v] : [v]);
        }
        return prev.map((row) => {
          if (row.value !== '[REDACTED]') {
            return row;
          }
          const queue = revealedMap.get(row.key.trim().toLowerCase());
          const nextValue = queue?.shift();
          return nextValue !== undefined ? { ...row, value: nextValue } : row;
        });
      });
    } catch (err) {
      setHeaderActionError(
        err instanceof ApiClientError ? err.message : 'Unable to reveal sensitive headers.',
      );
    } finally {
      setRevealingHeaders(false);
    }
  };

  const handleSendReplay = React.useCallback(async () => {
    const trimmedUrl = destinationUrl.trim();
    if (!trimmedUrl) {
      setSendError('Enter a destination URL before sending a replay.');
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(trimmedUrl);
    } catch {
      setSendError('Destination URL must be a valid http:// or https:// URL.');
      return;
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      setSendError('Only http:// and https:// destination URLs are permitted.');
      return;
    }

    setSending(true);
    setSendError(null);

    const requestHeaders: Record<string, HeaderOrQueryValue> = {};
    for (const row of headers) {
      if (!row.enabled) {
        continue;
      }
      const key = row.key.trim().toLowerCase();
      if (!key) {
        continue;
      }
      const existing = requestHeaders[key];
      if (existing === undefined) {
        requestHeaders[key] = row.value;
      } else if (Array.isArray(existing)) {
        existing.push(row.value);
      } else {
        requestHeaders[key] = [existing, row.value];
      }
    }

    try {
      const response = await replayEvent(event.id, {
        destinationUrl: trimmedUrl,
        method,
        headers: requestHeaders,
        body: method === 'GET' ? null : body,
        bodyEncoding: method === 'GET' ? undefined : bodyEncoding,
        timeoutMs,
      });

      setAttempts((prev) => [response.attempt, ...prev]);
      setSelectedAttemptId(response.attempt.id);
      if (response.responseTruncated) {
        setTruncatedAttemptIds((prev) => ({ ...prev, [response.attempt.id]: true }));
      }
      setResponseTab('body');
    } catch (err) {
      setSendError(err instanceof ApiClientError ? err.message : 'Failed to execute replay.');
    } finally {
      setSending(false);
    }
  }, [body, bodyEncoding, destinationUrl, event.id, headers, method, timeoutMs]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !sending) {
      e.preventDefault();
      void handleSendReplay();
    }
  };

  const recentDestinations = React.useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of attempts) {
      const url = item.destinationUrlRedacted;
      if (!url || url.includes('[REDACTED]') || seen.has(url)) {
        continue;
      }
      seen.add(url);
      list.push(url);
      if (list.length >= 3) {
        break;
      }
    }
    return list;
  }, [attempts]);

  const responseHeaderEntries = React.useMemo(() => {
    if (!selectedAttempt?.responseHeaders) {
      return [];
    }
    return Object.entries(selectedAttempt.responseHeaders).sort(([a], [b]) => a.localeCompare(b));
  }, [selectedAttempt]);

  const sentHeaderEntries = React.useMemo(() => {
    if (!selectedAttempt) {
      return [];
    }
    return Object.entries(selectedAttempt.requestHeaders).sort(([a], [b]) => a.localeCompare(b));
  }, [selectedAttempt]);

  return (
    <div onKeyDown={handleKeyDown} className="flex min-h-0 flex-1 flex-col bg-[var(--bg)]">
      {/* Top Workbench Header */}
      <div className="border-b border-[var(--border)] bg-[var(--bg-elevated)] px-5 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild variant="ghost" size="xs" className="-ml-2">
                <Link href={`/events/${event.id}`}>
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Inspector</span>
                </Link>
              </Button>
              <span className="text-[var(--border-strong)]">/</span>
              <h1 className="text-sm font-semibold tracking-tight text-[var(--fg)]">
                Replay Workbench
              </h1>
              <MethodBadge method={event.method} compact />
              <span className="truncate font-mono text-xs text-[var(--fg-secondary)]">
                {event.detectedEventType ?? event.path}
              </span>
              <Badge variant="muted" className="font-mono text-[10px]">
                {event.id.slice(0, 8)}
              </Badge>
            </div>
            <p className="text-[11px] text-[var(--fg-muted)]">
              Original captured event stays immutable. Each replay records an independent delivery
              attempt.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={handleResetToOriginal}
              disabled={sending}
              title="Reset method, headers, and payload to the original captured event"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </Button>
            <Button
              type="button"
              variant={showCurlPreview ? 'secondary' : 'outline'}
              size="xs"
              onClick={() => setShowCurlPreview((prev) => !prev)}
            >
              <Terminal className="h-3 w-3" />
              <span>cURL</span>
            </Button>
            <CopyButton value={curlCommand} label="Copy as cURL" />
          </div>
        </div>

        {showCurlPreview ? (
          <div className="mt-3 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
            <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-muted)]/40 px-3 py-1.5">
              <span className="font-mono text-[11px] text-[var(--fg-muted)]">
                Live cURL command (updates dynamically as you edit)
              </span>
              <CopyButton value={curlCommand} label="Copy" variant="ghost" />
            </div>
            <pre className="max-h-40 overflow-auto p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-[var(--fg-secondary)]">
              {curlCommand}
            </pre>
          </div>
        ) : null}
      </div>

      {/* Main Split Workbench */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        {/* Left Pane: Request Composer */}
        <section
          aria-label="Replay request composer"
          className="flex min-h-0 flex-col border-b border-[var(--border)] bg-[var(--bg)] lg:border-r lg:border-b-0"
        >
          {/* Destination, Method, Timeout & Send */}
          <div className="space-y-3 border-b border-[var(--border)] bg-[var(--bg-sidebar)] p-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <select
                aria-label="Replay HTTP method"
                value={method}
                onChange={(e) => setMethod(e.target.value as ReplayMethod)}
                className="h-9 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 font-mono text-xs font-semibold text-[var(--fg)] focus-visible:border-emerald-500/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/25"
              >
                {ALLOWED_REPLAY_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>

              <Input
                type="url"
                aria-label="Destination URL"
                placeholder={
                  policyMode === 'local'
                    ? 'http://localhost:3001/webhooks/stripe'
                    : 'https://staging.example.com/webhooks'
                }
                value={destinationUrl}
                onChange={(e) => {
                  setDestinationUrl(e.target.value);
                  if (sendError) {
                    setSendError(null);
                  }
                }}
                className="h-9 flex-1 font-mono text-xs"
              />

              <select
                aria-label="Request timeout"
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(Number(e.target.value))}
                className="h-9 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 font-mono text-xs text-[var(--fg)] focus-visible:border-emerald-500/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/25"
              >
                {TIMEOUT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label} timeout
                  </option>
                ))}
              </select>

              <Button
                type="button"
                onClick={() => void handleSendReplay()}
                disabled={sending || !destinationUrl.trim()}
                className="h-9 shrink-0 px-4"
                title="Send replay (Cmd/Ctrl + Enter)"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{sending ? 'Sending...' : 'Send Replay'}</span>
              </Button>
            </div>

            {/* Policy Mode & URL Notice */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 text-[var(--fg-muted)]">
                {policyMode === 'strict' ? (
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                )}
                <span>
                  Policy: <code className="font-mono text-[var(--fg-secondary)]">{policyMode}</code>{' '}
                  —{' '}
                  {policyMode === 'strict'
                    ? 'blocks localhost, private LAN, and metadata targets unless allowlisted.'
                    : 'allows localhost & host.docker.internal; blocks metadata & private LAN ranges.'}
                </span>
              </div>

              {recentDestinations.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[var(--fg-muted)]">Recent:</span>
                  {recentDestinations.map((url) => (
                    <button
                      key={url}
                      type="button"
                      onClick={() => setDestinationUrl(url)}
                      className="max-w-[200px] truncate rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg)]"
                      title={url}
                    >
                      {url}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {urlNotice ? (
              <div
                className={cn(
                  'flex items-start gap-2 rounded-md border px-3 py-2 text-xs',
                  urlNotice.tone === 'error' && 'border-rose-500/30 bg-rose-500/10 text-rose-400',
                  urlNotice.tone === 'warning' &&
                    'border-amber-500/30 bg-amber-500/10 text-amber-300',
                  urlNotice.tone === 'info' && 'border-sky-500/25 bg-sky-500/10 text-sky-300',
                )}
              >
                {urlNotice.tone === 'error' ? (
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : urlNotice.tone === 'warning' ? (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                <span>{urlNotice.message}</span>
              </div>
            ) : null}

            {sendError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{sendError}</span>
              </div>
            ) : null}
          </div>

          {/* Composer Tabs (Body / Headers) */}
          <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 py-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setComposerTab('body')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  composerTab === 'body'
                    ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                    : 'text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]',
                )}
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>Body</span>
                <span className="rounded bg-[var(--bg)] px-1 py-0.2 font-mono text-[10px] text-[var(--fg-muted)]">
                  {bodyEncoding === 'base64' ? 'BIN' : editorMode.toUpperCase()}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setComposerTab('headers')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  composerTab === 'headers'
                    ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                    : 'text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]',
                )}
              >
                <span>Headers</span>
                <span className="rounded bg-[var(--bg)] px-1 py-0.2 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                  {enabledHeaderCount}
                </span>
                {hasRedactedHeaderValue ? (
                  <Lock className="h-3 w-3 text-amber-400" aria-label="Contains redacted values" />
                ) : null}
              </button>
            </div>

            {composerTab === 'body' && bodyEncoding === 'utf-8' ? (
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--bg)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setEditorMode('json')}
                    className={cn(
                      'rounded px-2 py-0.5 font-medium transition-colors',
                      editorMode === 'json'
                        ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                        : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
                    )}
                  >
                    JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorMode('text')}
                    className={cn(
                      'rounded px-2 py-0.5 font-medium transition-colors',
                      editorMode === 'text'
                        ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                        : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
                    )}
                  >
                    Raw Text
                  </button>
                </div>

                {editorMode === 'json' ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={handleFormatJson}
                    disabled={!jsonValidation.valid || !body.trim() || method === 'GET'}
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>Format JSON</span>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Composer Panel */}
          <div className="flex-1 overflow-y-auto p-4">
            {composerTab === 'body' ? (
              <div className="space-y-3">
                {method === 'GET' ? (
                  <div className="flex items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--bg-muted)]/40 px-3 py-2 text-xs text-[var(--fg-muted)]">
                    <Info className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    <span>
                      GET replays are transmitted without a request body. Switch method to POST,
                      PUT, PATCH, or DELETE to send the edited payload.
                    </span>
                  </div>
                ) : null}

                {bodyEncoding === 'base64' ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                      <div className="flex items-center gap-2">
                        <Binary className="h-4 w-4 shrink-0" />
                        <span>
                          Original payload is binary ({formatBytes(event.bodySize)}) encoded as
                          Base64.
                        </span>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={handleSwitchBinaryToText}
                      >
                        Replace with JSON/Text
                      </Button>
                    </div>
                    <CodeEditor
                      value={body}
                      onChange={setBody}
                      mode="text"
                      readOnly={method === 'GET'}
                      placeholder="Base64 encoded payload..."
                      minHeight="280px"
                      maxHeight="480px"
                      ariaLabel="Base64 binary payload editor"
                    />
                  </div>
                ) : (
                  <>
                    <CodeEditor
                      value={body}
                      onChange={setBody}
                      mode={editorMode}
                      readOnly={method === 'GET'}
                      placeholder={
                        editorMode === 'json'
                          ? '{\n  "event": "webhook.test"\n}'
                          : 'Enter request body...'
                      }
                      minHeight="300px"
                      maxHeight="500px"
                      ariaLabel="Replay request body editor"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      {jsonValidation.applicable ? (
                        jsonValidation.valid ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>{body.trim() ? 'Valid JSON syntax' : 'Empty body'}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-rose-400">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                            <span className="font-mono">{jsonValidation.error}</span>
                          </span>
                        )
                      ) : (
                        <span className="text-[var(--fg-muted)]">Plain text payload mode</span>
                      )}

                      <span className="font-mono text-[var(--fg-muted)] tabular-nums">
                        {formatBytes(new Blob([body]).size)} · Ctrl/Cmd+Enter to send
                      </span>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--bg-muted)]/30 px-3 py-2 text-[11px] text-[var(--fg-muted)]">
                  <span>
                    Hop-by-hop headers are stripped automatically.{' '}
                    <code className="font-mono text-[var(--fg-secondary)]">X-HookLab-Replay</code>{' '}
                    and{' '}
                    <code className="font-mono text-[var(--fg-secondary)]">X-HookLab-Event-Id</code>{' '}
                    are injected on send.
                  </span>

                  {hasRedactedHeaderValue ? (
                    event.canRevealSensitiveHeaders ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => void handleRevealSensitiveHeaders()}
                        disabled={revealingHeaders}
                      >
                        <Eye className="h-3 w-3" />
                        <span>{revealingHeaders ? 'Revealing...' : 'Reveal masked values'}</span>
                      </Button>
                    ) : (
                      <Link
                        href="/settings"
                        className="inline-flex items-center gap-1 font-medium text-amber-300 underline-offset-2 hover:underline"
                      >
                        <Lock className="h-3 w-3" />
                        <span>Masked by project policy</span>
                      </Link>
                    )
                  ) : null}
                </div>

                {headerActionError ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
                  >
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{headerActionError}</span>
                  </div>
                ) : null}

                <div className="space-y-2">
                  {headers.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[var(--border-strong)] p-6 text-center text-xs text-[var(--fg-muted)]">
                      No custom headers configured. Add a header below if your destination requires
                      one.
                    </div>
                  ) : (
                    headers.map((row) => {
                      const lowerKey = row.key.trim().toLowerCase();
                      const isHopByHop = HOP_BY_HOP_SET.has(lowerKey);
                      const isRedacted = row.value === '[REDACTED]';

                      return (
                        <div
                          key={row.id}
                          className={cn(
                            'rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-2 transition-opacity',
                            !row.enabled && 'opacity-55',
                          )}
                        >
                          <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                            <input
                              type="checkbox"
                              checked={row.enabled}
                              onChange={(e) =>
                                handleUpdateHeader(row.id, { enabled: e.target.checked })
                              }
                              aria-label={`Enable header ${row.key || 'row'}`}
                              className="h-3.5 w-3.5 shrink-0 accent-emerald-500"
                            />

                            <Input
                              type="text"
                              value={row.key}
                              onChange={(e) => handleUpdateHeader(row.id, { key: e.target.value })}
                              placeholder="Header-Name"
                              aria-label="Header key"
                              className="h-8 font-mono text-xs sm:w-[38%]"
                            />

                            <div className="relative min-w-0 flex-1">
                              <Input
                                type="text"
                                value={row.value}
                                onChange={(e) =>
                                  handleUpdateHeader(row.id, { value: e.target.value })
                                }
                                placeholder="Header value"
                                aria-label="Header value"
                                className={cn(
                                  'h-8 font-mono text-xs',
                                  isRedacted && 'border-amber-500/40 pr-24 text-amber-300',
                                )}
                              />
                              {isRedacted ? (
                                <span className="pointer-events-none absolute top-1.5 right-2 inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                                  <Lock className="h-2.5 w-2.5" />
                                  <span>[REDACTED]</span>
                                </span>
                              ) : null}
                            </div>

                            {isHopByHop ? (
                              <Badge
                                variant="muted"
                                title="Hop-by-hop headers are stripped on outbound replay"
                              >
                                stripped
                              </Badge>
                            ) : null}

                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => handleRemoveHeader(row.id)}
                              aria-label={`Remove header ${row.key || 'row'}`}
                              className="h-8 w-8 shrink-0 text-[var(--fg-muted)] hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>

                          {isRedacted ? (
                            <p className="mt-1.5 pl-5 text-[11px] text-amber-300/90">
                              Masked value will be sent literally as{' '}
                              <code className="font-mono">[REDACTED]</code> unless replaced.
                            </p>
                          ) : null}
                        </div>
                      );
                    })
                  )}
                </div>

                <Button type="button" variant="outline" size="xs" onClick={handleAddHeader}>
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Header</span>
                </Button>
              </div>
            )}
          </div>
        </section>

        {/* Right Pane: Response Preview & Session Attempts */}
        <section
          aria-label="Replay response and attempts"
          className="flex min-h-0 flex-col bg-[var(--bg-sidebar)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 py-2.5">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                Response &amp; Attempt Result
              </h2>
              {attempts.length > 0 ? (
                <Badge variant="default" className="tabular-nums">
                  {attempts.length} {attempts.length === 1 ? 'attempt' : 'attempts'}
                </Badge>
              ) : null}
            </div>
            {selectedAttempt?.durationMs !== null && selectedAttempt?.durationMs !== undefined ? (
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--fg-muted)] tabular-nums">
                <Clock className="h-3 w-3" />
                <span>{selectedAttempt.durationMs} ms</span>
              </span>
            ) : null}
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {sending ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-6 text-center">
                <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-emerald-400 border-t-transparent" />
                <p className="mt-3 text-xs font-medium text-[var(--fg)]">
                  Executing DNS-pinned replay...
                </p>
                <p className="mt-1 truncate font-mono text-[11px] text-[var(--fg-muted)]">
                  {method} {destinationUrl}
                </p>
              </div>
            ) : !selectedAttempt ? (
              <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg)] p-8 text-center">
                <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-muted)] text-[var(--fg-muted)]">
                  <Play className="h-4 w-4" />
                </span>
                <p className="mt-3 text-sm font-medium text-[var(--fg)]">Ready to replay</p>
                <p className="mt-1 text-xs leading-relaxed text-[var(--fg-muted)]">
                  Enter a destination URL on the left, review headers or payload, and click{' '}
                  <strong className="font-medium text-[var(--fg-secondary)]">Send Replay</strong> to
                  inspect live status, latency, headers, and response body.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Status Summary Card */}
                <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={selectedAttempt.status === 'succeeded' ? 'success' : 'danger'}
                      >
                        {selectedAttempt.status === 'succeeded' ? 'Succeeded' : 'Failed'}
                      </Badge>
                      {selectedAttempt.httpStatus !== null ? (
                        <Badge
                          variant={getHttpStatusBadgeVariant(
                            selectedAttempt.httpStatus,
                            selectedAttempt.status,
                          )}
                        >
                          HTTP {selectedAttempt.httpStatus}
                        </Badge>
                      ) : null}
                      {selectedAttempt.errorCategory ? (
                        <Badge variant="warning">
                          {formatErrorCategoryLabel(selectedAttempt.errorCategory)}
                        </Badge>
                      ) : null}
                    </div>

                    <span
                      className="font-mono text-[11px] text-[var(--fg-muted)]"
                      title={formatExactTime(selectedAttempt.createdAt)}
                    >
                      {formatRelativeTime(selectedAttempt.createdAt)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-[var(--fg-secondary)]">
                    <MethodBadge method={selectedAttempt.requestMethod} compact />
                    <span className="min-w-0 flex-1 break-all">
                      {selectedAttempt.destinationUrlRedacted}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[var(--fg-muted)] tabular-nums">
                    <span>Req: {formatBytes(selectedAttempt.requestBodySize)}</span>
                    {selectedAttempt.durationMs !== null ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Latency: {selectedAttempt.durationMs} ms</span>
                      </>
                    ) : null}
                    <span aria-hidden="true">·</span>
                    <span>Attempt {selectedAttempt.id.slice(0, 8)}</span>
                  </div>

                  {selectedAttempt.errorMessage ? (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="break-words">{selectedAttempt.errorMessage}</span>
                    </div>
                  ) : null}

                  {isResponseTruncated ? (
                    <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        Response body exceeded {formatBytes(RESPONSE_PREVIEW_MAX_BYTES)} and was
                        truncated cleanly.
                      </span>
                    </div>
                  ) : null}
                </div>

                {/* Response Tabs */}
                <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
                  <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2">
                    {(
                      [
                        { key: 'body', label: 'Response Body' },
                        {
                          key: 'headers',
                          label: 'Response Headers',
                          count: responseHeaderEntries.length,
                        },
                        {
                          key: 'sent',
                          label: 'Sent Headers',
                          count: sentHeaderEntries.length,
                        },
                      ] as const
                    ).map((tab) => {
                      const active = responseTab === tab.key;
                      return (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setResponseTab(tab.key)}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                            active
                              ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                              : 'text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]',
                          )}
                        >
                          <span>{tab.label}</span>
                          {'count' in tab ? (
                            <span className="rounded bg-[var(--bg)] px-1 py-0.2 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                              {tab.count}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>

                  <div className="p-3">
                    {responseTab === 'body' ? (
                      !selectedAttempt.responseBodyPreview ? (
                        <div className="rounded-md border border-dashed border-[var(--border)] p-6 text-center text-xs text-[var(--fg-muted)]">
                          No response body was captured for this attempt.
                        </div>
                      ) : selectedResponseParsed.ok ? (
                        <JsonTreeViewer
                          value={selectedResponseParsed.value}
                          rawText={selectedAttempt.responseBodyPreview}
                        />
                      ) : (
                        <div className="overflow-hidden rounded-md border border-[var(--border)] bg-[var(--bg-elevated)]">
                          <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-1.5">
                            <span className="font-mono text-[11px] text-[var(--fg-muted)]">
                              Response Preview
                            </span>
                            <CopyButton
                              value={selectedAttempt.responseBodyPreview}
                              label="Copy"
                              variant="ghost"
                            />
                          </div>
                          <pre className="max-h-80 overflow-auto p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all text-[var(--fg-secondary)]">
                            {selectedAttempt.responseBodyPreview}
                          </pre>
                        </div>
                      )
                    ) : null}

                    {responseTab === 'headers' ? (
                      responseHeaderEntries.length === 0 ? (
                        <div className="rounded-md border border-dashed border-[var(--border)] p-6 text-center text-xs text-[var(--fg-muted)]">
                          No response headers recorded.
                        </div>
                      ) : (
                        <div className="overflow-hidden rounded-md border border-[var(--border)]">
                          <table className="w-full border-collapse text-left text-xs">
                            <tbody className="divide-y divide-[var(--border)]">
                              {responseHeaderEntries.map(([key, val]) => {
                                const values = Array.isArray(val) ? val : [val];
                                return (
                                  <tr key={key}>
                                    <td className="w-2/5 px-3 py-2 align-top font-mono text-[var(--json-key)] break-all">
                                      {key}
                                    </td>
                                    <td className="px-3 py-2 align-top font-mono text-[var(--fg-secondary)] break-all">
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

                    {responseTab === 'sent' ? (
                      sentHeaderEntries.length === 0 ? (
                        <div className="rounded-md border border-dashed border-[var(--border)] p-6 text-center text-xs text-[var(--fg-muted)]">
                          No outbound headers recorded.
                        </div>
                      ) : (
                        <div className="overflow-hidden rounded-md border border-[var(--border)]">
                          <table className="w-full border-collapse text-left text-xs">
                            <tbody className="divide-y divide-[var(--border)]">
                              {sentHeaderEntries.map(([key, val]) => {
                                const values = Array.isArray(val) ? val : [val];
                                return (
                                  <tr key={key}>
                                    <td className="w-2/5 px-3 py-2 align-top font-mono text-[var(--json-key)] break-all">
                                      {key}
                                    </td>
                                    <td className="px-3 py-2 align-top font-mono text-[var(--fg-secondary)] break-all">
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
            )}

            {/* Attempt History Switcher */}
            {attempts.length > 0 ? (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                  <History className="h-3.5 w-3.5" />
                  <span>Attempt History</span>
                </div>
                <div className="divide-y divide-[var(--border)] overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
                  {attempts.map((attempt) => {
                    const active = selectedAttempt?.id === attempt.id;
                    return (
                      <button
                        key={attempt.id}
                        type="button"
                        onClick={() => setSelectedAttemptId(attempt.id)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors',
                          active ? 'bg-[var(--bg-subtle)]' : 'hover:bg-[var(--bg-muted)]/60',
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <Badge
                            variant={getHttpStatusBadgeVariant(attempt.httpStatus, attempt.status)}
                            className="shrink-0"
                          >
                            {attempt.httpStatus !== null
                              ? attempt.httpStatus
                              : (attempt.errorCategory ?? attempt.status)}
                          </Badge>
                          <span className="truncate font-mono text-[11px] text-[var(--fg-secondary)]">
                            {attempt.requestMethod} {attempt.destinationUrlRedacted}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                          {attempt.durationMs !== null ? <span>{attempt.durationMs}ms</span> : null}
                          <span>{formatRelativeTime(attempt.createdAt)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
