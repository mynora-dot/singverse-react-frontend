import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function DataToolbar({ className, children, actions, ...props }: ComponentProps<'div'> & { actions?: ReactNode }) {
  return <div data-slot="data-toolbar" className={cn('flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2', className)} {...props}>
    <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-2">{children}</div>
    {actions && <div data-slot="data-toolbar-actions" className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
  </div>
}
