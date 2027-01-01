'use client';

import { ALLOWED_INGEST_METHODS, type ReplayPolicyMode } from '@hooklab/shared';
import {
  ArrowDownUp,
  Calendar,
  HelpCircle,
  Inbox,
  Keyboard,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { CreateEndpointDialog } from '@/components/endpoints/create-endpoint-dialog';
import { ZeroEndpointOnboarding } from '@/components/endpoints/zero-endpoint-onboarding';
import { EventInspector } from '@/components/events/event-inspector';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { Dialog } from '@/components/ui/dialog';
import { Dropdown } from '@/components/ui/dropdown';
import { ErrorBanner } from '@/components/ui/error-banner';
import { Input } from '@/components/ui/input';
import { MethodBadge } from '@/components/ui/method-badge';
import { StatusDot, type StatusTone } from '@/components/ui/status-dot';
import { useEventStream, type StreamConnectionState } from '@/hooks/use-event-stream';
import { apiRequest, duplicateEvent, listEventAttempts } from '@/lib/api-client';
import { formatBytes, formatExactTime, formatRelativeTime } from '@/lib/format';
import type {
  DeliveryAttemptDto,
  EndpointDto,
  EventDetailDto,
  EventSummaryDto,
  ListEventsResponse,
  ProjectDto,
} from '@/lib/types';
import { cn } from '@/lib/utils';

interface EventsWorkspaceProps {
  project: ProjectDto;
  endpoints: EndpointDto[];
  initialEvents: EventSummaryDto[];
  initialNextCursor: string | null;
  initialHasMore: boolean;
  initialSelectedEventId: string | null;
  initialEventDetail: EventDetailDto | null;
  initialAttempts?: DeliveryAttemptDto[];
  initialPolicyMode?: ReplayPolicyMode | null;
  initialFilters: {
    endpointId: string;
    method: string;
    q: string;
    sort: 'newest' | 'oldest';
    from: string;
    to: string;
  };
}

function toDatetimeLocalValue(iso: string): string {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDatetimeLocalValue(local: string): string {
  if (!local) {
    return '';
  }
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

function streamBadgeMeta(state: StreamConnectionState): {
  label: string;
  tone: StatusTone;
  pulse: boolean;
} {
  switch (state) {
    case 'live':
      return { label: 'Live', tone: 'live', pulse: true };
    case 'connecting':
      return { label: 'Connecting', tone: 'warning', pulse: true };
    case 'reconnecting':
      return { label: 'Reconnecting', tone: 'warning', pulse: true };
    case 'paused':
      return { label: 'Paused', tone: 'muted', pulse: false };
  }
}

export function EventsWorkspace({
  project,
  endpoints,
  initialEvents,
  initialNextCursor,
  initialHasMore,
  initialSelectedEventId,
  initialEventDetail,
  initialAttempts = [],
  initialPolicyMode = null,
  initialFilters,
}: EventsWorkspaceProps) {
  const router = useRouter();
  const [endpointsList, setEndpointsList] = React.useState<EndpointDto[]>(endpoints);
  const [createEndpointOpen, setCreateEndpointOpen] = React.useState(false);
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);

  const [events, setEvents] = React.useState<EventSummaryDto[]>(initialEvents);
  const [nextCursor, setNextCursor] = React.useState<string | null>(initialNextCursor);
  const [hasMore, setHasMore] = React.useState(initialHasMore);
  const [listLoading, setListLoading] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [listError, setListError] = React.useState<unknown>(null);

  const [endpointFilter, setEndpointFilter] = React.useState(initialFilters.endpointId);
  const [methodFilter, setMethodFilter] = React.useState(initialFilters.method);
  const [searchInput, setSearchInput] = React.useState(initialFilters.q);
  const [debouncedQuery, setDebouncedQuery] = React.useState(initialFilters.q);
  const [sort, setSort] = React.useState<'newest' | 'oldest'>(initialFilters.sort);
  const [fromFilter, setFromFilter] = React.useState(initialFilters.from);
  const [toFilter, setToFilter] = React.useState(initialFilters.to);
  const [datePresetLabel, setDatePresetLabel] = React.useState<string | null>(
    initialFilters.from || initialFilters.to ? 'Custom range' : null,
  );
  const [draftFromLocal, setDraftFromLocal] = React.useState(() =>
    toDatetimeLocalValue(initialFilters.from),
  );
  const [draftToLocal, setDraftToLocal] = React.useState(() =>
    toDatetimeLocalValue(initialFilters.to),
  );

  const [selectedEventId, setSelectedEventId] = React.useState<string | null>(
    initialSelectedEventId,
  );
  const [selectedDetail, setSelectedDetail] = React.useState<EventDetailDto | null>(
    initialEventDetail,
  );
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [detailError, setDetailError] = React.useState<unknown>(null);
  const [attempts, setAttempts] = React.useState<DeliveryAttemptDto[]>(initialAttempts);
  const [attemptsLoading, setAttemptsLoading] = React.useState(false);
  const [attemptsError, setAttemptsError] = React.useState<unknown>(null);
  const [policyMode, setPolicyMode] = React.useState<ReplayPolicyMode | null>(initialPolicyMode);
  const [includeSensitive, setIncludeSensitive] = React.useState(false);
  const [mobileShowInspector, setMobileShowInspector] = React.useState(
    Boolean(initialSelectedEventId),
  );

  const [streamEnabled, setStreamEnabled] = React.useState(true);
  const [recentIds, setRecentIds] = React.useState<Record<string, boolean>>({});
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const hasMountedFiltersRef = React.useRef(false);
  const streamRefreshTimerRef = React.useRef<number | null>(null);
  const attemptsSsrEventIdRef = React.useRef<string | null>(
    initialEventDetail ? initialEventDetail.id : null,
  );

  // Sync when project changes via SSR refresh
  React.useEffect(() => {
    setEndpointsList(endpoints);
    setEvents(initialEvents);
    setNextCursor(initialNextCursor);
    setHasMore(initialHasMore);
    setSelectedEventId(initialSelectedEventId);
    setSelectedDetail(initialEventDetail);
    setAttempts(initialAttempts);
    setPolicyMode(initialPolicyMode);
    attemptsSsrEventIdRef.current = initialEventDetail ? initialEventDetail.id : null;
    setIncludeSensitive(false);
    setListError(null);
    setDetailError(null);
    setAttemptsError(null);
  }, [
    project.id,
    endpoints,
    initialEvents,
    initialNextCursor,
    initialHasMore,
    initialSelectedEventId,
    initialEventDetail,
    initialAttempts,
    initialPolicyMode,
  ]);

  // Debounce search input
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 240);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const buildFilterParams = React.useCallback(
    (cursor?: string | null) => {
      const params = new URLSearchParams();
      params.set('limit', '50');
      params.set('sort', sort);
      if (endpointFilter) {
        params.set('endpointId', endpointFilter);
      }
      if (methodFilter) {
        params.set('method', methodFilter);
      }
      if (debouncedQuery) {
        params.set('q', debouncedQuery);
      }
      if (fromFilter) {
        params.set('from', fromFilter);
      }
      if (toFilter) {
        params.set('to', toFilter);
      }
      if (cursor) {
        params.set('cursor', cursor);
      }
      return params;
    },
    [sort, endpointFilter, methodFilter, debouncedQuery, fromFilter, toFilter],
  );

  const fetchEventsList = React.useCallback(
    async (options: { cursor?: string | null; append?: boolean; silent?: boolean } = {}) => {
      const { cursor = null, append = false, silent = false } = options;
      if (append) {
        setLoadingMore(true);
      } else if (!silent) {
        setListLoading(true);
      }
      setListError(null);

      try {
        const params = buildFilterParams(cursor);
        const data = await apiRequest<ListEventsResponse>(
          `/api/v1/projects/${project.id}/events?${params.toString()}`,
        );

        if (append) {
          setEvents((prev) => {
            const seen = new Set(prev.map((item) => item.id));
            const next = [...prev];
            for (const item of data.events) {
              if (!seen.has(item.id)) {
                next.push(item);
              }
            }
            return next;
          });
          setNextCursor(data.nextCursor);
          setHasMore(data.hasMore);
        } else if (silent) {
          let appendedOlderCount = 0;
          setEvents((prev) => {
            const existingIds = new Set(prev.map((item) => item.id));
            const freshItems: EventSummaryDto[] = [];
            const freshIds: Record<string, boolean> = {};
            for (const item of data.events) {
              if (!existingIds.has(item.id)) {
                freshIds[item.id] = true;
                freshItems.push(item);
              }
            }
            if (Object.keys(freshIds).length > 0) {
              setRecentIds((curr) => ({ ...curr, ...freshIds }));
              window.setTimeout(() => {
                setRecentIds((curr) => {
                  const copy = { ...curr };
                  for (const key of Object.keys(freshIds)) {
                    delete copy[key];
                  }
                  return copy;
                });
              }, 2400);
            }
            if (prev.length > data.events.length) {
              appendedOlderCount = prev.length;
              return freshItems.length > 0 ? [...freshItems, ...prev] : prev;
            }
            return data.events;
          });
          if (appendedOlderCount === 0) {
            setNextCursor(data.nextCursor);
            setHasMore(data.hasMore);
          }
        } else {
          setEvents(data.events);
          setNextCursor(data.nextCursor);
          setHasMore(data.hasMore);
        }
      } catch (err) {
        setListError(err);
      } finally {
        setListLoading(false);
        setLoadingMore(false);
      }
    },
    [buildFilterParams, project.id],
  );

  // Refetch list when filters or sort change after mount
  React.useEffect(() => {
    if (!hasMountedFiltersRef.current) {
      hasMountedFiltersRef.current = true;
      return;
    }
    void fetchEventsList();
  }, [fetchEventsList]);

  // Sync URL query params cleanly without triggering RSC reload
  React.useEffect(() => {
    const params = new URLSearchParams();
    if (selectedEventId) {
      params.set('eventId', selectedEventId);
    }
    if (endpointFilter) {
      params.set('endpointId', endpointFilter);
    }
    if (methodFilter) {
      params.set('method', methodFilter);
    }
    if (debouncedQuery) {
      params.set('q', debouncedQuery);
    }
    if (fromFilter) {
      params.set('from', fromFilter);
    }
    if (toFilter) {
      params.set('to', toFilter);
    }
    if (sort !== 'newest') {
      params.set('sort', sort);
    }
    const queryString = params.toString();
    const targetUrl = queryString ? `/events?${queryString}` : '/events';
    window.history.replaceState(null, '', targetUrl);
  }, [selectedEventId, endpointFilter, methodFilter, debouncedQuery, fromFilter, toFilter, sort]);

  // Fetch selected event detail whenever selection or sensitive toggle changes
  React.useEffect(() => {
    if (!selectedEventId) {
      setSelectedDetail(null);
      setDetailError(null);
      return;
    }

    if (
      selectedDetail &&
      selectedDetail.id === selectedEventId &&
      selectedDetail.sensitiveHeadersIncluded === includeSensitive
    ) {
      return;
    }

    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);

    const qs = includeSensitive ? '?includeSensitive=true' : '';
    apiRequest<{ ok: true; event: EventDetailDto }>(`/api/v1/events/${selectedEventId}${qs}`)
      .then((data) => {
        if (!cancelled) {
          setSelectedDetail(data.event);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDetailError(err);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setDetailLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedEventId, includeSensitive, selectedDetail]);

  const fetchAttemptsForEvent = React.useCallback(
    async (eventId: string, options: { silent?: boolean } = {}) => {
      if (!options.silent) {
        setAttemptsLoading(true);
      }
      setAttemptsError(null);
      try {
        const data = await listEventAttempts(eventId);
        setAttempts(data.attempts);
        setPolicyMode(data.replayPolicyMode);
      } catch (err) {
        setAttemptsError(err);
      } finally {
        setAttemptsLoading(false);
      }
    },
    [],
  );

  // Fetch delivery attempts whenever the selected event changes
  React.useEffect(() => {
    if (!selectedEventId) {
      setAttempts([]);
      setAttemptsError(null);
      return;
    }

    if (attemptsSsrEventIdRef.current === selectedEventId) {
      attemptsSsrEventIdRef.current = null;
      return;
    }

    let cancelled = false;
    setAttemptsLoading(true);
    setAttemptsError(null);

    listEventAttempts(selectedEventId)
      .then((data) => {
        if (!cancelled) {
          setAttempts(data.attempts);
          setPolicyMode(data.replayPolicyMode);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAttempts([]);
          setAttemptsError(err);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setAttemptsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedEventId]);

  const handleSelectEvent = React.useCallback((eventId: string) => {
    setSelectedEventId(eventId);
    setIncludeSensitive(false);
    setMobileShowInspector(true);
  }, []);

  // Keyboard shortcuts: ? toggles help, / focuses search, j/k or ArrowDown/ArrowUp navigate events, Enter opens permalink, r opens replay
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (event.key === 'Escape' && target === searchInputRef.current) {
        searchInputRef.current?.blur();
        return;
      }

      if (event.key === '?' && !isTyping && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (event.key === '/' && !isTyping && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (isTyping || shortcutsOpen || createEndpointOpen || events.length === 0) {
        return;
      }

      if (event.key === 'ArrowDown' || event.key === 'j') {
        event.preventDefault();
        const idx = events.findIndex((item) => item.id === selectedEventId);
        const nextIdx = idx === -1 ? 0 : Math.min(events.length - 1, idx + 1);
        const nextEvent = events[nextIdx];
        if (nextEvent) {
          handleSelectEvent(nextEvent.id);
        }
      } else if (event.key === 'ArrowUp' || event.key === 'k') {
        event.preventDefault();
        const idx = events.findIndex((item) => item.id === selectedEventId);
        const prevIdx = idx <= 0 ? 0 : idx - 1;
        const prevEvent = events[prevIdx];
        if (prevEvent) {
          handleSelectEvent(prevEvent.id);
        }
      } else if (
        event.key === 'r' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        selectedEventId
      ) {
        event.preventDefault();
        router.push(`/events/${selectedEventId}/replay`);
      } else if (
        event.key === 'Enter' &&
        selectedEventId &&
        target &&
        target.tagName !== 'BUTTON' &&
        target.tagName !== 'A'
      ) {
        event.preventDefault();
        router.push(`/events/${selectedEventId}`);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [events, selectedEventId, handleSelectEvent, router, shortcutsOpen, createEndpointOpen]);

  React.useEffect(() => {
    return () => {
      if (streamRefreshTimerRef.current !== null) {
        window.clearTimeout(streamRefreshTimerRef.current);
      }
    };
  }, []);

  const { status: streamStatus } = useEventStream({
    projectId: project.id,
    enabled: streamEnabled,
    onEventCreated: (payload) => {
      if (sort !== 'newest') {
        return;
      }
      if (endpointFilter && payload.endpointId && payload.endpointId !== endpointFilter) {
        return;
      }
      if (streamRefreshTimerRef.current !== null) {
        window.clearTimeout(streamRefreshTimerRef.current);
      }
      streamRefreshTimerRef.current = window.setTimeout(() => {
        streamRefreshTimerRef.current = null;
        void fetchEventsList({ silent: true });
      }, 120);
    },
    onAttemptUpdated: (payload) => {
      if (selectedEventId && payload.eventId === selectedEventId) {
        void fetchAttemptsForEvent(selectedEventId, { silent: true });
      }
    },
  });

  const handleDeleteEvent = async (eventId: string) => {
    await apiRequest(`/api/v1/events/${eventId}`, { method: 'DELETE' });
    setEvents((prev) => {
      const idx = prev.findIndex((item) => item.id === eventId);
      const remaining = prev.filter((item) => item.id !== eventId);
      if (selectedEventId === eventId) {
        const nextCandidate = remaining[idx] ?? remaining[idx - 1] ?? null;
        setSelectedEventId(nextCandidate?.id ?? null);
        if (!nextCandidate) {
          setSelectedDetail(null);
          setAttempts([]);
          setMobileShowInspector(false);
        }
      }
      return remaining;
    });
  };

  const handleDuplicateEvent = async (eventId: string) => {
    const res = await duplicateEvent(eventId);
    const created = res.event;
    attemptsSsrEventIdRef.current = created.id;
    setSelectedEventId(created.id);
    setSelectedDetail(created);
    setAttempts([]);
    setAttemptsError(null);
    setIncludeSensitive(false);
    setMobileShowInspector(true);
    setRecentIds((curr) => ({ ...curr, [created.id]: true }));
    window.setTimeout(() => {
      setRecentIds((curr) => {
        const copy = { ...curr };
        delete copy[created.id];
        return copy;
      });
    }, 2400);
    void fetchEventsList({ silent: true });
  };

  const activeFiltersCount =
    (endpointFilter ? 1 : 0) +
    (methodFilter ? 1 : 0) +
    (debouncedQuery ? 1 : 0) +
    (fromFilter || toFilter ? 1 : 0);

  const applyPresetRange = (hours: number | null, label: string | null) => {
    if (hours === null) {
      setFromFilter('');
      setToFilter('');
      setDraftFromLocal('');
      setDraftToLocal('');
      setDatePresetLabel(null);
      return;
    }
    const iso = new Date(Date.now() - hours * 3600_000).toISOString();
    setFromFilter(iso);
    setToFilter('');
    setDraftFromLocal(toDatetimeLocalValue(iso));
    setDraftToLocal('');
    setDatePresetLabel(label);
  };

  const firstActiveEndpoint = endpointsList.find((ep) => ep.isActive && ep.captureUrl);
  const streamMeta = streamBadgeMeta(streamStatus);

  return (
    <div className="flex min-h-[calc(100vh-3.25rem)] flex-col lg:h-screen">
      {/* Top Filter & Stream Bar */}
      <div className="border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h1 className="text-base font-semibold tracking-tight text-[var(--fg)]">Events</h1>
            <Badge>{project.name}</Badge>
            <button
              type="button"
              onClick={() => setStreamEnabled((prev) => !prev)}
              title={streamEnabled ? 'Pause live updates' : 'Resume live updates'}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-0.5 font-mono text-[11px] text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg)]"
            >
              <StatusDot tone={streamMeta.tone} pulse={streamMeta.pulse} />
              <span>{streamMeta.label}</span>
              {streamEnabled ? (
                <Pause className="ml-0.5 h-2.5 w-2.5 text-[var(--fg-muted)]" />
              ) : (
                <Play className="ml-0.5 h-2.5 w-2.5 text-emerald-400" />
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56 md:w-64">
              <Search className="pointer-events-none absolute top-2 left-2.5 h-4 w-4 text-[var(--fg-muted)]" />
              <Input
                ref={searchInputRef}
                type="text"
                placeholder="Search payload, type, UUID... (/)"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="pr-7 pl-8 text-xs"
                aria-label="Search events"
              />
              {searchInput ? (
                <button
                  type="button"
                  onClick={() => setSearchInput('')}
                  aria-label="Clear search"
                  className="absolute top-2 right-2 text-[var(--fg-muted)] hover:text-[var(--fg)]"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : null}
            </div>

            <select
              aria-label="Filter by endpoint"
              value={endpointFilter}
              onChange={(e) => setEndpointFilter(e.target.value)}
              className="h-8 max-w-[160px] rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 py-1 text-xs leading-tight text-[var(--fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              <option value="">All endpoints</option>
              {endpointsList.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  {ep.name}
                  {!ep.isActive ? ' (revoked)' : ''}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by HTTP method"
              value={methodFilter}
              onChange={(e) => setMethodFilter(e.target.value)}
              className="h-8 rounded-md border border-[var(--border-strong)] bg-[var(--bg)] px-2 py-1 font-mono text-xs leading-tight text-[var(--fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              <option value="">All methods</option>
              {ALLOWED_INGEST_METHODS.map((method) => (
                <option key={method} value={method}>
                  {method}
                </option>
              ))}
            </select>

            <Dropdown
              align="right"
              menuClassName="left-0 xl:left-auto xl:right-0"
              trigger={
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className={cn(
                    'h-8',
                    (fromFilter || toFilter) && 'border-emerald-500/40 text-emerald-400',
                  )}
                  aria-label="Filter by date range"
                >
                  <Calendar className="h-3.5 w-3.5" />
                  <span>{datePresetLabel ?? 'Any time'}</span>
                </Button>
              }
            >
              {(close) => (
                <div className="w-72 space-y-2.5 p-2 text-xs">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    Quick Ranges
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { label: 'All time', hours: null },
                        { label: 'Last 1h', hours: 1 },
                        { label: 'Last 24h', hours: 24 },
                        { label: 'Last 7d', hours: 24 * 7 },
                      ] as const
                    ).map((preset) => (
                      <Button
                        key={preset.label}
                        type="button"
                        variant={
                          (preset.hours === null && !fromFilter && !toFilter) ||
                          datePresetLabel === preset.label
                            ? 'secondary'
                            : 'outline'
                        }
                        size="xs"
                        onClick={() => {
                          applyPresetRange(
                            preset.hours,
                            preset.hours === null ? null : preset.label,
                          );
                          close();
                        }}
                      >
                        {preset.label}
                      </Button>
                    ))}
                  </div>

                  <div className="border-t border-[var(--border)] pt-2">
                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                      Custom Window
                    </div>
                    <div className="space-y-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--fg-muted)]">From</span>
                        <Input
                          type="datetime-local"
                          value={draftFromLocal}
                          onChange={(e) => setDraftFromLocal(e.target.value)}
                          className="h-7 px-2 font-mono text-[11px]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--fg-muted)]">To</span>
                        <Input
                          type="datetime-local"
                          value={draftToLocal}
                          onChange={(e) => setDraftToLocal(e.target.value)}
                          className="h-7 px-2 font-mono text-[11px]"
                        />
                      </label>
                      <div className="flex justify-end gap-1.5 pt-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            applyPresetRange(null, null);
                            close();
                          }}
                        >
                          Reset
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          onClick={() => {
                            const nextFrom = fromDatetimeLocalValue(draftFromLocal);
                            const nextTo = fromDatetimeLocalValue(draftToLocal);
                            setFromFilter(nextFrom);
                            setToFilter(nextTo);
                            setDatePresetLabel(nextFrom || nextTo ? 'Custom range' : null);
                            close();
                          }}
                        >
                          Apply
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </Dropdown>

            <Button
              type="button"
              variant="outline"
              size="xs"
              className="h-8"
              onClick={() => setSort((prev) => (prev === 'newest' ? 'oldest' : 'newest'))}
              title="Toggle sort order"
            >
              <ArrowDownUp className="h-3.5 w-3.5" />
              <span>{sort === 'newest' ? 'Newest' : 'Oldest'}</span>
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => void fetchEventsList()}
              disabled={listLoading}
              aria-label="Refresh events"
              title="Refresh events"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', listLoading && 'animate-spin')} />
            </Button>

            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => setShortcutsOpen(true)}
              aria-label="Keyboard shortcuts (?)"
              title="Keyboard shortcuts (?)"
              className="h-8 w-8"
            >
              <HelpCircle className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>

      {/* Master-Detail Split Pane */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[380px_minmax(0,1fr)] xl:grid-cols-[420px_minmax(0,1fr)]">
        {/* Left Pane: Event List */}
        <section
          aria-label="Event inbox"
          className={cn(
            'flex min-h-0 flex-col border-r border-[var(--border)] bg-[var(--bg-sidebar)]',
            mobileShowInspector ? 'hidden lg:flex' : 'flex',
          )}
        >
          {streamStatus === 'reconnecting' ? (
            <div className="mx-3 mt-3 flex items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-300">
              <span>Live stream interrupted. Reconnecting automatically...</span>
              <button
                type="button"
                onClick={() => void fetchEventsList({ silent: true })}
                className="font-medium underline underline-offset-2 hover:text-amber-200"
              >
                Sync now
              </button>
            </div>
          ) : null}

          {listError ? (
            <ErrorBanner
              error={listError}
              fallbackMessage="Failed to load events."
              onRetry={() => void fetchEventsList()}
              onDismiss={() => setListError(null)}
              className="m-3"
            />
          ) : null}

          <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2 text-[11px] text-[var(--fg-muted)]">
            <span className="font-mono tabular-nums">
              {events.length} {events.length === 1 ? 'event' : 'events'}
              {hasMore ? '+' : ''}
            </span>
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="hidden items-center gap-1 rounded px-1.5 py-0.5 font-mono transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--fg)] sm:inline-flex"
              title="Show keyboard shortcuts"
            >
              <span>j / k</span>
              <span aria-hidden="true">·</span>
              <kbd className="rounded border border-[var(--border)] bg-[var(--bg)] px-1 text-[10px]">
                ?
              </kbd>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto">
            {listLoading && events.length === 0 ? (
              <div className="space-y-2 p-3">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-14 animate-pulse rounded-md border border-[var(--border)] bg-[var(--bg-muted)]/40"
                  />
                ))}
              </div>
            ) : events.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-5 py-12 text-center">
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-muted)] text-[var(--fg-muted)]">
                  <Inbox className="h-4 w-4" />
                </span>
                <p className="mt-3 text-sm font-medium text-[var(--fg)]">
                  {activeFiltersCount > 0 ? 'No matching events' : 'No events captured yet'}
                </p>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--fg-muted)]">
                  {activeFiltersCount > 0
                    ? 'Try clearing one or more filters to view all deliveries.'
                    : firstActiveEndpoint?.captureUrl
                      ? 'Send a webhook to your active endpoint below and watch it appear live.'
                      : 'Create a capture endpoint to begin inspecting incoming webhooks.'}
                </p>

                {activeFiltersCount > 0 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    className="mt-4"
                    onClick={() => {
                      setEndpointFilter('');
                      setMethodFilter('');
                      setSearchInput('');
                      setDebouncedQuery('');
                      applyPresetRange(null, null);
                    }}
                  >
                    Clear filters
                  </Button>
                ) : firstActiveEndpoint?.captureUrl ? (
                  <div className="mt-5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-left">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--fg-muted)]">
                        <Terminal className="h-3 w-3 text-emerald-400" />
                        <span>{firstActiveEndpoint.name}</span>
                      </span>
                      <CopyButton
                        value={`curl -X POST "${firstActiveEndpoint.captureUrl}" -H "Content-Type: application/json" -d '{"event":"order.created","id":"ord_123"}'`}
                        label="Copy"
                        variant="ghost"
                      />
                    </div>
                    <pre className="overflow-x-auto font-mono text-[10px] leading-relaxed text-[var(--fg-muted)]">
                      {`curl -X POST "${firstActiveEndpoint.captureUrl}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"event":"order.created","id":"ord_123"}'`}
                    </pre>
                  </div>
                ) : (
                  <Button
                    type="button"
                    size="xs"
                    className="mt-4"
                    onClick={() => setCreateEndpointOpen(true)}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Create Endpoint</span>
                  </Button>
                )}
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {events.map((item) => {
                  const selected = item.id === selectedEventId;
                  const isFresh = Boolean(recentIds[item.id]);

                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleSelectEvent(item.id)}
                        className={cn(
                          'relative flex w-full items-start justify-between gap-2.5 px-4 py-3 text-left transition-colors',
                          selected ? 'bg-[var(--bg-subtle)]' : 'hover:bg-[var(--bg-muted)]/60',
                          isFresh && 'animate-fade-in bg-emerald-500/[0.06]',
                        )}
                      >
                        {selected ? (
                          <span
                            aria-hidden="true"
                            className="absolute top-0 bottom-0 left-0 w-[2px] bg-emerald-400"
                          />
                        ) : null}

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <MethodBadge method={item.method} compact />
                            <span
                              className={cn(
                                'truncate text-[13px] font-medium',
                                selected ? 'text-[var(--fg)]' : 'text-[var(--fg-secondary)]',
                              )}
                            >
                              {item.detectedEventType ?? item.path}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 font-mono text-[11px] text-[var(--fg-muted)]">
                            <span className="truncate">{item.endpointName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="shrink-0">{item.id.slice(0, 8)}</span>
                          </div>
                        </div>

                        <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                          <div
                            className="text-[var(--fg-secondary)]"
                            title={formatExactTime(item.receivedAt)}
                          >
                            {formatRelativeTime(item.receivedAt)}
                          </div>
                          <div className="mt-0.5 text-[var(--fg-muted)]">
                            {formatBytes(item.bodySize)}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {hasMore && nextCursor ? (
              <div className="border-t border-[var(--border)] p-3 text-center">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="w-full"
                  disabled={loadingMore}
                  onClick={() => void fetchEventsList({ cursor: nextCursor, append: true })}
                >
                  {loadingMore ? 'Loading older events...' : 'Load older events'}
                </Button>
              </div>
            ) : null}
          </div>
        </section>

        {/* Right Pane: Event Inspector or 0-Endpoint Onboarding */}
        <section
          aria-label="Event inspector"
          className={cn(
            'min-h-0 bg-[var(--bg)]',
            mobileShowInspector ? 'flex flex-col' : 'hidden lg:flex lg:flex-col',
          )}
        >
          {endpointsList.length === 0 &&
          events.length === 0 &&
          !selectedDetail &&
          !detailLoading &&
          !detailError ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <div className="w-full max-w-2xl">
                <ZeroEndpointOnboarding
                  projectId={project.id}
                  projectName={project.name}
                  variant="events"
                  onEndpointCreated={(created) => {
                    setEndpointsList((prev) => [created, ...prev]);
                  }}
                />
              </div>
            </div>
          ) : (
            <EventInspector
              event={selectedDetail}
              loading={detailLoading}
              error={detailError}
              attempts={attempts}
              attemptsLoading={attemptsLoading}
              attemptsError={attemptsError}
              replayPolicyMode={policyMode}
              onRefreshAttempts={
                selectedEventId ? () => void fetchAttemptsForEvent(selectedEventId) : undefined
              }
              includeSensitive={includeSensitive}
              onToggleIncludeSensitive={() => setIncludeSensitive((prev) => !prev)}
              onDelete={handleDeleteEvent}
              onDuplicate={handleDuplicateEvent}
              onBack={() => setMobileShowInspector(false)}
              standaloneHref={selectedEventId ? `/events/${selectedEventId}` : undefined}
            />
          )}
        </section>
      </div>

      <CreateEndpointDialog
        open={createEndpointOpen}
        onOpenChange={setCreateEndpointOpen}
        projectId={project.id}
        onCreated={(created) => {
          setEndpointsList((prev) => [created, ...prev]);
        }}
      />

      <Dialog
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        title="Keyboard Shortcuts"
        description="Navigate the live event inbox and jump to Replay Workbench without leaving the keyboard."
      >
        <div className="space-y-3">
          <div className="divide-y divide-[var(--border)] overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)] text-xs">
            {[
              { keys: ['j', '↓'], description: 'Select next event in inbox' },
              { keys: ['k', '↑'], description: 'Select previous event in inbox' },
              { keys: ['Enter'], description: 'Open standalone inspector permalink' },
              { keys: ['r'], description: 'Open Replay Workbench for selected event' },
              { keys: ['/'], description: 'Focus search input' },
              { keys: ['?'], description: 'Toggle keyboard shortcuts dialog' },
              { keys: ['Esc'], description: 'Unfocus search or close dialog' },
            ].map((row) => (
              <div
                key={row.description}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5"
              >
                <span className="text-[var(--fg-secondary)]">{row.description}</span>
                <div className="flex shrink-0 items-center gap-1">
                  {row.keys.map((key, idx) => (
                    <React.Fragment key={key}>
                      {idx > 0 ? (
                        <span className="text-[10px] text-[var(--fg-muted)]">/</span>
                      ) : null}
                      <kbd className="inline-flex min-w-[24px] items-center justify-center rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--fg)]">
                        {key}
                      </kbd>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between pt-1 text-[11px] text-[var(--fg-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <Keyboard className="h-3.5 w-3.5 text-emerald-400" />
              <span>Shortcuts are disabled while typing in inputs.</span>
            </span>
            <Button type="button" size="xs" onClick={() => setShortcutsOpen(false)}>
              Close
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
