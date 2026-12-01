import { SlidersHorizontal } from 'lucide-react'
import { DataPanel, DataToolbar, SearchToolbar, StatusStrip } from '@/components/admin'
import { WorkbenchTable } from '@/components/admin/workbench-table'
import { useEffect, useRef, useState } from 'react'
import { SongCover } from '@/components/song-cover'
import { Button } from '@/components/ui/button'
import { ApiError, authRequest } from '@/lib/auth'
import { payload, type AudioRow, type Backend, type Batch, type Filter, type SeparationCapabilities, type SeparationProfile } from './api'
import { BatchOptions } from './batch-dialogs'
import { audioIssue, executionStage, failure, latestAnalysis, latestJob, profileBackends, profileReady, rolesSummary, type Readiness } from './presentation'
import { AudioRolesDialog } from './roles-dialog'
import { audioWorkbench, type AudioPage, type PreviewTarget } from './workbench-api'
import { ErrorNotice, field, group, muted, PageNav, StatusBadge } from './workbench-ui'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'

const states = [
  { value: '', label: '全部' }, { value: 'UNRECOGNIZED', label: '识别未完成' }, { value: 'ELIGIBLE', label: '可生成伴奏' }, { value: 'UNCONFIRMED', label: '待标记原唱' }, { value: 'UNPROBED', label: '待识别' },
  { value: 'READY', label: '已有伴奏' }, { value: 'PROCESSING', label: '生成中' }, { value: 'FAILED', label: '生成失败' }, { value: 'INAPPLICABLE', label: '多音轨/无音轨' },
]
const basicStates = states.filter(item => ['', 'UNRECOGNIZED', 'ELIGIBLE', 'READY'].includes(item.value))
const advancedStates = states.filter(item => !basicStates.includes(item))
const defaultFilter = (songId: string): Filter => ({ title: '', artist: '', sourceId: '', streams: '', state: '', songId })
type Mode = 'recognize' | 'generate'
type SongPageSnapshot = { filter: Filter; page: number; size: number; data: AudioPage }
function stateHint(row: AudioRow) {
  const audio = row.audio, streams = audio.streams, job = latestJob(audio, 'SEPARATE')
  if (job && ['QUEUED', 'RUNNING'].includes(job.state)) return job.state === 'QUEUED' ? '已加入生成队列' : executionStage(job) || '正在生成，完成后可试听'
  const reading = [latestAnalysis(audio), latestJob(audio, 'PROBE')].find(item => item && ['QUEUED', 'RUNNING'].includes(item.state))
  if (reading) return reading.state === 'QUEUED' ? '等待识别音轨' : '正在识别音轨'
  const issue = audioIssue(audio)
  if (issue) return issue.text
  if (audio.packageRoleHint && audio.state !== 'CONFIRMED') return rolesSummary(audio).hint
  if (audio.backingResource) return '已生成，可在点歌时切换'
  if (audio.originalSelection?.kind === 'UNIQUE_AUDIO') return '唯一音频作为原唱，按需生成伴奏'
  if (!streams) return '读取后确认原唱与伴奏'
  if (!streams.length) return '原文件没有可用的音频'
  if (streams.length === 1) return '只有原唱，可按需要生成'
  if (streams.length > 2) return '需逐轨试听确认源伴奏'
  return audio.state === 'CONFIRMED' ? '已确认原唱与伴奏' : '试听后选择带人声的音轨'
}
function streamInfo(row: AudioRow) {
  return [...new Set((row.audio.streams ?? []).map(stream => [stream.codec?.toUpperCase(), stream.channels === 2 ? '立体声' : stream.channels === 1 ? '单声道' : stream.channels ? `${stream.channels} 声道` : ''].filter(Boolean).join(' ')).filter(Boolean))].join(' / ')
}
function tracks(row: AudioRow) {
  const { audio } = row
  if (audio.packageRoleHint && audio.state !== 'CONFIRMED') return rolesSummary(audio).title
  if (!audio.streams) return audio.originalSelection?.kind === 'UNIQUE_AUDIO' ? '唯一原唱音频' : '音轨待识别'
  return audio.streams.length ? `${audio.streams.length} 条音轨` : '没有音轨'
}
function actionLabel(row: AudioRow) {
  const { audio } = row
  if (audio.packageRoleHint && audio.state !== 'CONFIRMED') return '查看包内标记'
  const unique = audio.state === 'CONFIRMED' && audio.originalSelection?.kind === 'UNIQUE_AUDIO'
  if (!audio.streams && !unique) return '读取音轨'
  if (row.category === 'READY') return '试听伴奏'
  if (audio.streams?.length === 2) return audio.state === 'CONFIRMED' ? '查看标记' : '标记原唱'
  if ((audio.streams?.length || 0) > 2) return '逐轨试听'
  const job = latestJob(audio, 'SEPARATE')
  if (job?.state === 'FAILED') return '重新生成'
  if (job && ['QUEUED', 'RUNNING'].includes(job.state)) return '查看进度'
  return audio.streams?.length === 1 || unique ? '生成伴奏' : '查看详情'
}

