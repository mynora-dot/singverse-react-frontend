import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function AdminPage({ width = 'wide', className, ...props }: ComponentProps<'section'> & { width?: 'wide' | 'narrow' }) {
  return <section data-slot="admin-page" className={cn(
    'grid w-full min-w-0 gap-4',
    width === 'narrow' && 'max-w-[1140px]', className,
  )} {...props} />
}
