import { FolderOpen, Plus, RefreshCw, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { AdminPage, DataPanel } from '@/components/admin'
import './source-library.css'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useVisiblePolling } from '../../use-visible-polling'
import { parserProfiles } from '../filename-parser/api'
import type { ParserWorkspace } from '../filename-parser/types'
import { AcquireHeaderActions, useAcquireWorkspace } from '../lx-downloads/workspace-context'
import { media } from './api'
import { embeddedMetadata, type EmbeddedSummary } from './embedded-metadata'
import { ingestActive, LocalMetadataDialog, LocalSourceCard, taskActive, WebDavSourceCard, type SourceStatus } from './source-cards'
import { SourceEditor, type Confirm, type ConfirmCopy, type SourceEditorOptions } from './source-editor'
import type { MediaSource, ScanResult } from './types'

const perPage = 100
const label = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback

function withDownloadDefault(sources: MediaSource[], id: string | null) {
  return sources.map(source => !!source.useForLxDownloads === (source.id === id) ? source : { ...source, useForLxDownloads: source.id === id })
}

function sourceBusy(status?: SourceStatus) {
  const summary = status?.summary
  const extracting = summary?.enabled && !summary.paused &&
    ((summary.counts.PENDING ?? 0) + (summary.counts.QUEUED ?? 0) + (summary.counts.RUNNING ?? 0)) > 0
  return !!(summary?.importProcessing || summary?.files?.pending || extracting || ingestActive(status?.ingest) || taskActive(status?.task))
}

type Confirmation = ConfirmCopy & { resolve: (allowed: boolean) => void }

