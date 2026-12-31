import { cn } from '@/lib/utils';

export function HookLabLogo({
  size = 'md',
  className,
}: {
  size?: 'sm' | 'md';
  className?: string;
}) {
  const iconBox = size === 'sm' ? 'h-6 w-6 rounded-md' : 'h-7 w-7 rounded-lg';
  const svgSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';

  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <span
        className={cn(
          'flex items-center justify-center border border-[var(--accent-border)] bg-[var(--accent-muted)] text-emerald-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]',
          iconBox,
        )}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={svgSize}
          aria-hidden="true"
        >
          <circle cx="6.5" cy="17.5" r="2.5" />
          <circle cx="17.5" cy="17.5" r="2.5" />
          <circle cx="12" cy="6.5" r="2.5" />
          <path d="M10.7 8.7 7.8 15.3" />
          <path d="M13.3 8.7 16.2 15.3" />
          <path d="M9 17.5h6" />
        </svg>
      </span>
      <span className="font-mono text-[14px] font-semibold tracking-tight text-[var(--fg)]">
        HookLab
      </span>
    </span>
  );
}
