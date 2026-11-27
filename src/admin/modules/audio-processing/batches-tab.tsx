import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DataPanel, DataToolbar } from '@/components/admin'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import type { Batch, BatchItem } from './api'
import { audioFailureMessage, backendName, batchProgress, batchStates, batchTones, executionStage, failure, isRecognition, itemStates, itemTones, profileName, recognitionName, time } from './presentation'
import { audioWorkbench, type BatchPage } from './workbench-api'
import { ConfirmStop, ErrorNotice, group, muted, PageNav, Progress, StatusBadge } from './workbench-ui'

function headline(batch: Batch) {
  return `${batch.total} 首歌曲${isRecognition(batch) ? ' · ' + recognitionName(batch.kind) : batch.separationProfile ? ' · ' + profileName(batch.separationProfile) : ''}`
}
function summary(batch: Batch) {
  if (batch.state === 'PREVIEW') return '待确认'
  if (batch.state === 'PREPARING') return `正在准备 ${batch.prepared || 0} / ${batch.selectionTotal ?? batch.total} 首歌曲`
  if (batch.state === 'FAILED') return audioFailureMessage(batch.error, '准备失败，请重新选择歌曲')
  const counts = batch.counts
  const parts = [`${isRecognition(batch) ? '已识别并标记' : '已生成'} ${counts.SUCCEEDED || 0}`]
  for (const [key, label] of Object.entries({ REVIEW: '待人工确认', SKIPPED: '跳过', FAILED: '失败', CANCELLED: '取消' })) {
    if (counts[key]) parts.push(label + ' ' + counts[key])
  }
  const pending = batchProgress(batch).pending
  if (pending) parts.push('剩余 ' + pending)
  return parts.join(' · ')
}
function itemState(item: BatchItem, recognizing: boolean) {
  if (item.state === 'PROCESSING' && item.job_state === 'QUEUED') return '排队中'
  if (recognizing && item.state === 'PROCESSING') return '识别中'
  if (recognizing && item.state === 'SUCCEEDED') return '已识别并标记'
  if (item.state === 'PROCESSING' && item.job_state === 'RUNNING') return executionStage(item.execution) || '生成中'
  return itemStates[item.state] || item.state
}
type Confirmation = { title: string; description: string; confirm: string; cancel: string; action: () => void }
type BatchDetails = { batch: Batch; page: number }
export function BatchesTab({ result, batchPage, focus, visible, recognizing = false, canAnalyze, refreshRevision, onPage, onPreview, onChanged, onSong, onSongs }: {
  result?: BatchPage; batchPage: number; focus: string; visible: boolean; recognizing?: boolean; canAnalyze: boolean; refreshRevision: number;
  onPage: (page: number) => void; onPreview: (batch: Batch) => void; onChanged: (batch?: Batch) => void; onSong: (id: string) => void; onSongs: () => void
}) {
  const [selected, setSelected] = useState(focus)
  const [current, setCurrent] = useState<BatchDetails>()
  const [page, setPage] = useState(0)
  const [request, setRequest] = useState(0)
  const [mutating, setMutating] = useState(false)
  const [actionError, setActionError] = useState('')
  const [readError, setReadError] = useState('')
  const [loading, setLoading] = useState(false)
  const [confirm, setConfirm] = useState<Confirmation>()
  const mutation = useRef<AbortController>(null)
  const refreshDetail = useRef<() => Promise<void>>(null)
  const detailOpener = useRef<HTMLButtonElement>(null)
  const detailVisible = useRef(false)
  const busy = mutating || !!confirm
  const list = result?.items ?? []
  const matched = current?.batch.id === selected ? current : undefined
  const show = matched?.batch ?? list.find(batch => batch.id === selected)
  const items = matched?.page === page ? matched.batch.items : undefined
  const selectionOpen = !!selected && visible

  useLayoutEffect(() => { detailVisible.current = selectionOpen }, [selectionOpen])
  useEffect(() => { if (focus) open(focus) }, [focus])
  useEffect(() => {
    if (!visible) setConfirm(undefined)
    return () => mutation.current?.abort()
  }, [visible])
  useEffect(() => {
    if (!selectionOpen || busy) return
    const controller = new AbortController()
    let reading = false
    async function loadDetail() {
      if (reading || controller.signal.aborted) return
      reading = true
      setLoading(true)
      try {
        const value = await audioWorkbench.batch(selected, page, controller.signal)
        if (controller.signal.aborted) return
        setCurrent({ batch: value, page })
        setReadError('')
      } catch (error) {
        if (!controller.signal.aborted) setReadError(failure(error, '读取任务详情失败'))
      } finally {
        reading = false
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    refreshDetail.current = loadDetail
    void loadDetail()
    return () => {
      refreshDetail.current = null
      controller.abort()
    }
  }, [busy, page, request, selected, selectionOpen])
  useEffect(() => { void refreshDetail.current?.() }, [refreshRevision])

  function open(id: string, opener?: HTMLButtonElement) {
    detailOpener.current = opener ?? null
    setSelected(id)
    setPage(0)
    setReadError('')
    setActionError('')
    setRequest(value => value + 1)
  }
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (mutation.current || !visible) return
    const controller = new AbortController()
    mutation.current = controller
    setMutating(true)
    setActionError('')
    try { await action(controller.signal) }
    catch (error) { if (!controller.signal.aborted) setActionError(failure(error)) }
    finally {
      if (mutation.current === controller) {
        mutation.current = null
        setMutating(false)
      }
    }
  }
  function requestCancel(batch: Batch) {
    const cancel = () => void run(async signal => {
      const value = await audioWorkbench.cancel(batch.id, signal)
      if (!signal.aborted) {
        setCurrent(previous => previous?.batch.id === value.id
          ? { page: previous.page, batch: previous.page === 0 ? value : { ...value, items: previous.batch.items } } : previous)
        onChanged(value)
        setRequest(value => value + 1)
      }
    })
    if (batch.state !== 'QUEUED') { cancel(); return }
    const recognition = isRecognition(batch)
    setConfirm({
      title: recognition ? '停止这次识别？' : '停止这次生成？',
      description: recognition ? '尚未处理的歌曲不再识别，正在识别的会被中止；已保存的标记会保留。' : '还没开始的歌曲不再处理，正在生成的会被中止；已经生成好的伴奏会保留。',
      confirm: '停止任务', cancel: '继续处理', action: cancel,
    })
  }
  function cancelItem(item: BatchItem) {
    if (!show) return
    const id = show.id
    const cancel = () => void run(async signal => {
      await audioWorkbench.cancelItem(id, item.song_id, signal)
      if (!signal.aborted) { onChanged(); setRequest(value => value + 1) }
    })
    if (item.state !== 'PROCESSING') { cancel(); return }
    setConfirm({
      title: recognizing ? '停止识别这首歌？' : '停止生成这首歌？',
      description: recognizing ? `“${item.title}”的识别会被中止，之后可以重新识别。` : `“${item.title}”正在生成的伴奏会被中止，之后可以重新生成。`,
      confirm: '停止这首', cancel: '继续', action: cancel,
    })
  }
  function retry(batch: Batch, kind?: 'ANALYZE') {
    void run(async signal => {
      const next = await audioWorkbench.retry(batch.id, kind, signal)
      if (!signal.aborted) onPreview(next)
    })
  }

  return <section hidden={!visible} className="grid min-w-0 gap-1.5" aria-label={recognizing ? '识别任务' : '生成任务'}>
    {!selectionOpen && <ErrorNotice error={actionError} />}
    <DataToolbar><h2 className="font-semibold">{recognizing ? '识别任务' : '生成任务'}</h2>{result && <span className="text-sm text-muted-foreground">共 {result.totalElements} 批</span>}</DataToolbar>
    <DataPanel loading={!result} loadingLabel="正在读取批量任务…" empty={result && !list.length && <><p>{recognizing ? '还没有批量识别任务' : '还没有生成过伴奏'}</p><Button type="button" onClick={onSongs}>去选择歌曲</Button></>}
      pagination={result && result.totalElements > 20 && <PageNav label="批量任务分页" page={batchPage} total={result.totalElements} size={20} pagerCount={7} onSelect={onPage} />}>
      <ul className="divide-y divide-border" aria-label={recognizing ? '识别任务' : '生成任务'}>{list.map(batch => (
        <li key={batch.id} className="grid min-w-0 gap-2 px-3 py-2.5 hover:bg-muted/40 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:px-4">
          <div className="grid min-w-0 gap-2">
            <div className={group}><StatusBadge tone={batchTones[batch.state]}>{batchStates[batch.state] || batch.state}</StatusBadge><h3 className="font-semibold">{headline(batch)}</h3><span className={muted}>{time(batch.createdAt)}{batch.backend && ' · ' + backendName(batch.backend)}</span></div>
            {batch.state !== 'PREVIEW' && !!batch.total && <Progress value={batchProgress(batch).percent} label={headline(batch) + ' 处理进度'} />}
            <p className={muted}>{summary(batch)}</p>
          </div>
          <div className={group + ' lg:max-w-72 lg:justify-end'}>
            {batch.state === 'PREVIEW' && <Button type="button" size="sm" disabled={busy} onClick={() => onPreview(batch)}>确认开始</Button>}
            {!!(batch.counts.FAILED || batch.counts.REVIEW) && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => retry(batch)}>{recognizing ? '重试未识别的歌曲' : '重试失败的歌曲'}</Button>}
            {recognizing && batch.kind === 'FAST' && !!(batch.counts.REVIEW || batch.counts.FAILED) && <Button type="button" size="sm" variant="outline" disabled={busy || !canAnalyze} onClick={() => retry(batch, 'ANALYZE')}>改用深度识别</Button>}
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={event => open(batch.id, event.currentTarget)}>查看详情</Button>
            {['PREPARING', 'QUEUED'].includes(batch.state) && <Button type="button" size="sm" variant="destructive-outline" disabled={busy} onClick={() => requestCancel(batch)}>停止</Button>}
            {batch.state === 'PREVIEW' && <Button type="button" size="sm" variant="destructive-outline" disabled={busy} onClick={() => requestCancel(batch)}>放弃</Button>}
          </div>
        </li>
      ))}</ul>
    </DataPanel>
    <Sheet open={selectionOpen} onOpenChange={open => { if (!open && !busy) setSelected('') }}>
      <SheetContent className="max-w-[620px]"
        header={<SheetHeader><SheetTitle>任务详情</SheetTitle></SheetHeader>}
        footer={<>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setSelected('')}>返回任务</Button>
          {show && <PageNav label="任务歌曲分页" page={page} total={show.total} size={50} pagerCount={7} disabled={busy || loading} onSelect={setPage} />}
        </>} aria-describedby={undefined} onCloseAutoFocus={event => {
        // Closing an older dialog can finish after another detail has opened.
        const opener = detailOpener.current
        if (!detailVisible.current && opener?.isConnected && !opener.closest('[hidden]')) {
          event.preventDefault()
          opener.focus({ preventScroll: true })
        }
      }}>
        <ErrorNotice error={actionError} />
        <ErrorNotice error={readError} retryLabel="重试明细" retry={() => setRequest(value => value + 1)} />
        {readError && !!items?.length && <p role="status" className={muted}>正在显示本页上次读取的歌曲状态。</p>}
        {loading && !items && <p role="status" className={muted}>正在读取任务明细…</p>}
        {show && <>
          <div className={group}><StatusBadge tone={batchTones[show.state]}>{batchStates[show.state] || show.state}</StatusBadge><strong>{headline(show)}</strong><span className={muted}>{time(show.createdAt)}{show.kind !== 'FAST' && ' · ' + (show.backend ? backendName(show.backend) : '自动选择设备')}</span></div>
          {!!show.total && show.state !== 'PREVIEW' && <Progress value={batchProgress(show).percent} label="任务处理进度" />}
          <p className={muted}>{summary(show)}</p>
          {items && <ul className="divide-y divide-border" aria-label="任务中的歌曲">{items.map(item => (
            <li key={item.song_id} className={group + ' py-2'}><div className="min-w-0 grow wrap-anywhere"><strong>{item.title}</strong>{item.error && <p className={item.state === 'FAILED' ? 'text-sm text-destructive' : muted}>{audioFailureMessage(item.error)}</p>}</div>
              {item.execution?.backend && <span className={muted}>{backendName(item.execution.backend)}</span>}
              <StatusBadge tone={itemTones[item.state]}>{itemState(item, recognizing)}</StatusBadge>
              <Button type="button" size="sm" variant="ghost" disabled={busy || loading} onClick={() => { setSelected(''); onSong(item.song_id) }}>{recognizing && item.state === 'REVIEW' ? '去确认' : '查看歌曲'}</Button>
              {show.state !== 'CANCELLED' && ['PENDING', 'PROBING', 'PROCESSING'].includes(item.state) && <Button type="button" size="sm" variant="destructive-outline" disabled={busy || loading || !!readError} aria-label={'停止' + item.title} onClick={() => cancelItem(item)}>停止</Button>}
            </li>
          ))}</ul>}
        </>}
      </SheetContent>
    </Sheet>
    {visible && confirm && <ConfirmStop title={confirm.title} description={confirm.description} confirm={confirm.confirm} cancel={confirm.cancel} onClose={() => setConfirm(undefined)} onConfirm={() => { setConfirm(undefined); confirm.action() }} />}
  </section>
}
