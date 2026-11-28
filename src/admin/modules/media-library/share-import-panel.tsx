import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { getPackageUploads, removeUpload, subscribePackageUploads, uploadPackage } from '../background-tasks/package-uploads'
import { mediaVerification, shareImports, validateSharePackage, type ImportApplyMode, type ImportDifference, type ShareImportJob } from '../background-tasks/share-imports'
import type { EmbeddedSummary } from './embedded-metadata'
import type { MediaSource } from './types'
import { displayWebDavLocation } from './webdav-location'
import { TextInput } from '@/components/workbench/fields'

const stageNames: Record<string, string> = {
  PARSING: '正在解析资料包', PREVIEW: '请核对自己的媒体目录', QUEUED: '等待导入', RUNNING: '正在保存歌曲资料',
  VERIFYING: '正在核验文件路径', FAILED: '导入需要处理', CANCELLED: '导入已取消',
}
const fieldNames: Record<string, string> = { title: '歌名', artists: '歌手', album: '专辑', releaseDate: '发行日期', cover: '封面' }
const workingJob = (job?: ShareImportJob) => ['PARSING', 'QUEUED', 'RUNNING', 'VERIFYING', 'PREVIEW'].includes(job?.state ?? '')
const pendingLegacy = (job?: ShareImportJob) => job?.state === 'SUCCEEDED' && job.phase === 'IMPORTED' && job.totalCount > job.verifiedCount
const supersededItems = (job?: ShareImportJob) => job
  ? Math.max(0, job.verifiedCount - job.presentCount - job.missingCount - job.mismatchCount - job.unreachableCount) : 0
const display = (value: unknown) => Array.isArray(value) ? value.join('、') : typeof value === 'string' ? value : '—'
const field = 'm-1 min-h-10 min-w-0 rounded-md border border-border bg-background px-2 text-sm'