export function SongsTab({ songId, initialSelection = '', visible, readiness, backends, separation, fastReady, refreshRevision, selectionRevision, onPreview, onSetup, onShowAll }: {
  songId: string; initialSelection?: string; visible: boolean; readiness: Readiness; backends: Backend[]; separation?: SeparationCapabilities; fastReady?: boolean;
  refreshRevision: number; selectionRevision: number; onPreview: (batch: Batch) => void; onSetup: () => void; onShowAll: () => void
}) {
  const [filter, setFilter] = useState(() => defaultFilter(songId))
  const [applied, setApplied] = useState(() => defaultFilter(songId))
  const [snapshot, setSnapshot] = useState<SongPageSnapshot>()
  const [page, setPage] = useState(0)
  const [size, setSize] = useState(30)
  const [loading, setLoading] = useState(true)
  const [building, setBuilding] = useState(false)
  const [preparingIndex, setPreparingIndex] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [selected, setSelected] = useState(new Set<string>())
  const [all, setAll] = useState(false)
  const [sources, setSources] = useState<{ id: string; name: string }[]>([])
  const [sourcesEnabled, setSourcesEnabled] = useState(visible)
  const [sourcesError, setSourcesError] = useState('')
  const [sourcesRetry, setSourcesRetry] = useState(0)
  const [editor, setEditor] = useState<{ song: AudioRow; opener?: HTMLButtonElement }>()
  const [options, setOptions] = useState<{ mode: Mode; target: PreviewTarget; count: number }>()
  const [profile, setProfile] = useState<SeparationProfile>(separation ? 'DSP_FAST' : 'LEGACY_DEMUCS')
  const [backend, setBackend] = useState('')
  const [recognition, setRecognition] = useState<'FAST' | 'ANALYZE'>('FAST')
  const [optionError, setOptionError] = useState('')
  const [busy, setBusy] = useState(false)
  const showAdvanced = useRef<HTMLDetailsElement>(null)
  const pageCheck = useRef<HTMLInputElement>(null)
  const opened = useRef('')
  const initializedProfile = useRef(!!separation)
  const pendingOptions = useRef<AbortController>(null)
  const refreshSongs = useRef<() => Promise<void>>(null)
  const matchingFilter = applied.songId === songId && snapshot?.filter === applied ? snapshot : undefined
  const currentPage = matchingFilter?.page === page && matchingFilter.size === size ? matchingFilter.data : undefined
  const rows = currentPage?.items ?? []
  const total = matchingFilter?.data.totalElements ?? 0
  const count = all ? total : selected.size
  const advancedLabel = advancedStates.find(item => item.value === applied.state)?.label
  const filtered = Object.entries(applied).some(([key, value]) => key !== 'songId' && !!value)
  const checked = all || (!!rows.length && rows.every(row => selected.has(row.id)))
  const mixed = !checked && rows.some(row => selected.has(row.id))
  const devices = profileBackends(separation, profile, backends)
  const generationReady = profileReady(separation, profile, readiness.ready)
  const recognitionReady = recognition === 'ANALYZE' ? readiness.ready : readiness.connected

  function resetSelection() { setSelected(new Set()); setAll(false) }
  useEffect(() => { if (selectionRevision) resetSelection() }, [selectionRevision])
  useEffect(() => {
    setSelected(new Set(initialSelection.split(',').filter(Boolean)))
    setAll(false)
  }, [initialSelection])
  useEffect(() => { if (pageCheck.current) pageCheck.current.indeterminate = mixed }, [mixed])
  useEffect(() => {
    if (separation && !initializedProfile.current) { initializedProfile.current = true; setProfile('DSP_FAST') }
  }, [separation])
  useEffect(() => {
    if (backend && !profileBackends(separation, profile, backends).some(device => device.id === backend)) setBackend('')
  }, [backend, backends, profile, separation])
  useEffect(() => {
    if (applied.songId === songId) return
    opened.current = ''
    setEditor(undefined)
    const next = { ...applied, songId }
    setFilter(next)
    setApplied(next)
    setPage(0)
    setSelected(new Set(initialSelection.split(',').filter(Boolean)))
    setAll(false)
  }, [applied, songId, initialSelection])
  useEffect(() => {
    if (visible) return
    if (showAdvanced.current?.open) {
      showAdvanced.current.open = false
      setFilter(current => ({ ...current, artist: applied.artist, state: applied.state }))
    }
    setEditor(undefined)
    setOptions(undefined)
    setBusy(false)
    pendingOptions.current?.abort()
    pendingOptions.current = null
    return () => pendingOptions.current?.abort()
  }, [visible, applied.artist, applied.state])
  useEffect(() => () => pendingOptions.current?.abort(), [])
  useEffect(() => {
    if (visible) setSourcesEnabled(true)
  }, [visible])
  useEffect(() => {
    if (!sourcesEnabled) return
    const controller = new AbortController()
    async function load() {
      setSourcesError('')
      try {
        const items: { id: string; name: string }[] = []
        for (let page = 0; !controller.signal.aborted; page++) {
          const result = await authRequest<{ items: { id: string; name: string }[]; totalElements?: number }>(`/api/v1/media-sources?size=100&page=${page}`, 'GET', undefined, 10000, controller.signal)
          items.push(...result.items)
          if (result.items.length < 100 || (result.totalElements !== undefined && items.length >= result.totalElements)) break
        }
        if (!controller.signal.aborted) setSources(items)
      } catch (error) {
        if (!controller.signal.aborted) setSourcesError(failure(error, '歌曲来源读取失败'))
      }
    }
    void load()
    return () => controller.abort()
  }, [sourcesEnabled, sourcesRetry])
  useEffect(() => {
    if (!visible || applied.songId !== songId) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let reading = false
    async function load() {
      if (reading || controller.signal.aborted) return
      reading = true
      clearTimeout(timer)
      setLoading(true)
      try {
        const result = await audioWorkbench.songs(applied, page, size, controller.signal)
        if (controller.signal.aborted) return
        setPreparingIndex(false)
        setBuilding(!!result.building)
        const last = Math.max(0, Math.ceil(result.totalElements / size) - 1)
        if (page > last) { setPage(last); return }
        setSnapshot({ filter: applied, page, size, data: result })
        setError('')
        const row = songId ? result.items.find(item => item.id === songId) : undefined
        if (row && opened.current !== songId) { opened.current = songId; setEditor({ song: row }) }
      } catch (error) {
        if (controller.signal.aborted) return
        const wait = error instanceof ApiError && error.status === 503
        setPreparingIndex(wait)
        setError(wait ? '' : failure(error, '读取歌曲失败'))
        if (wait) timer = setTimeout(() => void load(), 1000)
      } finally {
        reading = false
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    refreshSongs.current = load
    void load()
    return () => {
      refreshSongs.current = null
      controller.abort()
      clearTimeout(timer)
    }
  }, [applied, page, size, retry, songId, visible])
  useEffect(() => { void refreshSongs.current?.() }, [refreshRevision])

  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !showAdvanced.current?.contains(event.target) && showAdvanced.current?.open) {
        showAdvanced.current.open = false
        setFilter(current => ({ ...current, artist: applied.artist, state: applied.state }))
      }
    }
    if (visible) document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [applied.artist, applied.state, visible])

  function search(next = filter) {
    setFilter(next)
    setApplied({ ...next, songId })
    setPage(0)
    resetSelection()
    if (showAdvanced.current?.open) {
      showAdvanced.current.open = false
      showAdvanced.current.querySelector('summary')?.focus()
    }
  }
  function select(ids: string[], checked: boolean) {
    setAll(false)
    setSelected(current => {
      const next = new Set(current)
      for (const id of ids) if (checked) next.add(id); else next.delete(id)
      return next
    })
  }
  function configure(mode: Mode) {
    if (pendingOptions.current || !count) return
    setOptionError('')
    setOptions({ mode, count, target: { ids: [...selected], all, filter: payload(applied) } })
  }
  async function prepare() {
    if (!options || pendingOptions.current || !(options.mode === 'recognize' ? recognitionReady : generationReady)) return
    setBusy(true)
    setOptionError('')
    const controller = new AbortController()
    pendingOptions.current = controller
    try {
      const result = await audioWorkbench.preview(options.target, options.mode === 'recognize' ? { kind: recognition } : { backend, ...(separation ? { separationProfile: profile, outputFormat: 'aac' } : {}) }, controller.signal)
      if (!controller.signal.aborted) { setOptions(undefined); onPreview(result) }
    } catch (error) {
      if (!controller.signal.aborted) setOptionError(failure(error, '无法准备处理范围，请重试'))
    } finally {
      if (pendingOptions.current === controller) pendingOptions.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <section hidden={!visible} className="grid min-w-0 gap-1">
    {songId ? <StatusStrip role="status"><span>正在查看单首歌曲{rows.find(row => row.id === songId)?.title ? '：' + rows.find(row => row.id === songId)?.title : ''}</span><Button type="button" size="sm" variant="ghost" onClick={onShowAll}>查看全部歌曲</Button></StatusStrip>
      : <section className="grid min-w-0 gap-1.5" aria-label="筛选歌曲">
        <SearchToolbar compact className="[&>div:first-child]:gap-1 sm:[&>div:first-child]:gap-3" label="歌曲名称" placeholder="歌曲名称" clearLabel="清除歌曲搜索" maxLength={200}
          value={filter.title} onChange={title => setFilter(current => ({ ...current, title }))}
          onClear={() => search({ ...filter, title: '' })} onSubmit={event => { event.preventDefault(); search() }}
          filters={<div className="flex min-w-0 shrink-0 items-center gap-1 sm:gap-1.5">
          <select className={field + ' min-h-9 max-w-20 px-1 text-xs sm:max-w-36 sm:px-2 sm:text-sm'} aria-label="歌曲来源" value={filter.sourceId} onChange={event => search({ ...filter, sourceId: event.target.value })}><option value="">全部来源</option>{sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}</select>
          <select className={field + ' min-h-9 max-w-20 px-1 text-xs sm:max-w-none sm:px-2 sm:text-sm'} aria-label="音轨数量" value={filter.streams} onChange={event => search({ ...filter, streams: event.target.value })}><option value="">全部音轨</option><option value="1">1 条音轨</option><option value="2">2 条音轨</option><option value="0">没有音轨</option></select>
          <details ref={showAdvanced} className="relative" onKeyDown={event => {
            if (event.key !== 'Escape' || !showAdvanced.current?.open) return
            event.preventDefault(); event.stopPropagation(); showAdvanced.current.open = false
            setFilter(current => ({ ...current, artist: applied.artist, state: applied.state }))
            showAdvanced.current.querySelector('summary')?.focus()
          }}>
            <summary className={group + ' min-h-9 w-fit rounded-md border border-border bg-card px-2 text-xs sm:text-sm'}><SlidersHorizontal className="size-4" aria-hidden="true" /><span className="sr-only sm:not-sr-only">更多筛选</span>{(applied.artist || advancedLabel) && <span aria-label="已应用更多筛选" className="size-2 rounded-full bg-primary" />}</summary>
            <WorkbenchForm className="absolute top-full right-0 z-10 mt-1 grid w-[min(16rem,calc(100vw-2.5rem))] gap-2 rounded-[0.625rem] border border-border bg-card p-2.5 shadow-lg"
              onSubmit={event => { event.preventDefault(); search() }}>
              <label className="grid gap-1 text-sm">歌手<TextInput type="search" className={field} aria-label="歌手" placeholder="搜索歌手" maxLength={200} value={filter.artist} onChange={event => setFilter({ ...filter, artist: event.target.value })} /></label>
              <label className="grid gap-1 text-sm">处理状态<select className={field} aria-label="更多处理状态" value={filter.state} onChange={event => setFilter({ ...filter, state: event.target.value })}>{states.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
              <Button type="submit">应用筛选</Button>
            </WorkbenchForm>
          </details>
        </div>} />
        <ErrorNotice error={sourcesError} retry={() => setSourcesRetry(value => value + 1)} />
      </section>}
    <DataToolbar className="gap-y-0 text-sm" actions={<div className="flex min-w-0 flex-wrap items-center gap-x-2" role="region" aria-label="歌曲数量与选择状态">
      <span className={muted + ' tabular-nums'}>共 {total} 首</span>
      {all ? <span className={muted}>· 已选择全部筛选结果</span> : total > rows.length && checked && <Button type="button" size="sm" className="h-8 [@media(pointer:coarse)]:h-11" variant="ghost" disabled={loading} onClick={() => { setAll(true); setSelected(new Set()) }}>选择全部 {total} 首</Button>}
    </div>}>
      {!songId && <fieldset className="flex min-w-0 flex-wrap items-center gap-0.5 sm:gap-1"><legend className="sr-only">按状态查看</legend>{basicStates.map(item => <label key={item.value} className={`inline-flex min-h-8 items-center rounded-full px-1.5 text-xs sm:px-2.5 sm:text-sm ${applied.state === item.value ? 'bg-secondary font-semibold text-primary' : ''}`}><input type="radio" name="audio-state" value={item.value} className="mr-1 accent-primary" checked={applied.state === item.value} onChange={() => search({ ...filter, state: item.value })} />{item.label}</label>)}{advancedLabel && <span className={muted}>{advancedLabel}</span>}{filtered && <Button type="button" variant="ghost" size="sm" onClick={() => search(defaultFilter(songId))}>清除筛选</Button>}</fieldset>}
    </DataToolbar>
    {preparingIndex ? <p className={muted} role="status">正在准备歌曲列表，稍后自动重试…</p> : building && <p className={muted} role="status">正在更新歌曲状态…</p>}
    <ErrorNotice error={error} retry={() => setRetry(value => value + 1)} />
    <DataPanel aria-busy={loading} loading={loading && !currentPage} loadingLabel="正在读取歌曲"
      bulkActions={!!count && <div className={group + ' w-full'} role="region" aria-label="批量处理所选歌曲">
        <strong className="text-sm">已选 {count} 首</strong>
        {!all && total > rows.length && <Button type="button" size="sm" variant="ghost" className="text-primary" disabled={busy || loading} onClick={() => { setAll(true); setSelected(new Set()) }}>选择全部 {total} 首</Button>}
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={resetSelection}>取消选择</Button>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <Button type="button" size="sm" variant="outline" disabled={busy || loading} onClick={() => configure('recognize')}>批量识别原唱 / 伴奏</Button>
          <Button type="button" size="sm" disabled={busy || loading} onClick={() => configure('generate')}>批量生成伴奏</Button>
        </div>
      </div>}
      empty={currentPage && !rows.length && (filtered ? '没有符合条件的歌曲' : '曲库里还没有歌曲')}
      pagination={!!total && <div className={group + ' justify-end'}><label className={group + ' text-sm'}>每页<select aria-label="每页歌曲数" className={field} value={size} onChange={event => { setSize(Number(event.target.value)); setPage(0) }}>{[20, 30, 50, 100].map(value => <option key={value} value={value}>{value}</option>)}</select>首</label><PageNav label="音轨歌曲分页" page={page} size={size} total={total} disabled={loading} onSelect={setPage} /></div>}>
    {!!rows.length && <WorkbenchTable label="歌曲" aria-busy={loading} stacked className="sv-table--with-index" dataSource={rows} rowKey="id"
      rowClassName={row => (all || selected.has(row.id)) ? 'sv-row-selected' : ''} columns={[
        { key: 'select', width: 48, title: <label className="grid cursor-pointer place-items-center" title={checked ? '取消全选本页' : '全选本页歌曲'}>
          <input ref={pageCheck} type="checkbox" aria-label="选择本页歌曲" className="size-4 accent-primary" checked={checked} disabled={!rows.length} onChange={event => select(rows.map(row => row.id), event.target.checked)} />
        </label>, render: (_, row) => <label className="grid size-11 cursor-pointer place-items-center md:size-auto">
          <input type="checkbox" aria-label={'选择' + row.title} className="size-4" disabled={all} checked={all || selected.has(row.id)} onChange={event => select([row.id], event.target.checked)} />
        </label> },
        { key: 'song', title: '歌曲 / 歌手', className: 'col-start-2', render: (_, row) => <div className="flex items-center gap-2">
          <SongCover songId={row.id} title={row.title} artist={row.artists?.join(' / ')} fallbackOnly={!row.coverAvailable} variant="original" className="size-9 rounded-md" />
          <button type="button" className="min-h-11 min-w-0 text-left hover:text-primary" onClick={event => setEditor({ song: row, opener: event.currentTarget })}>
            <strong className="text-[15px] sm:text-base">{row.title}</strong><small className={muted + ' block'}>{row.artists?.join(' / ') || '未知歌手'}</small>
          </button>
        </div> },
        { key: 'source', title: '媒体来源', className: 'col-span-2 col-start-2', render: (_, row) => <>
          <span>{row.sourceName || '未指定歌曲来源'}</span><small className={muted + ' block'} title={row.relativePath}>{row.relativePath?.split('.').pop()?.toUpperCase() || '媒体文件'}</small>
        </> },
        { key: 'tracks', title: '已有音轨', className: 'col-span-2 col-start-2', render: (_, row) => <>{tracks(row)}<small className={muted + ' block'}>{streamInfo(row) || '—'}</small></> },
        { key: 'status', title: '当前状态', className: 'col-span-2 col-start-2', render: (_, row) => {
          const summary = rolesSummary(row.audio)
          const hint = stateHint(row)
          return <><StatusBadge tone={summary.tag === '可生成伴奏' ? 'neutral' : summary.tone}>{summary.tag}</StatusBadge>{hint && <p className={muted}>{hint}</p>}</>
        } },
        { key: 'actions', title: '操作', align: 'right', className: 'col-start-3 row-start-1 justify-self-end', render: (_, row) => (
          <Button type="button" size="sm" variant="outline" className="max-md:min-h-11 max-md:px-2" onClick={event => setEditor({ song: row, opener: event.currentTarget })}>{actionLabel(row)}</Button>
        ) },
      ]} />}
    </DataPanel>
    {visible && options && <BatchOptions mode={options.mode} count={options.count} busy={busy} error={optionError} profile={profile} backend={backend} devices={devices} separation={separation} readiness={readiness} ready={generationReady} recognitionKind={recognition} recognitionReady={recognitionReady} fastReady={fastReady} onProfile={setProfile} onBackend={setBackend} onRecognition={setRecognition} close={() => setOptions(undefined)} confirm={() => void prepare()} setup={() => { setOptions(undefined); onSetup() }} />}
    {visible && editor && <AudioRolesDialog key={editor.song.id} song={editor.song} opener={editor.opener} readiness={readiness} separation={separation} backends={backends} close={() => setEditor(undefined)} onChanged={() => setRetry(value => value + 1)} onSetup={() => { setEditor(undefined); onSetup() }} />}
  </section>
}
