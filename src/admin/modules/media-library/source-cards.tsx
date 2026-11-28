import { ArrowRight, ChevronRight, Clock, Download, FolderOpen, Settings, TriangleAlert } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ActionsMenu } from '@/components/actions-menu'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { StatusDot } from '@/components/admin'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useVisiblePolling } from '../../use-visible-polling'
import { media } from './api'
import { embeddedMetadata, embeddedState, type EmbeddedSummary } from './embedded-metadata'
import { ShareImportPanel } from './share-import-panel'
import type { Confirm } from './source-editor'
import { useSourceShare } from './source-share'
import type { MediaSource, ScanResult, ScanTask } from './types'
import { displayWebDavLocation } from './webdav-location'
import { TextArea, WorkbenchForm } from '@/components/workbench/fields'

export interface SourceStatus {
  summary?: EmbeddedSummary
  ingest?: Awaited<ReturnType<typeof media.latestIngest>>
  task?: ScanTask
  error?: string
}
export const ingestActive = (value?: SourceStatus['ingest']) => ['QUEUED', 'RUNNING'].includes(value?.state ?? '')
export const taskActive = (value?: ScanTask) => ['QUEUED', 'RUNNING'].includes(value?.status ?? '')

interface SourceActions {
  onSongs: () => void
  onMetadata: (opener: HTMLButtonElement) => void
  onScan: (showReceipt?: (message: string) => boolean) => void
  onCancel: () => void
  onEdit: (opener?: HTMLButtonElement) => void
  onRemove: () => void
  onRecognition: (opener?: HTMLButtonElement) => void
  onUpdated: () => void
  onConfigured: (value: EmbeddedSummary, showReceipt: (message: string) => boolean) => void
}

interface SourceDetails extends SourceActions {
  source: MediaSource
  status?: SourceStatus
  profileName?: string
  profilesLoading: boolean
  scanDisabled: boolean
  cancelling: boolean
  result?: ScanResult
  jobId?: string
  confirm: Confirm
}

function Metrics({ metrics, label }: { metrics: { label: string; value: ReactNode }[]; label: string }) {
  return <dl className="flex min-w-0 flex-wrap gap-x-5 gap-y-1 text-xs sm:text-sm" aria-label={label}>
    {metrics.map(item => <div className="flex min-w-0 items-baseline gap-1.5" key={item.label}>
      <dt className="text-muted-foreground">{item.label}</dt><dd className="font-medium tabular-nums wrap-anywhere">{typeof item.value === 'number' ? item.value.toLocaleString('zh-CN') : item.value}</dd>
    </div>)}
  </dl>
}

const menuItem = 'w-full justify-start'
const warnings = 'text-sm text-destructive'
const supportDate = { timeZone: 'Asia/Shanghai' }
const formatStatusReadError = (message?: string) => message ? '状态读取失败：' + message + '，正在重试' : ''
const webDavScanErrors = (source: MediaSource, status?: SourceStatus) =>
  [...new Set([status?.ingest?.error, status?.task?.error, source.lastScanError].filter(Boolean))].join(' · ')

function SourceHeading({ source, status, tone, actions }: { source: MediaSource; status: string; tone: 'neutral' | 'success' | 'warning'; actions: ReactNode }) {
  const local = source.type === 'LOCAL'
  const path = local ? source.location : displayWebDavLocation(source.location)
  return <header className="sv-source-header">
    <span className="sv-source-icon"><FolderOpen aria-hidden="true" /></span>
    <div className="flex min-w-0 items-center gap-1.5">
      <h2 id={'media-source-' + source.id} className="min-w-0 truncate font-semibold" title={source.name}>{source.name}</h2>
      <Badge variant="secondary">{local ? '本地 NAS' : 'WebDAV'}</Badge>
      {source.useForLxDownloads && <Badge variant="secondary" title="下载目录" className="px-1.5"><Download aria-hidden="true" /><span className="sr-only">下载目录</span></Badge>}
    </div>
    <div className="sv-source-header-actions"><StatusDot role="status" tone={tone}>{status}</StatusDot>{actions}</div>
    <code className="sv-source-path" role="group" aria-label="媒体目录" title={path}>{path}</code>
  </header>
}