export function ShareImportPanel({ source, jobId, summary, activity, loadJobs, onUpdated, onActive, onSongs, onMaintenance, heading, notices, toolbar }: {
  source: MediaSource
  jobId?: string
  summary?: EmbeddedSummary
  activity?: string
  loadJobs: boolean
  onUpdated: () => void
  onActive: (value: boolean) => void
  onSongs: () => void
  onMaintenance: (target: HTMLButtonElement) => void
  heading: ReactNode
  notices?: ReactNode
  toolbar: (props: { choose: (target: HTMLButtonElement) => void; selected: boolean; disabled: boolean }) => ReactNode
}) {
  const uploads = useSyncExternalStore(subscribePackageUploads, getPackageUploads, getPackageUploads)
  const transfer = uploads.items.find(item => item.source.id === source.id)
  const uploading = !!transfer?.controller
  const [job, setJob] = useState<ShareImportJob>()
  const [error, setError] = useState('')
  const [readError, setReadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(!!jobId)
  const [file, setFile] = useState<File>()
  const [remove, setRemove] = useState('')
  const [add, setAdd] = useState('')
  const [differences, setDifferences] = useState<ImportDifference[]>()
  const [cursor, setCursor] = useState(0)
  const [more, setMore] = useState(false)
  const [refreshToken, refresh] = useState(0)
  const picker = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const confirm = useRef<HTMLButtonElement>(null)
  const statusLine = useRef<HTMLDivElement>(null)
  const current = useRef<ShareImportJob>(undefined)
  const readRequest = useRef<AbortController>(undefined)
  const operation = useRef(0)
  const locked = useRef(false)
  const following = useRef(false)
  const uploadBlocksRead = uploading && (!jobId || following.current)
  const seenReceipt = useRef(uploads.receipt)
  const importProcessing = !!summary?.importProcessing
  const observedImportProcessing = useRef(importProcessing)
  const callbacks = useRef({ onUpdated, onActive })
  callbacks.current = { onUpdated, onActive }
  const working = workingJob(job)

  useLayoutEffect(() => {
    if (file) confirm.current?.focus()
  }, [file])

  function invalidateOperation() {
    operation.current++
    locked.current = false
    readRequest.current?.abort()
  }

  function accept(value: ShareImportJob, notify = true) {
    const previous = current.current
    const changed = previous?.id !== value.id || previous?.state !== value.state
    current.current = value
    setJob(value)
    if (previous?.id !== value.id) {
      setDifferences(undefined)
      setMore(false)
      setCursor(0)
      setRemove(value.removePrefix ?? '')
      setAdd(value.addPrefix ?? '')
      setOpen(!!jobId)
    }
    if (!changed) return
    const receipt = getPackageUploads().receipt
    if (value.state === 'PREVIEW' && (following.current || jobId || (receipt?.sourceId === source.id && receipt.job.id === value.id))) setOpen(true)
    if (value.state === 'SUCCEEDED' && !jobId && !pendingLegacy(value) && !value.missingCount && !value.mismatchCount && !value.unreachableCount && !supersededItems(value)) {
      setOpen(false)
    }
    if (notify && ['VERIFYING', 'SUCCEEDED', 'FAILED', 'CANCELLED'].includes(value.state)) callbacks.current.onUpdated()
  }

  useEffect(() => {
    callbacks.current.onActive(uploading || working)
    return () => callbacks.current.onActive(false)
  }, [uploading, working])

  useEffect(() => invalidateOperation, [])

  useEffect(() => {
    if (!uploading || (jobId && !following.current)) return
    following.current = true
    invalidateOperation()
    current.current = undefined
    setJob(undefined)
    setFile(undefined)
    setBusy(false)
    setError('')
    setReadError('')
    setDifferences(undefined)
    setOpen(false)
  }, [uploading, jobId])

  useEffect(() => {
    const receipt = uploads.receipt
    const previous = seenReceipt.current
    seenReceipt.current = receipt
    if (!receipt || receipt === previous || receipt.sourceId !== source.id || (jobId && !following.current && jobId !== receipt.job.id)) return
    invalidateOperation()
    setBusy(false)
    accept(receipt.job)
    refresh(value => value + 1)
  }, [uploads.receipt, jobId, source.id])

  useEffect(() => {
    const beganImport = importProcessing && !observedImportProcessing.current
    observedImportProcessing.current = importProcessing
    if ((!loadJobs && !jobId) || uploadBlocksRead) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    let initial = true
    async function read(latest = false) {
      if (locked.current || document.hidden) {
        if (active && !document.hidden) timer = setTimeout(() => { void read(latest) }, 2000)
        return
      }
      readRequest.current?.abort()
      const request = new AbortController()
      readRequest.current = request
      const turn = operation.current
      const applicable = () => active && !request.signal.aborted && readRequest.current === request && turn === operation.current
      let failure = false
      try {
        const requested = latest && !jobId ? undefined : current.current?.id || jobId
        const value = requested ? await shareImports.get(source.id, requested, request.signal) : await shareImports.latest(source.id, request.signal)
        if (!applicable()) return
        // An accepted receipt is already a baseline, including when a command restarts this effect.
        if (value?.id) accept(value, !initial || !!current.current)
        else if (!requested) {
          current.current = undefined
          setJob(undefined)
          setDifferences(undefined)
          setOpen(false)
        }
        setReadError('')
      } catch (cause) {
        failure = true
        if (applicable()) {
          setReadError(cause instanceof Error ? cause.message : '读取导入任务失败')
        }
      } finally {
        if (applicable() && !document.hidden) {
          initial = false
          clearTimeout(timer)
          const job = current.current
          if (failure) timer = setTimeout(() => { void read(latest) }, 10000)
          else if (job?.id && (workingJob(job) && job.state !== 'PREVIEW' || open && job.inputState === 'PENDING')) {
            timer = setTimeout(() => { void read() }, 2000)
          }
        }
      }
    }
    function resume() {
      clearTimeout(timer)
      if (document.hidden) readRequest.current?.abort()
      else void read(!workingJob(current.current))
    }
    document.addEventListener('visibilitychange', resume)
    queueMicrotask(() => { if (active) void read(beganImport && !workingJob(current.current)) })
    return () => {
      active = false
      clearTimeout(timer)
      readRequest.current?.abort()
      document.removeEventListener('visibilitychange', resume)
    }
  }, [source.id, jobId, loadJobs, uploadBlocksRead, refreshToken, open, importProcessing])

  async function perform<T>(task: () => Promise<T>, receive: (value: T) => void, fallback: string) {
    if (locked.current) return
    locked.current = true
    const turn = ++operation.current
    readRequest.current?.abort()
    setBusy(true)
    setError('')
    try {
      const result = await task()
      if (turn === operation.current) receive(result)
    } catch (cause) {
      if (turn === operation.current) setError(cause instanceof Error ? cause.message : fallback)
    } finally {
      if (turn === operation.current) {
        locked.current = false
        setBusy(false)
        refresh(value => value + 1)
      }
    }
  }

  function showDifferences(append = false) {
    if (!job?.id) return
    const id = job.id
    void perform(() => shareImports.differences(source.id, id, append ? cursor : 0), value => {
      setDifferences(previous => append ? [...previous ?? [], ...value.items] : value.items)
      setMore(value.hasMore)
      setCursor(value.nextCursor)
    }, '读取差异失败')
  }

  function action(value: 'apply' | 'cancel' | 'retry') {
    if (!job?.id) return
    const id = job.id
    void perform(() => shareImports.action(source.id, id, value), result => {
      if (value === 'retry') setDifferences(undefined)
      if (value === 'apply' && !jobId) setOpen(false)
      accept(result)
    }, '操作失败')
  }

  function updateMapping() {
    if (!job?.id) return
    const id = job.id
    const removePrefix = remove.trim()
    const addPrefix = add.trim()
    void perform(() => shareImports.mapping(source.id, id, removePrefix, addPrefix), value => {
      accept(value)
      setRemove(current => current.trim() === removePrefix ? value.removePrefix ?? '' : current)
      setAdd(current => current.trim() === addPrefix ? value.addPrefix ?? '' : current)
    }, '目录映射失败')
  }

  function submit(mode: ImportApplyMode) {
    if (!file || uploading || working) return
    following.current = true
    void uploadPackage(source, file, mode)
    requestAnimationFrame(() => statusLine.current?.focus({ preventScroll: true }))
  }

  const quality = summary?.quality
  const missing = quality?.missingFiles ?? job?.missingCount ?? 0
  const mismatch = quality?.sizeMismatches ?? job?.mismatchCount ?? 0
  const unreachable = quality?.unreachableFiles ?? job?.unreachableCount ?? 0
  const superseded = supersededItems(job)
  const hasDifferences = !!(job?.preservedCount || job?.missingCount || job?.mismatchCount || job?.unreachableCount || superseded)
  const legacy = pendingLegacy(job)
  const derivedIssues = [
    [quality?.informationMissing, '首歌曲资料待补齐'], [missing, '个文件未找到'], [mismatch, '个文件大小不符'],
    [unreachable, '个文件无法访问'], [Math.max(0, (quality?.mediaIssues ?? 0) - missing - mismatch - unreachable), '个媒体文件待处理'],
    [quality?.pendingVerification, '个路径待核验'], [summary?.files?.failed, '项衍生文件待重试'],
  ].filter(([count]) => count).map(([count, label]) => `${count} ${label}`).join(' · ')
  const stage = stageNames[job?.state ?? ''] ?? ''
  const status = uploading && transfer ? '正在上传 ' + transfer.file.name
    : stage || (legacy ? '有文件路径待核验' : '') || derivedIssues || activity || (superseded ? '已跳过 ' + superseded + ' 个已变更的位置' : '')
  const recorded = job ? job.missingCount + job.mismatchCount + job.unreachableCount : 0
  const inspectReceipt = !!job?.id && (jobId || stage || legacy || superseded || (recorded && (!quality || quality.mediaIssues === recorded)))
  const inspectMaintenance = !inspectReceipt && !!(summary?.files?.failed || activity)

  return <div className="flex min-w-0 flex-1 flex-col gap-2">
    {heading}
    <input ref={picker} type="file" accept=".zip,application/zip" aria-label="选择资料包" hidden disabled={uploading || working} onChange={event => {
      const input = event.currentTarget
      const selected = input.files?.[0]
      input.value = ''
      if (!selected) return
      try {
        validateSharePackage(selected)
        setFile(selected)
        setError('')
      } catch (cause) { setFile(undefined); setError(cause instanceof Error ? cause.message : '无法读取资料包') }
    }} />

    {file && <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border pt-2">
      <strong className="wrap-anywhere text-sm">{file.name}</strong>
      <Button ref={confirm} disabled={uploading || working} onClick={() => submit('auto')}>导入</Button>
      <Button variant="outline" disabled={uploading || working} onClick={() => submit('preview')}>预览并调整目录</Button>
      <Button variant="ghost" onClick={() => { setFile(undefined); opener.current?.focus() }}>取消</Button>
    </div>}
    {!status && jobId && job?.id && <Button size="sm" variant="ghost" className="justify-self-start" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? '收起详情' : '查看任务详情'}</Button>}
    {(status || transfer?.error) && <div ref={statusLine} tabIndex={-1} className="grid min-w-0 gap-2">
      {status && <div className="sv-source-activity flex min-w-0 items-center gap-2" role="status">
        <span className="truncate" title={status}>{status}</span>
        {uploading ? <Button size="sm" variant="ghost" onClick={() => transfer?.controller?.abort()}>取消上传</Button> :
          <Button size="sm" variant="ghost" aria-expanded={inspectReceipt ? open : undefined} aria-controls={inspectReceipt && open ? 'import-details-' + source.id : undefined}
            aria-haspopup={inspectMaintenance ? 'dialog' : undefined} onClick={event => {
              if (inspectReceipt) { setOpen(!open); if (!open && hasDifferences && !differences) showDifferences() }
              else if (inspectMaintenance) onMaintenance(event.currentTarget)
              else onSongs()
            }}>{open && inspectReceipt ? '收起' : job?.state === 'PREVIEW' ? '核对目录' : '查看'}</Button>}
      </div>}
      {transfer?.error && <Alert variant="destructive"><AlertTitle>{transfer.error}</AlertTitle><AlertDescription className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={working || !!summary?.importProcessing} onClick={() => {
          following.current = true
          void uploadPackage(source, transfer.file, transfer.mode)
        }}>重试上传资料包</Button>
        <Button size="sm" variant="ghost" onClick={() => removeUpload(source.id)}>清除上传记录</Button>
      </AlertDescription></Alert>}
    </div>}
    {!status && <p className="sv-source-activity">{source.lastScanAt ? <>最近同步 <time dateTime={source.lastScanAt}>{new Date(source.lastScanAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</time></> : '等待首次同步'}</p>}
    {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
    {readError && <Alert variant="destructive"><AlertTitle>{readError}</AlertTitle><AlertDescription>
      <Button size="sm" variant="outline" disabled={busy || uploadBlocksRead} onClick={() => refresh(value => value + 1)}>重试读取导入任务</Button>
    </AlertDescription></Alert>}
    {job?.id && open && <div id={'import-details-' + source.id} className="grid min-w-0 justify-items-start gap-3 border-t border-border pt-3 text-sm" role="region" aria-label="导入详情">
      {!!job.deletionCount && <p>共享方提示移除了 {job.deletionCount} 首歌曲，仅供核对，本机资料会保留。</p>}
      {job.error && <p>{job.error}</p>}
      {job.state === 'PREVIEW' ? <>
        <p>共 {job.totalCount} 首 · 预计新增 {job.preview?.newSongs ?? 0} 首 · 为已有 {job.preview?.existingSongs ?? 0} 首合并资料</p>
        <ul className="grid min-w-0 gap-2">{job.samples?.map(sample => <li className="grid min-w-0 wrap-anywhere" key={sample.originalPath}>
          <span>包内：{sample.originalPath}</span><span>自己的地址：{displayWebDavLocation(sample.mediaURL)}</span>
          {sample.incoming && <span>资料预览：{display(sample.incoming.title)} / {display(sample.incoming.artists)}
            {sample.local && `；本机现有：${display(sample.local.title)} / ${display(sample.local.artists)}`}</span>}
        </li>)}</ul>
        <details open className="w-full"><summary>目录前缀映射</summary>
          <div className="grid justify-items-start gap-2 pt-2">
            <label className="grid w-full">移除包内前缀<TextInput className={field} value={remove} onChange={event => setRemove(event.currentTarget.value)} placeholder="如 原曲库/华语，不填表示保留" /></label>
            <label className="grid w-full">添加自己的目录前缀<TextInput className={field} value={add} onChange={event => setAdd(event.currentTarget.value)} placeholder="如 KTV/华语，不填表示不添加" /></label>
            <Button variant="outline" disabled={busy} onClick={updateMapping}>更新路径预览</Button>
          </div>
        </details>
        <Button disabled={busy || remove.trim() !== (job.removePrefix ?? '') || add.trim() !== (job.addPrefix ?? '')} onClick={() => action('apply')}>确认导入资料</Button>
      </> : <>
        {working && <Progress className="w-full" aria-label="资料导入进度" max={Math.max(1, job.totalCount)}
          value={job.state === 'PARSING' ? undefined : job.phase === 'VERIFYING' ? job.verifiedCount : job.processedCount} />}
        {legacy ? <Button variant="outline" disabled={busy} onClick={() => action('retry')}>核验 WebDAV 路径</Button>
          : (['FAILED', 'CANCELLED'].includes(job.state) || job.state === 'SUCCEEDED' && !!recorded) &&
            <Button variant="outline" disabled={busy} onClick={() => action('retry')}>{job.phase === 'VERIFYING' ? '重试未通过的核验' : '继续处理'}</Button>}
        {hasDifferences && !differences && <Button variant="outline" disabled={busy} onClick={() => showDifferences()}>查看差异与待处理项</Button>}
        {differences && <div className="grid gap-2">
          {differences.length ? <ul className="grid gap-2" aria-label="待处理文件">{differences.map(item => <li className="break-all" key={item.ordinal}>
            <strong>{item.relativePath}</strong>
            {item.verification && <p>{mediaVerification(item.verification)}{item.verificationError && ` · ${item.verificationError}`}</p>}
            {item.fields?.map(field => <p key={field}>{field === 'cover' ? '封面：本地封面已保留，共享封面已另存。'
              : `${fieldNames[field] ?? field}：保留本地「${display(item.local?.[field])}」；共享「${display(item.incoming?.[field])}」`}</p>)}
          </li>)}</ul> : <p>没有需要处理的差异。</p>}
          {more && <Button variant="ghost" disabled={busy} onClick={() => showDifferences(true)}>显示更多差异</Button>}
        </div>}
        <details open={!hasDifferences} className="w-full"><summary>导入记录</summary>
          <p>新增 {job.addedCount} · 更新 {job.updatedCount} · 保留本地修改 {job.preservedCount} · 未变化 {job.unchangedCount}</p>
          <p>已核对 {job.presentCount} · 待核验 {Math.max(0, job.totalCount - job.verifiedCount)} · 缺失 {job.missingCount} · 大小不符 {job.mismatchCount} · 连接问题 {job.unreachableCount}</p>
          {!!superseded && <p>已跳过 {superseded} 个位置或文件信息发生变更的条目。</p>}
          {!!job.pathOnlyCount && <p>已核对路径，{job.pathOnlyCount} 个文件大小未知。</p>}
          {job.inputState === 'PENDING' ? <p>临时资料包待清理{job.inputCleanupError && ` · ${job.inputCleanupError}`}</p>
            : job.inputState === 'RELEASED' && <p>临时资料包已清理</p>}
        </details>
      </>}
      {working && <Button variant="outline" disabled={busy} onClick={() => action('cancel')}>取消任务</Button>}
    </div>}
    {notices}
    {toolbar({ choose: target => { opener.current = target; picker.current?.click() }, selected: !!file, disabled: uploading || working })}
  </div>
}
