import { useRef, useState } from 'react'
import { ApiError, authRequest } from '@/lib/auth'
import { useVisiblePolling } from '../../use-visible-polling'

interface ShareJob {
  id: string
  state: string
  total_count: number
  processed_count: number
}

export function useSourceShare(sourceId: string, loadJobs = true) {
  const base = '/api/v1/media-sources/' + encodeURIComponent(sourceId) + '/embedded-metadata/share-jobs'
  const [job, setJob] = useState<ShareJob>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [readError, setReadError] = useState('')
  const revision = useRef(0)
  const pending = useRef(false)
  const awaitingReceipt = useRef<{ previous?: ShareJob }>(undefined)
  const active = ['WAITING', 'QUEUED', 'RUNNING'].includes(job?.state ?? '')
  const progress = Math.min(99, Math.round((job?.processed_count ?? 0) * 100 / Math.max(1, job?.total_count ?? 0)))
  const download = !busy && job?.state === 'SUCCEEDED' ? base + '/' + encodeURIComponent(job.id) + '/download' : ''

  async function read(signal?: AbortSignal, jobId?: string) {
    const version = ++revision.current
    try {
      const latest = await authRequest<ShareJob>(base + (jobId ? '/' + encodeURIComponent(jobId) : '/latest'), 'GET', undefined, 10000, signal)
      if (version !== revision.current || signal?.aborted) return
      const current = latest?.id ? latest : undefined
      setJob(current)
      setReadError('')
      if (awaitingReceipt.current) {
        const { previous } = awaitingReceipt.current
        awaitingReceipt.current = undefined
        if (current && (current.id !== previous?.id || (previous?.state === 'FAILED' && current.state !== 'FAILED'))) setError('')
        if (!pending.current) setBusy(false)
      }
    } catch (cause) {
      if (version !== revision.current || signal?.aborted) return
      setReadError(cause instanceof Error ? cause.message : '读取导出任务失败')
    }
  }

  useVisiblePolling(async (signal, reason) => {
    if (!pending.current && (reason !== 'timer' || active || readError)) {
      await read(signal)
    }
  }, active ? 2000 : 10000, loadJobs ? sourceId : undefined)

  async function start() {
    if (pending.current || awaitingReceipt.current || active) return
    pending.current = true
    revision.current++
    setBusy(true)
    setError('')
    setReadError('')
    try {
      if (job?.state === 'FAILED') {
        await authRequest(base + '/' + encodeURIComponent(job.id) + '/resume', 'POST')
        setJob({ ...job, state: 'QUEUED' })
        await read(undefined, job.id)
      } else {
        const created = await authRequest<ShareJob>(base, 'POST')
        setJob(created)
        await read(undefined, created.id)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '导出资料包失败')
      if (!(cause instanceof ApiError) || cause.status >= 500 || cause.status === 408 || cause.status === 409) {
        awaitingReceipt.current = { previous: job }
        await read()
      }
    } finally {
      pending.current = false
      if (!awaitingReceipt.current) setBusy(false)
    }
  }

  return { job, busy, error: readError || error, readError, active, progress, download, start, retryRead: () => read() }
}
