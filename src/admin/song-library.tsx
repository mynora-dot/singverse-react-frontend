import { ChevronLeft, ChevronRight, CircleAlert, Grid2X2, List, ListChecks, RectangleHorizontal } from 'lucide-react'
import { lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useNavigation } from 'react-router'
import { AdminPage, DataPanel, FilterChip } from '@/components/admin'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { TextInput } from '@/components/workbench/fields'
import { SelectionIndicator } from '@/components/ui/selection-indicator'
import { NumberedPages } from '@/components/admin/numbered-pages'
import { detailsApi } from './modules/song-detail/api'
import { toPlayerSong, useAdminPlayer } from './player/admin-player'
import { columns, defaultColumns, SongCards, SongTable, type Column } from './song-display'
import { SongColumnsMenu, SongLibraryToolbar, SongResultCount } from './song-library-controls'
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

export function SongLibrary({ searchParams, lenses, addSource }: { searchParams: string; lenses?: ReactNode; addSource: ReactNode }) {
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
  const pendingQuery = pendingFilters && nextLocation ? new URLSearchParams(nextLocation.search) : undefined
  const viewParam = bookmarkValue(pendingQuery ?? currentQuery, 'view')
  const view = viewParam === 'covers' || viewParam === 'wide' ? viewParam : 'list'

  function setView(next: 'list' | 'covers' | 'wide') {
    const params = new URLSearchParams(pendingQuery ?? currentQuery)
    if (next === 'list') params.delete('view')
    else params.set('view', next)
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
    params.delete('lens')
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
    const size = controls.get('size')
    if (size) params.set('size', size)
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
      if (!controller.signal.aborted) setExtractionFeedback({ message: `已安排在后台读取 ${result.accepted} 个文件的歌曲信息` })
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
      params.delete('lens')
      params.set('reviewSongId', song.id)
      params.delete('detailSongId')
      return `/library/songs?${params}${hash}`
    },
  }
  const filterChips: { key: string; label: string; dimension?: string; clear: Record<string, string> }[] = []
  const selectedSearch = controls.get('search')
  const selectedPath = controls.get('q')
  if (selectedSearch) filterChips.push({ key: 'keyword', label: selectedSearch, clear: { search: '' } })
  if (selectedPath) filterChips.push({ key: 'path', label: '文件位置 · ' + selectedPath, clear: { q: '' } })
  if (sourceId) filterChips.push({ key: 'source', label: sourceLabels[sourceId] ?? '已选来源', clear: { sourceId: '' } })
  if (status !== 'ALL') filterChips.push({ key: 'status', label: recognitionLabels[status as keyof typeof recognitionLabels] ?? '文件名识别结果', clear: { status: '' } })
  for (const id of tagsSelected) {
    const tag = tagIndex.get(id)
    filterChips.push({ key: 'tag-' + id, label: tag?.name ?? '当前标签', dimension: tag?.dimension, clear: { tagIds: tagsSelected.filter(tagId => tagId !== id).join(',') } })
  }
  if (unclassified) filterChips.push({ key: 'unclassified', label: '未分类', clear: { unclassified: '' } })
  const selectedParams = selection?.size ? '?' + new URLSearchParams({ songIds: [...selection].join(',') }) : ''

  const paginationControls = paginationTotal > 0 && <nav aria-label="歌曲文件分页" className="flex flex-wrap items-center gap-x-3 gap-y-2">
    <div className="mr-auto flex flex-wrap items-center gap-x-3 gap-y-1">
      <label className="flex items-center gap-1.5 text-sm">每页
        <select aria-label="每页文件数" className="sv-field px-2" value={pageSize} disabled={loading}
          onChange={event => applyFilter({ size: event.target.value === '20' ? '' : event.target.value })}>
          {[20, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}
        </select>个文件
      </label>
      {page && items.length > 0 && (page.page > 0 || page.totalElements > items.length) && <span className="text-xs text-muted-foreground">第 {page.page * page.size + 1}–{page.page * page.size + items.length} 个文件</span>}
    </div>
    {totalPages > 1 && <>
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
    </>}
  </nav>

  return (
    <AdminPage className="sv-song-library gap-2">
      <h1 className="sr-only">歌曲文件</h1>
      {returnBatch && <Alert><AlertDescription><Button asChild variant="ghost"><Link to={'/library/songs/metadata?' + batchParams}>返回整理任务</Link></Button></AlertDescription></Alert>}
      {error && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>暂时打不开歌曲列表</AlertTitle><AlertDescription>
        <p>{error}</p><Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => reload()}>重试</Button>
      </AlertDescription></Alert>}
      {visibleDetail?.error && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertDescription>{visibleDetail.error}<Button type="button" variant="ghost" onClick={closeDetail}>关闭</Button></AlertDescription></Alert>}
      {detailId && !visibleDetail && <p role="status" className="text-sm text-muted-foreground">正在读取歌曲详情…</p>}
      {extractionFeedback && <Alert role={extractionFeedback.error ? 'alert' : 'status'} variant={extractionFeedback.error ? 'destructive' : 'default'}>
        {extractionFeedback.error && <CircleAlert aria-hidden="true" />}
        <AlertDescription>{extractionFeedback.message}</AlertDescription>
      </Alert>}
      <section className="grid min-w-0 gap-1.5" aria-labelledby={resultsId}>
        <h2 id={resultsId} className="sr-only">文件列表</h2>
        <SongLibraryFilters sources={sources} labels={sourceLabels} tags={tags} sourceId={sourceId} status={status}
          selectedTags={tagsSelected} unclassified={unclassified} onChange={applyFilter}>
          {filterTrigger => <SongLibraryToolbar lenses={lenses} shortcuts={
            <div role="group" className="sv-library-quick-filters" aria-label="歌曲快捷筛选">
              <button type="button" aria-pressed={status === 'ALL' && !unclassified} onClick={() => applyFilter({ status: '', unclassified: '', tagIds: '', q: '', sort: '' })}>全部</button>
              <button type="button" aria-pressed={status === 'REVIEW'} title={recognitionLabels.REVIEW} onClick={() => applyFilter({ status: status === 'REVIEW' ? '' : 'REVIEW' })}>识别不全</button>
              <button type="button" aria-pressed={unclassified} onClick={() => applyFilter({ unclassified: unclassified ? '' : 'true' })}>未分类</button>
            </div>
          }>
            <SongResultCount loading={loading} count={page?.totalElements} error={error} unit="个文件" />
            <select className="sv-song-toolbar-sort" aria-label="歌曲排序" title="歌曲排序" disabled={loading}
              value={controls.get('sort') ?? 'SCANNED_DESC'}
              onChange={event => applyFilter({ sort: event.target.value === 'SCANNED_DESC' ? '' : event.target.value })}>
              <option value="SCANNED_DESC">最近扫描</option><option value="UPDATED_DESC">最近更新</option>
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
                aria-label="宽屏" title="宽屏封面" aria-pressed={view === 'wide'} onClick={() => setView('wide')}>
                {view === 'wide' && <SelectionIndicator id={resultsId + '-view'} />}<RectangleHorizontal aria-hidden="true" /><span>宽屏</span></Button>
            </div>
            {view === 'list' && <SongColumnsMenu columns={columns} visible={visibleColumns} defaults={defaultColumns} onChange={setVisibleColumns}
              compact={compact} onCompactChange={setCompact} />}
            {!batchMode && <Button ref={batchEntry} type="button" variant="ghost" size="sm" className="sv-song-tool-button"
              aria-label="多选处理" title="多选处理" onClick={toggleBatchMode}>
              <ListChecks aria-hidden="true" /><span>多选处理</span>
            </Button>}
            {addSource}
          </SongLibraryToolbar>}
        </SongLibraryFilters>
        {filterChips.length > 0 && <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="当前筛选条件">
          {filterChips.map(chip => <FilterChip key={chip.key} label={chip.label} dimension={chip.dimension} onRemove={() => applyFilter(chip.clear)}>{chip.label}</FilterChip>)}
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs text-primary" onClick={clearFilters}>清除筛选</Button>
        </div>}
        {status === 'REVIEW' && <Button asChild variant="ghost" className="justify-self-start"><Link to="/library/media">设置如何从文件名认歌</Link></Button>}
        {view !== 'list' && items.length > 0 ? <div aria-busy={loading} className="grid min-w-0 gap-3">
          <SongCards items={items} tags={tagIndex} selection={selection} actions={actions} loading={loading} wide={view === 'wide'} />
          {paginationControls}
        </div> : <DataPanel className={view === 'list' ? 'sv-track-panel' : undefined} aria-busy={loading} loading={loading && !items.length} loadingLabel="正在读取歌曲文件…"
          pagination={paginationControls}>
          {!loading && !error && page?.items.length === 0 && <div className="flex flex-col items-center justify-center gap-3 py-10 text-center text-sm text-muted-foreground">
            {page.totalElements > 0 ? <><p>这一页没有文件</p><Button type="button" size="sm" variant="outline" onClick={() => applyFilter()}>返回第一页</Button></> :
              filtered ? <><p>没有符合条件的文件</p><Button type="button" size="sm" variant="outline" onClick={clearFilters}>清除筛选</Button></> :
                <><Button asChild size="sm" variant="outline"><Link to="/library/media">添加歌曲来源</Link></Button></>}
          </div>}
          {items.length > 0 && <SongTable items={items} tags={tagIndex} sources={sourceLabels} selection={selection} actions={actions} loading={loading}
            visible={visibleColumns} compact={compact} offset={pageIndex * (page?.size ?? pageSize)} pathSearch={!!filters.get('q')} />}
        </DataPanel>}
        {selection && <section className="sv-song-toolbar sv-song-batch-dock sv-admin-batch-dock sv-panel" data-batch aria-label="处理多个文件">
                <div className="sv-song-batch-selection">
                  <label>
                    <input ref={input => {
                      batchSelectAll.current = input
                      if (input) input.indeterminate = selection.size > 0 && !allSelected
                    }} type="checkbox" className="size-4 shrink-0" checked={allSelected} disabled={loading || !items.length}
                      onChange={event => setSelection(new Set(event.target.checked ? items.map(song => song.id) : []))} />
                    全选本页
                  </label>
                  <span role="status">已选 <strong className="tabular-nums">{selection.size}</strong> 个文件</span>
                  {loading && <p role="status" className="sr-only">正在读取曲库…</p>}
                </div>
                <div className="sv-song-batch-actions" role="group" aria-label="对选中的文件执行操作">
                  <Button type="button" variant="outline" size="sm" disabled={!selection.size}
                    onClick={() => void navigate('/library/songs/metadata' + selectedParams)}>查找歌曲信息</Button>
                  <Button type="button" variant="outline" size="sm" disabled={!selection.size || extracting} onClick={() => void extract([...selection], false)}>读取文件信息</Button>
                  <Button type="button" variant="outline" size="sm" disabled={!selection.size || extracting} onClick={() => setConfirmDeep([...selection])}>读取更多文件信息</Button>
                  <Button type="button" variant="outline" size="sm" disabled={!selection.size}
                    onClick={() => void navigate('/library/classification' + selectedParams)}>用 AI 分类</Button>
                </div>
                <div className="sv-song-batch-end">
                  <Button ref={batchExit} type="button" variant="ghost" size="sm" className="sv-song-batch-exit" onClick={toggleBatchMode}>退出多选</Button>
                </div>
        </section>}
      </section>
      <Dialog open={confirmDeep !== null} onOpenChange={open => { if (!open) setConfirmDeep(null) }}>
        <DialogContent
          header={<DialogHeader><DialogTitle>读取更多文件信息</DialogTitle><DialogDescription>从选中的 {confirmDeep?.length ?? 0} 个文件中多读一些内容，尝试找到歌名、歌手和封面。每个文件最多读取约 134 MB，可能需要更多时间和流量。</DialogDescription></DialogHeader>}
          footer={<>
            <Button type="button" variant="outline" onClick={() => setConfirmDeep(null)}>取消</Button>
            <Button type="button" disabled={extracting} onClick={() => { if (!confirmDeep) return; setConfirmDeep(null); void extract(confirmDeep, true) }}>开始读取</Button>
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
      {reviewId && <Suspense fallback={<p role="status">正在打开歌曲信息…</p>}>
        <SongReviewDialog key={reviewId} songId={reviewId} presentation="drawer" onClose={() => {
          const params = new URLSearchParams(searchParams)
          params.delete('reviewSongId')
          updateLocation(params)
        }} onApplied={song => patchSongs(item => item.id === song.id ? { ...item, metadata: song.metadata } : item)} />
      </Suspense>}
    </AdminPage>
  )
}
