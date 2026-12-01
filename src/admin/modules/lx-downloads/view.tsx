import { ListMusic, LoaderCircle, Music2, X } from 'lucide-react'
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentPropsWithoutRef, type KeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { AdminPage, DataPanel, SearchToolbar } from '@/components/admin'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { duration, lx, message, platforms, qualities, type Batch, type Status, type Track } from './api'
import { downloadConfiguration, useDownloadCatalog } from './catalog'
import { CatalogSearchBox, useCatalogSearchHistory } from './catalog-search-box'
import { useDownloadQueue } from './download-queue'
import { displayTrack, downloadName, recordingVersion, searchResults, sourceDetails, versionNames, type VersionFilter } from './presentation'
import { QueueActions, RecordsPanel } from './records-panel'
import { TrackPicker } from './track-picker'
import { DownloadError, PlatformBadge, TrackArtwork, field, group, muted, restoreButtonFocus } from './ui'
import { useAcquireWorkspace } from './workspace-context'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'
import { SelectionIndicator } from '@/components/ui/selection-indicator'
import { motion } from 'motion/react'

const tabs = [{ id: 'search', label: '搜歌' }, { id: 'preview', label: '歌单导入' }, { id: 'records', label: '下载队列' }] as const
type Tab = typeof tabs[number]['id']
type DownloadSelection = { tracks: Track[]; configuration: Status; quality: string; collection?: string; opener: HTMLButtonElement }
const selectField = 'h-8 lg:h-9 min-w-0 rounded-md border border-border bg-card px-1.5 text-xs sm:px-2 sm:text-sm'
const unsupportedSelection = '当前音源不支持部分所选歌曲，请返回重新选择歌曲或更换音源。'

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
  const source = status.activeSource && sourceDetails(status.activeSource.name)
  const dismissed = useRef(false)
  function dismiss() {
    dismissed.current = true
    close()
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) dismiss() }}>
    <DialogContent showCloseButton={!busy} onInteractOutside={event => event.preventDefault()} aria-describedby={undefined} onCloseAutoFocus={event => {
      if (dismissed.current) restoreButtonFocus(event, opener)
    }} header={<DialogHeader><DialogTitle>确认下载</DialogTitle><p className={muted}>下载 {chosen.length} 首歌曲</p></DialogHeader>}
      footer={<>
        <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>返回</Button>
        <Button type="submit" form="confirm-track-download" disabled={busy}>{busy ? '提交中…' : status.ready && supported ? '开始下载' : '核对配置'}</Button>
      </>}>
      <ul className="grid divide-y divide-border text-sm [&>li]:py-2" aria-label="本次下载歌曲与版本">
        {chosen.map(track => {
          const shown = displayTrack(track)
          return <li key={track.id} className="grid gap-0.5 wrap-anywhere"><strong>{shown.title}</strong><span>{shown.artists.join(' / ') || '歌手未知'}</span><p className={muted}>{shown.album || '专辑未知'} · {duration(track.durationMs)}</p><div className={group}><PlatformBadge platform={track.platform} /><small>{versionNames[recordingVersion(shown)]}</small></div></li>
        })}
      </ul>
      <p className={muted}>{status.target.path || '目录未设'}</p><p className={muted}>{source ? [source.name, source.edition].filter(Boolean).join(' · ') : '音源未启用'}</p>
      <DownloadError error={error} />
      <WorkbenchForm id="confirm-track-download" className="grid gap-3" onSubmit={event => { event.preventDefault(); onDownload() }}>
        <label className="grid gap-2 text-sm">下载音质<select className={field} aria-label="下载音质" disabled={busy || !supported} value={quality} onChange={event => onQuality(event.target.value)}>{options.map(value => <option key={value} value={value}>{qualities[value]}</option>)}</select></label>
      </WorkbenchForm>
    </DialogContent>
  </Dialog>
}

