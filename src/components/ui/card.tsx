import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function Card({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="card" className={cn(
    'flex flex-col gap-5 rounded-[var(--sv-radius-lg)] border border-[var(--border-subtle)] bg-[color-mix(in_oklab,var(--card)_86%,transparent)] py-5 text-card-foreground shadow-[var(--surface-highlight),var(--shadow-sm)]',
    className,
  )} {...props} />
}

export function CardHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="card-header" className={cn('grid gap-1.5 px-5 sm:px-6', className)} {...props} />
}

export function CardTitle({ className, ...props }: ComponentProps<'h2'>) {
  return <h2 data-slot="card-title" className={cn('sv-text-title-md', className)} {...props} />
}

export function CardContent({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="card-content" className={cn('px-5 sm:px-6', className)} {...props} />
}
