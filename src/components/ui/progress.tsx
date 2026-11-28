import * as Primitive from '@radix-ui/react-progress'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import './media-controls.css'

export function Progress({ className, fillClassName, max = 100, value, ...props }: Omit<ComponentProps<typeof Primitive.Root>, 'children'> & {
  fillClassName?: string
}) {
  const limit = Number.isFinite(max) && max > 0 ? max : 100
  const current = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(limit, value)) : null

  return <Primitive.Root {...props} data-slot="progress" className={cn('sv-progress', className)} max={limit} value={current}>
    <Primitive.Indicator className={cn('sv-progress-fill bg-primary', fillClassName)}
      style={current === null ? undefined : { transform: `scaleX(${current / limit})` }} />
  </Primitive.Root>
}
