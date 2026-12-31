import { cn } from '@/lib/utils';

export type StatusTone = 'live' | 'warning' | 'muted' | 'danger';

export function StatusDot({
  tone = 'live',
  pulse = false,
  className,
}: {
  tone?: StatusTone;
  pulse?: boolean;
  className?: string;
}) {
  const colorMap: Record<StatusTone, string> = {
    live: 'bg-emerald-400',
    warning: 'bg-amber-400',
    muted: 'bg-zinc-500',
    danger: 'bg-rose-400',
  };

  return (
    <span className={cn('relative inline-flex h-2 w-2 shrink-0', className)}>
      {pulse ? (
        <span
          className={cn(
            'absolute inline-flex h-full w-full animate-ping rounded-full opacity-60',
            colorMap[tone],
          )}
        />
      ) : null}
      <span className={cn('relative inline-flex h-2 w-2 rounded-full', colorMap[tone])} />
    </span>
  );
}