function SourceMetrics({ quality }: { quality?: EmbeddedSummary['quality'] }) {
  const metrics = [
    { label: '已入库歌曲', value: quality?.songs ?? quality?.total },
    { label: '歌曲版本', value: quality?.variants ?? quality?.total },
    { label: '媒体文件', value: quality?.files ?? quality?.total },
    { label: '歌名与歌手齐全', value: quality?.identityComplete },
  ]
  return <dl className="sv-source-metrics" aria-label="歌曲与资料统计">
    {metrics.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value?.toLocaleString('zh-CN') ?? '—'}</dd></div>)}
  </dl>
}

function SourceSchedule({ source, profileName, profilesLoading, onRecognition }: Pick<SourceDetails, 'source' | 'profileName' | 'profilesLoading' | 'onRecognition'>) {
  const next = source.nextScanAt ? new Date(source.nextScanAt).toLocaleString('zh-CN', supportDate) : ''
  return <div className="sv-source-schedule">
    <p title={next ? '下次扫描 ' + next : undefined}><Clock aria-hidden="true" /><span>{source.scanEnabled ? '定时扫描已开启' : '定时扫描未开启'}</span>
      {next && <span className="sr-only"> · 下次 {next}</span>}</p>
    <Button type="button" size="sm" variant="ghost" disabled={profilesLoading} onClick={event => onRecognition(event.currentTarget)}
      title={profileName} className="min-w-0 justify-start gap-1 px-0 text-xs text-primary">
      <span className="truncate">识别方案 · {profilesLoading ? '读取中…' : profileName}</span><ArrowRight aria-hidden="true" />
    </Button>
  </div>
}

export function LocalSourceCard({ source, status, profileName, profilesLoading, scanDisabled, result, onScan, onSongs, onMetadata, onEdit, onRemove, onRecognition }: SourceDetails) {
  const menu = useRef<HTMLButtonElement>(null)
  const { summary, ingest, error } = status ?? {}
  const active = ingestActive(ingest)
  const quality = summary?.quality
  const count = (summary?.counts.RUNNING ?? 0) + (summary?.counts.QUEUED ?? 0)
  const scanErrors = [...new Set([ingest?.error, source.lastScanError].filter(Boolean))]
  const issues = (quality ? [
    [quality.informationMissing, '首歌曲信息不足'], [quality.pendingVerification, '个路径待核验'], [quality.mediaIssues, '项媒体待处理'],
  ] : []).filter(([value]) => value)
  const locationStatus = error || scanErrors.length ? '待检查' : summary?.importProcessing || active ? '任务进行中' : '已配置'

  return <article aria-labelledby={'media-source-' + source.id} className="sv-source-card">
    <SourceHeading source={source} status={locationStatus} tone={error || scanErrors.length ? 'warning' : active || summary?.importProcessing ? 'neutral' : 'success'}
      actions={<ActionsMenu label={source.name + '的更多操作'} triggerRef={menu} floating triggerClassName="sv-source-more">
        <Button variant="ghost" className={menuItem} onClick={() => onEdit(menu.current ?? undefined)}>编辑 / 定时扫描</Button>
        <Button variant="ghost" className={menuItem + ' text-destructive hover:bg-destructive/10 hover:text-destructive'} onClick={onRemove}>移除</Button>
      </ActionsMenu>} />
    <SourceMetrics quality={quality} />
    <div className="sv-source-activity">
      {active ? <div role="status" className="flex min-w-0 items-center gap-2">
        <span className="shrink-0">{ingest?.state === 'QUEUED' ? '已排队' : '正在后台扫描入库'}</span><Progress className="max-w-36 grow" aria-label="本地入库进度" />
      </div> : result ? <p aria-live="polite">扫描完成 · {result.totalSongs} 首 · {result.needsReviewSongs} 首待复核</p>
        : summary?.importProcessing ? <p role="status">正在处理曲库资料</p>
          : source.lastScanAt ? <p>最近扫描 <time dateTime={source.lastScanAt}>{new Date(source.lastScanAt).toLocaleString('zh-CN', supportDate)}</time></p> : <p>等待首次扫描</p>}
      {!!count && <p role="status">正在完善 {count.toLocaleString('zh-CN')} 项资料</p>}
      {issues.length > 0 && <div className="flex min-w-0 items-center gap-1.5">
        <p className="truncate" title={issues.map(([value, text]) => value + ' ' + text).join(' · ')}>{issues.map(([value, text]) => value + ' ' + text).join(' · ')}</p>
        <Button size="sm" variant="ghost" className="px-1.5 text-xs text-primary" onClick={event => onMetadata(event.currentTarget)}>去完善<ArrowRight aria-hidden="true" /></Button>
      </div>}
    </div>
    {scanErrors.map(message => <p key={message} role="alert" className={warnings}>{message}</p>)}
    {error && <p role="alert" className={warnings}>状态读取失败：{error}，正在重试</p>}
    <footer className="sv-source-footer">
      <SourceSchedule source={source} profileName={profileName} profilesLoading={profilesLoading} onRecognition={onRecognition} />
      <div className="sv-source-actions">
        <Button size="sm" variant="ghost" onClick={onSongs}>查看歌曲</Button>
        <Button size="sm" variant="outline" onClick={event => onMetadata(event.currentTarget)}>资料与导出</Button>
        <Button size="sm" disabled={scanDisabled || active} onClick={() => onScan()}>立即扫描</Button>
      </div>
    </footer>
  </article>
}

