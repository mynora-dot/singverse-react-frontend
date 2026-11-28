import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { useConfirmation } from '@/components/use-confirmation'
import { audioWorkbench } from '../audio-processing/workbench-api'
import { classification } from '../classification/api'
import { lx } from '../lx-downloads/api'
import { media } from '../media-library/api'
import { metadataBatches } from '../metadata-batches/api'
import { songCache } from '../song-cache/api'
import type { BackgroundTask } from './api'
import { activeTask, isScan, unsuccessful } from './presentation'
import { shareImports } from './share-imports'

function cancellation(task: BackgroundTask): (() => Promise<unknown>) | undefined {
  if (!task.relatedAvailable || !task.businessId || !activeTask(task.status) || task.status === 'CANCELLING') return
  const id = task.businessId
  const source = task.sourceId
  if (task.type === 'METADATA' && ['RUNNING', 'PAUSED'].includes(task.businessStatus)) return () => metadataBatches.control(id, 'cancel')
  if (task.type === 'CLASSIFICATION' && ['RUNNING', 'PAUSED'].includes(task.businessStatus)) return () => classification.control(id, 'cancel')
  if (task.type === 'AUDIO_BATCH') return () => audioWorkbench.cancel(id)
  if (task.type === 'LX_DOWNLOAD') return () => lx.cancel(id)
  if (task.type === 'SHARE_IMPORT' && source) return () => shareImports.action(source, id, 'cancel')
  if (task.type === 'CACHE_CLEANUP') return () => songCache.cancelJob(id)
  if (task.type === 'WEBDAV_SCAN' && source && ['QUEUED', 'RUNNING'].includes(task.operation.status)) return () => media.cancelTask(source, id)
}

export function TaskControls({ task, refresh, onError }: { task: BackgroundTask; refresh: () => void; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false)
  const writing = useRef(false)
  const navigate = useNavigate()
  const { confirm, dialog } = useConfirmation()
  const cancel = cancellation(task)
  const canRetry = task.relatedAvailable && (unsuccessful(task.status) || task.status === 'CANCELLED')
  const retryImport = task.sourceId && task.type === 'SHARE_IMPORT' && ['FAILED', 'CANCELLED', 'SUCCEEDED'].includes(task.businessStatus)
    ? () => shareImports.action(task.sourceId!, task.businessId, 'retry') : undefined
  const retryScan = isScan(task) && task.sourceId ? async () => {
    if (task.type === 'LOCAL_SCAN') await media.scan(task.sourceId!)
    else await media.createTask(task.sourceId!)
    await navigate('/library/media?' + new URLSearchParams({ source: task.sourceId! }))
  } : undefined
  const retry = canRetry ? retryImport ?? retryScan : undefined

  async function perform(action: () => Promise<unknown>, stopping: boolean) {
    if (writing.current) return
    writing.current = true
    setBusy(true)
    const name = stopping ? '取消任务' : '重试任务'
    try {
      if (!await confirm({ title: name, text: stopping ? '停止尚未完成的处理，已完成的结果会保留。' : '按当前配置重新处理。', accept: name,
        ...(stopping && { tone: 'destructive' as const }) })) return
      onError('')
      await action()
      refresh()
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : name + '失败')
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  return <>
    {cancel && <Button type="button" size="sm" variant="destructive-outline" disabled={busy} onClick={() => void perform(cancel, true)}>取消任务</Button>}
    {retry && <Button type="button" size="sm" disabled={busy} onClick={() => void perform(retry, false)}>重试任务</Button>}
    {canRetry && !retry && <Button asChild size="sm" variant="secondary"><Link to={task.relatedPath}>前往重试</Link></Button>}
    {dialog}
  </>
}
