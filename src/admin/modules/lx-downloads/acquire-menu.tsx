import { ChevronDown } from 'lucide-react'
import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { AcquirePopover } from './acquire-popover'
import { useAcquireWorkspace, type AcquirePopup } from './workspace-context'

type MenuKind = Exclude<AcquirePopup, 'suggestions'>

function actions(panel: HTMLDivElement | null) {
  return [...(panel?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? [])]
}

export function AcquireMenu({ kind, label, value, title, loading, disabled, children }: {
  kind: MenuKind; label: string; value: ReactNode; title?: string; loading?: boolean; disabled?: boolean
  children: (close: () => void) => ReactNode
}) {
  const { popup, setPopup } = useAcquireWorkspace()
  const open = popup === kind
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!open || loading || document.activeElement !== trigger.current) return
    const options = actions(panel.current)
    const selected = options.find(option => option.getAttribute('aria-checked') === 'true') ?? options[0]
    selected?.focus({ preventScroll: true })
    selected?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [loading, open])

  function close() {
    if (panel.current) trigger.current?.focus({ preventScroll: true })
    setPopup(current => current === kind ? null : current)
  }

  function handleKeys(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (event.key === 'Tab' && open) { close(); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    if (!open && event.target !== trigger.current) return
    event.preventDefault()
    if (!open) { setPopup(kind); return }
    const options = actions(panel.current)
    if (!options.length) return
    const current = options.findIndex(option => option === document.activeElement)
    let index = 0
    if (event.key === 'End') index = options.length - 1
    else if (event.key === 'ArrowUp') index = current <= 0 ? options.length - 1 : current - 1
    else if (event.key === 'ArrowDown') index = (current + 1) % options.length
    options[index]?.focus()
  }

  return <div className={'sv-acquire-picker sv-acquire-' + kind} data-acquire-popup={kind} onKeyDown={handleKeys}>
    <Button ref={trigger} type="button" variant={kind === 'platform' ? 'ghost' : 'outline'} size="sm" disabled={disabled}
      className={kind === 'platform' ? 'sv-acquire-platform-trigger' : 'sv-acquire-chip'} aria-label={label} title={title}
      aria-expanded={open} aria-haspopup="menu" aria-controls={open ? id : undefined}
      onClick={() => setPopup(open ? null : kind)}>
      {value}<ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
    </Button>
    {open && !disabled && <AcquirePopover kind={kind} anchor={trigger} panelRef={panel} id={id} role="menu" aria-label={label}
      aria-busy={loading || undefined} className="sv-acquire-menu">
      {children(close)}
    </AcquirePopover>}
  </div>
}
