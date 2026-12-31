import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-[13px] font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 active:scale-[0.985] disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: {
        default:
          'bg-emerald-500 text-zinc-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] hover:bg-emerald-400',
        outline:
          'border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--fg)] hover:bg-[var(--bg-muted)] hover:border-[var(--border-strong)]',
        secondary:
          'bg-[var(--bg-subtle)] text-[var(--fg)] hover:bg-[var(--bg-muted)] border border-[var(--border)]',
        ghost: 'text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]',
        danger:
          'border border-rose-500/35 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 hover:text-rose-300',
        dangerSolid:
          'bg-rose-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] hover:bg-rose-500',
      },
      size: {
        default: 'h-9 px-3.5 py-2',
        sm: 'h-8 rounded-md px-2.5 text-xs',
        xs: 'h-7 rounded px-2 text-xs',
        icon: 'h-8 w-8',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  },
);
Button.displayName = 'Button';
