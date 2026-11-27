import { CircleAlert } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { dimensionNames, type Dimension, type Tag } from './types'

export const dimensions = Object.keys(dimensionNames) as Dimension[]
export const aiDimensions = dimensions.filter(dim => dim !== 'CUSTOM')
export const field = 'min-h-11 min-w-0 rounded-md border border-border bg-card px-3 text-sm'

export function toggle<T>(items: T[], item: T, checked: boolean) {
  return checked ? [...new Set([...items, item])] : items.filter(value => value !== item)
}

export function dimensionLabels(values: Dimension[]) {
  return values.map(dim => dimensionNames[dim]).join('、')
}

export function tagNames(tags: Tag[], ids: string[] = []) {
  return ids.map(id => tags.find(tag => tag.id === id)?.name ?? id).join('、') || '未知 / 无建议'
}

export function problem(error: unknown) {
  return error instanceof Error ? error.message : '请求失败，请重试'
}

export function Check({ children, className, ...props }: ComponentProps<'input'> & { children: ReactNode }) {
  return <label className="inline-flex min-h-11 items-center gap-2 text-sm has-[:disabled]:opacity-60">
    <input type="checkbox" className={cn('size-4 shrink-0 accent-primary', className)} {...props} />
    <span>{children}</span>
  </label>
}

export function ErrorAlert({ error, children }: { error: string; children?: ReactNode }) {
  return error ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{error}</AlertTitle>
    {children && <AlertDescription>{children}</AlertDescription>}
  </Alert> : null
}

export function Modal({ title, description, busy = false, onClose, wide, footer, children }: {
  title: string; description: string; busy?: boolean; onClose: () => void; wide?: boolean; footer?: ReactNode; children: ReactNode
}) {
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
    <DialogContent className={cn(wide && 'sm:max-w-[820px]')} showCloseButton={!busy} onPointerDownOutside={event => event.preventDefault()}
      header={<DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription className="sr-only">{description}</DialogDescription></DialogHeader>} footer={footer}>
      {children}
    </DialogContent>
  </Dialog>
}

export interface Confirmation {
  title: string
  description: string
  label: string
  run: () => void
}

export function Confirm({ value, onClose }: { value: Confirmation; onClose: () => void }) {
  return <Modal title={value.title} description={value.description} onClose={onClose} footer={<>
      <Button variant="outline" onClick={onClose}>取消</Button>
      <Button variant="destructive-outline" onClick={() => { onClose(); value.run() }}>{value.label}</Button>
    </>}>
    <p className="text-sm text-muted-foreground">{value.description}</p>
  </Modal>
}
