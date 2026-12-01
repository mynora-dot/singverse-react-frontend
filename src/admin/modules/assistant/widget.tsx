import { ArrowRight, ChevronLeft, ChevronRight, MessageSquare, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useAdminPlayerLayout } from '../../player/admin-player'
import { useAssistantSettings } from '../ai-settings/assistant-settings'
import { PetAppearance } from '../ai-settings/pets'
import { ConversationPane } from './conversation-pane'
import { useAssistant, useAssistantState } from './state'
import './widget.css'

type Position = { x: number; y: number }
type Gesture = { id: number; x: number; y: number; left: number; top: number }
const positionStorageKey = (account: string) => `singverse.react.assistant-position:${account}`
const tuckedStorageKey = (account: string) => `singverse.react.assistant-tucked:${account}`
function readStoredPosition(account: string): Position | null {
  try {
    const raw = localStorage.getItem(positionStorageKey(account))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<Position>
    return typeof parsed.x === 'number' && Number.isFinite(parsed.x) && typeof parsed.y === 'number' && Number.isFinite(parsed.y)
      ? { x: parsed.x, y: parsed.y } : null
  } catch {
    return null
  }
}
function saveStoredPosition(account: string, value: Position | null) {
  try {
    if (value) localStorage.setItem(positionStorageKey(account), JSON.stringify(value))
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}
function readStoredTucked(account: string): boolean {
  try {
    return localStorage.getItem(tuckedStorageKey(account)) === '1'
  } catch {
    return false
  }
}
function saveStoredTucked(account: string, value: boolean) {
  try {
    localStorage.setItem(tuckedStorageKey(account), value ? '1' : '0')
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}
const greetingFrames = [
  { transform: 'none' },
  { transform: 'translateY(-9px) rotate(-7deg)', offset: 0.25 },
  { transform: 'translateY(-3px) rotate(5deg)', offset: 0.55 },
  { transform: 'translateY(-5px) rotate(-2deg)', offset: 0.8 },
  { transform: 'none' },
]

export function WidgetConversation({ onClose }: { onClose: () => void }) {
  useAssistant()
  const state = useAssistantState()
  const id = state.detail?.conversation.id

  return (
    <>
      <ConversationPane compact />
      <footer className="flex flex-wrap justify-between gap-1 border-t border-border/50 px-3 py-1.5">
        <Button asChild variant="ghost" size="sm"><Link to={id ? '/system/assistant?' + new URLSearchParams({ conversation: id }) : '/system/assistant'} onClick={onClose}>展开工作台<ArrowRight aria-hidden="true" /></Link></Button>
        <Button asChild variant="ghost" size="sm"><Link to="/system/ai/features/assistant" onClick={onClose}>助手设置</Link></Button>
      </footer>
    </>
  )
}

export function AssistantWidget({ account }: { account: string }) {
  const settings = useAssistantSettings()
  const [open, setOpen] = useState(false)
  const [tucked, setTucked] = useState(() => readStoredTucked(account))
  const layout = useAdminPlayerLayout()
  const [position, setPosition] = useState<Position | null>(() => readStoredPosition(account))
  const [safePosition, setSafePosition] = useState<Position | null>(null)
  const [panelStyle, setPanelStyle] = useState<CSSProperties>()
  const [dragging, setDragging] = useState(false)
  const [hidden, setHidden] = useState(document.hidden)
  const launcher = useRef<HTMLButtonElement>(null)
  const closer = useRef<HTMLButtonElement>(null)
  const reaction = useRef<HTMLSpanElement>(null)
  const greeting = useRef<Animation>(null)
  const gesture = useRef<Gesture>(null)
  const suppress = useRef(false)
  const petMode = settings?.displayMode !== 'CHAT'

  function updateTucked(next: boolean) {
    setTucked(next)
    saveStoredTucked(account, next)
    if (next) setOpen(false)
  }

  function floor() {
    const bars = [...document.querySelectorAll('.sv-player-dock, .sv-admin-mobile-tabs')].filter(element => element.getClientRects().length)
    return Math.min(window.innerHeight, ...bars.map(element => element.getBoundingClientRect().top))
  }

  function pipBounds() {
    return document.querySelector('.sv-player-stage[data-mode="pip"][open]')?.getBoundingClientRect()
  }

  function clamp(x: number, y: number) {
    const box = launcher.current?.getBoundingClientRect()
    const width = box?.width ?? 76
    const height = box?.height ?? 76
    const left = Math.max(12, Math.min(x, window.innerWidth - width - 16))
    let top = Math.max(12, Math.min(y, floor() - height - 22))
    const pip = pipBounds()
    if (pip && left < pip.right + 12 && left + width + 12 > pip.left && top + height + 12 > pip.top && top < pip.bottom + 12) {
      top = Math.max(12, pip.top - height - 16)
    }
    return { x: left, y: top }
  }

  function placePanel() {
    const box = launcher.current?.getBoundingClientRect()
    if (!box) return
    const width = Math.min(370, window.innerWidth - 32)
    const left = Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8))
    const pip = pipBounds()
    const bottom = pip && left < pip.right + 8 && left + width + 8 > pip.left ? Math.min(floor(), pip.top - 8) : floor()
    if (bottom - box.bottom > Math.max(116, box.top - 24)) {
      setPanelStyle({ left, top: box.bottom + 8, maxHeight: Math.max(64, bottom - box.bottom - 12) })
    } else {
      const anchor = Math.min(box.top, bottom)
      setPanelStyle({ left, bottom: window.innerHeight - anchor + 8, maxHeight: Math.max(64, anchor - 18) })
    }
  }

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => setSafePosition(position ? clamp(position.x, position.y) : null))
    return () => cancelAnimationFrame(frame)
  }, [position, layout, settings?.enabled, settings?.displayMode])

  useEffect(() => {
    setTucked(readStoredTucked(account))
    setPosition(() => {
      const stored = readStoredPosition(account)
      return stored ? clamp(stored.x, stored.y) : null
    })
  }, [account])

  useEffect(() => {
    const visibility = () => setHidden(document.hidden)
    const resize = () => setPosition(value => value ? clamp(value.x, value.y) : null)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('resize', resize)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
  }, [])

  useEffect(() => { setOpen(false); setPosition(value => value ? clamp(value.x, value.y) : null) }, [settings?.displayMode, settings?.enabled])
  useEffect(() => {
    if (!open) return
    placePanel()
    window.addEventListener('resize', placePanel)
    return () => window.removeEventListener('resize', placePanel)
  }, [open, safePosition, layout])
  useEffect(() => { if (open) closer.current?.focus() }, [open])
  useEffect(() => () => greeting.current?.cancel(), [petMode, settings?.enabled, settings?.petId])

  function begin(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || gesture.current || tucked) return
    const box = event.currentTarget.getBoundingClientRect()
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: box.left, top: box.top }
    suppress.current = false
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  function move(event: PointerEvent) {
    const pointer = gesture.current
    if (!pointer || pointer.id !== event.pointerId) return
    const x = event.clientX - pointer.x
    const y = event.clientY - pointer.y
    if (!suppress.current && Math.hypot(x, y) < 6) return
    suppress.current = true
    greeting.current?.cancel()
    setDragging(true)
    setOpen(false)
    const next = clamp(pointer.left + x, pointer.top + y)
    setPosition(next)
    saveStoredPosition(account, next)
  }

  function end({ pointerId }: { pointerId: number }) {
    if (gesture.current?.id !== pointerId) return
    gesture.current = null
    setDragging(false)
  }

  function close() {
    setOpen(false)
    launcher.current?.focus()
  }

  if (!settings?.enabled) return null
  const launcherClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (suppress.current && event.detail !== 0) { suppress.current = false; return }
    if (tucked) {
      updateTucked(false)
      setOpen(true)
      return
    }
    if (petMode && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      greeting.current?.cancel()
      greeting.current = reaction.current?.animate?.(greetingFrames, { duration: 600, easing: 'ease-out' }) ?? null
    }
    if (open) close()
    else setOpen(true)
  }

  return (
    <aside className="sv-assistant-widget fixed right-5 z-30 sm:right-6" aria-label="AI 助手"
      data-tucked={tucked ? 'true' : undefined}
      data-open={open ? 'true' : undefined}
      data-mode={petMode ? 'pet' : 'chat'}
      style={safePosition && !tucked ? { top: safePosition.y, left: safePosition.x, right: 'auto', bottom: 'auto' } : safePosition && tucked ? { top: safePosition.y, bottom: 'auto' } : undefined}
      onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); close() } }}>
      {open && <section id="sv-assistant-panel" role="dialog" aria-label="SingVerse AI 助手" className="sv-glass-overlay sv-motion-modal fixed w-[min(370px,calc(100vw-32px))] overflow-y-auto overscroll-contain rounded-2xl border border-(--glass-border-outer) shadow-(--shadow-lg)" style={panelStyle}>
        <header className="flex items-center gap-2 border-b border-border/50 p-2.5 pl-3.5">
          <span className="grid size-9 place-items-center rounded-lg bg-secondary/80 text-primary">
            {petMode ? <PetAppearance id={settings.petId} className="size-9!" /> : <MessageSquare className="size-5" aria-hidden="true" />}
          </span>
          <strong className="grow text-sm font-semibold">AI 助手</strong>
          <Button ref={closer} type="button" variant="ghost" size="icon" aria-label="收起 AI 助手" onClick={close}><X aria-hidden="true" /></Button>
        </header>
        <WidgetConversation onClose={close} />
      </section>}
      {!open && (
        <button type="button" className="sv-assistant-tuck-btn sv-glass-overlay"
          aria-label={tucked ? '展开 AI 助手' : '收起至右边缘'}
          title={tucked ? '展开' : '收起至右边缘'}
          onClick={() => updateTucked(!tucked)}>
          {tucked ? <ChevronLeft className="size-3.5" aria-hidden="true" /> : <ChevronRight className="size-3.5" aria-hidden="true" />}
        </button>
      )}
      {petMode ? (
        <button ref={launcher} type="button"
          className={cn('sv-assistant-pet-launcher', dragging ? 'cursor-grabbing' : tucked ? 'cursor-pointer' : 'cursor-grab')}
          data-dragging={dragging ? 'true' : undefined}
          data-paused={hidden || dragging || tucked ? 'true' : undefined}
          aria-label={open ? '关闭 AI 助手面板' : '打开 AI 助手'} aria-expanded={open} aria-controls={open ? 'sv-assistant-panel' : undefined}
          onPointerDown={begin} onLostPointerCapture={end} onClick={launcherClick}>
          <span className="sv-assistant-hover-tip sv-glass-overlay" aria-hidden="true">AI 助手</span>
          <span className="sv-assistant-pet-inner">
            <span ref={reaction} className={cn('assistant-pet-reaction', dragging && 'is-dragging')}>
              <PetAppearance id={settings.petId} still={false} paused={hidden || dragging || tucked} className="sv-assistant-pet-figure" />
            </span>
          </span>
          <span className="sv-assistant-pet-shadow" aria-hidden="true" />
        </button>
      ) : (
        <button ref={launcher} type="button"
          className={cn('sv-assistant-chat-launcher sv-glass-overlay', dragging ? 'cursor-grabbing' : tucked ? 'cursor-pointer' : 'cursor-grab')}
          data-dragging={dragging ? 'true' : undefined}
          aria-label={open ? '关闭 AI 助手面板' : '打开 AI 助手'} aria-expanded={open} aria-controls={open ? 'sv-assistant-panel' : undefined}
          onPointerDown={begin} onLostPointerCapture={end} onClick={launcherClick}>
          <span className="sv-status-breathe size-2 shrink-0 rounded-full bg-success" aria-hidden="true" />
          <MessageSquare className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <span className="hidden sm:inline">AI 助手</span>
        </button>
      )}
    </aside>
  )
}
