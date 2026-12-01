import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/** Accessible sliding toggle backed by a native `<input type="checkbox" role="switch">`. */
export function Switch({ className, ...props }: Omit<ComponentProps<'input'>, 'type' | 'role'>) {
  return (
    <span className={cn('group relative inline-flex h-6 w-11 shrink-0 items-center', className)}>
      <input
        type="checkbox"
        role="switch"
        className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        {...props}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none flex h-6 w-11 items-center rounded-full border border-[var(--border)] bg-muted/90 px-0.5 transition-[background-color,border-color,box-shadow] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] peer-checked:border-transparent peer-checked:bg-primary peer-focus-visible:shadow-[var(--control-glow)] peer-disabled:opacity-45"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-1 size-4 rounded-full bg-card shadow-[var(--shadow-xs)] transition-[transform,width] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-active:peer-enabled:scale-95 peer-checked:translate-x-5 peer-checked:bg-primary-foreground"
      />
    </span>
  )
}
