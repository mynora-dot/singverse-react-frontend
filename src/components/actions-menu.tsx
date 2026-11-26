import { MoreHorizontal } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Button } from '@/components/ui/button'

const actionSelector = 'button:not(:disabled), a[href]'
const menuMovement = new Map<string, 'previous' | 'next' | 'first' | 'last'>([
  ['ArrowUp', 'previous'], ['ArrowLeft', 'previous'], ['ArrowDown', 'next'], ['ArrowRight', 'next'],
  ['Home', 'first'], ['PageUp', 'first'], ['End', 'last'], ['PageDown', 'last'],
])

function visibleActions(menu: HTMLDivElement) {
  return [...menu.querySelectorAll<HTMLElement>(actionSelector)].filter(action => action.getClientRects().length > 0)
}

export function ActionsMenu({ label, children, triggerRef }: { label: string; children: ReactNode; triggerRef?: RefObject<HTMLButtonElement | null> }) {
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const menu = useRef<HTMLDivElement>(null)
  const internalTrigger = useRef<HTMLButtonElement>(null)
  const trigger = triggerRef ?? internalTrigger
  const returnFocus = useRef(false)

  useEffect(() => {
    if (!open) return
    if (menu.current) visibleActions(menu.current)[0]?.focus({ preventScroll: true })
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target) && !trigger.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open, trigger])

  useEffect(() => {
    if (open || !returnFocus.current) return
    returnFocus.current = false
    trigger.current?.focus({ preventScroll: true })
  }, [open, trigger])

  return <div className="relative inline-flex" onKeyDown={event => {
    if (!open || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    returnFocus.current = true
    setOpen(false)
  }}>
    <Button ref={trigger} type="button" variant="outline" size="icon" aria-label={label} aria-expanded={open} aria-controls={open ? menuId : undefined}
      onClick={() => setOpen(value => !value)} onKeyDown={event => {
        if (event.key !== 'ArrowDown') return
        event.preventDefault()
        if (menu.current) visibleActions(menu.current)[0]?.focus({ preventScroll: true })
        else setOpen(true)
      }}>
      <MoreHorizontal aria-hidden="true" />
    </Button>
    {open && <div ref={menu} id={menuId} role="group" aria-label={label} className="absolute top-full right-0 z-20 mt-2 grid min-w-44 gap-1 rounded-lg border border-border bg-card p-1 shadow-lg"
      onKeyDown={event => {
        const movement = menuMovement.get(event.key)
        if (!movement) return
        const actions = visibleActions(event.currentTarget)
        if (!actions.length) return
        event.preventDefault()
        const current = actions.findIndex(action => action === document.activeElement)
        const last = actions.length - 1
        let next = 0
        if (movement === 'last') next = last
        else if (movement === 'next' && current < last) next = current + 1
        else if (movement === 'previous') next = current <= 0 ? last : current - 1
        actions[next]?.focus()
      }}
      onClick={event => {
        if (event.target instanceof Element && event.target.closest(actionSelector)) setOpen(false)
      }}>{children}</div>}
  </div>
}
