import type { ReactNode } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Progress as MediaProgress } from '@/components/ui/progress'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NumberedPages } from '@/components/admin/numbered-pages'

export const field = 'sv-field max-w-full'
export const group = 'flex flex-wrap items-center gap-2'
export const muted = 'text-sm text-muted-foreground wrap-anywhere'
export function ErrorNotice({ error, retry, retryLabel = '重试' }: { error?: string; retry?: () => void; retryLabel?: string }) {
  return !!error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle>{retry && <AlertDescription><Button type="button" variant="outline" size="sm" onClick={retry}>{retryLabel}</Button></AlertDescription>}</Alert>
}
export function PageNav({ label, page, total, size, pagerCount = 5, disabled, onSelect }: {
  label: string; page: number; total: number; size: number; pagerCount?: 5 | 7; disabled?: boolean; onSelect: (page: number) => void
}) {
  const pages = Math.ceil(total / size)
  if (pages <= 1) return null

  const current = page + 1
  return <nav className={group + ' justify-center'} aria-label={label}>
    <Button type="button" variant="outline" size="sm" disabled={disabled || page === 0} onClick={() => onSelect(page - 1)}>上一页</Button>
    <NumberedPages page={current} pages={pages} loading={!!disabled} jump={pagerCount === 7 ? 5 : 3} onPage={value => onSelect(value - 1)} />
    <Button type="button" variant="outline" size="sm" disabled={disabled || page + 1 >= pages} onClick={() => onSelect(page + 1)}>下一页</Button>
  </nav>
}
export function Progress({ value, label }: { value: number; label: string }) {
  return <div className="flex items-center gap-2">
    <MediaProgress aria-label={label} className="grow" value={value} /><span className={muted}>{value}%</span>
  </div>
}
export function StatusBadge({ tone, children }: { tone?: string; children: ReactNode }) {
  return <Badge variant={tone === 'primary' ? 'default' : tone === 'danger' ? 'destructive' : tone === 'success' ? 'success' : tone === 'warning' ? 'warning' : 'secondary'}>{children}</Badge>
}
export function ConfirmStop({ title, description, confirm, cancel, onConfirm, onClose }: { title: string; description: string; confirm: string; cancel: string; onConfirm: () => void; onClose: () => void }) {
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent
      header={<DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>{cancel}</Button>
        <Button type="button" variant="destructive" onClick={onConfirm}>{confirm}</Button>
      </>} />
  </Dialog>
}
