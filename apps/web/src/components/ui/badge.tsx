import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-medium leading-none tracking-tight',
  {
    variants: {
      variant: {
        default: 'border-[var(--border)] bg-[var(--bg-muted)] text-[var(--fg-secondary)]',
        muted: 'border-[var(--border)] bg-transparent text-[var(--fg-muted)]',
        success: 'border-[var(--accent-border)] bg-[var(--accent-muted)] text-emerald-400',
        warning: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
        danger: 'border-rose-500/30 bg-rose-500/10 text-rose-400',
        info: 'border-sky-500/30 bg-sky-500/10 text-sky-400',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
