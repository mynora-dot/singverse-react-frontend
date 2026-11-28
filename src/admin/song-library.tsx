import { ChevronLeft, ChevronRight, CircleAlert, Columns3, Grid2X2, List, ListChecks, LoaderCircle, RectangleHorizontal, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useNavigation } from 'react-router'
import { AdminPage, DataPanel } from '@/components/admin'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { TextInput } from '@/components/workbench/fields'
import { SelectionIndicator } from '@/components/ui/selection-indicator'
import { cn } from '@/lib/utils'
import { NumberedPages } from '@/components/admin/numbered-pages'
import { detailsApi } from './modules/song-detail/api'
import { toPlayerSong, useAdminPlayer } from './player/admin-player'
import { columns, defaultColumns, SongCards, SongTable, type Column } from './song-display'
import { recognitionLabels, SongLibraryFilters } from './song-library-filters'
import { bookmarkValue, pendingSongListFilters, songListFilters } from './song-library-query'
import { listSongTags, listSongs, listSourceOptions, songPageIndex, sourceOptionLabel, type MediaSong, type SongPage } from './songs-api'
import './song-library.css'

const SongDetailDialog = lazy(async () => ({ default: (await import('./modules/song-detail/song-detail-dialog')).SongDetailDialog }))
const ClassificationEditor = lazy(async () => ({ default: (await import('./modules/classification')).ClassificationEditor }))
const SongReviewDialog = lazy(async () => ({ default: (await import('./modules/song-review')).SongReviewDialog }))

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
  const filters = songListFilters(currentQuery)
  // Keep subsequent clicks based on the pending selection while the route checks the session.
  const pendingFilters = pendingSongListFilters(nextLocation)
  const controls = pendingFilters ?? filters
  const listQuery = filters.toString()
  const bookmarkedPage = songPageIndex(filters.get('page'))
  filters.delete('page')
  const paginationScope = filters.toString()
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
  const filtered = !!(filters.get('search') || filters.get('q') || filters.get('sourceId') || filters.get('tagIds'))
    || (filters.get('status') ?? 'ALL') !== 'ALL' || filters.get('unclassified') === 'true'
  const [read, setRead] = useState<{ attempt: number; keep?: string }>({ attempt: 0 })
  const [list, setList] = useState<{ query: string; page: SongPage } | null>(null)
  const [pagination, setPagination] = useState<{ scope: string; total: number }>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const viewParam = bookmarkValue(currentQuery, 'view')
  const view = viewParam === 'list' || viewParam === 'covers' ? viewParam : 'wide'

  function setView(next: 'list' | 'covers' | 'wide') {
    const params = new URLSearchParams(searchParams)
    params.set('view', next)
    updateLocation(params, false)
  }
  const [visibleColumns, setVisibleColumns] = useState<Column[]>(defaultColumns)
  const [compact, setCompact] = useState(false)
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const [extractionFeedback, setExtractionFeedback] = useState<{ message: string; error?: boolean }>()
  const [extracting, setExtracting] = useState(false)
  const [confirmDeep, setConfirmDeep] = useState<string[] | null>(null)
  const [jumpPage, setJumpPage] = useState('')
  const { play } = useAdminPlayer()
  const [detail, setDetail] = useState<{ id: string; song?: MediaSong; error?: string; opener?: HTMLButtonElement } | null>(null)
  const [editingClass, setEditingClass] = useState<string | null>(null)
  const batchEntry = useRef<HTMLButtonElement>(null)
  const batchSelectAll = useRef<HTMLInputElement>(null)
  const batchExit = useRef<HTMLButtonElement>(null)
  const returnBatchFocus = useRef(false)
  const columnsMenu = useRef<HTMLDetailsElement>(null)
  const columnsTrigger = useRef<HTMLElement>(null)
  const resultsId = useId()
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
  const batchMode = selection !== null
  const allSelected = items.length > 0 && items.every(song => selection?.has(song.id))
  const paginationTotal = page?.totalElements ?? (pagination?.scope === paginationScope ? pagination.total : 0)
  const totalPages = Math.max(1, Math.ceil(paginationTotal / (page?.size ?? pageSize)))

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
  useLayoutEffect(() => {
    if (!returnBatchFocus.current) return
    returnBatchFocus.current = false
    const selectAll = batchSelectAll.current
    const target = batchMode ? (selectAll?.disabled ? batchExit.current : selectAll) : batchEntry.current
    target?.focus({ preventScroll: true })
  }, [batchMode])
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
    reload(true)
  }

  function updateLocation(params: URLSearchParams, replace = true) {
    params.set('lens', 'songs')
    void navigate({ pathname: '/library/songs', search: params.toString(), hash }, { replace })
  }

  function applyFilter(values: Record<string, string> = {}, nextPage = 1) {
    const previous = pendingFilters?.toString() ?? listQuery
    const params = new URLSearchParams(previous)
    if (viewParam) params.set('view', viewParam)
    for (const [key, value] of Object.entries(values)) {
      if (value) params.set(key, value)
      else params.delete(key)
    }
    if (nextPage > 1) params.set('page', String(nextPage))
    else params.delete('page')
    params.sort()
    if (songListFilters(params).toString() !== previous) updateLocation(params)
    else if (!pendingFilters) reload()
  }

  function clearFilters() {
    const params = new URLSearchParams()
    if (viewParam) params.set('view', viewParam)
    for (const key of ['sort', 'size']) {
      const value = controls.get(key)
      if (value) params.set(key, value)
    }
    updateLocation(params)
  }

  function closeDetail() {
    const params = new URLSearchParams(searchParams)
    params.delete('detailSongId')
    params.delete('detailTab')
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

  function toggleBatchMode() {
    returnBatchFocus.current = true
    setSelection(current => current ? null : new Set())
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
      updateLocation(params, false)
    },
    play: (song: MediaSong) => play(toPlayerSong(song)),
    select: toggleSong,
    review: (song: MediaSong) => {
      const params = new URLSearchParams(searchParams)
      params.set('lens', 'songs')
      params.set('reviewSongId', song.id)
      params.delete('detailSongId')
      return `/library/songs?${params}${hash}`
    },
  }
  const filterChips: { key: string; label: string; dimension?: string; clear: Record<string, string> }[] = []
  const selectedSearch = controls.get('search') || controls.get('q')
  if (selectedSearch) filterChips.push({ key: 'keyword', label: selectedSearch, clear: { search: '', q: '' } })
  if (sourceId) filterChips.push({ key: 'source', label: sourceLabels[sourceId] ?? '当前来源', clear: { sourceId: '' } })
  if (status !== 'ALL') filterChips.push({ key: 'status', label: recognitionLabels[status as keyof typeof recognitionLabels] ?? '当前识别状态', clear: { status: '' } })
  for (const id of tagsSelected) {
    const tag = tagIndex.get(id)
    filterChips.push({ key: 'tag-' + id, label: tag?.name ?? '当前标签', dimension: tag?.dimension, clear: { tagIds: tagsSelected.filter(tagId => tagId !== id).join(',') } })
  }
  if (unclassified) filterChips.push({ key: 'unclassified', label: '仅未分类', clear: { unclassified: '' } })
  const selectedParams = selection?.size ? '?' + new URLSearchParams({ songIds: [...selection].join(',') }) : ''

  return (
    <AdminPage className="gap-2 sm:gap-2">
      <h1 className="sr-only">歌曲</h1>
      {returnBatch && <Alert><AlertDescription><Button asChild variant="ghost"><Link to={'/library/songs/metadata?' + batchParams}>返回批次</Link></Button></AlertDescription></Alert>}
      {error && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>曲库读取失败</AlertTitle><AlertDescription>
        <p>{error}</p><Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => reload()}>重新读取</Button>
      </AlertDescription></Alert>}
      {visibleDetail?.error && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertDescription>{visibleDetail.error}<Button type="button" variant="ghost" onClick={closeDetail}>关闭</Button></AlertDescription></Alert>}
      {detailId && !visibleDetail && <p role="status" className="text-sm text-muted-foreground">正在读取歌曲详情…</p>}
      {extractionFeedback && <Alert role={extractionFeedback.error ? 'alert' : 'status'} variant={extractionFeedback.error ? 'destructive' : 'default'}>
        {extractionFeedback.error && <CircleAlert aria-hidden="true" />}
        <AlertDescription>{extractionFeedback.message}</AlertDescription>
      </Alert>}
      <section className="grid min-w-0 gap-1.5" aria-labelledby={resultsId}>
        <h2 id={resultsId} className="sr-only">搜索结果</h2>
        <div role="group" className="sv-library-quick-filters" aria-label="歌曲快捷筛选">
          <button type="button" aria-pressed={status === 'ALL' && !unclassified} onClick={() => applyFilter({ status: '', unclassified: '' })}>全部</button>
          <button type="button" aria-pressed={status === 'REVIEW'} onClick={() => applyFilter({ status: status === 'REVIEW' ? '' : 'REVIEW' })}>待复核</button>
          <button type="button" aria-pressed={unclassified} onClick={() => applyFilter({ unclassified: unclassified ? '' : 'true' })}>仅未分类</button>
        </div>
        <SongLibraryFilters sources={sources} labels={sourceLabels} tags={tags} sourceId={sourceId} status={status}
          selectedTags={tagsSelected} unclassified={unclassified} onChange={applyFilter}>
          {filterTrigger => (
            <section className="sv-song-toolbar" aria-label="歌曲工具栏">
                <div className="sv-song-toolbar-start">
                  <p role="status" className="sv-song-toolbar-result">
                    {loading ? <><LoaderCircle className="mr-1.5 inline-block size-3.5 align-text-bottom motion-safe:animate-spin" aria-hidden="true" />正在读取曲库…</>
                      : page ? <>共 <strong className="tabular-nums">{page.totalElements.toLocaleString('zh-CN')}</strong> 首歌曲</> : error ? '读取失败' : '暂无结果'}
                  </p>
                  {!batchMode && <Button ref={batchEntry} type="button" variant="ghost" size="sm" onClick={toggleBatchMode}>
                    <ListChecks aria-hidden="true" />批量操作
                  </Button>}
                </div>
                <div className="sv-song-toolbar-controls">
                  <select className="sv-song-toolbar-sort" aria-label="歌曲排序" title="歌曲排序" disabled={loading}
                    value={controls.get('sort') ?? 'SCANNED_DESC'}
                    onChange={event => applyFilter({ sort: event.target.value === 'SCANNED_DESC' ? '' : event.target.value })}>
                    <option value="SCANNED_DESC">最近扫描</option><option value="UPDATED_DESC">最新更新</option>
                  </select>
                  {filterTrigger}
                  <div className="sv-segmented sv-song-toolbar-views" role="group" aria-label="歌曲显示方式">
                    <Button type="button" variant="ghost" size="icon"
                      aria-label="列表" title="列表" aria-pressed={view === 'list'} onClick={() => setView('list')}>
                      {view === 'list' && <SelectionIndicator id={resultsId + '-view'} />}<List aria-hidden="true" /><span>列表</span></Button>
                    <Button type="button" variant="ghost" size="icon"
                      aria-label="封面" title="封面" aria-pressed={view === 'covers'} onClick={() => setView('covers')}>
                      {view === 'covers' && <SelectionIndicator id={resultsId + '-view'} />}<Grid2X2 aria-hidden="true" /><span>封面</span></Button>
                    <Button type="button" variant="ghost" size="icon"
                      aria-label="MV 宽屏墙" title="MV 宽屏墙" aria-pressed={view === 'wide'} onClick={() => setView('wide')}>
                      {view === 'wide' && <SelectionIndicator id={resultsId + '-view'} />}<RectangleHorizontal aria-hidden="true" /><span>MV 宽屏墙</span></Button>
                    {view === 'list' && <details ref={columnsMenu} className="sv-song-columns" onKeyDown={event => {
                      if (event.key === 'Escape' && event.currentTarget.open) {
                        event.preventDefault()
                        event.stopPropagation()
                        event.currentTarget.open = false
                        columnsTrigger.current?.focus()
                      }
                    }}>
                      <summary ref={columnsTrigger} aria-label="显示列" title="显示列" className="list-none [&::-webkit-details-marker]:hidden">
                        <Columns3 className="size-4" aria-hidden="true" />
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
                  </div>
                </div>
            </section>
          )}
        </SongLibraryFilters>
        {filterChips.length > 0 && <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="当前筛选条件">
          {filterChips.map(chip => <Button key={chip.key} type="button" variant="ghost" size="sm" className="h-auto min-h-8 max-w-full rounded-full p-0"
            aria-label={`移除筛选 ${chip.label}`} onClick={() => applyFilter(chip.clear)}>
            <span data-dimension={chip.dimension} className={cn('inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs', chip.dimension ? 'sv-song-tag' : 'border-border bg-secondary/60 text-foreground')}>
              <span className="truncate">{chip.label}</span><X className="size-3 shrink-0" aria-hidden="true" />
            </span>
          </Button>)}
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs text-primary" onClick={clearFilters}>重置筛选</Button>
        </div>}
        {status === 'REVIEW' && <Button asChild variant="ghost" className="justify-self-start"><Link to="/library/media">管理文件名识别方案</Link></Button>}
        <DataPanel aria-busy={loading} loading={loading && !items.length} loadingLabel="等待曲库数据"
          pagination={paginationTotal > 0 && <nav aria-label="歌曲分页" className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="mr-auto flex flex-wrap items-center gap-x-3 gap-y-1">
              <label className="flex items-center gap-1.5 text-sm">每页
                <select aria-label="每页歌曲数" className="sv-field px-2" value={pageSize} disabled={loading}
                  onChange={event => applyFilter({ size: event.target.value === '20' ? '' : event.target.value })}>
                  {[20, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}
                </select>首
              </label>
              {page && items.length > 0 && (page.page > 0 || page.totalElements > items.length) && <span className="text-xs text-muted-foreground">第 {page.page * page.size + 1}–{page.page * page.size + items.length} 首</span>}
            </div>
            <form className="flex items-center gap-1" onSubmit={event => {
              event.preventDefault()
              const value = Number(jumpPage)
              if (Number.isInteger(value) && value >= 1 && value <= totalPages) applyFilter({}, value)
            }}>
              <TextInput aria-label="跳至页码" className="h-9 w-14 rounded-md px-2 text-sm [@media(pointer:coarse)]:h-11" type="number" min={1} max={totalPages} value={jumpPage} onChange={event => setJumpPage(event.target.value)} />
              <Button type="submit" variant="ghost" size="sm" className="max-sm:px-2" disabled={loading || !jumpPage}>跳转</Button>
            </form>
            <div className="flex w-full min-w-0 items-center justify-center gap-1 sm:w-auto sm:gap-2">
              <Button type="button" variant="outline" size="sm" aria-label="上一页" className="max-sm:min-w-11 max-sm:px-0"
                disabled={loading || pageIndex === 0} onClick={() => applyFilter({}, pageIndex)}>
                <ChevronLeft aria-hidden="true" /><span className="hidden sm:inline">上一页</span>
              </Button>
              <NumberedPages page={pageIndex + 1} pages={totalPages} loading={loading} jump={5} onPage={number => applyFilter({}, number)} />
              <Button type="button" variant="outline" size="sm" aria-label="下一页" className="max-sm:min-w-11 max-sm:px-0"
                disabled={loading || pageIndex + 1 >= totalPages} onClick={() => applyFilter({}, pageIndex + 2)}>
                <span className="hidden sm:inline">下一页</span><ChevronRight aria-hidden="true" />
              </Button>
            </div>
          </nav>}>
          {!loading && !error && page?.items.length === 0 && <div className="grid justify-items-start gap-2 p-5 text-muted-foreground">
            {page.totalElements > 0 ? <><p>这一页已经没有歌曲</p><Button type="button" variant="outline" onClick={() => applyFilter()}>返回第一页</Button></> :
              filtered ? <><p>未找到符合条件的歌曲</p><Button type="button" variant="outline" onClick={clearFilters}>清除筛选</Button></> :
                <><p>暂无歌曲</p><Button asChild><Link to="/library/media">前往添加来源</Link></Button></>}
          </div>}
          {items.length > 0 && (view !== 'list'
            ? <SongCards items={items} tags={tagIndex} selection={selection} actions={actions} loading={loading} wide={view === 'wide'} />
            : <SongTable items={items} tags={tagIndex} sources={sourceLabels} selection={selection} actions={actions} loading={loading} visible={visibleColumns} compact={compact} />)}
        </DataPanel>
        {selection && <section className="sv-song-toolbar sv-song-batch-dock sv-admin-batch-dock sv-panel" data-batch aria-label="歌曲批量操作">
                <div className="sv-song-batch-selection">
                  <label>
                    <input ref={input => {
                      batchSelectAll.current = input
                      if (input) input.indeterminate = selection.size > 0 && !allSelected
                    }} type="checkbox" className="size-4 shrink-0" checked={allSelected} disabled={loading || !items.length}
                      onChange={event => setSelection(new Set(event.target.checked ? items.map(song => song.id) : []))} />
                    全选本页
                  </label>
                  <span role="status">已选 <strong className="tabular-nums">{selection.size}</strong> 项</span>
                  {loading && <p role="status" className="sr-only">正在读取曲库…</p>}
                </div>
                <div className="sv-song-batch-actions" role="group" aria-label="批量动作">
                  <Button type="button" variant="outline" size="sm" disabled={!selection.size}
                    onClick={() => void navigate('/library/songs/metadata' + selectedParams)}>匹配歌曲资料</Button>
                  <Button type="button" variant="outline" size="sm" disabled={!selection.size || extracting} onClick={() => void extract([...selection], false)}>读取文件标签</Button>
                  <Button type="button" variant="outline" size="sm" disabled={!selection.size || extracting} onClick={() => setConfirmDeep([...selection])}>深入读取标签</Button>
                  <Button type="button" variant="outline" size="sm" disabled={!selection.size}
                    onClick={() => void navigate('/library/classification' + selectedParams)}>AI 分类</Button>
                </div>
                <div className="sv-song-batch-end">
                  <Button ref={batchExit} type="button" variant="ghost" size="sm" className="sv-song-batch-exit" onClick={toggleBatchMode}>退出批量</Button>
                </div>
        </section>}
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
      {visibleDetail?.song && !reviewId && <Suspense fallback={<p role="status">正在打开歌曲详情…</p>}>
        <SongDetailDialog key={visibleDetail.id} song={visibleDetail.song} tags={tags.values} initialTab={bookmarkValue(currentQuery, 'detailTab')} opener={visibleDetail.opener} onClose={closeDetail}
          onPlay={() => actions.play(visibleDetail.song!)} onClassify={() => setEditingClass(visibleDetail.id)}
          onApplied={song => patchSongs(item => item.id === song.id ? { ...item, metadata: song.metadata } : item)} />
      </Suspense>}
      {editingClass && <Suspense fallback={<p role="status">正在打开分类编辑…</p>}>
        <ClassificationEditor songIds={[editingClass]} onClose={() => setEditingClass(null)} onChanged={states => {
          const saved = new Map(states.map(state => [state.songId, state]))
          patchSongs(song => saved.has(song.id) ? { ...song, classification: saved.get(song.id) } : song)
          tags.retry()
        }} />
      </Suspense>}
      {reviewId && <Suspense fallback={<p role="status">正在打开歌曲审核…</p>}>
        <SongReviewDialog key={reviewId} songId={reviewId} presentation="drawer" onClose={() => {
          const params = new URLSearchParams(searchParams)
          params.delete('reviewSongId')
          updateLocation(params)
        }} onApplied={song => patchSongs(item => item.id === song.id ? { ...item, metadata: song.metadata } : item)} />
      </Suspense>}
    </AdminPage>
  )
}
