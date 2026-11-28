import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function StatusStrip({ className, children, actions, ...props }: ComponentProps<'div'> & { actions?: ReactNode }) {
  return <div data-slot="status-strip" className={cn('flex min-h-12 min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-2xl border border-border/80 bg-card/85 px-3 py-1.5 text-sm shadow-2xs sm:px-4', className)} {...props}>
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">{children}</div>
    {actions && <div className="flex min-w-0 flex-wrap items-center gap-1.5">{actions}</div>}
  </div>
}

const toneClasses = { neutral: 'text-muted-foreground', success: 'text-success', warning: 'text-warning', destructive: 'text-destructive' }

export function StatusDot({ tone = 'neutral', className, children, ...props }: ComponentProps<'span'> & { tone?: keyof typeof toneClasses }) {
  return <span className={cn('inline-flex min-w-0 items-center gap-1.5 text-xs font-medium', toneClasses[tone], className)} {...props}>
    <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" /><span className="min-w-0 wrap-anywhere">{children}</span>
  </span>
}
