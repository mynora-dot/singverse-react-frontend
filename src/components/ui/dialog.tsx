import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Button } from './button'
import './dialog.css'

export const Dialog = DialogPrimitive.Root
export const DialogTrigger = DialogPrimitive.Trigger

type ScrollBody = Pick<ComponentProps<'div'>, 'className' | 'ref'>

export function DialogContent({
  className, children, showCloseButton = true, scrollBody, header, footer, surface = 'dialog', ...props
}: ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean; scrollBody?: ScrollBody | false; header?: ReactNode; footer?: ReactNode
  surface?: 'dialog' | 'sheet'
}) {
  const fixedSections = header != null || footer != null
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay data-slot="dialog-overlay" className="sv-dialog-backdrop fixed inset-0 z-50" />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        data-surface={surface}
        className={cn(
          'sv-dialog-surface fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-1/2 overflow-hidden rounded-[var(--sv-radius-xl)] border border-[var(--glass-border-outer)]',
          fixedSections ? 'flex flex-col' : 'grid',
          !fixedSections && (scrollBody === false ? 'gap-4 p-6' : 'grid-rows-[minmax(0,1fr)]'),
          className,
        )}
        {...props}
      >
        {header && <div data-slot="dialog-fixed-header" className="shrink-0 border-b border-[var(--border-subtle)] px-6 py-4">{header}</div>}
        {scrollBody === false ? children : (
          <div data-slot="dialog-scroll-body" ref={scrollBody?.ref}
            className={cn('grid min-h-0 min-w-0 content-start gap-4 overflow-y-auto overscroll-contain',
              fixedSections ? 'flex-auto px-6 py-4' : 'scroll-pt-14 p-6', scrollBody?.className)}>
            {children}
          </div>
        )}
        {footer && <div data-slot="dialog-fixed-footer" className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-6 pt-3.5 pb-[max(14px,env(safe-area-inset-bottom))]">{footer}</div>}
        {showCloseButton && (
          <DialogPrimitive.Close asChild>
            <Button type="button" variant="ghost" size="icon" className="absolute top-3 right-3 z-20 size-8 rounded-full text-muted-foreground hover:text-foreground" aria-label="关闭">
              <X aria-hidden="true" />
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="dialog-header" className={cn('flex min-w-0 flex-col gap-1.5 pr-9', className)} {...props} />
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={cn('sv-text-title-md break-words', className)} {...props} />
}

export function DialogDescription({ className, ...props }: ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description data-slot="dialog-description" className={cn('text-[13px] text-muted-foreground', className)} {...props} />
}
