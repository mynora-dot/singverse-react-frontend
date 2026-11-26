import { useEffect, useRef } from 'react'
import { useBlocker } from 'react-router'

type NextLocation = { path: string; search: string; hash: string }
type ConfirmLeave = (next: NextLocation) => boolean | Promise<boolean>

/** Registers navigation and browser-close protection for an active draft. */
export function useAdminNavigationBlocker(confirmLeave?: ConfirmLeave) {
  const latest = useRef(confirmLeave)
  useEffect(() => { latest.current = confirmLeave }, [confirmLeave])
  const blocker = useBlocker(!!confirmLeave)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    const { location, proceed, reset } = blocker
    let active = true
    queueMicrotask(() => {
      if (!active) return
      void Promise.resolve()
        .then(() => latest.current?.({ path: location.pathname, search: location.search, hash: location.hash }) ?? true)
        .then(allowed => { if (active) (allowed ? proceed : reset)() }, () => { if (active) reset() })
    })
    return () => { active = false }
  }, [blocker])

  const registered = !!confirmLeave
  useEffect(() => {
    if (!registered) return
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [registered])
}