export function LxDownloadsView() {
  const { account, status, refreshStatus, setPopup } = useAcquireWorkspace()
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
  const consumedBookmark = useRef<string | null>(null)
  const [notice, setNotice] = useState('')
  const [confirmation, setConfirmation] = useState<DownloadSelection>()
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [recordsRevision, setRecordsRevision] = useState(0)
  const [batchReceipt, setBatchReceipt] = useState<Batch>()
  const submission = useRef<AbortController>(null)
  const tabButtons = useRef(new Map<Tab, HTMLButtonElement>())
  const focusQueue = useRef(false)
  const catalog = useDownloadCatalog(status)
  const [recent, remember] = useCatalogSearchHistory(account)
  const queue = useDownloadQueue({ visible: tab === 'records', status, batchId, revision: recordsRevision, receipt: batchReceipt, onCreated: showCreatedBatch, onChanged: recordsChanged })
  const visiblePreview = previewVersion === 'all' ? catalog.previewTracks : catalog.previewTracks.filter(track => recordingVersion(displayTrack(track)) === previewVersion)
  const searchBookmark = useEffectEvent((keyword: string) => {
    setQuery(keyword)
    if (keyword.trim()) void catalog.search(keyword)
    else catalog.resetSearch()
  })
  useEffect(() => {
    if (routeQuery === null) { consumedBookmark.current = null; return }
    if (tab !== 'search' || consumedBookmark.current === routeQuery) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      consumedBookmark.current = routeQuery
      searchBookmark(routeQuery)
    })
    return () => { cancelled = true }
  }, [tab, routeQuery])
  const visibleTracks = useMemo(() => searchResults(catalog.searchTracks, catalog.searchedQuery, catalog.resultFilter, catalog.version, catalog.sort),
    [catalog.searchTracks, catalog.searchedQuery, catalog.resultFilter, catalog.version, catalog.sort])
  const failedPlatforms = catalog.searchResult?.errors ?? []
  const searchProgress = `搜索中 ${catalog.progress.completed} / ${catalog.progress.total}`
  const morePreviewTracks = catalog.preview?.hasMore && catalog.supported.includes(catalog.preview.platform)

  useEffect(() => () => submission.current?.abort(), [])
  useEffect(() => {
    if (tab !== 'records' || !focusQueue.current) return
    focusQueue.current = false
    tabButtons.current.get('records')?.focus({ preventScroll: true })
  }, [recordsRevision, tab])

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
      setNotice(`已提交 ${tracks.length} 首${created.merged ? ` · 合并 ${created.merged} 首` : ''}`)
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
    focusQueue.current = true
    updateRoute({ tab: 'records', batch: undefined })
    setRecordsRevision(value => value + 1)
    void refreshStatus(true)
  }
  function submitSearch(keyword: string, platform = catalog.platform) {
    setPopup(null)
    setQuery(keyword)
    remember(keyword)
    void catalog.search(keyword, 'new', platform)
  }
  const downloadTabs = <motion.div layoutScroll role="tablist" aria-label="下载工作区" className="sv-segmented sv-lx-mode" onKeyDown={switchTabs}>
    {tabs.map(option => <button key={option.id} ref={node => { if (node) tabButtons.current.set(option.id, node); else tabButtons.current.delete(option.id) }}
      type="button" role="tab" id={'tab-' + option.id} aria-controls={'lx-' + option.id}
      aria-selected={tab === option.id} tabIndex={tab === option.id ? 0 : -1} onClick={() => chooseTab(option.id)}>
      {tab === option.id && <SelectionIndicator id="lx-mode" />}
      {option.label}{option.id === 'records' && status && <span className="sv-tab-count">{status.activeBatches > 99 ? '99+' : status.activeBatches}</span>}
    </button>)}
  </motion.div>
  return <AdminPage className="sv-lx-page">
    <div className="sv-lx-toolbar">
      <div hidden={tab !== 'search'} className="sv-lx-toolbar-input">
        <CatalogSearchBox query={query} platform={catalog.platform} visible={tab === 'search'} recent={recent} onChange={setQuery}
          onPlatform={catalog.setPlatform} onSearch={submitSearch} onClear={catalog.resetSearch} />
      </div>
      <div hidden={tab !== 'preview'} className="sv-lx-toolbar-input">
        <SearchToolbar compact inputType="text" label="歌单或专辑分享链接" clearLabel="清除分享链接" placeholder="粘贴 QQ / 网易云歌单或专辑链接"
          maxLength={4096} value={link} onChange={setLink} submitLabel="解析" disabled={!catalog.ready || catalog.previewing}
          submitDisabled={!link.trim()} onSubmit={event => { event.preventDefault(); setPreviewVersion('all'); void catalog.readLink(link) }} />
      </div>
      {tab === 'records' && <QueueActions queue={queue} />}
      {downloadTabs}
    </div>
    {notice && tab === 'records' && <Alert role="status" className="sv-lx-notice"><AlertTitle>{notice}</AlertTitle>
      <Button type="button" variant="ghost" size="icon" aria-label="关闭提示" onClick={() => setNotice('')}><X aria-hidden="true" /></Button>
    </Alert>}
    <div className="sv-lx-work" hidden={tab === 'records'}>
      <section role="tabpanel" aria-labelledby="tab-search" id="lx-search" hidden={tab !== 'search'} className="sv-lx-panel" aria-busy={catalog.searching}>
        {!catalog.searching && !catalog.searchResult && <div className="sv-lx-empty">
          <span className="sv-lx-empty-icon"><Music2 aria-hidden="true" /></span>
          <h2>搜歌下载</h2>
          <div className="flex flex-wrap justify-center gap-2" aria-label="热门搜索">
            {['周杰伦 晴天', '陈奕迅 十年'].map(example => <Button key={example} type="button" variant="secondary" size="sm"
              className="sv-lx-example" onClick={() => submitSearch(example)}>{example}</Button>)}
          </div>
        </div>}
        {!!catalog.searchTracks.length && <>
          <h2 className="sr-only">“{catalog.searchedQuery}”的搜索结果</h2>
          {status && !catalog.ready && <p className="sv-lx-panel-copy text-warning">下载配置未就绪</p>}
          <TrackPicker capabilities={status?.activeSource?.capabilities} tracks={visibleTracks} selectionTracks={catalog.searchTracks} selected={catalog.searchSelected} disabled={!catalog.ready} onSelect={catalog.setSearchSelected} onDownload={choose}
            filters={<div aria-label="搜索结果筛选" className="flex min-w-0 items-center gap-1.5">
              <ClearableInput type="search" className="flex-1" aria-label="筛选结果中的歌名歌手或专辑" clearLabel="清除结果关键词"
                placeholder="筛选结果" value={catalog.resultFilter} onChange={catalog.setResultFilter} />
              <select className={selectField + ' max-w-22 sm:max-w-none'} aria-label="歌曲版本" value={catalog.version} onChange={event => catalog.setVersion(event.target.value as VersionFilter)}>{Object.entries(versionNames).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select>
              <select className={selectField} aria-label="搜索结果排序" value={catalog.sort} onChange={event => catalog.setSort(event.target.value)}><option value="relevance">按相关度</option><option value="platform">平台顺序</option></select>
            </div>}
            footer={<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span role="status">{visibleTracks.length} / {catalog.searchTracks.length} 首</span>
              {catalog.searchResult?.hasMore && <Button type="button" variant="outline" size="sm" disabled={catalog.searching} onClick={() => void catalog.search(query, 'more')}>加载更多</Button>}
            </div>} />
          {!visibleTracks.length && <div className="sv-lx-panel-copy flex flex-wrap items-center gap-2"><p className={muted}>暂无匹配</p><Button type="button" variant="outline" size="sm" onClick={() => { catalog.setResultFilter(''); catalog.setVersion('all') }}>清除筛选</Button></div>}
        </>}
        {catalog.searching && catalog.searchTracks.length > 0 && <p role="status" className="sv-lx-panel-copy flex items-center gap-2 text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />{searchProgress}</p>}
        {failedPlatforms.length > 0 && <div className="sv-lx-panel-copy grid justify-items-start gap-2">
          <ul aria-live="polite" className="grid gap-0.5 text-sm text-warning">
            {failedPlatforms.map(failure => <li key={failure.platform}>{platforms[failure.platform] || failure.platform}：{failure.message}</li>)}
          </ul>
          <Button type="button" variant="outline" size="sm" disabled={catalog.searching} onClick={() => void catalog.search(query, 'retry')}>重试平台</Button>
        </div>}
        {catalog.searchResult?.warnings.map(warning => <p key={warning} className="sv-lx-panel-copy text-muted-foreground">{warning}</p>)}
        {catalog.searching && !catalog.searchTracks.length && <DataPanel className="sv-lx-list" loading loadingLabel={searchProgress} />}
        {!catalog.searchTracks.length && catalog.searchResult && !catalog.searching && !failedPlatforms.length && <p role="status" className="sv-lx-empty">暂无匹配歌曲</p>}
      </section>
      <section role="tabpanel" aria-labelledby="tab-preview" id="lx-preview" hidden={tab !== 'preview'} className="sv-lx-panel" aria-busy={catalog.previewing}>
        {catalog.preview && <div className="sv-lx-preview-heading">
          <TrackArtwork url={catalog.preview.coverUrl} />
          <div className="min-w-0">
            <h2 className="font-semibold wrap-anywhere">{catalog.preview.name}</h2>
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <PlatformBadge platform={catalog.preview.platform} short /><span>{catalog.preview.kind === 'album' ? '专辑' : '歌单'}</span>
              <span role="status">{catalog.previewTracks.length} / {catalog.preview.total} 首</span>
            </div>
          </div>
        </div>}
        <DownloadError error={catalog.previewError} />
        {catalog.preview?.warning && <p className="sv-lx-panel-copy text-warning">{catalog.preview.warning}</p>}
        {catalog.previewTracks.length > 0 ? <TrackPicker capabilities={status?.activeSource?.capabilities} tracks={visiblePreview} selectionTracks={catalog.previewTracks}
          filters={<select className={selectField} aria-label="导入曲目版本" value={previewVersion} onChange={event => setPreviewVersion(event.target.value as VersionFilter)}>
            {Object.entries(versionNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>} selected={catalog.previewSelected} disabled={!catalog.ready} onSelect={catalog.setPreviewSelected} onDownload={choose}
          footer={morePreviewTracks && <div className="flex justify-end"><Button type="button" variant="outline" size="sm" disabled={!catalog.ready || catalog.previewing} onClick={() => void catalog.readLink(link, true)}>加载更多</Button></div>} />
          : !catalog.previewError && <div className="sv-lx-empty">
            <span className="sv-lx-empty-icon"><ListMusic aria-hidden="true" /></span>
            {(catalog.previewing || catalog.preview || (status && !catalog.ready)) && (
              <h2>{catalog.previewing ? '读取中…' : catalog.preview ? '暂无歌曲' : '下载配置未就绪'}</h2>
            )}
            {morePreviewTracks && <Button type="button" variant="outline" size="sm" disabled={!catalog.ready || catalog.previewing} onClick={() => void catalog.readLink(link, true)}>加载更多</Button>}
          </div>}
      </section>
    </div>
    <section role="tabpanel" aria-labelledby="tab-records" id="lx-records" hidden={tab !== 'records'} className="sv-lx-records">
      <RecordsPanel visible={tab === 'records'} status={status} batchId={batchId} queue={queue}
        onChoose={batch => updateRoute(requestedTab === 'records' ? { batch } : { tab: 'records', batch })}
        fallbackFocus={() => tabButtons.current.get('records') ?? null} onSearch={title => {
          const keyword = title.slice(0, 100).trim()
          if (!keyword) return
          consumedBookmark.current = keyword
          submitSearch(keyword)
          updateRoute({ q: keyword, tab: 'search', batch: undefined }, false)
        }} />
    </section>
    {confirmation && <DownloadConfirmation selection={confirmation} busy={submitting} error={submitError} close={() => setConfirmation(undefined)}
      onQuality={quality => setConfirmation(current => current && { ...current, quality })} onDownload={() => void download()} />}
  </AdminPage>
}
