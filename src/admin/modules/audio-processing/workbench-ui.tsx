import type { ReactNode } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export const field = 'min-h-11 min-w-0 max-w-full rounded-md border border-input bg-card px-3 py-2 text-sm'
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
  const jump = pagerCount - 2
  const first = Math.max(2, Math.min(current - (jump - 1) / 2, pages - jump))
  const middle = Array.from({ length: Math.min(jump, pages - first) }, (_, index) => first + index)
  const visible = [1, ...middle, pages]

  return <nav className={group + ' justify-center'} aria-label={label}>
    <Button type="button" variant="outline" size="sm" disabled={disabled || page === 0} onClick={() => onSelect(page - 1)}>上一页</Button>
    <span className="inline-flex flex-wrap items-center gap-0.5 tabular-nums">
      {visible.map((number, index) => {
        const gap = index > 0 && number - visible[index - 1]! > 1
        const back = index === 1
        return <span key={number} className="inline-flex items-center gap-0.5">
          {gap && <Button type="button" size="sm" variant="ghost" className="min-w-8 px-2" disabled={disabled}
            aria-label={`${back ? '向前' : '向后'}跳 ${jump} 页`}
            onClick={() => onSelect(back ? Math.max(0, page - jump) : Math.min(pages - 1, page + jump))}>…</Button>}
          <Button type="button" size="sm" variant={current === number ? 'secondary' : 'ghost'} className="min-w-8 px-2" disabled={disabled}
            aria-label={`第 ${number} 页`} aria-current={current === number ? 'page' : undefined}
            onClick={() => { if (current !== number) onSelect(number - 1) }}>{number}</Button>
        </span>
      })}
    </span>
    <Button type="button" variant="outline" size="sm" disabled={disabled || page + 1 >= pages} onClick={() => onSelect(page + 1)}>下一页</Button>
  </nav>
}
export function Progress({ value, label }: { value: number; label: string }) {
  return <div className="flex items-center gap-2">
    <div className="h-1.5 min-w-0 grow overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-primary" style={{ width: value + '%' }} /></div><span className={muted}>{value}%</span>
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
