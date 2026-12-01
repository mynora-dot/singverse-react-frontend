import { motion } from 'motion/react'
import { svTransition } from '@/lib/motion'
import { cn } from '@/lib/utils'

export function SelectionIndicator({ id, underline, className }: { id: string; underline?: boolean; className?: string }) {
  return <motion.span aria-hidden="true" className={cn('sv-control-indicator', className)} data-underline={underline || undefined}
    layoutId={id} initial={false} transition={svTransition.spring} />
}
