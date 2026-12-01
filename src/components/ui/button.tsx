import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

const buttonVariants = cva(
  'sv-motion-press inline-flex shrink-0 items-center justify-center gap-2 rounded-[var(--sv-radius-sm)] text-sm font-medium whitespace-nowrap focus-visible:outline-none focus-visible:shadow-[var(--control-glow)] disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*="size-"])]:size-4',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgb(255_255_255_/_0.2),var(--shadow-xs)] hover:brightness-[1.06]',
        outline: 'border border-[var(--border)] bg-[color-mix(in_oklab,var(--card)_82%,transparent)] text-foreground shadow-[var(--surface-highlight),var(--shadow-xs)] hover:border-[var(--control-border)] hover:bg-[color-mix(in_oklab,var(--foreground)_4.5%,transparent)]',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklab,var(--primary)_14%,transparent)]',
        ghost: 'hover:bg-[color-mix(in_oklab,var(--foreground)_5%,transparent)]',
        destructive: 'bg-destructive text-destructive-foreground shadow-[inset_0_1px_0_rgb(255_255_255_/_0.16),var(--shadow-xs)] hover:brightness-[1.06]',
        'destructive-outline': 'border border-destructive/28 bg-[var(--destructive-surface)] text-destructive hover:bg-destructive/15',
      },
      size: {
        default: 'h-9 px-3.5 [@media(pointer:coarse)]:h-11',
        sm: 'h-8 px-3 text-[13px] [@media(pointer:coarse)]:h-11',
        lg: 'h-11 px-4 [@media(pointer:coarse)]:h-11',
        icon: 'size-9 [@media(pointer:coarse)]:size-11',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

function Button({
  className, variant, size, asChild = false, ...props
}: ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot : 'button'
  return <Component data-slot="button" className={cn(buttonVariants({ variant, size }), className)} {...props} />
}

export { Button, buttonVariants }
