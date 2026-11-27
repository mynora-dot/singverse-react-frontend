import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

type DataPanelProps = ComponentProps<'div'> & {
  loading?: boolean
  loadingLabel?: string
  empty?: ReactNode
  bulkActions?: ReactNode
  pagination?: ReactNode
}

export function DataPanel({ className, children, loading, loadingLabel = '正在读取…', empty, bulkActions, pagination, ...props }: DataPanelProps) {
  return <div data-slot="data-panel" className={cn('min-w-0 rounded-[0.625rem] border border-border bg-card shadow-none',
    bulkActions ? 'overflow-clip' : 'overflow-hidden', className)} aria-busy={loading} {...props}>
    {bulkActions && <div className="sticky top-[var(--admin-header-height,64px)] z-10 border-b border-border bg-card [@media(max-height:500px)]:top-0">
      <div className="bg-muted/70 px-3 py-1.5 sm:px-4">{bulkActions}</div>
    </div>}
    {loading ? <div role="status" aria-label={loadingLabel} className="grid divide-y divide-border">
      <p className="px-3 py-2 text-xs text-muted-foreground sm:px-4">{loadingLabel}</p>
      {Array.from({ length: 4 }, (_, index) => <div key={index} className="flex min-h-14 items-center gap-3 px-4" aria-hidden="true">
        <div className="size-8 shrink-0 rounded-md bg-muted motion-safe:animate-pulse" />
        <div className="h-2.5 w-1/3 rounded-full bg-muted motion-safe:animate-pulse" />
      </div>)}
    </div> : empty ? <div className="grid justify-items-center gap-3 px-4 py-8 text-center text-sm text-muted-foreground">{empty}</div> : children}
    {pagination && <div data-slot="data-pagination" className="border-t border-border px-3 py-2.5 text-sm sm:px-4">{pagination}</div>}
  </div>
}
