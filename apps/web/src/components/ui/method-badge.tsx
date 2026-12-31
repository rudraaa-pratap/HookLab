import { cn } from '@/lib/utils';

const METHOD_STYLES: Record<string, string> = {
  GET: 'border-sky-500/25 bg-sky-500/10 text-sky-400',
  POST: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400',
  PUT: 'border-amber-500/25 bg-amber-500/10 text-amber-400',
  PATCH: 'border-violet-500/25 bg-violet-500/10 text-violet-400',
  DELETE: 'border-rose-500/25 bg-rose-500/10 text-rose-400',
  OPTIONS: 'border-zinc-500/25 bg-zinc-500/10 text-zinc-400',
};

export function MethodBadge({
  method,
  compact = false,
  className,
}: {
  method: string;
  compact?: boolean;
  className?: string;
}) {
  const upper = method.toUpperCase();
  return (
    <span
      className={cn(
        'inline-flex items-center justify-center rounded border font-mono text-[10px] font-semibold tracking-wider uppercase',
        compact ? 'min-w-[46px] px-1 py-0.5' : 'min-w-[54px] px-1.5 py-0.5',
        METHOD_STYLES[upper] ??
          'border-[var(--border)] bg-[var(--bg-muted)] text-[var(--fg-muted)]',
        className,
      )}
    >
      {upper}
    </span>
  );
}
