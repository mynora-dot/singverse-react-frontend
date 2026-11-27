import type { ReactNode, Ref } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'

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
  return <Sheet open onOpenChange={open => { if (!open && !busy) onClose() }}>
    <SheetContent size="md" aria-describedby={undefined} showCloseButton={!busy}
      header={<SheetHeader><SheetTitle ref={titleRef} tabIndex={-1}>{title}</SheetTitle></SheetHeader>}
      footer={footer ?? <Button variant="outline" disabled={busy} onClick={onClose}>完成</Button>}
      onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
      onCloseAutoFocus={event => { if (opener?.isConnected) { event.preventDefault(); opener.focus({ preventScroll: true }) } }}>
      {children}
    </SheetContent>
  </Sheet>
}
