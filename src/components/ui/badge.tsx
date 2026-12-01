import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

const badgeVariants = cva('inline-flex w-fit items-center gap-1 rounded-full border border-transparent px-2.5 py-0.5 text-[11px] leading-4 font-medium tracking-[0.01em]', {
  variants: {
    variant: {
      default: 'bg-primary text-primary-foreground',
      secondary: 'bg-secondary text-primary',
      outline: 'border-[var(--border)] bg-[color-mix(in_oklab,var(--card)_70%,transparent)] text-muted-foreground',
      success: 'bg-success-surface text-success',
      warning: 'bg-warning-surface text-warning',
      destructive: 'bg-[var(--destructive-surface)] text-destructive',
    },
  },
  defaultVariants: { variant: 'default' },
})

export function Badge({ className, variant, ...props }: ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />
}
