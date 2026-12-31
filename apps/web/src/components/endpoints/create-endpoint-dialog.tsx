'use client';

import { AlertCircle, CheckCircle2, Terminal } from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import type { EndpointDto } from '@/lib/types';

interface CreateEndpointDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  onCreated?: (endpoint: EndpointDto) => void;
}

export function CreateEndpointDialog({
  open,
  onOpenChange,
  projectId,
  onCreated,
}: CreateEndpointDialogProps) {
  const router = useRouter();
  const [name, setName] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [createdEndpoint, setCreatedEndpoint] = React.useState<EndpointDto | null>(null);

  React.useEffect(() => {
    if (!open) {
      setName('');
      setError(null);
      setSubmitting(false);
      setCreatedEndpoint(null);
    }
  }, [open]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const trimmed = name.trim();
    if (!trimmed) {
      setError('Endpoint name is required.');
      return;
    }
    if (trimmed.length > 80) {
      setError('Endpoint name must be 80 characters or fewer.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiRequest<{ ok: true; endpoint: EndpointDto }>(
        `/api/v1/projects/${projectId}/endpoints`,
        {
          method: 'POST',
          body: JSON.stringify({ name: trimmed }),
        },
      );
      setCreatedEndpoint(data.endpoint);
      onCreated?.(data.endpoint);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Failed to create capture endpoint.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const curlSnippet = createdEndpoint?.captureUrl
    ? `curl -X POST "${createdEndpoint.captureUrl}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"event":"webhook.test","ok":true}'`
    : null;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={createdEndpoint ? 'Capture endpoint created' : 'Create capture endpoint'}
      description={
        createdEndpoint
          ? 'Send any HTTP webhook request to this URL to capture and inspect it.'
          : 'Generate a unique secret URL for receiving webhook payloads.'
      }
    >
      {createdEndpoint ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              Endpoint <strong className="font-semibold">{createdEndpoint.name}</strong> is active.
            </span>
          </div>

          {createdEndpoint.captureUrl ? (
            <div className="space-y-1.5">
              <Label>Capture URL</Label>
              <div className="flex items-center gap-2">
                <code className="block flex-1 overflow-x-auto rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 font-mono text-xs text-[var(--fg)]">
                  {createdEndpoint.captureUrl}
                </code>
                <CopyButton value={createdEndpoint.captureUrl} label="Copy" />
              </div>
            </div>
          ) : null}

          {curlSnippet ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-1.5">
                  <Terminal className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                  <span>Quick test command</span>
                </Label>
                <CopyButton value={curlSnippet} label="Copy cURL" variant="ghost" />
              </div>
              <pre className="overflow-x-auto rounded-md border border-[var(--border)] bg-[var(--bg)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--fg-muted)]">
                {curlSnippet}
              </pre>
            </div>
          ) : null}

          <div className="flex justify-end pt-1">
            <Button type="button" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="endpoint-name">Endpoint name</Label>
            <Input
              id="endpoint-name"
              placeholder="e.g. Stripe Billing, GitHub Events"
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={submitting}
              autoFocus
              required
            />
            <p className="text-[11px] text-[var(--fg-muted)]">
              Descriptive label shown in your event inbox and overview.
            </p>
          </div>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Creating...' : 'Create Endpoint'}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
