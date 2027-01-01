'use client';

import { CheckCircle2, Inbox, Plus, Sparkles, Terminal, Webhook } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { ErrorBanner } from '@/components/ui/error-banner';
import { Input } from '@/components/ui/input';
import { apiRequest } from '@/lib/api-client';
import type { EndpointDto } from '@/lib/types';

interface ZeroEndpointOnboardingProps {
  projectId: string;
  projectName: string;
  onEndpointCreated?: (endpoint: EndpointDto) => void;
  variant?: 'overview' | 'events';
}

const SUGGESTED_NAMES = ['payments-dev', 'stripe-webhooks', 'github-events'] as const;

export function ZeroEndpointOnboarding({
  projectId,
  projectName,
  onEndpointCreated,
  variant = 'overview',
}: ZeroEndpointOnboardingProps) {
  const router = useRouter();
  const [name, setName] = React.useState('payments-dev');
  const [creating, setCreating] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [createdEndpoint, setCreatedEndpoint] = React.useState<EndpointDto | null>(null);

  const handleQuickCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter an endpoint name to continue.');
      return;
    }
    if (trimmed.length > 80) {
      setError('Endpoint name must be 80 characters or fewer.');
      return;
    }

    setCreating(true);
    try {
      const data = await apiRequest<{ ok: true; endpoint: EndpointDto }>(
        `/api/v1/projects/${projectId}/endpoints`,
        {
          method: 'POST',
          body: JSON.stringify({ name: trimmed }),
        },
      );
      setCreatedEndpoint(data.endpoint);
      onEndpointCreated?.(data.endpoint);
      router.refresh();
    } catch (err) {
      setError(err);
    } finally {
      setCreating(false);
    }
  };

  const targetUrl =
    createdEndpoint?.captureUrl ?? 'http://localhost:4000/ingest/<your-endpoint-token>';

  const curlSnippet = `curl -X POST "${targetUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "X-Event-Type: payment.succeeded" \\\n  -d '{"event":"payment.succeeded","paymentId":"pay_123","amount":499}'`;

  const singleLineCurl = `curl -X POST "${targetUrl}" -H "Content-Type: application/json" -H "X-Event-Type: payment.succeeded" -d '{"event":"payment.succeeded","paymentId":"pay_123","amount":499}'`;

  return (
    <section
      aria-label="Workspace onboarding"
      className="overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg-muted)]/30 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--accent-border)] bg-[var(--accent-muted)] text-emerald-400">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-[var(--fg)]">
              Capture your first webhook in {projectName}
            </h2>
            <p className="text-xs text-[var(--fg-muted)]">
              Generate a 256-bit secret capture URL and send a test HTTP request in under 30
              seconds.
            </p>
          </div>
        </div>
        <Badge variant={createdEndpoint ? 'success' : 'muted'}>
          {createdEndpoint ? 'Step 2 of 2 · Ready to receive' : 'Step 1 of 2 · Quick setup'}
        </Badge>
      </div>

      <div className="grid gap-6 p-5 lg:grid-cols-12">
        {/* Step 1: Quick-create endpoint */}
        <div className="space-y-3 lg:col-span-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg)]">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--bg-subtle)] font-mono text-[11px] text-emerald-400">
              1
            </span>
            <span>Create a capture endpoint</span>
          </div>

          {createdEndpoint ? (
            <div className="space-y-3 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-muted)] p-3.5">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  Endpoint <strong className="font-semibold">{createdEndpoint.name}</strong> is live
                </span>
              </div>

              {createdEndpoint.captureUrl ? (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-[var(--fg-secondary)]">
                    Capture URL
                  </div>
                  <div className="flex items-center gap-1.5">
                    <code className="min-w-0 flex-1 truncate rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-[11px] text-[var(--fg)]">
                      {createdEndpoint.captureUrl}
                    </code>
                    <CopyButton value={createdEndpoint.captureUrl} label="Copy" />
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {variant === 'overview' ? (
                  <Button asChild size="xs">
                    <Link href="/events">
                      <Inbox className="h-3 w-3" />
                      <span>Open Live Inbox</span>
                    </Link>
                  </Button>
                ) : (
                  <span className="font-mono text-[11px] text-emerald-300">
                    SSE stream active — run the cURL snippet to see it arrive live.
                  </span>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={handleQuickCreate} className="space-y-3" noValidate>
              {error ? (
                <ErrorBanner
                  error={error}
                  fallbackMessage="Failed to create capture endpoint."
                  onDismiss={() => setError(null)}
                />
              ) : null}

              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  type="text"
                  aria-label="Quick-create endpoint name"
                  placeholder="payments-dev"
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={creating}
                  className="h-9 flex-1 font-mono text-xs"
                />
                <Button type="submit" size="sm" disabled={creating} className="h-9 shrink-0">
                  <Plus className="h-3.5 w-3.5" />
                  <span>{creating ? 'Creating...' : 'Create Endpoint'}</span>
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
                <span>Presets:</span>
                {SUGGESTED_NAMES.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setName(preset)}
                    className="rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg)]"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </form>
          )}
        </div>

        {/* Step 2: Copyable cURL snippet */}
        <div className="space-y-3 lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg)]">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--bg-subtle)] font-mono text-[11px] text-emerald-400">
                2
              </span>
              <span>Send a test webhook</span>
            </div>

            {createdEndpoint?.captureUrl ? (
              <CopyButton value={singleLineCurl} label="Copy cURL" variant="outline" />
            ) : (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--fg-muted)]">
                <Webhook className="h-3 w-3" />
                <span>Create endpoint to unlock live URL</span>
              </span>
            )}
          </div>

          <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
            <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-muted)]/35 px-3 py-1.5">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[var(--fg-muted)]">
                <Terminal className="h-3 w-3 text-emerald-400" />
                <span>{createdEndpoint ? createdEndpoint.name : 'example request'}</span>
              </span>
              {createdEndpoint?.captureUrl ? (
                <CopyButton value={singleLineCurl} label="Copy" variant="ghost" />
              ) : null}
            </div>
            <pre className="overflow-x-auto p-3 font-mono text-[11px] leading-relaxed text-[var(--fg-secondary)]">
              {curlSnippet}
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
}