function exportButton(state: ReturnType<typeof useSourceShare>, total?: number, webdav = false) {
  return <Button variant={webdav ? 'ghost' : 'default'} disabled={total === 0 || state.active || state.busy} onClick={() => { void state.start() }}>
    <Download aria-hidden="true" />{state.job?.state === 'FAILED' ? (webdav ? '重试导出资料包' : '重试') : webdav ? '导出资料包' : '导出分享包'}
  </Button>
}

function ExportError({ share }: { share: ReturnType<typeof useSourceShare> }) {
  if (!share.error) return null
  return <Alert variant="destructive"><AlertTitle>{share.error}</AlertTitle>
    {share.readError && <AlertDescription>
      <Button size="sm" variant="outline" onClick={() => { void share.retryRead() }}>重试读取导出任务</Button>
    </AlertDescription>}
  </Alert>
}

export function LocalMetadataDialog({ source, opener, ingest, onClose, onSongs, onUpdated }: {
  opener?: HTMLButtonElement
  source: MediaSource; ingest?: SourceStatus['ingest']; onClose: () => void; onSongs: () => void; onUpdated: (result: ScanResult) => void
}) {
  const share = useSourceShare(source.id)
  const [summary, setSummary] = useState<EmbeddedSummary>()
  const [readError, setReadError] = useState('')
  const [scanError, setScanError] = useState('')
  const [lastScan, setLastScan] = useState<ScanResult>()
  const [awaitingSummary, setAwaitingSummary] = useState(false)
  const [scanning, setScanning] = useState(false)
  const pending = useRef(false)
  const readVersion = useRef(0)
  const activeIngest = ingestActive(ingest)
  const summaryTotal = summary?.quality?.songs ?? summary?.quality?.total ?? Object.values(summary?.counts ?? {}).reduce((a, b) => a + b, 0)
  const total = awaitingSummary && lastScan ? lastScan.totalSongs : summaryTotal

  async function read(signal?: AbortSignal) {
    const version = ++readVersion.current
    try {
      const value = await embeddedMetadata.summary(source.id)
      if (!signal?.aborted && version === readVersion.current) {
        setSummary(value)
        setReadError('')
        setAwaitingSummary(false)
      }
    } catch (cause) {
      if (!signal?.aborted && version === readVersion.current) setReadError(cause instanceof Error ? cause.message : '读取状态失败')
    }
  }
  useVisiblePolling(read, summary?.files?.pending ? 2000 : 10000, source.id)
  async function scan() {
    if (pending.current || activeIngest) return
    pending.current = true
    setScanning(true)
    setScanError('')
    try {
      const result = await media.scan(source.id)
      setLastScan(result)
      setAwaitingSummary(true)
      onUpdated(result)
      await read()
    } catch (cause) { setScanError(cause instanceof Error ? cause.message : '扫描失败') }
    finally { pending.current = false; setScanning(false) }
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="sm:max-w-xl" aria-describedby={undefined}
      header={<DialogHeader><DialogTitle>{source.name} · 资料管理</DialogTitle></DialogHeader>}
      footer={<Button variant="outline" onClick={onClose}>关闭</Button>} onPointerDownOutside={event => event.preventDefault()}
      onCloseAutoFocus={event => {
        if (!opener?.isConnected) return
        event.preventDefault()
        opener.focus({ preventScroll: true })
      }}>
      {readError && <Alert variant="destructive"><AlertTitle>{readError}</AlertTitle><AlertDescription>
        <Button size="sm" variant="outline" onClick={() => { void read() }}>重试读取状态</Button>
      </AlertDescription></Alert>}
      {scanError && <Alert variant="destructive"><AlertTitle>{scanError}</AlertTitle></Alert>}
      <ExportError share={share} />
      <section className="grid gap-2 border-b border-border pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold">{summary || lastScan ? '共 ' + total.toLocaleString() + ' 首歌曲' : '正在加载…'}</h3>
          {total ? <Button variant="outline" onClick={onSongs}>查看歌曲</Button>
            : <Button disabled={!summary || scanning || activeIngest} onClick={() => { void scan() }}>{scanning ? '正在扫描…' : '扫描歌曲'}</Button>}
        </div>
        {activeIngest && <p role="status" className="text-sm text-muted-foreground">{ingest?.state === 'QUEUED' ? '已保存，等待后台扫描入库' : '正在后台扫描入库'}</p>}
        {lastScan && <p role="status" className="text-sm">扫描完成：{lastScan.totalSongs} 首，{lastScan.needsReviewSongs} 首文件名识别不完整</p>}
        {summary?.quality && <ul className="flex flex-wrap gap-3 text-sm text-muted-foreground" aria-label="待处理事项">
          {!!summary.quality.informationMissing && <li>{summary.quality.informationMissing} 首信息不足</li>}
          {!!summary.quality.pendingVerification && <li>{summary.quality.pendingVerification} 个路径待核验</li>}
          {!!summary.quality.mediaIssues && <li>{summary.quality.mediaIssues} 项媒体待处理</li>}
        </ul>}
      </section>
      <section className="grid gap-3 border-b border-border pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold">导出曲库资料</h3>
          {!share.job || share.job.state === 'FAILED' ? exportButton(share, total)
            : share.active ? <Button disabled>正在准备</Button> : share.download && <Button asChild><a href={share.download} download="singverse-share-set.zip">下载分享包</a></Button>}
        </div>
        {share.active && <Progress className="w-full" max={100} value={share.job?.state === 'WAITING' ? undefined : share.progress} aria-label="导出进度" />}
        {share.job?.state === 'FAILED' && <p role="status" className={warnings}>分享包准备失败，请重试。</p>}
        {share.job?.state === 'SUCCEEDED' && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          {share.download && <span>分享包已准备好</span>}<Button size="sm" variant="ghost" disabled={share.busy} onClick={() => { void share.start() }}>重新导出</Button>
        </div>}
      </section>
      <details><summary>高级选项</summary>
        <Button variant="outline" className="my-2" disabled={scanning || activeIngest} onClick={() => { void scan() }}>重新扫描歌曲</Button>
        {summary?.files && <p className="text-sm text-muted-foreground">衍生文件：{summary.files.pending ? '等待处理 ' + summary.files.pending + ' 首' : '已完成'}
          {!!summary.files.failed && `，${summary.files.failed} 首待重新生成`}{!!summary.files.attachments && '，封面待补齐'}。</p>}
      </details>
    </DialogContent>
  </Dialog>
}

const scanOutcomes: Partial<Record<ScanTask['status'], string>> = {
  SUCCEEDED: '扫描完成', CANCELLED: '扫描已取消', FAILED: '扫描失败', INTERRUPTED: '扫描已中断',
}

function statusLabel(status?: SourceStatus) {
  if (taskActive(status?.task)) return status?.task?.cancelRequested ? '正在取消扫描'
    : status?.task?.phase === 'COMMITTING' ? '正在提交索引' : status?.task?.status === 'QUEUED' ? '扫描排队中' : '正在扫描目录'
  if (ingestActive(status?.ingest)) return status?.ingest?.state === 'QUEUED' ? '等待后台入库' : '正在后台入库'
  return status?.task ? scanOutcomes[status.task.status] ?? '' : ''
}

function WebDavMaintenance({ details, importing, onClose, onCloseAutoFocus }: {
  details: SourceDetails
  importing: boolean
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const { source, status, profileName, profilesLoading, scanDisabled, cancelling, confirm } = details
  const { summary, task } = status ?? {}
  const active = taskActive(task)
  const text = statusLabel(status)
  const scanError = webDavScanErrors(source, status) || formatStatusReadError(status?.error)
  const nodeIssue = summary?.enabled && !summary.paused && !summary.remoteReady && summary.nodeStatus !== 'NOT_CHECKED' ? summary.nodeMessage : undefined
  const disclosure = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [origins, setOrigins] = useState<string>()
  const dialog = useRef<HTMLDivElement>(null)
  const pending = useRef(false)
  const quality = summary?.quality
  const extractionDisabled = importing || !summary || busy || (quality?.songs ?? quality?.total) === 0
  const values = origins ?? summary?.privateOrigins?.join('\n') ?? ''
  const upcoming = source.nextScanAt
  const schedule = upcoming ? {
    label: '下次扫描',
    value: <time dateTime={upcoming}>{new Date(upcoming).toLocaleString('zh-CN', { ...supportDate, dateStyle: 'short', timeStyle: 'short' })}</time>,
  } : { label: '定时扫描', value: source.scanEnabled ? '开启' : '关闭' }
  const metrics = [
    schedule,
    ...(profileName && !profilesLoading ? [{ label: '解析方案', value: profileName }] : []),
    ...(quality ? [{ label: '版本', value: quality.variants ?? quality.total }, { label: '媒体文件', value: quality.files ?? quality.total },
      { label: '歌名和歌手齐全', value: `${quality.identityComplete} 首` }] : []),
    ...(task ? [{ label: '已扫描目录', value: task.directories }, { label: '已扫描条目', value: task.entries },
      { label: '已扫描歌曲', value: `${task.totalSongs} 首` }, { label: '文件名待复核', value: `${task.needsReviewSongs} 首` }] : []),
    ...(task?.status === 'SUCCEEDED' ? [{ label: '新增', value: task.addedSongs ?? 0 }, { label: '复用', value: task.reusedSongs ?? 0 },
      { label: '待确认删除', value: task.missingSongs ?? 0 }, { label: '下架', value: task.removedSongs ?? 0 }] : []),
    ...(summary?.files?.pending ? [{ label: '衍生文件生成中', value: summary.files.pending }] : []),
    ...(summary?.files?.failed ? [{ label: '衍生文件待重试', value: summary.files.failed }] : []),
    ...(summary?.files?.attachments ? [{ label: '封面待补齐', value: summary.files.attachments }] : []),
    ...(summary?.budget && (summary.budget.files_started || summary.budget.bytes_read) ? [
      { label: '今日提取', value: `${summary.budget.files_started} 首` },
      { label: '今日读取', value: `${(summary.budget.bytes_read / 1048576).toFixed(1)} MiB` },
    ] : []),
  ]

  async function perform(action: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try { await action() }
    catch (cause) { setError(cause instanceof Error ? cause.message : '操作失败，请重试') }
    finally { pending.current = false; setBusy(false) }
  }

  function save(toggle: boolean) {
    if (!summary || (toggle && extractionDisabled)) return
    void perform(async () => {
      const input = toggle ? { enabled: true, paused: summary.enabled && !summary.paused }
        : { enabled: summary.enabled, paused: summary.paused, privateOrigins: values.split('\n').map(item => item.trim()).filter(Boolean) }
      details.onConfigured(await embeddedMetadata.configure(source.id, input), showReceipt)
      if (!toggle) setOrigins(undefined)
    })
  }

  async function confirmEmpty() {
    if (pending.current || importing || !summary?.canConfirmEmpty) return
    if (await confirm({ title: '确认空库同步', text: '确认下架此来源的全部歌曲？原始媒体不受影响，索引缓存保留 30 天。', accept: '全部下架' })) {
      await perform(async () => { await embeddedMetadata.confirmEmpty(source.id); details.onUpdated() })
    }
  }

  function showReceipt(message: string) {
    if (!dialog.current?.isConnected) return false
    setNotice(message)
    return true
  }

  function startScan() {
    setNotice('')
    details.onScan(showReceipt)
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent ref={dialog} className="sm:max-w-[560px]"
      aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus} onPointerDownOutside={event => event.preventDefault()}
      header={<DialogHeader><DialogTitle className="wrap-anywhere">{source.name} · 维护与设置</DialogTitle></DialogHeader>}
      footer={<Button variant="outline" onClick={onClose}>完成</Button>}>
        <div className="flex flex-wrap gap-2" role="group" aria-label="曲库操作">
          <Button disabled={scanDisabled || importing || active || ingestActive(status?.ingest) || busy} onClick={startScan}>重新扫描歌曲</Button>
          <Button variant="outline" disabled={extractionDisabled} onClick={() => save(true)}>{summary?.paused ? '继续自动提取' : summary?.enabled ? '暂停自动提取' : '开始自动提取'}</Button>
          {active && task?.phase === 'SCANNING' && <Button variant="outline" disabled={task.cancelRequested || cancelling} onClick={details.onCancel}>取消扫描</Button>}
        </div>
        {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
        {scanError && <Alert variant="destructive"><AlertTitle>{scanError}</AlertTitle></Alert>}
        {summary?.blockedReason && <Alert><TriangleAlert aria-hidden="true" /><AlertTitle>{embeddedState(summary.blockedReason)}</AlertTitle></Alert>}
        {nodeIssue && <Alert><TriangleAlert aria-hidden="true" /><AlertTitle>{nodeIssue}</AlertTitle></Alert>}
        <p role="status" className={notice ? 'text-sm text-muted-foreground' : 'sr-only'}>{notice}</p>
        <details className="group rounded-lg border border-border px-3">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-md [&::-webkit-details-marker]:hidden"
            aria-labelledby={disclosure} aria-describedby={disclosure + '-status'}>
            <span id={disclosure} className="font-medium">运行详情</span>
            <span id={disclosure + '-status'} role="status" className="ml-auto text-right text-sm text-muted-foreground">{text}
              {active && task?.totalSongs ? ` · ${task.totalSongs} 首` : ''}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground group-open:rotate-90" aria-hidden="true" />
          </summary>
          <div className="pb-3"><Metrics metrics={metrics} label="曲库运行数据" /></div>
        </details>
        <Button type="button" variant="outline" className="min-h-12 w-full justify-between rounded-lg border-border bg-card px-3 font-medium" disabled={profilesLoading} onClick={event => details.onRecognition(event.currentTarget)}>
          文件名识别 <ArrowRight aria-hidden="true" />
        </Button>
        <details className="group rounded-lg border border-border px-3">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 rounded-md font-medium [&::-webkit-details-marker]:hidden">
            私有下载代理
            <ChevronRight className="size-4 shrink-0 text-muted-foreground group-open:rotate-90" aria-hidden="true" />
          </summary>
          <WorkbenchForm className="grid gap-2 pb-3" onSubmit={event => { event.preventDefault(); save(false) }}>
            <label className="grid gap-2 text-sm">代理地址（每行一个）
              <TextArea className="rounded-md border border-border bg-background p-2" rows={2} value={values}
                disabled={busy || !summary} onChange={event => setOrigins(event.currentTarget.value)} />
            </label>
            <Button type="submit" variant="outline" disabled={busy || !summary} className="justify-self-start">保存代理设置</Button>
          </WorkbenchForm>
        </details>
        <div className="flex flex-wrap gap-2 border-t border-border pt-3" role="group" aria-label="来源操作">
          <Button variant="outline" aria-label="编辑来源" onClick={event => details.onEdit(event.currentTarget)}>编辑</Button>
          {summary?.canConfirmEmpty && <Button variant="destructive-outline" disabled={busy || importing} onClick={() => { void confirmEmpty() }}>确认空库同步</Button>}
          <Button variant="destructive-outline" aria-label="移除来源" onClick={details.onRemove}>移除</Button>
        </div>
    </DialogContent>
  </Dialog>
}

export function WebDavSourceCard(details: SourceDetails) {
  const { source, status, jobId, onSongs, onUpdated } = details
  const { summary, task, ingest, error } = status ?? {}
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined')
  const [maintenance, setMaintenance] = useState(false)
  const [importing, setImporting] = useState(false)
  const row = useRef<HTMLElement>(null)
  const menu = useRef<HTMLButtonElement>(null)
  const maintenanceOpener = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    const element = row.current
    if (!element || seen) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setSeen(true)
        observer.disconnect()
      }
    }, { rootMargin: '160px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [seen])
  useEffect(() => { setMaintenance(false) }, [jobId])
  const share = useSourceShare(source.id, seen || !!jobId)
  const count = summary?.quality?.songs
  const scanError = webDavScanErrors(source, status)
  const label = statusLabel(status)
  const extraction = summary?.enabled && !summary.paused && ((summary.counts.RUNNING ?? 0) || (summary.counts.QUEUED ?? 0))
  const activity = error ? formatStatusReadError(error)
    : taskActive(task) || ingestActive(ingest) ? label
      : scanError || (task?.status === 'FAILED' || task?.status === 'INTERRUPTED' ? label
        : summary?.importProcessing ? '正在处理曲库资料' : extraction ? '正在完善歌曲信息' : summary?.files?.pending ? '正在生成曲库文件' : '')

  function openMaintenance(opener = menu.current) {
    maintenanceOpener.current = opener
    setMaintenance(true)
  }

  function restoreMaintenanceFocus(event: Event) {
    event.preventDefault()
    const opener = maintenanceOpener.current
    maintenanceOpener.current = null
    if (opener) (opener.isConnected ? opener : menu.current)?.focus({ preventScroll: true })
  }

  return <>
    <article ref={row} id={'webdav-source-' + source.id} tabIndex={-1} aria-labelledby={'media-source-' + source.id}
      className="sv-source-card"
      inert={maintenance} onFocus={() => setSeen(true)}>
        <ShareImportPanel key={source.location + ':' + (jobId ?? '')} source={source} summary={summary} activity={activity}
          loadJobs={seen || !!jobId} jobId={jobId} onUpdated={onUpdated} onActive={setImporting} onSongs={onSongs} onMaintenance={openMaintenance}
          heading={<>
            <SourceHeading source={source} status={error || scanError ? '待检查' : activity || importing ? '任务进行中' : '已配置'}
              tone={error || scanError ? 'warning' : activity || importing ? 'neutral' : 'success'}
              actions={<ActionsMenu label={source.name + '的更多操作'} triggerRef={menu} floating triggerClassName="sv-source-more">
                <Button variant="ghost" className={menuItem} onClick={() => details.onEdit(menu.current ?? undefined)}>编辑 / 定时扫描</Button>
                {exportButton(share, count, true)}
                <Button variant="ghost" className={menuItem} aria-haspopup="dialog" onClick={() => openMaintenance()}><Settings aria-hidden="true" />WebDAV 维护与预算</Button>
                <Button variant="ghost" className={menuItem + ' text-destructive hover:bg-destructive/10 hover:text-destructive'} onClick={details.onRemove}>移除</Button>
              </ActionsMenu>} />
            <SourceMetrics quality={summary?.quality} />
          </>}
          notices={<>
            {share.active ? <div className="sv-source-activity flex items-center gap-2" role="status">正在准备资料包
              <Progress className="max-w-36 grow" max={100} value={share.job?.state === 'WAITING' ? undefined : share.progress} aria-label="导出进度" /></div>
              : share.download && <Button asChild variant="outline" size="sm" className="self-start"><a href={share.download} download="singverse-share-set.zip"><Download aria-hidden="true" />下载资料包</a></Button>}
            {share.job?.state === 'FAILED' && <div role="status" className={`flex flex-wrap items-center gap-2 ${warnings}`}>
              <span>资料包导出失败</span>
              <Button size="sm" variant="ghost" disabled={share.busy} onClick={() => { void share.start() }}>重试导出</Button>
            </div>}
            <ExportError share={share} />
          </>}
          toolbar={({ choose, selected, disabled }) => <footer className="sv-source-footer">
            <SourceSchedule source={source} profileName={details.profileName} profilesLoading={details.profilesLoading} onRecognition={details.onRecognition} />
            <div className="sv-source-actions">
              <Button size="sm" variant="ghost" onClick={onSongs}>查看歌曲</Button>
              <Button size="sm" variant="outline" disabled={disabled} onClick={event => choose(event.currentTarget)}>
                {selected ? '更换资料包' : '导入资料包'}
              </Button>
              <Button size="sm" disabled={details.scanDisabled || importing || taskActive(task) || ingestActive(ingest) || !!summary?.importProcessing} onClick={() => details.onScan()}>立即同步</Button>
            </div>
          </footer>} />
    </article>
    {maintenance && <WebDavMaintenance key={source.location} details={details} importing={importing || !!summary?.importProcessing}
      onClose={() => setMaintenance(false)} onCloseAutoFocus={restoreMaintenanceFocus} />}
  </>
}
