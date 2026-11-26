import { useCallback, useEffect, useEffectEvent, useRef } from 'react'

export function useVisiblePolling(task: (signal: AbortSignal, reason: 'initial' | 'timer' | 'resume') => Promise<unknown>, interval: number, scope: string | undefined) {
  const run = useEffectEvent(task)
  const reschedule = useRef<() => void>(null)

  useEffect(() => {
    if (scope === undefined) return
    let pending: AbortController | undefined
    let timer: ReturnType<typeof setTimeout>
    let active = true
    function stop() {
      clearTimeout(timer)
      pending?.abort()
      pending = undefined
    }

    function scheduleNextRead() {
      clearTimeout(timer)
      if (active && !document.hidden && !pending) timer = setTimeout(() => refresh('timer'), interval)
    }

    function refresh(reason: 'initial' | 'timer' | 'resume') {
      if (!active || document.hidden || pending) return
      const request = new AbortController()
      pending = request
      void run(request.signal, reason).catch(() => {
        // Each caller owns error reporting and the last successful value.
      }).finally(() => {
        if (pending !== request) return
        pending = undefined
        scheduleNextRead()
      })
    }

    function onVisibility() {
      if (document.hidden) stop()
      else refresh('resume')
    }

    reschedule.current = scheduleNextRead
    document.addEventListener('visibilitychange', onVisibility)
    refresh('initial')
    return () => {
      active = false
      reschedule.current = null
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [interval, scope])

  return useCallback(() => reschedule.current?.(), [])
}
