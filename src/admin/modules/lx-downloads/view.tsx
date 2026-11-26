import { FolderOpen, RefreshCw, Search, Settings2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ComponentPropsWithoutRef, type KeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { duration, lx, message, platforms, qualities, type Batch, type Status, type Track } from './api'
import { downloadConfiguration, useDownloadCatalog } from './catalog'
import { displayTrack, downloadName, recordingVersion, searchResults, versionNames, type VersionFilter } from './presentation'
import { RecordsPanel } from './records-panel'
import { SourcesDialog } from './sources-dialog'
import { TargetDialog } from './target-dialog'
import { TrackPicker } from './track-picker'
import { DownloadError, PlatformBadge, RadioGroup, TrackArtwork, field, group, muted } from './ui'

const tabs = [{ id: 'search', label: '搜索歌曲' }, { id: 'preview', label: '导入歌单 / 专辑' }, { id: 'records', label: '下载记录' }] as const
type Tab = typeof tabs[number]['id']
type DownloadSelection = { tracks: Track[]; configuration: Status; quality: string; collection?: string; opener: HTMLButtonElement }
const selectField = 'min-h-11 min-w-0 rounded-md border border-input bg-card px-3 text-sm'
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

function ClearableInput({ className, clearLabel, value, onChange, ...inputProps }: Omit<ComponentPropsWithoutRef<'input'>, 'value' | 'onChange'> & {
  clearLabel: string; value: string; onChange: (value: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return <div className={`relative min-w-0 ${className ?? ''}`}>
    <input {...inputProps} ref={input} className={field + ' pr-11 [&::-webkit-search-cancel-button]:hidden'} value={value}
      onChange={event => onChange(event.target.value)} />
    {value && <Button type="button" variant="ghost" size="icon" aria-label={clearLabel} className="absolute top-0 right-0" disabled={inputProps.disabled}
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
    }}>
      <DialogHeader><DialogTitle>确认下载</DialogTitle></DialogHeader>
      <p>下载 <strong>{chosen.length}</strong> 首歌曲</p>
      <ul className="grid max-h-64 gap-2 overflow-y-auto rounded-lg bg-muted p-3 text-sm" aria-label="本次下载歌曲与版本">
        {chosen.map(track => {
          const shown = displayTrack(track)
          return <li key={track.id} className="grid gap-0.5 wrap-anywhere"><strong>{shown.title}</strong><span>{shown.artists.join(' / ') || '歌手未知'}</span><p className={muted}>{shown.album || '专辑未知'} · {duration(track.durationMs)}</p><div className={group}><PlatformBadge platform={track.platform} /><small>{versionNames[recordingVersion(shown)]}</small></div></li>
        })}
      </ul>
      <p className={muted}>保存到：{status.target.path || '未设置'}</p><p className={muted}>使用音源：{status.activeSource?.name || '未启用'}{status.activeSource?.version && ' · ' + status.activeSource.version}</p>
      <DownloadError error={error} />
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); onDownload() }}>
        <label className="grid gap-2 text-sm">下载音质<select className={field} aria-label="下载音质" disabled={busy || !supported} value={quality} onChange={event => onQuality(event.target.value)}>{options.map(value => <option key={value} value={value}>{qualities[value]}</option>)}</select></label>
        <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={dismiss}>返回</Button><Button type="submit" disabled={busy}>{busy ? '正在提交…' : status.ready && supported ? '开始下载' : '重新核对配置'}</Button></div>
      </form>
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
  const visibleTracks = searchResults(catalog.searchTracks, catalog.searchedQuery, catalog.resultFilter, catalog.version, catalog.sort)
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

  return <section className="grid min-w-0 gap-4">
    <header className={group + ' justify-between'}><h1 className="text-3xl font-semibold">下载歌曲</h1><Button type="button" variant="outline" disabled={statusLoading} onClick={() => void refreshStatus(true)}><RefreshCw aria-hidden="true" />刷新状态</Button></header>
    <DownloadError error={statusError} retry={() => void refreshStatus(true)} />
    <section className="grid gap-3 lg:grid-cols-2" aria-label="下载配置" aria-busy={statusLoading}>
      <Card className="sv-panel py-4"><CardContent className="flex flex-wrap items-start gap-3">
        <span className="grid size-10 place-items-center rounded-lg bg-secondary text-primary"><FolderOpen className="size-5" aria-hidden="true" /></span>
        <div className="min-w-0 grow wrap-anywhere"><h2 className="text-sm text-muted-foreground">保存位置</h2><strong>{status?.target.name || '尚未设置下载目录'}</strong><p className={muted} title={status?.target.path ?? ''}>{status?.target.path || '选择可写的本地歌曲来源'}</p></div>
        <Button ref={targetOpener} type="button" variant="ghost" className="text-primary" onClick={() => setTargetOpen(true)}>{status?.target.id ? '更改保存位置' : '设置下载目录'}</Button>
        {status?.target.id && !status.target.ready && <p role="alert" className="w-full text-sm text-destructive">{status.target.reason}</p>}
      </CardContent></Card>
      <Card className="sv-panel py-4"><CardContent className="flex flex-wrap items-start gap-3">
        <span className="grid size-10 place-items-center rounded-lg bg-secondary text-primary"><Settings2 className="size-5" aria-hidden="true" /></span>
        <div className="min-w-0 grow wrap-anywhere"><h2 className="text-sm text-muted-foreground">当前音源</h2><strong>{status?.activeSource?.name || '尚未启用音源'}</strong>{status?.activeSource && <p className={muted}>{status.activeSource.version} · 支持 {catalog.supported.map(code => platforms[code]).join('、')}</p>}</div>
        <Button ref={sourcesOpener} type="button" variant="ghost" className="text-primary" onClick={() => setSourcesOpen(true)}>{status?.activeSource ? '管理音源' : '导入并启用音源'}</Button>
      </CardContent></Card>
    </section>
    {notice && <Alert role="status"><AlertTitle>{notice}</AlertTitle><AlertDescription><Button type="button" variant="ghost" size="sm" onClick={() => setNotice('')}>关闭提示</Button></AlertDescription></Alert>}
    <Card className="min-w-0 gap-4 py-4">
      <CardContent className="grid min-w-0 gap-4">
        <div role="tablist" aria-label="下载工作区" className="flex flex-wrap gap-x-4 border-b border-border" onKeyDown={switchTabs}>{tabs.map(option => (
          <button key={option.id} ref={node => { if (node) tabButtons.current.set(option.id, node); else tabButtons.current.delete(option.id) }} type="button" role="tab" id={`tab-${option.id}`} aria-controls={`lx-${option.id}`}
            className="min-h-11 border-b-2 border-transparent px-1 text-sm text-muted-foreground aria-selected:border-primary aria-selected:font-semibold aria-selected:text-primary"
            aria-selected={tab === option.id} tabIndex={tab === option.id ? 0 : -1} onClick={() => chooseTab(option.id)}>{option.label}{option.id === 'records' && !!status?.activeBatches && ` · ${status.activeBatches} 个进行中`}</button>
        ))}</div>
        <div role="tabpanel" aria-labelledby="tab-search" id="lx-search" hidden={tab !== 'search'}>
          <section className="grid gap-4" aria-label="搜索歌曲" aria-busy={catalog.searching}>
            <form className={group + ' search-form'} onSubmit={event => { event.preventDefault(); void catalog.search(query) }}>
              <ClearableInput type="search" className="flex-1" aria-label="歌名或歌手" clearLabel="清除搜索关键词" placeholder="歌名或歌手"
                maxLength={100} disabled={!catalog.ready || catalog.searching} value={query} onChange={setQuery} />
              <Button type="submit" disabled={!catalog.ready || catalog.searching || !query.trim()}><Search aria-hidden="true" />搜索</Button>
            </form>
            <RadioGroup label="搜索平台" value={catalog.platform} disabled={!catalog.ready || catalog.searching} options={[{ value: 'all', label: '全部平台' }, ...catalog.supported.map(code => ({ value: code, label: <PlatformBadge platform={code} /> }))]} onChange={catalog.setPlatform} />
            {catalog.searching && <p role="status" className={muted}>已搜索 {catalog.progress.completed} / {catalog.progress.total} 个平台</p>}
            {catalog.searchResult?.errors.map(failure => <Alert key={failure.platform}><AlertTitle>{platforms[failure.platform] || failure.platform}：{failure.message}。可以重试或切换其他平台。</AlertTitle></Alert>)}
            {catalog.searchResult?.warnings.map(warning => <p key={warning} className={muted}>{warning}</p>)}
            {!!catalog.searchTracks.length && (
              <>
                <div className={group + ' justify-between'}><h2 className="text-lg font-semibold">“{catalog.searchedQuery}”的搜索结果</h2><p className={muted}>显示 {visibleTracks.length} / 已读取 {catalog.searchTracks.length} 首</p></div>
                <div aria-label="筛选已读取的搜索结果" className={group}>
                  <ClearableInput type="search" className="basis-52 grow" aria-label="筛选结果中的歌名歌手或专辑" clearLabel="清除结果关键词"
                    placeholder="在结果中筛选歌名、歌手或专辑" value={catalog.resultFilter} onChange={catalog.setResultFilter} />
                  <select className={selectField} aria-label="歌曲版本" value={catalog.version} onChange={event => catalog.setVersion(event.target.value as VersionFilter)}>{Object.entries(versionNames).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select>
                  <select className={selectField} aria-label="搜索结果排序" value={catalog.sort} onChange={event => catalog.setSort(event.target.value)}><option value="relevance">相关度优先</option><option value="platform">平台原始顺序</option></select>
                </div>
                <TrackPicker tracks={visibleTracks} selectionTracks={catalog.searchTracks} selected={catalog.searchSelected} disabled={!catalog.ready} onSelect={catalog.setSearchSelected} onDownload={choose} />
                {!visibleTracks.length && <div className={group}><p className={muted}>没有匹配歌曲</p><Button type="button" variant="outline" onClick={() => { catalog.setResultFilter(''); catalog.setVersion('all') }}>清除结果筛选</Button></div>}
              </>
            )}
            {!catalog.searchTracks.length && catalog.searchResult && !catalog.searching && !catalog.searchResult.errors.length && <p className={muted}>没有匹配歌曲</p>}
            {catalog.searchResult?.hasMore && <div className={group}><Button type="button" variant="outline" disabled={catalog.searching || !catalog.ready} onClick={() => void catalog.search(query, true)}>继续读取搜索结果</Button><p className={muted}>已读取 {catalog.searchTracks.length} 首</p></div>}
          </section>
        </div>
        <div role="tabpanel" aria-labelledby="tab-preview" id="lx-preview" hidden={tab !== 'preview'}>
          <section className="grid gap-4" aria-label="导入歌单或专辑" aria-busy={catalog.previewing}>
            <form className={group} onSubmit={event => { event.preventDefault(); void catalog.readLink(link) }}>
              <ClearableInput className="flex-1" aria-label="歌单或专辑分享链接" clearLabel="清除分享链接" placeholder="粘贴歌单或专辑的公开分享链接"
                maxLength={4096} disabled={!catalog.ready || catalog.previewing} value={link} onChange={setLink} />
              <Button type="submit" disabled={!catalog.ready || catalog.previewing || !link.trim()}>读取链接</Button>
            </form>
            {!catalog.preview && <div className={group}><span className={muted}>支持平台</span>{Object.keys(platforms).map(code => <PlatformBadge platform={code} key={code} />)}</div>}
            <DownloadError error={catalog.previewError} />
            {catalog.preview && <div className={group}><TrackArtwork url={catalog.preview.coverUrl} /><div><div className={group}><PlatformBadge platform={catalog.preview.platform} /><small>{catalog.preview.kind === 'album' ? '专辑' : '歌单'}</small></div><h2 className="text-lg font-semibold">{catalog.preview.name}</h2><p role="status" className={muted}>已读取 {catalog.previewTracks.length} / {catalog.preview.total} 首{morePreviewTracks && '，可继续读取'}</p></div></div>}
            {catalog.preview?.warning && <Alert><AlertTitle>{catalog.preview.warning}</AlertTitle></Alert>}
            {catalog.previewTracks.length ? <TrackPicker tracks={catalog.previewTracks} selected={catalog.previewSelected} disabled={!catalog.ready} onSelect={catalog.setPreviewSelected} onDownload={choose} />
              : catalog.preview && !catalog.previewing && <p className={muted}>此目录没有可读取的歌曲，请检查公开权限或换一个链接。</p>}
            {morePreviewTracks && <Button type="button" variant="outline" className="justify-self-start" disabled={!catalog.ready || catalog.previewing} onClick={() => void catalog.readLink(link, true)}>继续读取歌曲</Button>}
          </section>
        </div>
        <div role="tabpanel" aria-labelledby="tab-records" id="lx-records" hidden={tab !== 'records'}>
          <RecordsPanel visible={tab === 'records'} status={status} batchId={batchId} revision={recordsRevision} receipt={batchReceipt} onCreated={showCreatedBatch} onChanged={recordsChanged} onChoose={batch => updateRoute({ tab: 'records', batch })} onSearch={title => {
            setQuery(title)
            updateRoute({ q: title, tab: 'search', batch: undefined }, false)
          }} />
        </div>
      </CardContent>
    </Card>
    <SourcesDialog open={sourcesOpen} close={() => setSourcesOpen(false)} restoreFocus={event => restoreFocus(event, sourcesOpener.current)} onChanged={() => void refreshStatus(true)} />
    {targetOpen && <TargetDialog target={status?.target} close={() => setTargetOpen(false)} restoreFocus={event => restoreFocus(event, targetOpener.current)}
      onSaved={() => { setTargetOpen(false); setNotice('下载保存位置已更新'); void refreshStatus(true) }} />}
    {confirmation && <DownloadConfirmation selection={confirmation} busy={submitting} error={submitError} close={() => setConfirmation(undefined)}
      onQuality={quality => setConfirmation(current => current && { ...current, quality })} onDownload={() => void download()} />}
  </section>
}
