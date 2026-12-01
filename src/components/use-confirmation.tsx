import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

interface Confirmation { title: string; text: string; accept: string; cancel?: string; tone?: 'default' | 'destructive' }
export type Confirm = (confirmation: Confirmation) => Promise<boolean>

export function useConfirmation() {
  const resolvePending = useRef<((value: boolean) => void) | null>(null)
  const [copy, setCopy] = useState<Confirmation>()
  useEffect(() => () => {
    resolvePending.current?.(false)
    resolvePending.current = null
  }, [])
  const confirm: Confirm = options => {
    if (resolvePending.current) return Promise.resolve(false)
    return new Promise(resolve => { resolvePending.current = resolve; setCopy(options) })
  }
  function close(value: boolean) {
    const resolve = resolvePending.current
    resolvePending.current = null
    setCopy(undefined)
    resolve?.(value)
  }
  const dialog = copy && <Dialog open onOpenChange={open => { if (!open) close(false) }}>
    <DialogContent className="max-w-sm" onPointerDownOutside={event => event.preventDefault()}
      header={<DialogHeader><DialogTitle>{copy.title}</DialogTitle></DialogHeader>}
      footer={<>
        <Button type="button" variant="outline" onClick={() => close(false)}>{copy.cancel ?? '取消'}</Button>
        <Button type="button" variant={copy.tone === 'destructive' ? 'destructive' : 'default'} onClick={() => close(true)}>{copy.accept}</Button>
      </>}>
      <DialogDescription>{copy.text}</DialogDescription>
    </DialogContent>
  </Dialog>
  return { confirm, dialog }
}
