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
  return <div data-slot="data-panel" className={cn('min-w-0 rounded-2xl border border-border/80 bg-card/90 shadow-2xs',
    bulkActions ? 'overflow-clip' : 'overflow-hidden', className)} aria-busy={loading} {...props}>
    {bulkActions && <div className="sticky top-0 z-10 border-b border-border/70 bg-card/95 px-3 py-1.5 backdrop-blur-md sm:px-4">
      {bulkActions}
    </div>}
    {loading ? <div role="status" aria-label={loadingLabel} className="grid divide-y divide-border/60">
      <p className="px-3 py-2 text-xs text-muted-foreground sm:px-4">{loadingLabel}</p>
      {Array.from({ length: 4 }, (_, index) => <div key={index} className="flex min-h-14 items-center gap-3 px-4" aria-hidden="true">
        <div className="sv-skeleton size-8 shrink-0 rounded-[10px]" />
        <div className="sv-skeleton h-2.5 w-1/3 rounded-full" />
      </div>)}
    </div> : empty ? <div className="grid justify-items-center gap-3 px-4 py-8 text-center text-sm text-muted-foreground">{empty}</div> : children}
    {pagination && <div data-slot="data-pagination" className="border-t border-border/70 px-3 py-2.5 text-sm sm:px-4">{pagination}</div>}
  </div>
}
