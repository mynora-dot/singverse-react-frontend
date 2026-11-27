import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function AdminPage({ width = 'wide', className, ...props }: ComponentProps<'section'> & { width?: 'wide' | 'narrow' }) {
  return <section data-slot="admin-page" className={cn(
    'mx-auto grid w-full min-w-0 gap-4 sm:gap-5',
    width === 'wide' ? 'max-w-7xl' : 'max-w-5xl', className,
  )} {...props} />
}
