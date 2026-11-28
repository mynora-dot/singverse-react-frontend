import { FolderOpen, Music2, RefreshCw, Settings2, X } from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useRef, useState, type ComponentPropsWithoutRef, type KeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { AdminPage, DataPanel, SearchToolbar } from '@/components/admin'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { duration, lx, message, platforms, qualities, type Batch, type Status, type Track } from './api'
import { downloadConfiguration, useDownloadCatalog } from './catalog'
import { displayTrack, downloadName, recordingVersion, searchResults, versionNames, type VersionFilter } from './presentation'
import { RecordsPanel } from './records-panel'
import { SourcesDialog } from './sources-dialog'
import { TargetDialog } from './target-dialog'
import { TrackPicker } from './track-picker'
import { DownloadError, PlatformBadge, RadioGroup, TrackArtwork, field, group, muted } from './ui'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'
import { SelectionIndicator } from '@/components/ui/selection-indicator'
import { motion } from 'motion/react'
import './acquire.css'

const tabs = [{ id: 'search', label: '搜索歌曲' }, { id: 'preview', label: '导入歌单 / 专辑' }, { id: 'records', label: '下载记录' }] as const
type Tab = typeof tabs[number]['id']
type DownloadSelection = { tracks: Track[]; configuration: Status; quality: string; collection?: string; opener: HTMLButtonElement }
const selectField = 'h-8 lg:h-9 min-w-0 rounded-md border border-border bg-card px-1.5 text-xs sm:px-2 sm:text-sm'
const unsupportedSelection = '当前音源不支持部分所选歌曲，请返回重新选择歌曲或更换音源。'

function restoreFocus(event: Event, opener: HTMLButtonElement | null) {
  if (!opener?.isConnected || opener.disabled || opener.closest('[hidden]')) return
  event.preventDefault()
  opener.focus({ preventScroll: true })
}

function supportsSelection(tracks: Track[], status: Status, quality = 'auto') {
  return tracks.every(track => {
    const formats = status.activeSource?.capabilities[track.platform]
    return !!formats?.length && (quality === 'auto' || formats.includes(quality))
  })
}

function ClearableInput({ className, clearLabel, value, onChange, ...inputProps }: Omit<ComponentPropsWithoutRef<typeof TextInput>, 'value' | 'onChange'> & {
  clearLabel: string; value: string; onChange: (value: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return <div className={`relative min-w-0 ${className ?? ''}`}>
    <TextInput {...inputProps} ref={input} className="h-8 w-full min-w-0 rounded-md border border-border bg-card px-2 pr-8 lg:h-9 text-base placeholder:text-xs sm:text-sm [&::-webkit-search-cancel-button]:hidden" value={value}
      onChange={event => onChange(event.target.value)} />
    {value && <Button type="button" variant="ghost" size="icon" aria-label={clearLabel} className="absolute top-0 right-0 size-8 lg:size-9" disabled={inputProps.disabled}
      onClick={() => { onChange(''); input.current?.focus() }}><X aria-hidden="true" /></Button>}
  </div>
}

function DownloadConfirmation({ selection, busy, error, close, onQuality, onDownload }: {
  selection: DownloadSelection; busy: boolean; error: string; close: () => void; onQuality: (quality: string) => void; onDownload: () => void
}) {
  const { tracks: chosen, configuration: status, quality, opener } = selection
  const supported = supportsSelection(chosen, status)
  const options = Object.keys(qualities).filter(value => value === 'auto' || supportsSelection(chosen, status, value))
  const dismissed = useRef(false)
  function dismiss() {
    dismissed.current = true
    close()
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) dismiss() }}>
    <DialogContent showCloseButton={!busy} onInteractOutside={event => event.preventDefault()} aria-describedby={undefined} onCloseAutoFocus={event => {
      if (dismissed.current) restoreFocus(event, opener)
    }} header={<DialogHeader><DialogTitle>确认下载</DialogTitle><p className={muted}>下载 {chosen.length} 首歌曲</p></DialogHeader>}
      footer={<>
        <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>返回</Button>
        <Button type="submit" form="confirm-track-download" disabled={busy}>{busy ? '正在提交…' : status.ready && supported ? '开始下载' : '重新核对配置'}</Button>
      </>}>
      <ul className="grid divide-y divide-border text-sm [&>li]:py-2" aria-label="本次下载歌曲与版本">
        {chosen.map(track => {
          const shown = displayTrack(track)
          return <li key={track.id} className="grid gap-0.5 wrap-anywhere"><strong>{shown.title}</strong><span>{shown.artists.join(' / ') || '歌手未知'}</span><p className={muted}>{shown.album || '专辑未知'} · {duration(track.durationMs)}</p><div className={group}><PlatformBadge platform={track.platform} /><small>{versionNames[recordingVersion(shown)]}</small></div></li>
        })}
      </ul>
      <p className={muted}>保存到：{status.target.path || '未设置'}</p><p className={muted}>使用音源：{status.activeSource?.name || '未启用'}{status.activeSource?.version && ' · ' + status.activeSource.version}</p>
      <DownloadError error={error} />
      <WorkbenchForm id="confirm-track-download" className="grid gap-3" onSubmit={event => { event.preventDefault(); onDownload() }}>
        <label className="grid gap-2 text-sm">下载音质<select className={field} aria-label="下载音质" disabled={busy || !supported} value={quality} onChange={event => onQuality(event.target.value)}>{options.map(value => <option key={value} value={value}>{qualities[value]}</option>)}</select></label>
      </WorkbenchForm>
    </DialogContent>
  </Dialog>
}

