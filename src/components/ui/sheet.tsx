import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './dialog'

export const Sheet = Dialog
export const SheetTrigger = DialogTrigger
export const SheetHeader = DialogHeader
export const SheetTitle = DialogTitle
export const SheetDescription = DialogDescription

const sizeClasses = {
  sm: 'w-[min(24rem,100vw)] max-w-none',
  md: 'w-full max-w-[37.5rem]',
  lg: 'w-full max-w-[640px] sm:max-w-[640px]',
}

/** Right-side slide-over drawer built on top of `DialogContent`. */
export function SheetContent({
  size = 'md',
  className,
  ...props
}: ComponentProps<typeof DialogContent> & { size?: keyof typeof sizeClasses }) {
  return (
    <DialogContent
      className={cn(
        '!top-0 !right-0 !left-auto !h-dvh !max-h-dvh !translate-none !rounded-none !border-y-0 !border-r-0 border-l border-border motion-safe:animate-[sv-slide-in-right_180ms_ease-out]',
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  )
}
