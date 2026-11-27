import { ChevronLeft, ChevronRight, CircleAlert, Columns3, Grid2X2, List, ListChecks, LoaderCircle, Plus, RefreshCw, Search, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useNavigation } from 'react-router'
import { ActionsMenu } from '@/components/actions-menu'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { NumberedPages } from './modules/classification/numbered-pages'
import { detailsApi } from './modules/song-detail/api'
import type { PlayerVolume } from './player/playback-controller'
import { columns, defaultColumns, isReviewed, needsReview, SongCards, SongTable, type Column } from './song-display'
import { recognitionLabels, SongLibraryFilters } from './song-library-filters'
import { listSongTags, listSongs, listSourceOptions, songPageIndex, songTagIds, songTitle, sourceOptionLabel, type MediaSong, type SongPage } from './songs-api'
import './song-library.css'

const SongPlayerDialog = lazy(async () => ({ default: (await import('./player/song-player-dialog')).SongPlayerDialog }))
const SongDetailDialog = lazy(async () => ({ default: (await import('./modules/song-detail/song-detail-dialog')).SongDetailDialog }))
const ClassificationEditor = lazy(async () => ({ default: (await import('./modules/classification')).ClassificationEditor }))
const SongReviewDialog = lazy(async () => ({ default: (await import('./modules/song-review')).SongReviewDialog }))
const filterKeys = ['search', 'q', 'sourceId', 'status', 'tagIds', 'unclassified', 'sort', 'size', 'page']

function bookmarkValue(query: URLSearchParams, key: string) {
  const values = query.getAll(key)
  return values.length === 1 ? values[0] : undefined
}

function listFilters(query: URLSearchParams) {
  const filters = new URLSearchParams()
  // Existing bookmarks accept one value per filter, including a comma-separated tag list.
  for (const key of filterKeys) {
    const value = bookmarkValue(query, key)
    if (value !== undefined) filters.set(key, value)
  }
  filters.sort()
  return filters
}

function useChoices<T>(load: (signal: AbortSignal) => Promise<T[]>) {
  const [values, setValues] = useState<T[]>([])
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setError('')
    void load(signal).then(result => {
      if (!signal.aborted) { setReady(true); setValues(result) }
    }, reason => {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : '读取失败')
    })
    return () => controller.abort()
  }, [load, attempt])
  return { values, error, ready, retry: () => setAttempt(value => value + 1) }
}

