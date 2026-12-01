import { Headphones } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { providerIcons } from '../music-platforms/icons'
import { platforms } from './api'

export const field = 'sv-field w-full'
export const muted = 'text-sm text-muted-foreground wrap-anywhere'
export const group = 'flex flex-wrap items-center gap-2'

export const shortPlatformNames: Record<string, string> = { wy: '网易云', tx: 'QQ', kg: '酷狗', kw: '酷我', mg: '咪咕', qs: '汽水' }

export function restoreButtonFocus(event: Event, opener: HTMLButtonElement | null) {
  if (!opener?.isConnected || opener.disabled || opener.closest('[hidden]')) return
  event.preventDefault()
  opener.focus({ preventScroll: true })
}

export function PlatformBadge({ platform, compact = false, short = false }: { platform: string; compact?: boolean; short?: boolean }) {
  const icon = { wy: providerIcons.NETEASE, tx: providerIcons.QQ, kg: providerIcons.KUGOU, kw: providerIcons.KUWO, mg: providerIcons.MIGU, qs: providerIcons.QISHUI }[platform]
  return <span className="inline-flex shrink-0 items-center gap-1.5 text-xs">{icon && <img src={icon} width={18} height={18} className="rounded-sm" alt="" />}<span className={compact && icon ? 'sr-only lg:not-sr-only' : undefined}>{(short && shortPlatformNames[platform]) || platforms[platform] || platform}</span></span>
}
export function TrackArtwork({ url }: { url?: string | null }) {
  return <ArtworkImage key={url} url={url} />
}

function ArtworkImage({ url }: { url?: string | null }) {
  const [failed, setFailed] = useState(false)
  return <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-md sm:size-10 bg-muted text-muted-foreground">
    {url && !failed
      ? <img width={48} height={48} src={url} alt="" referrerPolicy="no-referrer" loading="lazy" className="size-full object-cover" onError={() => setFailed(true)} />
      : <Headphones className="size-5" aria-hidden="true" />}
  </span>
}
export function DownloadError({ error, retry }: { error: string; retry?: () => void }) {
  return error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle>{retry && <AlertDescription><Button type="button" variant="outline" size="sm" onClick={retry}>重试</Button></AlertDescription>}</Alert>
}
export function ConfirmAction({ title, message, confirmLabel, cancelLabel = '返回', busy = false, error = '', onCancel, onConfirm, onCloseAutoFocus }: {
  title: string; message: string; confirmLabel: string; cancelLabel?: string; busy?: boolean; error?: string; onCancel: () => void; onConfirm: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onCancel() }}>
      <DialogContent showCloseButton={!busy} onCloseAutoFocus={onCloseAutoFocus}
        header={<DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{message}</DialogDescription></DialogHeader>}
        footer={<><Button type="button" variant="outline" disabled={busy} onClick={onCancel}>{cancelLabel}</Button><Button type="button" disabled={busy} onClick={onConfirm}>{confirmLabel}</Button></>}>
        <DownloadError error={error} />
      </DialogContent>
    </Dialog>
  )
}

export function RadioGroup<T extends string>({ label, options, value, disabled, onChange, className }: {
  label: string; options: { value: T; label: ReactNode; disabled?: boolean }[]; value: T; disabled?: boolean; onChange: (value: T) => void; className?: string;
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  function onKey(event: KeyboardEvent) {
    const direction = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 0
    const available = options.filter(option => !option.disabled)
    if (disabled || (!direction && event.key !== 'Home' && event.key !== 'End') || !available.length) return
    event.preventDefault()
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1 : (available.findIndex(option => option.value === value) + direction + available.length) % available.length
    const option = available[index]
    if (!option) return
    onChange(option.value)
    buttons.current.get(option.value)?.focus()
  }

  return <div className={'flex min-w-0 flex-wrap items-center gap-1 sm:gap-1.5 ' + (className ?? '')} role="radiogroup" aria-label={label} onKeyDown={onKey}>
    {options.map(option => <Button key={option.value} ref={node => { if (node) buttons.current.set(option.value, node); else buttons.current.delete(option.value) }} type="button" size="sm" className="h-8 rounded-full px-1.5 text-xs sm:px-2.5 sm:text-sm" role="radio" variant={value === option.value ? 'secondary' : 'ghost'} aria-checked={value === option.value} tabIndex={value === option.value ? 0 : -1} disabled={disabled || option.disabled} onClick={() => onChange(option.value)}>{option.label}</Button>)}
  </div>
}
