import { CircleAlert } from 'lucide-react'
import { useRef, type ReactNode, type RefObject } from 'react'
import { NumberedPages } from '@/components/admin/numbered-pages'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SheetContent } from '@/components/ui/sheet'
import type { Artist, ImageKind } from './types'

export const field = 'sv-field'
export const imageStates: Record<string, string> = {
  PENDING: '等待获取封面', PROCESSING: '正在获取封面', BLOCKED: '已暂停自动补图，可恢复', RETRY: '暂未获取成功，稍后自动重试',
  FAILED: '获取失败，可以重试或上传', NO_MATCH: '没有可靠匹配，可自行上传', NEEDS_REVIEW: '有候选图片，等待确认',
  READY: '封面已就绪', DORMANT: '暂无关联歌曲',
}
export const categories = [
  { value: '', label: '全部歌手' }, { value: 'MALE', label: '男歌手' }, { value: 'FEMALE', label: '女歌手' },
  { value: 'GROUP', label: '乐队 / 组合' }, { value: 'UNKNOWN', label: '待分类' },
] as const

export function imageUrl(artist: Artist, kind: ImageKind = 'portrait') {
  const path = artist[`${kind}Path`]
  return path?.startsWith('/api/') ? `${path}${path.includes('?') ? '&' : '?'}v=${encodeURIComponent(artist[`${kind}Version`] || '')}` : ''
}

export function problem(error: unknown, fallback = '读取失败，请重试') {
  return error instanceof Error ? error.message : fallback
}

export function ErrorAlert({ error, children }: { error: string; children?: ReactNode }) {
  return error ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{error}</AlertTitle>
    {children && <AlertDescription>{children}</AlertDescription>}</Alert> : null
}

export function Modal({ title, description, busy = false, className, footer, onClose, children, drawer, hideTitle, fallbackFocus }: {
  title: string; description: string; busy?: boolean; className?: string; footer?: ReactNode; drawer?: boolean; hideTitle?: boolean; onClose: () => void; children: ReactNode
  fallbackFocus?: RefObject<HTMLElement | null>
}) {
  const opener = useRef<HTMLElement | null>(null)
  const Content = drawer ? SheetContent : DialogContent
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
    <Content showCloseButton={!busy} className={className} footer={footer} header={<DialogHeader><DialogTitle className={hideTitle ? 'sr-only' : undefined}>{title}</DialogTitle><DialogDescription className="sr-only">{description}</DialogDescription></DialogHeader>}
      onPointerDownOutside={event => event.preventDefault()}
      onOpenAutoFocus={() => { if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement }}
      onCloseAutoFocus={event => {
        const target = opener.current?.isConnected ? opener.current : fallbackFocus?.current
        if (!target?.isConnected) return
        event.preventDefault()
        target.focus()
      }}>
      {children}
    </Content>
  </Dialog>
}

export function Pages({ page, size, total, busy, onPage }: { page: number; size: number; total: number; busy: boolean; onPage: (page: number) => void }) {
  if (!total) return null
  const pages = Math.max(1, Math.ceil(total / size))
  if (pages <= 1) return null
  return <nav aria-label="分页" className="flex flex-wrap items-center justify-end gap-2 text-sm text-muted-foreground">
    <span>共 {total} 条</span>
    <Button variant="outline" size="sm" disabled={busy || page <= 1} onClick={() => onPage(page - 1)}>上一页</Button>
    <NumberedPages page={page} pages={pages} loading={busy} jump={5} onPage={onPage} />
    <Button variant="outline" size="sm" disabled={busy || page >= pages} onClick={() => onPage(page + 1)}>下一页</Button>
  </nav>
}

export interface Confirmation { title: string; text: string; approve: string; cancel?: string; action: () => void }
export function Confirm({ value, onClose }: { value: Confirmation; onClose: () => void }) {
  return <Modal title={value.title} description={value.text} onClose={onClose} footer={<>
      <Button variant="outline" onClick={onClose}>{value.cancel || '取消'}</Button>
      <Button variant="destructive-outline" onClick={() => { onClose(); value.action() }}>{value.approve}</Button>
    </>}>
    <p className="text-sm text-muted-foreground">{value.text}</p>
  </Modal>
}
