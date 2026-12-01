import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type DataPanelLoadingVariant = 'list' | 'grid' | 'form' | 'artists'

type DataPanelProps = ComponentProps<'div'> & {
  loading?: boolean
  loadingLabel?: string
  loadingVariant?: DataPanelLoadingVariant
  loadingCount?: number
  empty?: ReactNode
  bulkActions?: ReactNode
  pagination?: ReactNode
}

const titleWidths = ['w-2/5', 'w-1/2', 'w-1/3', 'w-5/12', 'w-3/5', 'w-2/5'] as const
const subtitleWidths = ['w-1/4', 'w-1/3', 'w-1/5', 'w-1/4', 'w-2/6', 'w-1/5'] as const

function SkeletonBody({ variant, count, label }: { variant: DataPanelLoadingVariant; count?: number; label: string }) {
  if (variant === 'grid') {
    const items = count ?? 6
    return (
      <div role="status" aria-label={label} className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: items }, (_, index) => (
          <div key={index} className="grid gap-2.5" aria-hidden="true">
            <div className="sv-skeleton sv-skeleton-cover aspect-square w-full rounded-[var(--sv-radius-md)]" />
            <div className={cn('sv-skeleton sv-skeleton-line h-3', index % 2 === 0 ? 'w-3/4' : 'w-2/3')} />
            <div className="sv-skeleton sv-skeleton-line h-2.5 w-1/2 opacity-75" />
          </div>
        ))}
      </div>
    )
  }

  if (variant === 'artists') {
    const items = count ?? 8
    return (
      <div role="status" aria-label={label} className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 md:grid-cols-4">
        {Array.from({ length: items }, (_, index) => (
          <div key={index} className="grid justify-items-center gap-2.5 py-3" aria-hidden="true">
            <div className="sv-skeleton sv-skeleton-circle size-20" />
            <div className={cn('sv-skeleton sv-skeleton-line h-3', index % 2 === 0 ? 'w-20' : 'w-16')} />
            <div className="sv-skeleton sv-skeleton-line h-2.5 w-12 opacity-75" />
          </div>
        ))}
      </div>
    )
  }

  if (variant === 'form') {
    const items = count ?? 4
    return (
      <div role="status" aria-label={label} className="grid divide-y divide-[var(--border-subtle)] px-4 sm:px-5">
        {Array.from({ length: items }, (_, index) => (
          <div key={index} className="flex min-h-[56px] items-center justify-between gap-4 py-3" aria-hidden="true">
            <div className="grid flex-1 gap-2">
              <div className={cn('sv-skeleton sv-skeleton-line h-3', index % 2 === 0 ? 'w-28' : 'w-36')} />
              {index === 0 && <div className="sv-skeleton sv-skeleton-line h-2.5 w-48 opacity-70" />}
            </div>
            <div className={cn('sv-skeleton sv-skeleton-pill', index % 2 === 0 ? 'w-12' : 'w-32')} />
          </div>
        ))}
      </div>
    )
  }

  const items = count ?? 6
  return (
    <div role="status" aria-label={label} className="grid divide-y divide-[var(--border-subtle)]">
      {Array.from({ length: items }, (_, index) => (
        <div key={index} className="flex min-h-[60px] items-center gap-3.5 px-4" aria-hidden="true">
          <div className="sv-skeleton sv-skeleton-cover size-11" />
          <div className="grid min-w-0 flex-1 gap-2">
            <div className={cn('sv-skeleton sv-skeleton-line h-3', titleWidths[index % titleWidths.length])} />
            <div className={cn('sv-skeleton sv-skeleton-line h-2.5 opacity-70', subtitleWidths[index % subtitleWidths.length])} />
          </div>
          <div className="sv-skeleton sv-skeleton-pill hidden w-14 sm:block" />
        </div>
      ))}
    </div>
  )
}

export function DataPanel({
  className, children, loading, loadingLabel = '正在读取…', loadingVariant = 'list', loadingCount, empty, bulkActions, pagination, ...props
}: DataPanelProps) {
  if (!loading && empty && !bulkActions && !pagination) {
    return <div data-slot="data-panel" data-empty="" className={cn(
      'flex min-w-0 flex-col items-center justify-center gap-2 rounded-[var(--sv-radius-lg)] px-4 py-8 text-center text-[13px] text-muted-foreground/85',
      className,
    )} {...props}>{empty}</div>
  }

  return <div data-slot="data-panel" className={cn(
    'min-w-0 rounded-[var(--sv-radius-lg)] border border-[var(--border-subtle)] bg-[color-mix(in_oklab,var(--card)_86%,transparent)] shadow-[var(--surface-highlight),var(--shadow-sm)]',
    bulkActions ? 'overflow-clip' : 'overflow-hidden', className,
  )} aria-busy={loading} {...props}>
    {bulkActions && <div className="sticky top-0 z-10 border-b border-[var(--border-subtle)] bg-[var(--glass-panel-bg)] px-4 py-2 backdrop-blur-md">
      {bulkActions}
    </div>}
    {loading ? <SkeletonBody variant={loadingVariant} count={loadingCount} label={loadingLabel} />
      : empty ? <div className="flex flex-col items-center justify-center gap-2 px-4 py-6 text-center text-[13px] text-muted-foreground/85">{empty}</div>
      : children}
    {pagination && <div data-slot="data-pagination" className="border-t border-[var(--border-subtle)] px-4 py-3 text-sm">{pagination}</div>}
  </div>
}