export function MediaLibraryView() {
  const { refreshStatus } = useAcquireWorkspace()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const linkedSource = params.get('source')
  const linkedImport = params.get('import')
  const [sources, setSources] = useState<MediaSource[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editor, setEditor] = useState<SourceEditorOptions>()
  const [metadata, setMetadata] = useState<{ source: MediaSource; opener?: HTMLButtonElement }>()
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const [statuses, setStatuses] = useState<Record<string, SourceStatus>>({})
  const [profiles, setProfiles] = useState<ParserWorkspace>()
  const [profilesLoading, setProfilesLoading] = useState(true)
  const [profilesError, setProfilesError] = useState('')
  const [scanResult, setScanResult] = useState<Record<string, ScanResult>>({})
  const [scanning, setScanning] = useState('')
  const [defaultChange, setDefaultChange] = useState<{ id: string; error?: string }>()
  const [cancelling, setCancelling] = useState<string[]>([])
  const active = useRef(true)
  const scanLock = useRef(false)
  const defaultLock = useRef(false)
  const lastBinding = useRef<{ id: string | null }>(undefined)
  const removing = useRef(new Set<string>())
  const latest = useRef(0)
  const page = useRef(0)
  const shown = useRef('')
  const sourceRef = useRef<MediaSource[]>([])
  const profilesRead = useRef<AbortController>(null)
  const pendingConfirmation = useRef<Confirmation>(undefined)
  const tasks = useRef<Record<string, SourceStatus>>({})
  const versions = useRef(new Map<string, number>())
  const pendingTasks = useRef(new Map<string, { result: Promise<void>; latest: boolean }>())
  const write = (id: string, state: SourceStatus) => {
    tasks.current = { ...tasks.current, [id]: state }
    setStatuses(tasks.current)
  }
  function clearSourceStatus(id: string) {
    versions.current.set(id, (versions.current.get(id) ?? 0) + 1)
    const { [id]: _status, ...remainingStatuses } = tasks.current
    tasks.current = remainingStatuses
    setStatuses(remainingStatuses)
    setScanResult(current => {
      if (!(id in current)) return current
      const { [id]: _result, ...remaining } = current
      return remaining
    })
  }

  function refreshProfiles() {
    profilesRead.current?.abort()
    const request = new AbortController()
    profilesRead.current = request
    setProfilesLoading(true)
    setProfilesError('')
    void parserProfiles.load(request.signal).then(result => {
      if (!request.signal.aborted) setProfiles(result)
    }, cause => {
      if (!request.signal.aborted) setProfilesError(label(cause, '加载解析方案失败'))
    }).finally(() => { if (!request.signal.aborted) setProfilesLoading(false) })
  }

  function open(options: SourceEditorOptions) {
    if (editor) return
    setEditor(options)
    refreshProfiles()
  }

  const confirm: Confirm = copy => {
    if (pendingConfirmation.current) return Promise.resolve(false)
    return new Promise(resolve => {
      const value = { ...copy, resolve }
      pendingConfirmation.current = value
      setConfirmation(value)
    })
  }
  function settle(allowed: boolean) {
    const pending = pendingConfirmation.current
    pendingConfirmation.current = undefined
    setConfirmation(undefined)
    pending?.resolve(allowed)
  }

  function reveal(item: MediaSource, openLocal = true) {
    if (item.type === 'LOCAL' && openLocal) { setMetadata({ source: item }); return }
    if (item.type !== 'WEBDAV') return
    requestAnimationFrame(() => {
      const row = document.getElementById('webdav-source-' + item.id)
      row?.focus({ preventScroll: true })
      row?.scrollIntoView({ block: 'nearest' })
    })
  }
  function songs(item: MediaSource) {
    void navigate('/library/songs?' + new URLSearchParams({ sourceId: item.id }))
  }

  function readTask(source: MediaSource, latestTask: boolean, signal?: AbortSignal): Promise<void> {
    if (!active.current || document.hidden || signal?.aborted) return Promise.resolve()
    const id = source.id
    const pending = pendingTasks.current.get(id)
    if (pending) {
      pending.latest ||= latestTask
      return pending.result
    }
    const previous = tasks.current[id]
    const version = (versions.current.get(id) ?? 0) + 1
    versions.current.set(id, version)
    const result = (async () => {
      const scan = source.type === 'LOCAL' ? undefined : latestTask || !previous?.task ? media.latestTask(id) : media.task(id, previous.task.id)
      const [task, ingest, summary] = await Promise.allSettled([scan, media.latestIngest(id), embeddedMetadata.summary(id)])
      if (!active.current || signal?.aborted || version !== versions.current.get(id)) return
      const failed = [task, ingest, summary].find(value => value.status === 'rejected')
      write(id, {
        ...tasks.current[id],
        task: task.status === 'fulfilled' ? task.value : previous?.task,
        ingest: ingest.status === 'fulfilled' ? ingest.value : previous?.ingest,
        summary: summary.status === 'fulfilled' ? summary.value : previous?.summary,
        error: failed ? label(failed.reason, '读取扫描状态失败') : undefined,
      })
    })().finally(async () => {
      const after = pendingTasks.current.get(id)
      pendingTasks.current.delete(id)
      const current = sourceRef.current.find(item => item.id === id)
      if (after?.latest && current) await readTask(current, true)
    })
    pendingTasks.current.set(id, { result, latest: false })
    return result
  }

  async function load(append = false, revealLinked = true, saved?: MediaSource) {
    const turn = ++latest.current
    const bindingAtStart = lastBinding.current
    setLoading(true)
    setError('')
    try {
      const nextPage = append ? page.current + 1 : 0
      const result = await media.list(nextPage, perPage)
      if (!active.current || latest.current !== turn) return
      const records = new Map((append ? sourceRef.current : []).map(item => [item.id, item]))
      for (const item of result.items) records.set(item.id, item)
      const values = [...records.values()]
      if (saved && !records.has(saved.id)) values.unshift(saved)
      let selected = linkedSource ? values.find(item => item.id === linkedSource) : undefined
      if (!append && linkedSource && !selected) {
        try {
          selected = await media.get(linkedSource)
          values.unshift(selected)
        }
        catch (cause) { if (active.current && latest.current === turn) setError(label(cause, '读取来源失败')) }
      }
      if (!active.current || latest.current !== turn) return
      const binding = lastBinding.current
      // A list requested before a successful write can still carry the old binding.
      const latestValues = binding && binding !== bindingAtStart ? withDownloadDefault(values, binding.id) : values
      sourceRef.current = latestValues
      setSources(latestValues)
      page.current = nextPage
      setMore((nextPage + 1) * perPage < result.totalElements)
      setLoaded(true)
      if (revealLinked && selected && selected.id !== shown.current) {
        shown.current = selected.id
        reveal(selected)
      }
      void Promise.all(values.map(item => readTask(item, true)))
    } catch (cause) {
      if (active.current && latest.current === turn) setError(label(cause, '读取歌曲来源失败'))
    } finally {
      if (active.current && latest.current === turn) setLoading(false)
    }
  }

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      latest.current++
      pendingConfirmation.current?.resolve(false)
      pendingConfirmation.current = undefined
    }
  }, [])
  useEffect(() => {
    let mounted = true
    shown.current = ''
    queueMicrotask(() => { if (mounted) void load() })
    return () => { mounted = false; latest.current++ }
  }, [linkedSource])
  useEffect(() => {
    if (!linkedSource || !linkedImport) return
    const item = sourceRef.current.find(value => value.id === linkedSource)
    if (item) reveal(item)
  }, [linkedSource, linkedImport])
  useEffect(() => {
    const add = params.get('add')
    if (add !== 'LOCAL' && add !== 'WEBDAV') return
    open({ type: add, forDownloads: params.get('download') === '1' })
    const remaining = new URLSearchParams(params)
    remaining.delete('add')
    remaining.delete('download')
    setParams(remaining, { replace: true })
  }, [params, setParams])
  useEffect(() => {
    refreshProfiles()
    return () => profilesRead.current?.abort()
  }, [])

  const busySources = sources.some(item => sourceBusy(statuses[item.id]))
  useVisiblePolling(async (signal, reason) => {
    if (reason === 'initial') return
    await Promise.all(sourceRef.current.filter(item => reason === 'resume' || sourceBusy(tasks.current[item.id]) || tasks.current[item.id]?.error)
      .map(item => readTask(item, reason === 'resume', signal)))
  }, busySources ? 2000 : 10000, sources.length ? 'media-sources' : undefined)

  function rememberLocalScan(result: ScanResult) {
    if (!active.current) return
    setScanResult(values => ({ ...values, [result.sourceId]: result }))
    const status = tasks.current[result.sourceId]
    if (status?.scanError) write(result.sourceId, { ...status, scanError: undefined })
  }

  async function scan(item: MediaSource, showReceipt?: (message: string) => boolean) {
    if (scanLock.current) return
    scanLock.current = true
    try {
      if (!await confirm({ title: item.type === 'WEBDAV' ? '扫描 WebDAV 歌曲' : '扫描本地歌曲', accept: '开始扫描',
        text: '扫描会按已保存的解析方案更新歌曲索引。WebDAV 缺失文件需两次完整扫描确认后下架，已提取的内嵌元数据会复用。原始文件会保留。' })) return
      const status = tasks.current[item.id]
      if (ingestActive(status?.ingest) || taskActive(status?.task)) return
      setScanning(item.id)
      setError('')
      if (item.type === 'WEBDAV') {
        const task = await media.createTask(item.id)
        if (!active.current) return
        versions.current.set(item.id, (versions.current.get(item.id) ?? 0) + 1)
        write(item.id, { ...tasks.current[item.id], task, error: '', scanError: undefined })
        const receipt = '后台扫描已创建，可以离开页面，稍后查看结果'
        if (!showReceipt?.(receipt)) setNotice(receipt)
      } else {
        const result = await media.scan(item.id)
        if (!active.current) return
        rememberLocalScan(result)
        setNotice(`扫描完成：${result.totalSongs} 首，${result.needsReviewSongs} 首文件名识别不完整`)
        await load(false, false)
      }
    } catch (cause) {
      if (active.current) write(item.id, { ...tasks.current[item.id], scanError: label(cause, '扫描失败') })
    } finally {
      scanLock.current = false
      if (active.current) setScanning('')
    }
  }

  async function setDefaultDirectory(item: MediaSource) {
    if (defaultLock.current || item.type !== 'LOCAL' || item.useForLxDownloads) return
    defaultLock.current = true
    setDefaultChange({ id: item.id })
    try {
      const { id, name, type, location, parserProfileId, scanEnabled, scanCron } = await media.get(item.id)
      await media.save({ name, type, location, parserProfileId, scanEnabled, scanCron: scanCron ?? undefined, useForLxDownloads: true }, id)
      if (!active.current) return
      lastBinding.current = { id }
      sourceRef.current = withDownloadDefault(sourceRef.current, id)
      setSources(sourceRef.current)
      setDefaultChange(undefined)
      void refreshStatus(true)
    } catch (cause) {
      if (active.current) setDefaultChange({ id: item.id, error: label(cause, '设置默认下载失败') })
    } finally {
      defaultLock.current = false
    }
  }

  async function cancelScan(item: MediaSource) {
    const task = tasks.current[item.id]?.task
    if (!task || cancelling.includes(item.id)) return
    setCancelling(values => [...values, item.id])
    try {
      const result = await media.cancelTask(item.id, task.id)
      if (!active.current) return
      versions.current.set(item.id, (versions.current.get(item.id) ?? 0) + 1)
      write(item.id, { ...tasks.current[item.id], task: result })
    } catch (cause) { if (active.current) setError(label(cause, '取消失败')) }
    finally { if (active.current) setCancelling(values => values.filter(id => id !== item.id)) }
  }

  async function remove(item: MediaSource) {
    if (removing.current.has(item.id)) return
    if (!await confirm({ title: '移除歌曲来源', text: `移除“${item.name}”的歌曲来源配置？原始文件会保留。`, accept: '移除' })) return
    if (!active.current || removing.current.has(item.id)) return
    removing.current.add(item.id)
    try {
      await media.remove(item.id)
      if (!active.current) return
      sourceRef.current = sourceRef.current.filter(source => source.id !== item.id)
      setSources(sourceRef.current)
      clearSourceStatus(item.id)
      const removedLinked = linkedSource === item.id
      if (removedLinked) {
        const remaining = new URLSearchParams(params)
        remaining.delete('source')
        remaining.delete('import')
        setParams(remaining, { replace: true })
      }
      if (metadata?.source.id === item.id) setMetadata(undefined)
      setNotice('已移除歌曲来源配置')
      if (item.useForLxDownloads) {
        lastBinding.current = { id: null }
        void refreshStatus(true)
      }
      if (!removedLinked) await load(false, false)
    } catch (cause) { if (active.current) setError(label(cause, '移除失败')) }
    finally { removing.current.delete(item.id) }
  }

  function saved(item: MediaSource, text: string, importing: boolean) {
    const previous = sourceRef.current.find(source => source.id === item.id)
    if (previous && previous.location !== item.location) clearSourceStatus(item.id)
    if (item.initialTaskId) {
      versions.current.set(item.id, (versions.current.get(item.id) ?? 0) + 1)
      write(item.id, { ...tasks.current[item.id], ingest: { id: item.initialTaskId, state: 'QUEUED' } })
    }
    const next = sourceRef.current.some(source => source.id === item.id)
      ? sourceRef.current.map(source => source.id === item.id ? item : source) : [item, ...sourceRef.current]
    if (item.useForLxDownloads || previous?.useForLxDownloads) lastBinding.current = { id: item.useForLxDownloads ? item.id : null }
    sourceRef.current = item.useForLxDownloads ? withDownloadDefault(next, item.id) : next
    setSources(sourceRef.current)
    setEditor(undefined)
    setNotice(text)
    if (importing) reveal(item)
    void load(false, !importing, item)
    refreshProfiles()
    if (item.useForLxDownloads || previous?.useForLxDownloads) void refreshStatus(true)
  }
  function configured(source: MediaSource, summary: EmbeddedSummary, showReceipt: (message: string) => boolean) {
    if (!active.current) return
    versions.current.set(source.id, (versions.current.get(source.id) ?? 0) + 1)
    write(source.id, { ...tasks.current[source.id], summary })
    if (!showReceipt('已保存')) setNotice(`已保存“${source.name}”的提取设置`)
  }

  const defaultPending = !!defaultChange && !defaultChange.error
  return <AdminPage>
    <AcquireHeaderActions>
      <div className="sv-acquire-actions" aria-label="目录操作" role="group">
        <Button type="button" variant="outline" size="icon" aria-label="刷新目录" title="刷新目录" disabled={loading} onClick={() => { void load(); refreshProfiles() }}><RefreshCw aria-hidden="true" /></Button>
        <Button type="button" variant="outline" onClick={event => open({ type: 'WEBDAV', forImport: true, opener: event.currentTarget })}><Upload aria-hidden="true" />导入资料</Button>
        <Button type="button" onClick={event => open({ type: 'LOCAL', opener: event.currentTarget })}><Plus aria-hidden="true" />添加目录</Button>
      </div>
    </AcquireHeaderActions>
    {notice && <Alert role="status"><AlertTitle>{notice}</AlertTitle><AlertDescription>
      <Button size="sm" variant="ghost" onClick={() => setNotice('')}>关闭提示</Button>
    </AlertDescription></Alert>}
    {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle><AlertDescription>
      <Button size="sm" variant="outline" onClick={() => { void load() }}>重试</Button>
    </AlertDescription></Alert>}
    <section className="sv-source-library grid min-w-0 gap-3" aria-label="歌曲来源" aria-busy={loading}>
      {loading && !sources.length && <DataPanel loading loadingLabel="正在读取来源…" />}
      {loaded && !loading && !sources.length && !error && <DataPanel empty={<>
        <FolderOpen className="size-7 text-primary" aria-hidden="true" /><p>暂无媒体目录</p>
      </>} />}
      <div className="sv-source-grid">{sources.map(source => {
        const View = source.type === 'LOCAL' ? LocalSourceCard : WebDavSourceCard
        return <View key={source.id} source={source} status={statuses[source.id]} result={scanResult[source.id]} scanDisabled={!!scanning} scanning={scanning === source.id}
          downloadDefault={defaultPending ? defaultChange.id === source.id : !!source.useForLxDownloads}
          defaultPending={defaultPending} defaultError={defaultChange?.id === source.id ? defaultChange.error : undefined}
          onSetDefault={() => { void setDefaultDirectory(source) }}
          cancelling={cancelling.includes(source.id)} profileName={profiles?.profiles.find(item => item.id === source.parserProfileId)?.name ??
            (profilesError ? '方案加载失败' : '方案不可用')} profilesLoading={profilesLoading} jobId={linkedSource === source.id ? linkedImport ?? undefined : undefined}
          confirm={confirm} onSongs={() => songs(source)} onMetadata={opener => setMetadata({ source, opener })}
          onRecognition={opener => open({ type: source.type, item: source, recognition: true, opener })}
          onEdit={opener => open({ type: source.type, item: source, opener })}
          onScan={showReceipt => { void scan(source, showReceipt) }} onCancel={() => { void cancelScan(source) }} onRemove={() => { void remove(source) }}
          onUpdated={() => { void readTask(source, true) }} onConfigured={(summary, showReceipt) => configured(source, summary, showReceipt)} />
      })}</div>
      {more && <Button variant="outline" className="justify-self-start" disabled={loading} onClick={() => { void load(true) }}>更多目录</Button>}
    </section>
    {metadata && <LocalMetadataDialog source={metadata.source} opener={metadata.opener} key={metadata.source.id}
      ingest={statuses[metadata.source.id]?.ingest} onClose={() => setMetadata(undefined)}
      onSongs={() => { songs(metadata.source); setMetadata(undefined) }} onUpdated={result => {
        rememberLocalScan(result)
        void readTask(metadata.source, true)
      }} />}
    {editor && <SourceEditor options={editor} confirm={confirm} sources={sources} profiles={profiles} profileLoading={profilesLoading}
      profileError={profilesError} onReloadProfiles={refreshProfiles} onClose={() => setEditor(undefined)} onSaved={saved} />}
    {confirmation && <Dialog open onOpenChange={open => { if (!open) settle(false) }}>
      <DialogContent onPointerDownOutside={event => event.preventDefault()}
        header={<DialogHeader><DialogTitle>{confirmation.title}</DialogTitle><DialogDescription>{confirmation.text}</DialogDescription></DialogHeader>}
        footer={<><Button variant="outline" onClick={() => settle(false)}>{confirmation.cancel ?? '取消'}</Button><Button variant={confirmation.accept === '移除' || confirmation.accept === '全部下架' ? 'destructive' : 'default'} onClick={() => settle(true)}>{confirmation.accept}</Button></>}>
      </DialogContent>
    </Dialog>}
  </AdminPage>
}
