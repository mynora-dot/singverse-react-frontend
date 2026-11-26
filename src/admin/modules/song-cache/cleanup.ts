import { useCallback, useEffect, useRef, useState } from 'react'
import { backgroundTasks } from '@/admin/modules/background-tasks/api'
import { ApiError } from '@/lib/auth'
import { songCache, type CleanupJob, type CleanupRequest } from './api'
import { running } from './display'

const storageKey = 'singverse.cache.cleanup'
const message = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback
function loadSavedJob() {
  try { return sessionStorage.getItem(storageKey) || '' }
  catch { return '' }
}
function rememberJob(id: string) {
  try {
    if (id) sessionStorage.setItem(storageKey, id)
    else sessionStorage.removeItem(storageKey)
  } catch {
    // The active request still polls when session storage is unavailable.
  }
}
function forgetJob(id: string) {
  if (loadSavedJob() === id) rememberJob('')
}

export function useCleanupJob(linkedId: string | null, settled: () => void) {
  const [job, setJob] = useState<CleanupJob>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [details, setDetails] = useState(false)
  const [restoring, setRestoring] = useState(() => !!(linkedId || loadSavedJob()))
  const pollRequest = useRef<AbortController>(null)
  const mutation = useRef<AbortController>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const jobId = useRef('')
  const runningJobId = useRef('')
  const findingActiveJob = useRef(false)
  const activeLink = useRef(linkedId)
  const cancellingId = useRef('')
  const afterSettled = useRef(settled)
  useEffect(() => { afterSettled.current = settled }, [settled])

  const stopPolling = useCallback(() => {
    clearTimeout(timer.current)
    pollRequest.current?.abort()
  }, [])

  const accept = useCallback((next: CleanupJob) => {
    findingActiveJob.current = false
    jobId.current = next.id
    if (next.state === 'CANCELLING') cancellingId.current = next.id
    const active = running(next)
    // The cancel response can acknowledge cancellation before the persisted state changes.
    setJob(active && cancellingId.current === next.id ? { ...next, state: 'CANCELLING' } : next)
    setRestoring(false)
    if (next.failed > 0 || ['BLOCKED', 'FAILED', 'INTERRUPTED'].includes(next.state)) setDetails(true)
    if (active) {
      runningJobId.current = next.id
      rememberJob(next.id)
    } else {
      if (runningJobId.current === next.id) runningJobId.current = ''
      if (cancellingId.current === next.id) cancellingId.current = ''
      forgetJob(next.id)
      afterSettled.current()
    }
    return active
  }, [])

  const poll = useCallback(async function read(id = jobId.current) {
    if ((!id && !findingActiveJob.current) || mutation.current) return
    stopPolling()
    if (jobId.current !== id) {
      setJob(undefined)
      setRestoring(true)
    }
    jobId.current = id
    const request = new AbortController()
    pollRequest.current = request
    setError('')
    try {
      if (!id) {
        const { items } = await backgroundTasks.list({ view: 'ACTIVE', type: 'CACHE_CLEANUP', status: '', q: '', page: 0, size: 1 }, request.signal)
        if (request.signal.aborted) return
        const active = items.find(item => item.type === 'CACHE_CLEANUP' && item.businessId)
        if (!active) {
          findingActiveJob.current = false
          setRestoring(false)
          afterSettled.current()
          return
        }
        id = active.businessId
        jobId.current = id
      }
      const next = await songCache.job(id, request.signal)
      if (request.signal.aborted) return
      if (accept(next)) timer.current = setTimeout(() => void read(next.id), 1000)
    } catch (error) {
      if (!request.signal.aborted) {
        if (id && error instanceof ApiError && error.status === 404) {
          if (findingActiveJob.current) afterSettled.current()
          findingActiveJob.current = false
          if (runningJobId.current === id) runningJobId.current = ''
          forgetJob(id)
          if (cancellingId.current === id) cancellingId.current = ''
          setJob(undefined)
          setDetails(false)
        }
        if (!findingActiveJob.current && loadSavedJob() !== id) setRestoring(false)
        setError(message(error, '读取清理进度失败，请重试'))
      }
    }
  }, [accept, stopPolling])

  const restore = useCallback(() => {
    if (mutation.current) return
    const wasFinding = findingActiveJob.current
    findingActiveJob.current = false
    const id = activeLink.current || runningJobId.current || loadSavedJob()
    if (id) void poll(id)
    else if (jobId.current || wasFinding) {
      jobId.current = ''
      setJob(undefined)
      setDetails(false)
      setError('')
      setRestoring(false)
    }
  }, [poll])
  useEffect(() => {
    activeLink.current = linkedId
    restore()
    return stopPolling
  }, [linkedId, restore, stopPolling])
  useEffect(() => () => mutation.current?.abort(), [])

  async function change(operation: (signal: AbortSignal) => Promise<CleanupJob>, failed: (error: unknown) => void) {
    if (mutation.current) return
    stopPolling()
    const controller = new AbortController()
    mutation.current = controller
    const link = activeLink.current
    setBusy(true)
    setError('')
    try {
      const next = await operation(controller.signal)
      if (controller.signal.aborted) return
      if (accept(next)) timer.current = setTimeout(() => void poll(next.id), 1000)
    } catch (error) {
      if (!controller.signal.aborted) failed(error)
    } finally {
      if (mutation.current === controller) mutation.current = null
      if (!controller.signal.aborted) {
        setBusy(false)
        if (link !== activeLink.current) restore()
      }
    }
  }
  async function start(input: CleanupRequest, failed: (error: unknown) => void) {
    if (restoring || running(job)) return
    const link = activeLink.current
    let conflict = false
    await change(signal => songCache.cleanup(input, signal), error => {
      if (error instanceof ApiError && error.status === 409 && error.message === '已有缓存清理任务正在执行') conflict = true
      else failed(error)
    })
    if (!conflict || link !== activeLink.current) return
    findingActiveJob.current = true
    jobId.current = ''
    setJob(undefined)
    setDetails(false)
    setRestoring(true)
    void poll()
  }
  function cancel() {
    if (!job || !running(job) || job.state === 'CANCELLING') return
    void change(signal => songCache.cancelJob(job.id, signal), error => {
      setError(message(error, '取消失败，请重试'))
      timer.current = setTimeout(() => void poll(job.id), 1000)
    })
  }
  return { job, error, busy, restoring, details, setDetails, start, cancel, poll }
}
