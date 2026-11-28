import { CircleAlert, Headphones } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { NumberedPages } from '@/components/admin/numbered-pages'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SheetContent } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { formalTitle, type FormalDocument } from './api'

export const field = 'sv-field'
export const versionKinds: Record<string, string> = {
  UNKNOWN: '待确认类型', MV: '音乐视频', KTV: 'KTV', LIVE: '现场', AUDIO: '音频', OTHER: '其他',
}

export function versionLabel(document: FormalDocument) {
  const kind = typeof document.fields.kind === 'string' && document.fields.kind || 'UNKNOWN'
  return formalTitle(document) + ' · ' + (versionKinds[kind] ?? kind)
}

export function problem(error: unknown, fallback = '请求失败，请重试') {
  return error instanceof Error ? error.message : fallback
}

export function assetId(value: unknown) {
  return value && typeof value === 'object' && 'assetId' in value && typeof value.assetId === 'string' ? value.assetId : ''
}

export function assetUrl(id: string) {
  return id ? '/api/v1/metadata/assets/' + encodeURIComponent(id) : ''
}

export function Artwork({ cover, className }: { cover: unknown; className?: string }) {
  const url = assetUrl(assetId(cover))
  const [broken, setBroken] = useState('')
  return <span aria-hidden="true" className={cn('grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg bg-secondary text-primary', className)}>
    {url && url !== broken ? <img loading="lazy" decoding="async" alt="" className="size-full object-cover" src={url} onError={() => setBroken(url)} />
      : <Headphones className="size-5" aria-hidden="true" />}
  </span>
}

export function ErrorAlert({ message }: { message: string }) {
  return message ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{message}</AlertTitle></Alert> : null
}

export function PageControls({ page, total, loading = false, showTotal, label = '分页', onPage }: {
  page: number; total: number; loading?: boolean; showTotal?: boolean; label?: string; onPage: (page: number) => void
}) {
  if (!total) return null
  const pages = Math.max(1, Math.ceil(total / 20))
  if (pages <= 1) return showTotal ? <p className="text-right text-sm text-muted-foreground">共 {total} 条</p> : null
  return <nav aria-label={label} className="flex flex-wrap items-center justify-end gap-2 text-sm text-muted-foreground">
    {showTotal && <span>共 {total} 条</span>}
    <Button type="button" variant="outline" size="sm" disabled={loading || page <= 1} onClick={() => onPage(page - 1)}>上一页</Button>
    <NumberedPages page={page} pages={pages} loading={loading} onPage={onPage} />
    <Button type="button" variant="outline" size="sm" disabled={loading || page >= pages} onClick={() => onPage(page + 1)}>下一页</Button>
  </nav>
}

export function FormalDialog({ title, description, className, visibleDescription, busy, outside, drawer, summary, footer, onClose, children }: {
  title: string; description: string; className?: string; visibleDescription?: boolean; busy?: boolean; outside?: boolean;
  drawer?: boolean; summary?: ReactNode; footer?: ReactNode; onClose: () => void; children: ReactNode
}) {
  const opener = useRef<HTMLElement | null>(null)
  const Content = drawer ? SheetContent : DialogContent
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
    <Content showCloseButton={!busy} className={className} onPointerDownOutside={event => { if (!outside || busy) event.preventDefault() }}
      header={<DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription className={!visibleDescription ? 'sr-only' : undefined}>{description}</DialogDescription>{summary}</DialogHeader>}
      footer={footer}
      onOpenAutoFocus={() => {
        const active = document.activeElement
        if (active instanceof HTMLElement) opener.current = active
      }} onCloseAutoFocus={event => {
        if (!opener.current?.isConnected) return
        event.preventDefault()
        opener.current.focus()
      }}>
      {children}
    </Content>
  </Dialog>
}
