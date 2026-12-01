import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function PageActions({ title, context, children, className }: {
  title: string
  context?: ReactNode
  children?: ReactNode
  className?: string
}) {
  const heading = <h1 className="sr-only">{title}</h1>
  if (!context && !children) return heading

  return <header data-slot="page-actions" className={cn('flex min-h-9 min-w-0 flex-wrap items-center gap-x-3 gap-y-2', className)}>
    {heading}
    {context}
    {children && <div data-slot="page-actions-end" className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">{children}</div>}
  </header>
}

/** Visible title for details that have their own identity within a navigation section. */
export function PageHeader({
  title,
  badge,
  description,
  hideDescription = false,
  actions,
}: {
  title: ReactNode
  badge?: ReactNode
  description?: ReactNode
  hideDescription?: boolean
  actions?: ReactNode
}) {
  return (
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <div className="grid min-w-0 gap-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="sv-text-title-lg min-w-0 wrap-anywhere">{title}</h1>
          {badge}
        </div>
        {!hideDescription && description && <p className="text-xs leading-relaxed text-muted-foreground/80">{description}</p>}
      </div>
      {actions && <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}
