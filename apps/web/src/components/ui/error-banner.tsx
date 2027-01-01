'use client';

import { AlertCircle, Clock, RefreshCw, WifiOff, X } from 'lucide-react';
import * as React from 'react';
import { ApiClientError, type ApiErrorKind } from '@/lib/api-client';
import { cn } from '@/lib/utils';

interface ErrorBannerProps {
  error: unknown;
  fallbackMessage?: string;
  onRetry?: () => void;
  onDismiss?: () => void;
  className?: string;
}

export function normalizeErrorInfo(
  error: unknown,
  fallbackMessage = 'Something went wrong. Please try again.',
): {
  message: string;
  kind: ApiErrorKind;
  retryAfterSeconds: number | null;
} {
  if (error instanceof ApiClientError) {
    return {
      message: error.message,
      kind: error.kind,
      retryAfterSeconds: error.retryAfterSeconds,
    };
  }
  if (error instanceof Error) {
    return {
      message: error.message || fallbackMessage,
      kind: 'http_error',
      retryAfterSeconds: null,
    };
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return {
      message: error,
      kind: 'http_error',
      retryAfterSeconds: null,
    };
  }
  return {
    message: fallbackMessage,
    kind: 'http_error',
    retryAfterSeconds: null,
  };
}

export function ErrorBanner({
  error,
  fallbackMessage,
  onRetry,
  onDismiss,
  className,
}: ErrorBannerProps) {
  const { message, kind, retryAfterSeconds } = normalizeErrorInfo(error, fallbackMessage);
  const [countdown, setCountdown] = React.useState<number | null>(retryAfterSeconds);

  React.useEffect(() => {
    setCountdown(retryAfterSeconds);
  }, [retryAfterSeconds, message]);

  React.useEffect(() => {
    if (countdown === null || countdown <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setCountdown((prev) => (prev !== null && prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [countdown]);

  if (!error) {
    return null;
  }

  const isRateLimited = kind === 'rate_limited';
  const isConnectionIssue = kind === 'offline' || kind === 'network_error';

  const Icon = isRateLimited ? Clock : isConnectionIssue ? WifiOff : AlertCircle;
  const title = isRateLimited
    ? 'Rate limit reached (429)'
    : kind === 'offline'
      ? 'You are offline'
      : kind === 'network_error'
        ? 'API connection error'
        : null;

  return (
    <div
      role="alert"
      className={cn(
        'flex items-start justify-between gap-2.5 rounded-md border px-3 py-2 text-xs',
        isRateLimited || isConnectionIssue
          ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
          : 'border-rose-500/30 bg-rose-500/10 text-rose-400',
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <div className="min-w-0 space-y-0.5">
          {title ? <div className="font-semibold">{title}</div> : null}
          <div className="break-words leading-relaxed">
            {message}
            {isRateLimited && countdown !== null && countdown > 0 ? (
              <span className="ml-1.5 font-mono text-[11px] text-amber-200 tabular-nums">
                ({countdown}s)
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            disabled={isRateLimited && countdown !== null && countdown > 0}
            className="inline-flex items-center gap-1 rounded border border-current/25 px-2 py-0.5 text-[11px] font-medium transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Retry</span>
          </button>
        ) : null}
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss error"
            className="rounded p-0.5 opacity-80 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
