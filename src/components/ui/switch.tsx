import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/** Accessible sliding toggle backed by a native `<input type="checkbox" role="switch">`. */
export function Switch({ className, ...props }: Omit<ComponentProps<'input'>, 'type' | 'role'>) {
  return (
    <span className={cn('relative inline-flex h-6 w-11 shrink-0 items-center', className)}>
      <input
        type="checkbox"
        role="switch"
        className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        {...props}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none flex h-6 w-11 items-center rounded-full border border-border bg-muted px-0.5 transition-colors peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary peer-disabled:opacity-50"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-1 size-4 rounded-full bg-card shadow-xs transition-transform peer-checked:translate-x-5 peer-checked:bg-primary-foreground"
      />
    </span>
  )
}
