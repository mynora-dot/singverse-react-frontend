import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

const alertVariants = cva('relative grid grid-cols-[0_1fr] gap-y-1 rounded-[var(--sv-radius-md)] border border-[var(--border-subtle)] bg-[color-mix(in_oklab,var(--card)_88%,transparent)] px-4 py-3 text-sm shadow-[var(--surface-highlight),var(--shadow-xs)] has-[>svg]:grid-cols-[1rem_1fr] has-[>svg]:gap-x-3 [&>svg]:size-4 [&>svg]:translate-y-0.5', {
  variants: {
    variant: {
      default: 'text-card-foreground',
      destructive: 'border-destructive/20 bg-[var(--destructive-surface)] text-destructive',
      warning: 'border-warning/20 bg-warning-surface text-warning',
      success: 'border-success/20 bg-success-surface text-success',
    },
  },
  defaultVariants: { variant: 'default' },
})

export function Alert({ className, variant, role = 'alert', ...props }: ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return <div data-slot="alert" role={role} className={cn(alertVariants({ variant }), className)} {...props} />
}

export function AlertTitle({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="alert-title" className={cn('col-start-2 font-semibold', className)} {...props} />
}

export function AlertDescription({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="alert-description" className={cn('col-start-2 leading-relaxed', className)} {...props} />
}
