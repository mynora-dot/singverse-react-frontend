import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function StatusStrip({ className, children, actions, ...props }: ComponentProps<'div'> & { actions?: ReactNode }) {
  return <div data-slot="status-strip" className={cn(
    'flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[var(--sv-radius-md)] border border-[var(--border-subtle)] bg-[color-mix(in_oklab,var(--card)_78%,transparent)] px-4 py-2 text-sm shadow-[var(--surface-highlight)]',
    className,
  )} {...props}>
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">{children}</div>
    {actions && <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
  </div>
}

const toneClasses = { neutral: 'text-muted-foreground', success: 'text-success', warning: 'text-warning', destructive: 'text-destructive' }

export function StatusDot({ tone = 'neutral', pulse, className, children, ...props }: ComponentProps<'span'> & {
  tone?: keyof typeof toneClasses
  pulse?: boolean
}) {
  return <span className={cn('inline-flex min-w-0 items-center gap-1.5 text-xs font-medium', toneClasses[tone], className)} {...props}>
    <span className={cn('size-1.5 shrink-0 rounded-full bg-current', pulse && 'sv-status-breathe')} aria-hidden="true" />
    <span className="min-w-0 wrap-anywhere">{children}</span>
  </span>
}
