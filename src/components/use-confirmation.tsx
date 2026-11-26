import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

interface Confirmation { title: string; text: string; accept: string; cancel?: string }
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
    <DialogContent onPointerDownOutside={event => event.preventDefault()}>
      <DialogHeader><DialogTitle>{copy.title}</DialogTitle><DialogDescription>{copy.text}</DialogDescription></DialogHeader>
      <footer className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => close(false)}>{copy.cancel ?? '取消'}</Button>
        <Button type="button" onClick={() => close(true)}>{copy.accept}</Button>
      </footer>
    </DialogContent>
  </Dialog>
  return { confirm, dialog }
}
