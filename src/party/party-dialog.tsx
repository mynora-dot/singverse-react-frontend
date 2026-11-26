import * as DialogPrimitive from '@radix-ui/react-dialog'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Dialog } from '@/components/ui/dialog'
import { PartyIcon } from './icon'

export function PartyDialog({ title, locked, scrollContainer, onClose, children }: {
  title: string
  locked: boolean
  scrollContainer?: HTMLElement | null
  onClose: () => void
  children: ReactNode
}) {
  const opener = useRef<HTMLElement>(null)
  const content = useRef<HTMLElement>(null)
  const [viewport, setViewport] = useState({ height: 0, top: 0 })
  useLayoutEffect(() => {
    const scrollTarget = scrollContainer ?? document.body
    const overflow = scrollTarget.style.overflow
    scrollTarget.style.overflow = 'hidden'
    function resize() {
      setViewport({ height: window.visualViewport?.height ?? window.innerHeight, top: window.visualViewport?.offsetTop ?? 0 })
    }
    resize()
    window.visualViewport?.addEventListener('resize', resize)
    window.visualViewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      scrollTarget.style.overflow = overflow
      window.visualViewport?.removeEventListener('resize', resize)
      window.visualViewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
    }
  }, [scrollContainer])

  return <Dialog open onOpenChange={open => { if (!open && !locked) onClose() }}>
    <div className="dialog-backdrop" style={{ pointerEvents: 'auto', ...(!scrollContainer && viewport.height ? {
      height: viewport.height, top: viewport.top, bottom: 'auto',
    } : {}) }}>
      <DialogPrimitive.Content asChild aria-describedby={undefined}
        onEscapeKeyDown={event => { if (locked) event.preventDefault() }}
        onPointerDownOutside={event => { if (locked) event.preventDefault() }}
        onOpenAutoFocus={event => {
          event.preventDefault()
          if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement
          content.current?.focus()
        }}
        onCloseAutoFocus={event => {
          if (!opener.current?.isConnected) return
          event.preventDefault()
          opener.current.focus()
        }}>
        <section ref={content} className="sheet" tabIndex={-1} onKeyDown={event => {
          // Radix loops between controls after focus moves off the dialog itself.
          if (event.key !== 'Tab' || !event.shiftKey || event.target !== event.currentTarget) return
          event.preventDefault()
          const controls = event.currentTarget.querySelectorAll<HTMLElement>(
            'button, input, select, textarea, a[href], [tabindex="0"]',
          )
          const last = Array.from(controls).reverse().find(control => (
            control.tabIndex >= 0 && !control.matches(':disabled') && control.getClientRects().length > 0
          ))
          last?.focus()
        }}>
          <header className="sheet-head">
            <DialogPrimitive.Title>{title}</DialogPrimitive.Title>
            <button type="button" className="icon-btn" aria-label="关闭" disabled={locked} onClick={onClose}><PartyIcon name="close" /></button>
          </header>
          <div className="sheet-body">{children}</div>
        </section>
      </DialogPrimitive.Content>
    </div>
  </Dialog>
}
