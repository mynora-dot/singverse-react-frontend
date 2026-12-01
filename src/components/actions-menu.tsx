import { MoreHorizontal } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

const actionSelector = 'button:not(:disabled), a[href]'
const menuMovement = new Map<string, 'previous' | 'next' | 'first' | 'last'>([
  ['ArrowUp', 'previous'], ['ArrowLeft', 'previous'], ['ArrowDown', 'next'], ['ArrowRight', 'next'],
  ['Home', 'first'], ['PageUp', 'first'], ['End', 'last'], ['PageDown', 'last'],
])

function visibleActions(menu: HTMLDivElement) {
  return [...menu.querySelectorAll<HTMLElement>(actionSelector)].filter(action => action.getClientRects().length > 0)
}

export function ActionsMenu({ label, children, triggerRef, floating = false, triggerClassName, menuClassName }: {
  label: string; children: ReactNode; triggerRef?: RefObject<HTMLButtonElement | null>; floating?: boolean; triggerClassName?: string; menuClassName?: string
}) {
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const menu = useRef<HTMLDivElement>(null)
  const internalTrigger = useRef<HTMLButtonElement>(null)
  const trigger = triggerRef ?? internalTrigger
  const returnFocus = useRef(false)

  useLayoutEffect(() => {
    const anchor = trigger.current
    const popup = menu.current
    if (!open || !floating || !anchor || !popup) return
    function position() {
      if (!anchor || !popup) return
      const bounds = anchor.getBoundingClientRect()
      const below = window.innerHeight - bounds.bottom - 12
      const above = bounds.top - 12
      const placeAbove = popup.scrollHeight > below && above > below
      popup.style.maxHeight = `${Math.max(0, placeAbove ? above : below)}px`
      const left = Math.max(4, Math.min(bounds.right - popup.offsetWidth, window.innerWidth - popup.offsetWidth - 4))
      popup.style.left = `${left}px`
      popup.style.top = `${placeAbove ? bounds.top - popup.offsetHeight - 6 : bounds.bottom + 6}px`
    }
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open, floating, trigger])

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

  const options = open && <div ref={menu} id={menuId} role="group" aria-label={label} className={cn(
    'sv-glass-overlay sv-motion-modal grid min-w-44 max-w-[calc(100vw-0.5rem)] gap-1 rounded-[var(--sv-radius-md)] p-1.5',
    floating ? 'fixed z-40 overflow-y-auto overscroll-contain' : 'absolute top-full right-0 z-20 mt-2',
    menuClassName,
  )}
      onKeyDown={event => {
        if (floating && event.key === 'Tab') {
          trigger.current?.focus({ preventScroll: true })
          setOpen(false)
          return
        }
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
        if (event.target instanceof Element && event.target.closest(actionSelector)) {
          if (floating) trigger.current?.focus({ preventScroll: true })
          setOpen(false)
        }
      }}>{children}</div>

  return <div className="relative inline-flex" onKeyDown={event => {
    if (!open || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    returnFocus.current = true
    setOpen(false)
  }}>
    <Button ref={trigger} type="button" variant="outline" size="icon" className={triggerClassName} aria-label={label} aria-expanded={open} aria-controls={open ? menuId : undefined}
      onClick={() => setOpen(value => !value)} onKeyDown={event => {
        if (event.key !== 'ArrowDown') return
        event.preventDefault()
        if (menu.current) visibleActions(menu.current)[0]?.focus({ preventScroll: true })
        else setOpen(true)
      }}>
      <MoreHorizontal aria-hidden="true" />
    </Button>
    {open && (floating ? createPortal(options, document.body) : options)}
  </div>
}
