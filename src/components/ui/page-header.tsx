import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Standardized admin page header with optional breadcrumb, inline badge, subtitle, and right-aligned actions. */
export function PageHeader({
  title,
  titleId,
  badge,
  description,
  breadcrumb,
  actions,
  children,
  className,
}: {
  title: ReactNode
  titleId?: string
  badge?: ReactNode
  description?: ReactNode
  breadcrumb?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <header className={cn('flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="grid min-w-0 gap-1.5">
        {breadcrumb && <nav aria-label="面包屑导航" className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{breadcrumb}</nav>}
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 id={titleId} className="min-w-0 text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl">{title}</h1>
          {badge}
        </div>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
        {children}
      </div>
      {actions && <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">{actions}</div>}
    </header>
  )
}
