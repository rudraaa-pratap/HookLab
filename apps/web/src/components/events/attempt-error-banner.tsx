'use client';

import type { ReplayErrorCategory, ReplayPolicyMode } from '@hooklab/shared';
import { AlertCircle, Clock, ShieldAlert, WifiOff } from 'lucide-react';
import * as React from 'react';
import { cn } from '@/lib/utils';

interface AttemptErrorBannerProps {
  errorCategory: ReplayErrorCategory | null;
  errorMessage: string | null;
  policyMode?: ReplayPolicyMode | null;
  className?: string;
}

export function AttemptErrorBanner({
  errorCategory,
  errorMessage,
  policyMode,
  className,
}: AttemptErrorBannerProps) {
  if (!errorMessage && !errorCategory) {
    return null;
  }

  const isSsrf = errorCategory === 'ssrf_blocked';
  const isTimeout = errorCategory === 'timeout';
  const isNetwork = errorCategory === 'network_error';
  const isInvalidUrl = errorCategory === 'invalid_url';

  const Icon = isSsrf ? ShieldAlert : isTimeout ? Clock : isNetwork ? WifiOff : AlertCircle;

  const title = isSsrf
    ? 'Blocked by SSRF Protection'
    : isTimeout
      ? 'Destination Request Timed Out'
      : isNetwork
        ? 'Destination Unreachable'
        : isInvalidUrl
          ? 'Invalid Destination URL'
          : null;

  const guidance = isSsrf
    ? policyMode === 'strict'
      ? 'REPLAY_POLICY_MODE=strict blocks localhost, private LAN, and metadata targets. Use REPLAY_POLICY_MODE=local for local receivers or allowlist specific hosts via REPLAY_ALLOWLIST_HOSTS.'
      : 'Cloud metadata, link-local, and non-loopback private ranges are blocked unless explicitly allowlisted in REPLAY_ALLOWLIST_HOSTS.'
    : isTimeout
      ? 'Try increasing the replay timeout (up to 30s) or confirm your destination endpoint responds in time.'
      : isNetwork
        ? 'Verify the destination service is running and reachable from the HookLab API process.'
        : null;

  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-2 rounded-md border px-3 py-2 text-xs',
        isTimeout || isNetwork
          ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
          : 'border-rose-500/35 bg-rose-500/10 text-rose-300',
        className,
      )}
    >
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div className="min-w-0 space-y-1">
        {title ? <div className="font-semibold">{title}</div> : null}
        {errorMessage ? <div className="break-words">{errorMessage}</div> : null}
        {guidance ? <div className="text-[11px] leading-relaxed opacity-85">{guidance}</div> : null}
      </div>
    </div>
  );
}