export function SongLibrary({ searchParams }: { searchParams: string }) {
  const navigate = useNavigate()
  const { hash } = useLocation()
  const { location: nextLocation } = useNavigation()
  const currentQuery = new URLSearchParams(searchParams)
  const filters = listFilters(currentQuery)
  const nextQuery = nextLocation?.pathname === '/library/songs' ? new URLSearchParams(nextLocation.search) : null
  // Keep subsequent clicks based on the pending selection while the route checks the session.
  const pendingFilters = nextQuery?.get('lens') === 'songs' && !nextQuery.has('detailSongId') && !nextQuery.has('reviewSongId')
    ? listFilters(nextQuery) : null
  const controls = pendingFilters ?? filters
  const listQuery = filters.toString()
  const bookmarkedPage = songPageIndex(filters.get('page'))
  filters.delete('page')
  const paginationScope = filters.toString()
  const activeSearch = filters.get('search') ?? filters.get('q') ?? ''
  const activeMode = filters.has('q') && !filters.get('search') ? 'path' : 'identity'
  const sourceId = controls.get('sourceId') ?? ''
  const status = controls.get('status') ?? 'ALL'
  const unclassified = controls.get('unclassified') === 'true'
  const detailId = bookmarkValue(currentQuery, 'detailSongId')
  const reviewId = bookmarkValue(currentQuery, 'reviewSongId')
  const returnBatch = bookmarkValue(currentQuery, 'returnBatch')
  const batchParams = new URLSearchParams({ batch: returnBatch ?? '' })
  const savedBatchFilters = new URLSearchParams(bookmarkValue(currentQuery, 'returnBatchQuery'))
  for (const key of ['status', 'q', 'sort', 'page']) {
    const value = savedBatchFilters.get(key)
    if (value) batchParams.set(key, value)
  }
  const tagsSelected = [...new Set((controls.get('tagIds') ?? '').split(',').filter(Boolean))]
  const filtered = !!(activeSearch || filters.get('sourceId') || filters.get('tagIds'))
    || (filters.get('status') ?? 'ALL') !== 'ALL' || filters.get('unclassified') === 'true'
  const [query, setQuery] = useState(activeSearch)
  const [mode, setMode] = useState<'path' | 'identity'>(activeMode)
  const [read, setRead] = useState<{ attempt: number; keep?: string }>({ attempt: 0 })
  const [list, setList] = useState<{ query: string; page: SongPage } | null>(null)
  const [pagination, setPagination] = useState<{ scope: string; total: number }>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [view, setView] = useState<'covers' | 'list'>('list')
  const [visibleColumns, setVisibleColumns] = useState<Column[]>(defaultColumns)
  const [compact, setCompact] = useState(false)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const [extractionFeedback, setExtractionFeedback] = useState<{ message: string; error?: boolean }>()
  const [extracting, setExtracting] = useState(false)
  const [confirmDeep, setConfirmDeep] = useState<string[] | null>(null)
  const [jumpPage, setJumpPage] = useState('')
  const [playback, setPlayback] = useState<{ song: MediaSong; detailId?: string } | null>(null)
  const sound = useRef<PlayerVolume | undefined>(undefined)
  const [detail, setDetail] = useState<{ id: string; song?: MediaSong; error?: string; opener?: HTMLButtonElement } | null>(null)
  const [editingClass, setEditingClass] = useState<string | null>(null)
  const moreActionsTrigger = useRef<HTMLButtonElement>(null)
  const columnsMenu = useRef<HTMLDetailsElement>(null)
  const columnsTrigger = useRef<HTMLElement>(null)
  const summaryId = useId()
  const playButton = useRef<HTMLButtonElement>(null)
  const listedDetailId = useRef<string | null>(null)
  const detailRequest = useRef<AbortController | null>(null)
  const extraction = useRef<AbortController>(null)
  const requestedQuery = useRef(listQuery)
  const tags = useChoices(listSongTags)
  const sources = useChoices(listSourceOptions)
  const tagIndex = useMemo(() => new Map(tags.values.map(item => [item.id, item])), [tags.values])
  const sourceLabels = useMemo(() => Object.fromEntries(sources.values.map(source => [source.id, sourceOptionLabel(source, sources.values)])), [sources.values])
  const page = list?.query === listQuery ? list.page : null
  const items = page?.items ?? []
  const requestedSize = Number(filters.get('size'))
  const pageSize = [20, 50, 100].includes(requestedSize) ? requestedSize : 20
  const pageIndex = page?.page ?? bookmarkedPage
  const hasSummary = items.length > 0 && !loading
  const paginationTotal = page?.totalElements ?? (pagination?.scope === paginationScope ? pagination.total : 0)
  const totalPages = Math.max(1, Math.ceil(paginationTotal / (page?.size ?? pageSize)))

  useEffect(() => { setQuery(activeSearch); setMode(activeMode) }, [listQuery, activeSearch, activeMode])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const preserve = requestedQuery.current === listQuery && read.keep === listQuery
    requestedQuery.current = listQuery
    setLoading(true)
    setError('')
    setJumpPage('')
    if (!preserve) {
      setList(null)
      setSelection(current => current && new Set())
    }
    void listSongs(new URLSearchParams(listQuery), signal).then(result => {
      if (signal.aborted) return
      setList({ query: listQuery, page: result })
      setPagination({ scope: paginationScope, total: result.totalElements })
      if (preserve) {
        const ids = new Set(result.items.map(song => song.id))
        setSelection(current => current && new Set([...current].filter(id => ids.has(id))))
      }
    }, reason => {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : '曲库读取失败')
    }).finally(() => {
      if (!signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [read, listQuery, paginationScope])
  useEffect(() => () => extraction.current?.abort(), [])
  useEffect(() => {
    function dismissColumns(event: PointerEvent) {
      if (columnsMenu.current?.open && event.target instanceof Node && !columnsMenu.current.contains(event.target)) {
        columnsMenu.current.open = false
      }
    }
    document.addEventListener('pointerdown', dismissColumns)
    return () => document.removeEventListener('pointerdown', dismissColumns)
  }, [])

  useEffect(() => {
    const listedId = listedDetailId.current
    listedDetailId.current = null
    if (!detailId) {
      setDetail(null)
      return
    }
    if (listedId === detailId) return
    const controller = new AbortController()
    detailRequest.current = controller
    const { signal } = controller
    void detailsApi.load(detailId, signal).then(result => {
      if (!signal.aborted) setDetail({ id: detailId, song: result.song })
    }, reason => {
      if (!signal.aborted) setDetail({ id: detailId, error: reason instanceof Error ? reason.message : '读取单曲失败' })
    })
    return () => controller.abort()
  }, [detailId])

  const visibleDetail = detailId && detail?.id === detailId ? detail : null

  function reload(keep = false) {
    setRead(current => ({ attempt: current.attempt + 1, keep: keep ? listQuery : undefined }))
  }

  function patchSongs(update: (song: MediaSong) => MediaSong) {
    setList(current => current?.query === listQuery ? { ...current, page: { ...current.page, items: current.page.items.map(update) } } : current)
    setDetail(current => current?.song ? { ...current, song: update(current.song) } : current)
    setPlayback(current => current && { ...current, song: update(current.song) })
    reload(true)
  }

  function updateLocation(params: URLSearchParams) {
    params.set('lens', 'songs')
    void navigate({ pathname: '/library/songs', search: params.toString(), hash }, { replace: true })
  }

  function applyFilter(values: Record<string, string> = {}, nextPage = 1) {
    const previous = pendingFilters?.toString() ?? listQuery
    const params = new URLSearchParams(previous)
    params.delete('search')
    params.delete('q')
    if (query.trim()) params.set(mode === 'path' ? 'q' : 'search', query.trim())
    for (const [key, value] of Object.entries(values)) {
      if (value) params.set(key, value)
      else params.delete(key)
    }
    if (nextPage > 1) params.set('page', String(nextPage))
    else params.delete('page')
    params.sort()
    if (params.toString() !== previous) updateLocation(params)
    else if (!pendingFilters) reload()
  }

  function clearFilters() {
    setQuery('')
    setMode('identity')
    const params = new URLSearchParams()
    for (const key of ['sort', 'size']) {
      const value = controls.get(key)
      if (value) params.set(key, value)
    }
    updateLocation(params)
  }

  function closePlayer() {
    const opener = playButton.current
    setPlayback(null)
    requestAnimationFrame(() => { if (opener?.isConnected) opener.focus({ preventScroll: true }) })
  }

  function closeDetail() {
    const params = new URLSearchParams(searchParams)
    params.delete('detailSongId')
    updateLocation(params)
  }

  function toggleSong(songId: string, checked: boolean) {
    setSelection(current => {
      if (!current) return current
      const next = new Set(current)
      if (checked) next.add(songId)
      else next.delete(songId)
      return next
    })
  }

  async function extract(ids: string[], deep: boolean) {
    if (extraction.current || !ids.length) return
    const controller = new AbortController()
    extraction.current = controller
    setExtracting(true)
    setExtractionFeedback(undefined)
    try {
      const result = await detailsApi.refreshEmbedded(ids, deep, controller.signal)
      if (!controller.signal.aborted) setExtractionFeedback({ message: `已提交 ${result.accepted} 首文件标签读取任务` })
    } catch (reason) {
      if (!controller.signal.aborted) setExtractionFeedback({ error: true, message: reason instanceof Error ? reason.message : '提交失败' })
    } finally {
      if (extraction.current === controller) extraction.current = null
      if (!controller.signal.aborted) setExtracting(false)
    }
  }

  const actions = {
    detail: (song: MediaSong, button: HTMLButtonElement) => {
      detailRequest.current?.abort()
      setDetail({ id: song.id, song, opener: button })
      if (song.id === detailId) return
      listedDetailId.current = song.id
      const params = new URLSearchParams(searchParams)
      params.set('detailSongId', song.id)
      updateLocation(params)
    },
    play: (song: MediaSong, button: HTMLButtonElement, fromDetail?: string) => {
      playButton.current = button
      setPlayback({ song, detailId: fromDetail })
    },
    select: toggleSong,
    selectPage: (checked: boolean) => setSelection(new Set(checked ? items.map(song => song.id) : [])),
    review: (song: MediaSong) => {
      const params = new URLSearchParams(searchParams)
      params.set('lens', 'songs')
      params.set('reviewSongId', song.id)
      params.delete('detailSongId')
      return `/library/songs?${params}${hash}`
    },
  }
  const countLabel = page ? `共 ${page.totalElements.toLocaleString('zh-CN')} 首` : error ? '读取失败' : '暂无结果'
  const filterChips: { key: string; label: string; dimension?: string; clear: Record<string, string> }[] = []
  const selectedSearch = controls.get('search') ?? controls.get('q') ?? ''
  if (selectedSearch) filterChips.push({ key: 'keyword', label: selectedSearch, clear: { search: '', q: '' } })
  if (sourceId) filterChips.push({ key: 'source', label: sourceLabels[sourceId] ?? '当前来源', clear: { sourceId: '' } })
  if (status !== 'ALL') filterChips.push({ key: 'status', label: recognitionLabels[status as keyof typeof recognitionLabels] ?? '当前识别状态', clear: { status: '' } })
  for (const id of tagsSelected) {
    const tag = tagIndex.get(id)
    filterChips.push({ key: 'tag-' + id, label: tag?.name ?? '当前标签', dimension: tag?.dimension, clear: { tagIds: tagsSelected.filter(tagId => tagId !== id).join(',') } })
  }
  if (unclassified) filterChips.push({ key: 'unclassified', label: '仅未分类', clear: { unclassified: '' } })
  const formal = new URLSearchParams({ lens: 'formal' })
  if (mode === 'identity' && query.trim()) formal.set('search', query.trim())
  if (sourceId) formal.set('sourceId', sourceId)
  if (bookmarkedPage > 0) formal.set('page', String(bookmarkedPage + 1))
  const selectedParams = selection?.size ? '?' + new URLSearchParams({ songIds: [...selection].join(',') }) : ''
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); applyFilter() }

  return (
    <section className="mx-auto grid w-full max-w-7xl min-w-0 gap-4 sm:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">歌曲</h1>
          <div className="inline-flex items-center gap-1 rounded-lg bg-muted p-1 text-sm" role="group" aria-label="曲库视图">
            <span aria-current="page" className="inline-flex min-h-8 items-center rounded-md bg-card px-2.5 font-semibold text-primary shadow-xs">按文件管理</span>
            <Link replace to={'/library/songs?' + formal} className="inline-flex min-h-8 items-center rounded-md px-2.5 text-muted-foreground hover:text-foreground">歌曲与版本</Link>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" className="text-primary max-sm:px-3"><Link to="/library/media"><Plus aria-hidden="true" />添加来源</Link></Button>
          <ActionsMenu label="歌曲更多操作" triggerRef={moreActionsTrigger}>
            <Button asChild variant="ghost" className="justify-start"><Link to="/library/songs/metadata">匹配歌曲资料</Link></Button>
            {hasSummary && <Button type="button" variant="ghost" className="justify-start"
              aria-expanded={summaryOpen} aria-controls={summaryId} onClick={() => {
                setSummaryOpen(value => !value)
                moreActionsTrigger.current?.focus({ preventScroll: true })
              }}>本页统计</Button>}
            <Button type="button" variant="ghost" className="justify-start sm:hidden" disabled={loading} onClick={() => {
              reload()
              moreActionsTrigger.current?.focus({ preventScroll: true })
            }}>刷新歌曲</Button>
            <Button asChild variant="ghost" className="justify-start"><Link replace to={'/library/songs?' + formal}>歌曲资料 · 高级</Link></Button>
          </ActionsMenu>
        </div>
      </div>
      {returnBatch && <Alert><AlertDescription><Button asChild variant="ghost"><Link to={'/library/songs/metadata?' + batchParams}>返回批次</Link></Button></AlertDescription></Alert>}
      <section className="grid min-w-0 gap-2" aria-label="歌曲搜索与筛选">
        <div className="relative flex min-w-0 items-stretch gap-2 sm:gap-3">
          <form className="flex min-w-0 flex-1 items-center rounded-[0.625rem] border border-border bg-card p-1 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-primary" role="search" aria-label="歌曲页搜索" onSubmit={submit}>
            <select aria-label="歌曲搜索范围" className="min-h-11 w-[6.5rem] shrink-0 rounded-md bg-card px-1 text-sm font-medium sm:w-36 sm:px-3"
              value={mode} onChange={event => setMode(event.target.value as typeof mode)}>
              <option value="identity">歌曲与歌手</option><option value="path">文件路径</option>
            </select>
            <label className="flex min-w-0 flex-1 items-center gap-2 border-l border-border px-1.5 sm:px-3">
              <Search className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden="true" />
              <input aria-label="搜索歌曲" value={query} onChange={event => setQuery(event.target.value)} type="search" maxLength={200}
                placeholder={mode === 'path' ? '文件名或路径' : '歌名、歌手或文件名'} className="min-h-11 w-full min-w-0 rounded-sm bg-transparent text-base !outline-none focus-visible:outline-none placeholder:text-xs sm:text-sm sm:placeholder:text-sm" />
            </label>
            <Button type="submit" className="min-w-11 px-1.5 sm:px-5">搜索</Button>
          </form>
          <SongLibraryFilters sources={sources} labels={sourceLabels} tags={tags} sourceId={sourceId} status={status}
            selectedTags={tagsSelected} unclassified={unclassified} onChange={applyFilter} />
        </div>
        {(filterChips.length > 0 || query.trim()) && <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="当前筛选条件">
          {filterChips.map(chip => <Button key={chip.key} type="button" variant="ghost" size="sm" className="h-auto min-h-8 max-w-full rounded-full p-0"
            aria-label={`移除筛选 ${chip.label}`} onClick={() => {
              if (chip.key === 'keyword') { setQuery(''); setMode('identity') }
              applyFilter(chip.clear)
            }}>
            <span data-dimension={chip.dimension} className={cn('inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs', chip.dimension ? 'sv-song-tag' : 'border-border bg-secondary/60 text-foreground')}>
              <span className="truncate">{chip.label}</span><X className="size-3 shrink-0" aria-hidden="true" />
            </span>
          </Button>)}
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs text-primary" onClick={clearFilters}>重置筛选</Button>
        </div>}
      </section>
      {status === 'REVIEW' && <Button asChild variant="ghost" className="justify-self-start"><Link to="/library/media">管理文件名识别方案</Link></Button>}
      {error && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>曲库读取失败</AlertTitle><AlertDescription>
        <p>{error}</p><Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => reload()}>重新读取</Button>
      </AlertDescription></Alert>}
      {visibleDetail?.error && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertDescription>{visibleDetail.error}<Button type="button" variant="ghost" onClick={closeDetail}>关闭</Button></AlertDescription></Alert>}
      {detailId && !visibleDetail && <p role="status" className="text-sm text-muted-foreground">正在读取歌曲详情…</p>}
      {extractionFeedback && <Alert role={extractionFeedback.error ? 'alert' : 'status'} variant={extractionFeedback.error ? 'destructive' : 'default'}>
        {extractionFeedback.error && <CircleAlert aria-hidden="true" />}
        <AlertDescription>{extractionFeedback.message}</AlertDescription>
      </Alert>}
      <section className="grid min-w-0 gap-2" aria-labelledby={summaryId + '-results'}>
        <header className="relative flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h2 id={summaryId + '-results'} className="text-base font-semibold sm:text-lg">搜索结果</h2>
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              {loading && <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />}
              {loading ? '正在读取曲库…' : countLabel}
            </p>
            {page && items.length > 0 && (page.page > 0 || page.totalElements > items.length) && <span className="text-xs text-muted-foreground">第 {page.page * page.size + 1}–{page.page * page.size + items.length} 首</span>}
          </div>
          <div className="flex flex-wrap items-center gap-1 sm:gap-2">
            <select aria-label="歌曲排序" className="min-h-11 rounded-md border border-border bg-card px-1.5 text-sm sm:px-2" disabled={loading}
              value={filters.get('sort') ?? 'SCANNED_DESC'} onChange={event => applyFilter({ sort: event.target.value === 'SCANNED_DESC' ? '' : event.target.value })}>
              <option value="SCANNED_DESC">最近扫描</option><option value="UPDATED_DESC">最新更新</option>
            </select>
            <label className="hidden items-center gap-1 text-xs text-muted-foreground sm:flex">每页
              <select aria-label="每页歌曲数" className="min-h-11 rounded-md border border-border bg-card px-1.5 text-sm text-foreground sm:px-2" value={pageSize} disabled={loading}
                onChange={event => applyFilter({ size: event.target.value === '20' ? '' : event.target.value })}>
                {[20, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}
              </select>首
            </label>
            <div className="flex gap-0.5 rounded-[0.625rem] border border-border bg-card p-0.5" role="group" aria-label="歌曲显示方式">
              <Button type="button" variant={view === 'list' ? 'secondary' : 'ghost'} size="icon" className={cn(view === 'list' && 'text-primary')}
                aria-label="列表整理" title="列表整理" aria-pressed={view === 'list'} onClick={() => setView('list')}><List aria-hidden="true" /></Button>
              <Button type="button" variant={view === 'covers' ? 'secondary' : 'ghost'} size="icon" className={cn(view === 'covers' && 'text-primary')}
                aria-label="封面浏览" title="封面浏览" aria-pressed={view === 'covers'} onClick={() => setView('covers')}><Grid2X2 aria-hidden="true" /></Button>
            </div>
            {view === 'list' && <details ref={columnsMenu} className="relative" onKeyDown={event => {
              if (event.key === 'Escape' && event.currentTarget.open) {
                event.preventDefault()
                event.stopPropagation()
                event.currentTarget.open = false
                columnsTrigger.current?.focus()
              }
            }}>
              <summary ref={columnsTrigger} aria-label="显示列" title="显示列"
                className="flex min-h-11 min-w-11 list-none items-center justify-center gap-1.5 rounded-md border border-border bg-card px-2 text-sm hover:bg-secondary [&::-webkit-details-marker]:hidden">
                <Columns3 className="size-4" aria-hidden="true" /><span className="hidden sm:inline">显示列</span>
              </summary>
              <div className="absolute right-0 z-30 mt-2 grid w-[min(100vw-2rem,15rem)] gap-0.5 rounded-lg border border-border bg-card p-2 shadow-lg">
                <label className="flex min-h-11 cursor-pointer items-center gap-2 border-b border-border px-2 text-sm">
                  <input type="checkbox" className="size-4 accent-primary" checked={compact} onChange={event => setCompact(event.target.checked)} />紧凑显示
                </label>
                {columns.map(column => <label key={column.id} className="flex min-h-11 cursor-pointer items-center gap-2 px-2 text-sm">
                  <input type="checkbox" className="size-4 accent-primary" checked={visibleColumns.includes(column.id)}
                    onChange={event => setVisibleColumns(current => event.target.checked ? [...current, column.id] : current.filter(id => id !== column.id))} />{column.name}
                </label>)}
                <Button type="button" variant="ghost" size="sm" onClick={() => setVisibleColumns(defaultColumns)}>恢复默认列</Button>
              </div>
            </details>}
            {!selection && <Button type="button" variant="outline" className="min-w-11 px-2 sm:px-3" aria-label="批量操作" title="批量操作" onClick={() => setSelection(new Set())}>
              <ListChecks aria-hidden="true" /><span className="hidden sm:inline">批量操作</span>
            </Button>}
            <Button type="button" aria-label="刷新歌曲" title="刷新歌曲" variant="ghost" size="icon" className="hidden sm:inline-flex"
              disabled={loading} onClick={() => reload()}><RefreshCw aria-hidden="true" /></Button>
          </div>
        </header>
        {hasSummary && <div id={summaryId} role="region" aria-label="当前页歌曲统计" className={cn('flex flex-wrap gap-x-3 gap-y-1 pb-1 text-xs text-muted-foreground', !summaryOpen && 'hidden')}>
          <span className="font-medium">仅本页</span>
          <span>{items.filter(song => song.result.needsReview).length} 文件名识别不完整</span>
          <span>{items.filter(needsReview).length} 资料待复核</span>
          <span>{items.filter(song => song.result.parseStatus === 'SUCCESS').length} 文件名完整</span>
          <span>{items.filter(song => song.result.parseStatus === 'SKIPPED').length} 已跳过文件名识别</span>
          <span>{items.filter(isReviewed).length} 资料已确认</span>
          {tags.ready && <span>{items.filter(song => !songTagIds(song).some(id => tagIndex.get(id)?.active)).length} 未分类</span>}
        </div>}
        <Card className="gap-0 overflow-hidden rounded-[0.625rem] py-0 shadow-none" aria-busy={loading}>
          {selection && <section className="grid gap-2 border-b border-border bg-muted p-3" aria-label="歌曲批量操作">
            <div className="flex flex-wrap items-center gap-2"><strong className="text-sm">已选 {selection.size} 首 · 本页</strong>
              <Button type="button" variant="ghost" size="sm" disabled={loading} onClick={() => setSelection(new Set(items.map(song => song.id)))}>全选本页</Button>
              {!!selection.size && <Button type="button" variant="ghost" size="sm" onClick={() => setSelection(new Set())}>清空选择</Button>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={!selection.size} onClick={() => void navigate('/library/songs/metadata' + selectedParams)}>匹配歌曲资料</Button>
              <Button type="button" variant="outline" size="sm" disabled={!selection.size || extracting} onClick={() => void extract([...selection], false)}>读取文件标签</Button>
              <Button type="button" variant="outline" size="sm" disabled={!selection.size || extracting} onClick={() => setConfirmDeep([...selection])}>深入读取文件标签</Button>
              <Button type="button" variant="outline" size="sm" disabled={!selection.size} onClick={() => void navigate('/library/classification' + selectedParams)}>AI 分类</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setSelection(null)}>取消</Button>
            </div>
          </section>}
          {!loading && !error && page?.items.length === 0 && <div className="grid justify-items-start gap-2 p-5 text-muted-foreground">
            {page.totalElements > 0 ? <><p>这一页已经没有歌曲</p><Button type="button" variant="outline" onClick={() => applyFilter()}>返回第一页</Button></> :
              filtered ? <><p>未找到符合条件的歌曲</p><Button type="button" variant="outline" onClick={clearFilters}>清除筛选</Button></> :
                <><p>暂无歌曲</p><Button asChild><Link to="/library/media">前往添加来源</Link></Button></>}
          </div>}
          {items.length > 0 && (view === 'covers'
            ? <SongCards items={items} tags={tagIndex} sources={sourceLabels} selection={selection} actions={actions} loading={loading} />
            : <SongTable items={items} tags={tagIndex} sources={sourceLabels} selection={selection} actions={actions} loading={loading} visible={visibleColumns} compact={compact} />)}
          {paginationTotal > 0 && <nav aria-label="歌曲分页" className="flex flex-wrap items-center justify-between gap-2 border-t border-border p-3 sm:justify-end">
            <label className="mr-auto flex items-center gap-1.5 text-sm">每页
              <select aria-label="页尾每页歌曲数" className="min-h-9 rounded-md border border-border bg-card px-2 text-sm" value={pageSize} disabled={loading}
                onChange={event => applyFilter({ size: event.target.value === '20' ? '' : event.target.value })}>
                {[20, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}
              </select>首
            </label>
            <Button type="button" variant="outline" size="sm" disabled={loading || pageIndex === 0} onClick={() => applyFilter({}, pageIndex)}><ChevronLeft aria-hidden="true" />上一页</Button>
            <NumberedPages page={pageIndex + 1} pages={totalPages} loading={loading} jump={5} onPage={number => applyFilter({}, number)} />
            <Button type="button" variant="outline" size="sm" disabled={loading || pageIndex + 1 >= totalPages} onClick={() => applyFilter({}, pageIndex + 2)}>下一页<ChevronRight aria-hidden="true" /></Button>
            <form className="flex items-center gap-1" onSubmit={event => { event.preventDefault(); const value = Number(jumpPage); if (Number.isInteger(value) && value >= 1 && value <= totalPages) applyFilter({}, value) }}>
              <input aria-label="跳至页码" className="h-9 w-16 rounded-md border border-border bg-card px-2 text-sm" type="number" min={1} max={totalPages} value={jumpPage} onChange={event => setJumpPage(event.target.value)} />
              <Button type="submit" variant="ghost" size="sm" disabled={loading || !jumpPage}>跳转</Button>
            </form>
          </nav>}
        </Card>
      </section>
      <Dialog open={confirmDeep !== null} onOpenChange={open => { if (!open) setConfirmDeep(null) }}>
        <DialogContent
          header={<DialogHeader><DialogTitle>深入读取文件标签</DialogTitle><DialogDescription>为选中的 {confirmDeep?.length ?? 0} 首歌曲执行深度提取。每首最多读取 128 MiB，尝试查找普通读取未发现的标签，耗时与网络流量会增加。</DialogDescription></DialogHeader>}
          footer={<>
            <Button type="button" variant="outline" onClick={() => setConfirmDeep(null)}>取消</Button>
            <Button type="button" disabled={extracting} onClick={() => { if (!confirmDeep) return; setConfirmDeep(null); void extract(confirmDeep, true) }}>加入提取队列</Button>
          </>}>
        </DialogContent>
      </Dialog>
      {visibleDetail?.song && (!playback || playback.detailId === visibleDetail.id) && !editingClass && !reviewId && <Suspense fallback={<p role="status">正在打开歌曲详情…</p>}>
        <SongDetailDialog key={visibleDetail.id} song={visibleDetail.song} tags={tags.values} reviewHref={actions.review(visibleDetail.song)} opener={visibleDetail.opener} onClose={closeDetail}
          onPlay={button => actions.play(visibleDetail.song!, button, visibleDetail.id)} onClassify={() => { setEditingClass(visibleDetail.id); closeDetail() }} />
      </Suspense>}
      {editingClass && <Suspense fallback={<p role="status">正在打开分类编辑…</p>}>
        <ClassificationEditor songIds={[editingClass]} onClose={() => setEditingClass(null)} onChanged={states => {
          const saved = new Map(states.map(state => [state.songId, state]))
          patchSongs(song => saved.has(song.id) ? { ...song, classification: saved.get(song.id) } : song)
          tags.retry()
        }} />
      </Suspense>}
      {playback && <Suspense fallback={<p role="status">正在打开播放器…</p>}>
        <SongPlayerDialog song={{ ...playback.song, title: songTitle(playback.song) }} sound={sound} onClose={closePlayer} />
      </Suspense>}
      {reviewId && <Suspense fallback={<p role="status">正在打开歌曲审核…</p>}>
        <SongReviewDialog key={reviewId} songId={reviewId} onClose={() => {
          const params = new URLSearchParams(searchParams)
          params.delete('reviewSongId')
          updateLocation(params)
        }} onApplied={song => patchSongs(item => item.id === song.id ? { ...item, metadata: song.metadata } : item)} />
      </Suspense>}
    </section>
  )
}
