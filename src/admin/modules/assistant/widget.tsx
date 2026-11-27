import { ArrowRight, MessageSquare, X } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { loadAssistantSettings, useAssistantSettings } from '../ai-settings/assistant-settings'
import { PetAppearance } from '../ai-settings/pets'
import { ConversationPane } from './conversation-pane'
import { useAssistant, useAssistantState } from './state'
import './widget.css'

type Position = { x: number; y: number }
type Gesture = { id: number; x: number; y: number; left: number; top: number }
const positionStorageKey = (account: string) => `singverse.react.assistant-position:${account}`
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
const greetingFrames = [
  { transform: 'none' },
  { transform: 'translateY(-9px) rotate(-7deg)', offset: 0.25 },
  { transform: 'translateY(-3px) rotate(5deg)', offset: 0.55 },
  { transform: 'translateY(-5px) rotate(-2deg)', offset: 0.8 },
  { transform: 'none' },
]

function WidgetConversation({ onClose }: { onClose: () => void }) {
  useAssistant()
  const state = useAssistantState()
  const id = state.detail?.conversation.id

  return (
    <>
      <ConversationPane compact />
      <footer className="flex flex-wrap justify-between gap-1 border-t border-border bg-muted px-3 py-1">
        <Button asChild variant="ghost" size="sm"><Link to={id ? '/system/assistant?' + new URLSearchParams({ conversation: id }) : '/system/assistant'} onClick={onClose}>展开工作台<ArrowRight aria-hidden="true" /></Link></Button>
        <Button asChild variant="ghost" size="sm"><Link to="/system/ai/features/assistant" onClick={onClose}>助手设置</Link></Button>
      </footer>
    </>
  )
}

export function AssistantWidget({ account }: { account: string }) {
  const settings = useAssistantSettings()
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<Position | null>(() => readStoredPosition(account))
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

  function clamp(x: number, y: number) {
    const box = launcher.current?.getBoundingClientRect()
    return { x: Math.max(8, Math.min(x, window.innerWidth - (box?.width ?? 100) - 8)), y: Math.max(8, Math.min(y, window.innerHeight - (box?.height ?? 48) - 8)) }
  }

  function placePanel() {
    const box = launcher.current?.getBoundingClientRect()
    if (!box) return
    const width = Math.min(370, window.innerWidth - 32)
    const left = Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8))
    const below = box.top < window.innerHeight / 2
    setPanelStyle({ left, ...(below ? { top: box.bottom + 12, maxHeight: Math.max(80, window.innerHeight - box.bottom - 24) } :
      { bottom: window.innerHeight - box.top + 12, maxHeight: Math.max(80, box.top - 24) }) })
  }

  useEffect(() => {
    setPosition(() => {
      const stored = readStoredPosition(account)
      return stored ? clamp(stored.x, stored.y) : null
    })
    const request = new AbortController()
    void loadAssistantSettings(request.signal)
    return () => request.abort()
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
  }, [open, position])
  useEffect(() => { if (open) closer.current?.focus() }, [open])
  useEffect(() => () => greeting.current?.cancel(), [petMode, settings?.enabled, settings?.petId])

  function begin(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || gesture.current) return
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
  return (
    <aside className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 sm:right-6" aria-label="AI 助手"
      style={position ? { top: position.y, left: position.x, right: 'auto', bottom: 'auto' } : undefined}
      onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); close() } }}>
      {open && <section id="sv-assistant-panel" role="dialog" aria-label="SingVerse AI 助手" className="fixed w-[min(370px,calc(100vw-32px))] overflow-y-auto overscroll-contain rounded-xl border border-border bg-card shadow-xl" style={panelStyle}>
        <header className="flex items-center gap-2 border-b border-border p-2 pl-3">
          <span className="grid size-9 place-items-center rounded-md bg-secondary text-primary">
            {petMode ? <PetAppearance id={settings.petId} className="size-9!" /> : <MessageSquare className="size-5" aria-hidden="true" />}
          </span>
          <strong className="grow text-sm">AI 助手</strong>
          <Button ref={closer} type="button" variant="ghost" size="icon" aria-label="收起 AI 助手" onClick={close}><X aria-hidden="true" /></Button>
        </header>
        <WidgetConversation onClose={close} />
      </section>}
      <Button ref={launcher} type="button" className={cn('touch-none rounded-full shadow-lg select-none max-sm:size-11 max-sm:px-0', dragging ? 'cursor-grabbing' : 'cursor-grab')}
        aria-label={open ? '关闭 AI 助手面板' : '打开 AI 助手'} aria-expanded={open} aria-controls={open ? 'sv-assistant-panel' : undefined}
        title="拖动可移动，点击打开 AI 助手"
        onPointerDown={begin} onLostPointerCapture={end}
        onClick={event => {
          if (suppress.current && event.detail !== 0) { suppress.current = false; return }
          if (petMode && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            greeting.current?.cancel()
            greeting.current = reaction.current?.animate?.(greetingFrames, { duration: 600, easing: 'ease-out' }) ?? null
          }
          if (open) close()
          else setOpen(true)
        }}>
        {petMode ? <span ref={reaction} className={cn('assistant-pet-reaction', dragging && 'is-dragging')}>
          <PetAppearance id={settings.petId} still={false} paused={hidden || dragging} className="size-8!" />
        </span> : <MessageSquare aria-hidden="true" />}<span className="hidden sm:inline">AI 助手</span>
      </Button>
    </aside>
  )
}