export function LxDownloadsView() {
  const location = useLocation()
  const navigate = useNavigate()
  const bookmark = location.search.slice(1)
  const entries = bookmark.split('&').filter(Boolean)
  const params = new URLSearchParams(location.search)
  const queryValues = params.getAll('q')
  // A bare ?q leaves the draft unchanged. An explicit ?q= clears it.
  const routeQuery = queryValues.length === 1
    ? new URLSearchParams('?' + entries.filter(entry => entry.includes('=')).join('&')).get('q')
    : null
  const tabValues = params.getAll('tab')
  const requestedTab = tabValues.length === 1 ? tabValues[0] : undefined
  const batchValues = params.getAll('batch')
  const batchId = batchValues.length === 1 ? batchValues[0] : ''
  const tab: Tab = requestedTab === 'records' || batchId || batchValues.length > 1 ? 'records' : requestedTab === 'preview' ? 'preview' : 'search'
  const [query, setQuery] = useState(routeQuery ?? '')
  const [link, setLink] = useState('')
  const [previewVersion, setPreviewVersion] = useState<VersionFilter>('all')
  const autoSearched = useRef('')
  const [status, setStatus] = useState<Status>()
  const [statusError, setStatusError] = useState('')
  const [statusLoading, setStatusLoading] = useState(true)
  const [targetOpen, setTargetOpen] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [confirmation, setConfirmation] = useState<DownloadSelection>()
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [recordsRevision, setRecordsRevision] = useState(0)
  const [batchReceipt, setBatchReceipt] = useState<Batch>()
  const statusRequest = useRef<AbortController>(null)
  const submission = useRef<AbortController>(null)
  const targetOpener = useRef<HTMLButtonElement>(null)
  const sourcesOpener = useRef<HTMLButtonElement>(null)
  const tabButtons = useRef(new Map<Tab, HTMLButtonElement>())
  const catalog = useDownloadCatalog(status)
  const visiblePreview = previewVersion === 'all' ? catalog.previewTracks : catalog.previewTracks.filter(track => recordingVersion(displayTrack(track)) === previewVersion)
  const searchBookmark = useEffectEvent((keyword: string) => { void catalog.search(keyword) })
  useEffect(() => {
    if (tab !== 'search' || !routeQuery?.trim() || catalog.searching) return
    const searchKey = location.key + ':' + routeQuery
    if (autoSearched.current === searchKey) return
    autoSearched.current = searchKey
    searchBookmark(routeQuery)
  }, [tab, routeQuery, location.key, catalog.searching])
  const visibleTracks = searchResults(catalog.searchTracks, catalog.searchedQuery, catalog.resultFilter, catalog.version, catalog.sort)
  const failedPlatforms = catalog.searchResult?.errors ?? []
  const morePreviewTracks = catalog.preview?.hasMore && catalog.supported.includes(catalog.preview.platform)

  const refreshStatus = useCallback(async (force = false) => {
    if (statusRequest.current && !force) return
    statusRequest.current?.abort()
    const controller = new AbortController()
    statusRequest.current = controller
    setStatusLoading(true)
    try {
      const status = await lx.status(controller.signal)
      if (!controller.signal.aborted) { setStatus(status); setStatusError('') }
    } catch (error) {
      if (!controller.signal.aborted) setStatusError(message(error))
    } finally {
      if (statusRequest.current === controller) statusRequest.current = null
      if (!controller.signal.aborted) setStatusLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshStatus()
    return () => { statusRequest.current?.abort(); statusRequest.current = null; submission.current?.abort() }
  }, [refreshStatus])
  useEffect(() => { if (routeQuery !== null) setQuery(routeQuery) }, [routeQuery])

  function updateRoute(next: Record<string, string | undefined>, replace = true) {
    const remaining = entries.filter(entry => {
      const key = new URLSearchParams('&' + entry).keys().next().value
      return key === undefined || !Object.hasOwn(next, key)
    })
    const updated = new URLSearchParams()
    for (const [key, value] of Object.entries(next)) {
      if (value !== undefined) updated.set(key, value)
    }
    const search = [...remaining, updated.toString()].filter(Boolean).join('&')
    if (search !== bookmark) void navigate({ pathname: location.pathname, search, hash: location.hash }, { replace })
  }
  function chooseTab(next: Tab) {
    if (next === tab) return
    updateRoute(next === 'records' ? { tab: next } : { tab: next, batch: undefined })
  }
  function switchTabs(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const current = tabs.findIndex(value => value.id === tab)
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (current + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length
    const next = tabs[index]?.id
    if (next) {
      chooseTab(next)
      tabButtons.current.get(next)?.focus()
    }
  }
  function choose(tracks: Track[], opener: HTMLButtonElement) {
    if (!status?.ready || !tracks.length) return
    setSubmitError(supportsSelection(tracks, status) ? '' : unsupportedSelection)
    setConfirmation({ tracks, configuration: status, quality: 'auto', collection: tab === 'preview' ? catalog.preview?.name : undefined, opener })
  }
  async function download() {
    if (submission.current || !confirmation) return
    const controller = new AbortController()
    submission.current = controller
    setSubmitting(true)
    setSubmitError('')
    try {
      const { tracks, collection, configuration, quality } = confirmation
      // The batch endpoint uses the server's current configuration, so check the values shown in the dialog first.
      const current = await lx.status(controller.signal)
      if (controller.signal.aborted) return
      const supported = supportsSelection(tracks, current)
      const qualityAvailable = supportsSelection(tracks, current, quality)
      if (!current.ready || !qualityAvailable || downloadConfiguration(current) !== downloadConfiguration(configuration)) {
        setConfirmation({ ...confirmation, configuration: current, quality: qualityAvailable ? quality : 'auto' })
        if (!current.ready) setSubmitError(current.target.reason || '下载配置尚未就绪，请重新核对')
        else if (!supported) setSubmitError(unsupportedSelection)
        else if (!qualityAvailable) setSubmitError('原选音质已不可用，请重新选择音质并确认。')
        else setSubmitError('保存位置或音源已变化，请核对后重新确认')
        void refreshStatus(true)
        return
      }
      const created = await lx.create(tracks.map(track => track.id), quality, downloadName(tracks, collection), controller.signal)
      if (controller.signal.aborted) return
      setConfirmation(undefined)
      catalog.markDownloading(tracks)
      setNotice(`已提交 ${tracks.length} 首歌曲${created.merged ? `，其中 ${created.merged} 首已在下载队列中` : ''}。正在显示实时进度。`)
      showCreatedBatch(created.batch)
    } catch (error) {
      if (!controller.signal.aborted) setSubmitError(message(error))
    } finally {
      if (submission.current === controller) submission.current = null
      if (!controller.signal.aborted) setSubmitting(false)
    }
  }
  function recordsChanged() {
    void refreshStatus()
    void catalog.refreshTrackStates()
  }
  function showCreatedBatch(batch: Batch) {
    setBatchReceipt(batch)
    updateRoute({ tab: 'records', batch: batch.id })
    setRecordsRevision(value => value + 1)
    void refreshStatus(true)
  }

  const targetLabel = status?.target.id ? '更改保存位置' : '设置下载目录'
  const sourcesLabel = '管理音源脚本 (.js)'
  const downloadTabs = <motion.div layoutScroll role="tablist" aria-label="下载工作区" className="sv-segmented sv-lx-mode" onKeyDown={switchTabs}>
    {tabs.map(option => <button key={option.id} ref={node => { if (node) tabButtons.current.set(option.id, node); else tabButtons.current.delete(option.id) }}
      type="button" role="tab" id={'tab-' + option.id} aria-controls={'lx-' + option.id}
      aria-selected={tab === option.id} tabIndex={tab === option.id ? 0 : -1} onClick={() => chooseTab(option.id)}>
      {tab === option.id && <SelectionIndicator id="lx-mode" />}
      {option.label}{option.id === 'records' && !!status?.activeBatches && <span className="sv-tab-count">{status.activeBatches}</span>}
    </button>)}
  </motion.div>
  return <AdminPage>
    <div className="sv-lx-config sv-inline-tools">
      <div role="region" aria-label="下载配置" aria-busy={statusLoading} className="sv-lx-config-items">
        <Button ref={targetOpener} type="button" variant="outline" size="sm" className="sv-lx-config-chip" aria-label={targetLabel}
          title={status?.target.path || targetLabel} onClick={() => setTargetOpen(true)}>
          <FolderOpen aria-hidden="true" /><span className="text-muted-foreground">保存至</span>
          <strong className="truncate">{status?.target.name || '未设置'}</strong>
        </Button>
        <Button ref={sourcesOpener} type="button" variant="outline" size="sm" className="sv-lx-config-chip" aria-label={sourcesLabel}
          title={status?.activeSource?.name || sourcesLabel} onClick={() => setSourcesOpen(true)}>
          <Settings2 aria-hidden="true" /><span className="text-muted-foreground">音源</span>
          <strong className="truncate">{status?.activeSource ? `${status.activeSource.name} · ${catalog.supported.length} 平台` : '未启用'}</strong>
        </Button>
        <Button type="button" variant="ghost" size="icon" className="text-muted-foreground" aria-label="刷新下载配置" title="刷新下载配置"
          disabled={statusLoading} onClick={() => void refreshStatus(true)}><RefreshCw aria-hidden="true" /></Button>
      </div>
      {downloadTabs}
      {status?.target.id && !status.target.ready && <p role="alert" className="basis-full text-xs text-destructive wrap-anywhere">{status.target.reason}</p>}
    </div>
    <DownloadError error={statusError} retry={() => void refreshStatus(true)} />
    {notice && <Alert role="status"><AlertTitle>{notice}</AlertTitle><AlertDescription><Button type="button" variant="ghost" size="sm" onClick={() => setNotice('')}>关闭提示</Button></AlertDescription></Alert>}
    <div className="grid min-w-0 gap-1.5">
        <div role="tabpanel" aria-labelledby="tab-search" id="lx-search" hidden={tab !== 'search'}>
          <section className="grid min-w-0 gap-1" aria-label="搜索歌曲" aria-busy={catalog.searching}>
            <div className="sv-lx-search-bar sv-inline-tools">
              <SearchToolbar inline label="歌名或歌手" clearLabel="清除搜索关键词" placeholder="歌名或歌手" maxLength={100} value={query} onChange={setQuery}
                disabled={catalog.searching} submitDisabled={!query.trim()} onSubmit={event => { event.preventDefault(); void catalog.search(query) }} />
              <RadioGroup label="搜索平台" value={catalog.platform} disabled={catalog.searching}
                options={[{ value: 'all', label: '全部' }, ...['tx', 'wy', 'kg', 'kw', 'mg', 'qs'].map(code => ({
                  value: code, label: <PlatformBadge platform={code} short />,
                }))]} onChange={code => {
                  if (code === catalog.platform) return
                  catalog.setPlatform(code)
                  void catalog.search(query, 'new', code)
                }} />
            </div>
            {!catalog.searching && !catalog.searchResult && <div className="sv-lx-search-guide">
              <span className="sv-lx-guide-icon"><Music2 aria-hidden="true" /></span>
              <h2>搜索并下载歌曲</h2>
              <p className={muted}>输入歌名或歌手，按回车搜索。可以切换平台查看不同版本。</p>
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
                <span>试试搜索</span>
                {['周杰伦 晴天', '陈奕迅 十年'].map(example => <Button key={example} type="button" variant="secondary" size="sm"
                  className="rounded-full text-xs" onClick={() => { setQuery(example); void catalog.search(example) }}>{example}</Button>)}
              </div>
            </div>}
            {!!catalog.searchTracks.length && (
              <>
                <h2 className="sr-only">“{catalog.searchedQuery}”的搜索结果</h2>
                {status && !catalog.ready && <p className={muted}>设置保存位置并启用音源后可下载歌曲。</p>}
                <TrackPicker capabilities={status?.activeSource?.capabilities} tracks={visibleTracks} selectionTracks={catalog.searchTracks} selected={catalog.searchSelected} disabled={!catalog.ready} onSelect={catalog.setSearchSelected} onDownload={choose}
                  filters={<div aria-label="筛选已读取的搜索结果" className="flex min-w-0 items-center gap-1.5">
                    <ClearableInput type="search" className="flex-1" aria-label="筛选结果中的歌名歌手或专辑" clearLabel="清除结果关键词"
                      placeholder="筛选结果" value={catalog.resultFilter} onChange={catalog.setResultFilter} />
                    <select className={selectField + ' max-w-22 sm:max-w-none'} aria-label="歌曲版本" value={catalog.version} onChange={event => catalog.setVersion(event.target.value as VersionFilter)}>{Object.entries(versionNames).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select>
                    <select className={selectField} aria-label="搜索结果排序" value={catalog.sort} onChange={event => catalog.setSort(event.target.value)}><option value="relevance">相关度优先</option><option value="platform">平台原始顺序</option></select>
                  </div>}
                  footer={<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span role="status">显示 {visibleTracks.length} / 已读取 {catalog.searchTracks.length} 首</span>
                    {catalog.searchResult?.hasMore && <Button type="button" variant="outline" size="sm" disabled={catalog.searching} onClick={() => void catalog.search(query, 'more')}>继续读取搜索结果</Button>}
                  </div>} />
                {!visibleTracks.length && <div className={group}><p className={muted}>没有匹配歌曲</p><Button type="button" variant="outline" onClick={() => { catalog.setResultFilter(''); catalog.setVersion('all') }}>清除结果筛选</Button></div>}
              </>
            )}
            {catalog.searching && <p role="status" className={muted}>已搜索 {catalog.progress.completed} / {catalog.progress.total} 个平台</p>}
            {failedPlatforms.length > 0 && <div className="grid justify-items-start gap-2">
              <ul aria-live="polite" className="grid gap-0.5 text-sm text-warning">
                {failedPlatforms.map(failure => <li key={failure.platform}>{platforms[failure.platform] || failure.platform}：{failure.message}</li>)}
              </ul>
              <Button type="button" variant="outline" size="sm" disabled={catalog.searching} onClick={() => void catalog.search(query, 'retry')}>重试失败的平台</Button>
            </div>}
            {catalog.searchResult?.warnings.map(warning => <p key={warning} className={muted}>{warning}</p>)}
            {catalog.searching && !catalog.searchTracks.length && <DataPanel loading loadingLabel="正在搜索歌曲" />}
            {!catalog.searchTracks.length && catalog.searchResult && !catalog.searching && !failedPlatforms.length && <DataPanel empty="没有匹配歌曲" />}
          </section>
        </div>
        <div role="tabpanel" aria-labelledby="tab-preview" id="lx-preview" hidden={tab !== 'preview'}>
          <section className="grid min-w-0 gap-1" aria-label="导入歌单或专辑" aria-busy={catalog.previewing}>
            <div className={catalog.preview ? 'grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,0.75fr)] items-center gap-2 sm:gap-3' : undefined}>
              <SearchToolbar compact inputType="text" label="歌单或专辑分享链接" clearLabel="清除分享链接" placeholder="粘贴歌单或专辑的公开分享链接"
                maxLength={4096} value={link} onChange={setLink} submitLabel="读取链接" disabled={!catalog.ready || catalog.previewing}
                submitDisabled={!link.trim()} onSubmit={event => { event.preventDefault(); setPreviewVersion('all'); void catalog.readLink(link) }} />
              {catalog.preview && <div className="flex min-w-0 items-center gap-2">
                <div className="shrink-0 max-sm:[&>span]:size-8"><TrackArtwork url={catalog.preview.coverUrl} /></div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold wrap-anywhere sm:text-base">{catalog.preview.name}</h2>
                  <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                    <PlatformBadge platform={catalog.preview.platform} compact /><span className="hidden sm:inline">{catalog.preview.kind === 'album' ? '专辑' : '歌单'}</span>
                    <span role="status">已读取 {catalog.previewTracks.length} / {catalog.preview.total} 首{morePreviewTracks && <span className="hidden md:inline">，可继续读取</span>}</span>
                  </div>
                </div>
              </div>}
            </div>
            {!catalog.preview && <div className={group}><span className={muted}>支持平台</span>{Object.keys(platforms).map(code => <PlatformBadge platform={code} key={code} />)}</div>}
            <DownloadError error={catalog.previewError} />
            {catalog.previewTracks.length ? <TrackPicker capabilities={status?.activeSource?.capabilities} tracks={visiblePreview} selectionTracks={catalog.previewTracks}
              filters={<select className={selectField} aria-label="导入曲目版本" value={previewVersion} onChange={event => setPreviewVersion(event.target.value as VersionFilter)}>
                {Object.entries(versionNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>} selected={catalog.previewSelected} disabled={!catalog.ready} onSelect={catalog.setPreviewSelected} onDownload={choose}
              footer={morePreviewTracks && <div className="flex justify-end"><Button type="button" variant="outline" size="sm" disabled={!catalog.ready || catalog.previewing} onClick={() => void catalog.readLink(link, true)}>继续读取歌曲</Button></div>} />
              : catalog.preview && !catalog.previewing && <p className={muted}>此目录没有可读取的歌曲，请检查公开权限或换一个链接。</p>}
            {catalog.preview?.warning && <Alert><AlertTitle>{catalog.preview.warning}</AlertTitle></Alert>}
            {!catalog.previewTracks.length && morePreviewTracks && <Button type="button" variant="outline" className="justify-self-start" disabled={!catalog.ready || catalog.previewing} onClick={() => void catalog.readLink(link, true)}>继续读取歌曲</Button>}
          </section>
        </div>
        <div role="tabpanel" aria-labelledby="tab-records" id="lx-records" hidden={tab !== 'records'}>
          <RecordsPanel visible={tab === 'records'} status={status} batchId={batchId} revision={recordsRevision} receipt={batchReceipt} onCreated={showCreatedBatch} onChanged={recordsChanged} onChoose={batch => updateRoute({ tab: 'records', batch })} onSearch={title => {
            setQuery(title)
            updateRoute({ q: title, tab: 'search', batch: undefined }, false)
          }} />
        </div>
    </div>
    <SourcesDialog open={sourcesOpen} close={() => setSourcesOpen(false)} restoreFocus={event => restoreFocus(event, sourcesOpener.current)} onChanged={() => void refreshStatus(true)} />
    {targetOpen && <TargetDialog target={status?.target} close={() => setTargetOpen(false)} restoreFocus={event => restoreFocus(event, targetOpener.current)}
      onSaved={() => { setTargetOpen(false); setNotice('下载保存位置已更新'); void refreshStatus(true) }} />}
    {confirmation && <DownloadConfirmation selection={confirmation} busy={submitting} error={submitError} close={() => setConfirmation(undefined)}
      onQuality={quality => setConfirmation(current => current && { ...current, quality })} onDownload={() => void download()} />}
  </AdminPage>
}
