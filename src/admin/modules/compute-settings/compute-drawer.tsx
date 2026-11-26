import type { ReactNode, Ref } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export const field = 'min-h-11 w-full min-w-0 rounded-md border border-border bg-background px-3 text-sm disabled:opacity-55'

export function ComputeDrawer({ title, busy, children, footer, onClose, titleRef, opener }: {
  title: string
  busy: boolean
  children: ReactNode
  footer?: ReactNode
  onClose: () => void
  titleRef?: Ref<HTMLHeadingElement>
  opener?: HTMLElement | null
}) {
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
    <DialogContent className={`!top-0 !right-0 !left-auto !h-dvh !max-h-dvh !w-full !max-w-[37.5rem] !translate-none !rounded-none !border-y-0 !border-r-0 ${footer ? 'grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden' : 'content-start'}`}
      aria-describedby={undefined} showCloseButton={!busy}
      onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
      onCloseAutoFocus={event => { if (opener?.isConnected) { event.preventDefault(); opener.focus({ preventScroll: true }) } }}>
      <DialogHeader><DialogTitle ref={titleRef} tabIndex={-1}>{title}</DialogTitle></DialogHeader>
      {footer ? <>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain scroll-py-1 p-1 -m-1">{children}</div>
        {footer}
      </> : children}
    </DialogContent>
  </Dialog>
}
