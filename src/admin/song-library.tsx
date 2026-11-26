import { ChevronLeft, ChevronRight, CircleAlert, Grid2X2, List, LoaderCircle, Plus, RefreshCw, Search } from 'lucide-react'
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { ActionsMenu } from '@/components/actions-menu'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { NumberedPages } from './modules/classification/numbered-pages'
import { detailsApi } from './modules/song-detail/api'
import { fieldClass } from './password-recovery'
import type { PlayerVolume } from './player/playback-controller'
import { columns, defaultColumns, isReviewed, needsReview, SongCards, SongTable, type Column } from './song-display'
import { listSongTags, listSongs, listSourceOptions, songPageIndex, songTagIds, songTitle, sourceOptionLabel, type MediaSong, type SongPage } from './songs-api'

const SongPlayerDialog = lazy(async () => ({ default: (await import('./player/song-player-dialog')).SongPlayerDialog }))
const SongDetailDialog = lazy(async () => ({ default: (await import('./modules/song-detail/song-detail-dialog')).SongDetailDialog }))
const ClassificationEditor = lazy(async () => ({ default: (await import('./modules/classification')).ClassificationEditor }))
const SongReviewDialog = lazy(async () => ({ default: (await import('./modules/song-review')).SongReviewDialog }))
const filterKeys = ['search', 'q', 'sourceId', 'status', 'tagIds', 'unclassified', 'sort', 'size', 'page']

function bookmarkValue(query: URLSearchParams, key: string) {
  const values = query.getAll(key)
  return values.length === 1 ? values[0] : undefined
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
  const currentQuery = new URLSearchParams(searchParams)
  // The previous frontend accepted one value per filter, including one comma-separated tag list.
  const filters = new URLSearchParams()
  for (const key of filterKeys) {
    const value = bookmarkValue(currentQuery, key)
    if (value !== undefined) filters.set(key, value)
  }
  filters.sort()
  const listQuery = filters.toString()
  const bookmarkedPage = songPageIndex(filters.get('page'))
  filters.delete('page')
  const paginationScope = filters.toString()
  const activeSearch = filters.get('search') ?? filters.get('q') ?? ''
  const activeMode = filters.has('q') && !filters.get('search') ? 'path' : 'identity'
  const sourceId = filters.get('sourceId') ?? ''
  const status = filters.get('status') ?? 'ALL'
  const unclassified = filters.get('unclassified') === 'true'
  const detailId = bookmarkValue(currentQuery, 'detailSongId')
  const reviewId = bookmarkValue(currentQuery, 'reviewSongId')
  const returnBatch = bookmarkValue(currentQuery, 'returnBatch')
  const batchParams = new URLSearchParams({ batch: returnBatch ?? '' })
  const savedBatchFilters = new URLSearchParams(bookmarkValue(currentQuery, 'returnBatchQuery'))
  for (const key of ['status', 'q', 'sort', 'page']) {
    const value = savedBatchFilters.get(key)
    if (value) batchParams.set(key, value)
  }
  const tagsSelected = [...new Set((filters.get('tagIds') ?? '').split(',').filter(Boolean))]
  const filtered = !!(filters.get('search') || filters.get('q') || sourceId || tagsSelected.length) || status !== 'ALL' || unclassified
  const [query, setQuery] = useState(activeSearch)
  const [mode, setMode] = useState<'path' | 'identity'>(activeMode)
  const [read, setRead] = useState<{ attempt: number; keep?: string }>({ attempt: 0 })
  const [list, setList] = useState<{ query: string; page: SongPage } | null>(null)
  const [pagination, setPagination] = useState<{ scope: string; total: number }>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [view, setView] = useState<'covers' | 'list'>('covers')
  const [visibleColumns, setVisibleColumns] = useState<Column[]>(defaultColumns)
  const [compact, setCompact] = useState(false)
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false)
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const [sourceQuery, setSourceQuery] = useState('')
  const [tagQuery, setTagQuery] = useState('')
  const [extractionFeedback, setExtractionFeedback] = useState<{ message: string; error?: boolean }>()
  const [extracting, setExtracting] = useState(false)
  const [confirmDeep, setConfirmDeep] = useState<string[] | null>(null)
  const [jumpPage, setJumpPage] = useState('')
  const [playback, setPlayback] = useState<{ song: MediaSong; detailId?: string } | null>(null)
  const sound = useRef<PlayerVolume | undefined>(undefined)
  const [detail, setDetail] = useState<{ id: string; song?: MediaSong; error?: string; opener?: HTMLButtonElement } | null>(null)
  const [editingClass, setEditingClass] = useState<string | null>(null)
  const moreActionsTrigger = useRef<HTMLButtonElement>(null)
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
  const sourceNeedle = sourceQuery.trim().toLowerCase()
  const sourceMatches = sources.values.filter(source => sourceLabels[source.id].toLowerCase().includes(sourceNeedle))
  const activeTags = tags.values.filter(tag => tag.active)
  const tagNeedle = tagQuery.trim().toLowerCase()
  const tagMatches = activeTags.filter(tag => [tag.name, ...(tag.aliases ?? [])].some(name => name.toLowerCase().includes(tagNeedle)))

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
    const params = new URLSearchParams(listQuery)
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
    const previous = new URLSearchParams(listQuery)
    previous.sort()
    if (params.toString() === previous.toString()) reload()
    else updateLocation(params)
  }

  function clearFilters() {
    setQuery('')
    setMode('identity')
    setSourceQuery('')
    setTagQuery('')
    const params = new URLSearchParams()
    for (const key of ['sort', 'size']) {
      const value = filters.get(key)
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
  const filterCount = Number(!!sourceId) + tagsSelected.length + Number(status !== 'ALL') + Number(unclassified)
  const formal = new URLSearchParams({ lens: 'formal' })
  if (mode === 'identity' && query.trim()) formal.set('search', query.trim())
  if (sourceId) formal.set('sourceId', sourceId)
  if (bookmarkedPage > 0) formal.set('page', String(bookmarkedPage + 1))
  const selectedParams = selection?.size ? '?' + new URLSearchParams({ songIds: [...selection].join(',') }) : ''
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); applyFilter() }

  return (
    <section className="grid min-w-0 gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">歌曲</h1>
        <div className="flex flex-wrap gap-2">
          <Button asChild><Link to="/library/media"><Plus aria-hidden="true" />添加来源</Link></Button>
          <ActionsMenu label="歌曲更多操作" triggerRef={moreActionsTrigger}>
            <Button asChild variant="ghost" className="justify-start"><Link to="/library/songs/metadata">匹配歌曲资料</Link></Button>
            <Button asChild variant="ghost" className="justify-start"><Link replace to={'/library/songs?' + formal}>歌曲资料 · 高级</Link></Button>
            {hasSummary && <Button type="button" variant="ghost" className="justify-start min-[651px]:hidden"
              aria-expanded={mobileSummaryOpen} aria-controls={summaryId} onClick={() => {
                setMobileSummaryOpen(value => !value)
                moreActionsTrigger.current?.focus({ preventScroll: true })
              }}>本页统计</Button>}
          </ActionsMenu>
        </div>
      </div>
      {returnBatch && <Alert><AlertDescription><Button asChild variant="ghost"><Link to={'/library/songs/metadata?' + batchParams}>返回批次</Link></Button></AlertDescription></Alert>}
      <div className="sv-panel grid gap-3 rounded-xl border border-border p-4" aria-label="歌曲搜索与筛选">
        <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
          <label className="grid min-w-32 gap-1 text-sm">
            <span>歌曲搜索范围</span>
            <select className={fieldClass} value={mode} onChange={event => setMode(event.target.value as typeof mode)}>
              <option value="identity">歌曲与歌手</option><option value="path">文件路径</option>
            </select>
          </label>
          <label className="grid min-w-36 grow gap-1 text-sm">
            搜索歌曲
            <input value={query} onChange={event => setQuery(event.target.value)} type="search" maxLength={200}
              placeholder={mode === 'path' ? '搜索文件名或路径' : '搜索歌名、歌手，也可输入文件名'} className={fieldClass} />
          </label>
          <Button type="submit"><Search aria-hidden="true" />搜索</Button>
        </form>
        <details className="rounded-lg border border-border px-3">
          <summary className="py-3 text-sm font-medium">来源与分类筛选{filterCount > 0 && ` · 已选 ${filterCount} 项`}</summary>
          <div className="flex flex-wrap items-start gap-3 border-t border-border pt-3 pb-4">
            <fieldset className="grid min-w-36 gap-1 text-sm">
              <legend>歌曲来源</legend>
              {(sources.values.length > 1 || sourceQuery) && <input type="search" aria-label="搜索歌曲来源" placeholder="搜索来源名称" className={fieldClass}
                value={sourceQuery} onChange={event => setSourceQuery(event.target.value)} />}
              <select aria-label="歌曲来源" className={fieldClass} value={sourceId} onChange={event => {
                setSourceQuery('')
                applyFilter({ sourceId: event.target.value })
              }}>
                <option value="">全部来源</option>
                {sourceId && !sourceMatches.some(source => source.id === sourceId) && <option value={sourceId}>{sourceLabels[sourceId] ?? '当前来源'}</option>}
                {sourceMatches.map(source => <option key={source.id} value={source.id}>{sourceLabels[source.id]}</option>)}
              </select>
              {sourceNeedle && !sourceMatches.length && <span role="status" className="text-muted-foreground">未找到匹配来源</span>}
            </fieldset>
            <label className="grid min-w-36 gap-1 text-sm">文件名识别状态
              <select className={fieldClass} value={status} onChange={event => applyFilter({ status: event.target.value === 'ALL' ? '' : event.target.value })}>
                <option value="ALL">全部识别状态</option><option value="REVIEW">文件名识别不完整</option><option value="MATCHED">无需文件名复核</option>
              </select>
            </label>
            <fieldset className="min-w-36 flex-1">
              <legend className="text-sm">分类标签</legend>
              {!!activeTags.length && <div className="flex flex-wrap gap-1">
                <input type="search" placeholder="搜索标签或别名" aria-label="搜索筛选分类标签" className={fieldClass + ' min-w-32 flex-1'} value={tagQuery} onChange={event => setTagQuery(event.target.value)} />
                {!!tagsSelected.length && <Button type="button" variant="ghost" onClick={() => applyFilter({ tagIds: '' })}>清除分类筛选</Button>}
              </div>}
              <div className="mt-1 flex max-h-36 flex-wrap gap-1 overflow-auto">
                {tagMatches.map(tag => (
                  <label key={tag.id} className="flex min-h-10 cursor-pointer items-center gap-1.5 rounded border border-border px-2 text-sm">
                    <input type="checkbox" checked={tagsSelected.includes(tag.id)} onChange={event => {
                      let value = tagsSelected.filter(id => id !== tag.id)
                      if (event.target.checked) value = [...value, tag.id]
                      applyFilter({ tagIds: value.join(',') })
                    }} />{tag.name}
                  </label>
                ))}
                {!tags.error && !tagMatches.length && <span className="py-2 text-sm text-muted-foreground">{activeTags.length ? '未找到匹配标签' : '暂无启用的分类标签'}</span>}
              </div>
            </fieldset>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={unclassified}
              onChange={event => applyFilter({ unclassified: event.target.checked ? 'true' : '' })} />仅未分类</label>
          </div>
        </details>
        {sources.error && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">{sources.error}<Button type="button" variant="ghost" size="sm" onClick={sources.retry}>重试来源</Button></div>}
        {tags.error && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">{tags.error}<Button type="button" variant="ghost" size="sm" onClick={tags.retry}>重试分类</Button></div>}
        {(filtered || query.trim()) && <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={clearFilters}>重置筛选</Button>}
      </div>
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
      <Card className="gap-0 overflow-hidden py-0" aria-busy={loading}>
        <header className="grid gap-2 border-b border-border p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-base font-semibold">搜索结果</h2>
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              {loading && <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />}
              {loading ? '正在读取曲库…' : countLabel}
            </p>
            {page && items.length > 0 && <span className="text-sm text-muted-foreground">第 {page.page * page.size + 1}–{page.page * page.size + items.length} 首</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="歌曲排序" className="min-h-9 rounded-md border border-border bg-card px-2 text-sm" disabled={loading}
              value={filters.get('sort') ?? 'SCANNED_DESC'} onChange={event => applyFilter({ sort: event.target.value === 'SCANNED_DESC' ? '' : event.target.value })}>
              <option value="SCANNED_DESC">最近扫描</option><option value="UPDATED_DESC">最新更新</option>
            </select>
            <label className="flex items-center gap-1.5 text-sm">每页
              <select aria-label="每页歌曲数" className="min-h-9 rounded-md border border-border bg-card px-2 text-sm" value={pageSize} disabled={loading}
                onChange={event => applyFilter({ size: event.target.value === '20' ? '' : event.target.value })}>
                {[20, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}
              </select>首
            </label>
            <div className="flex gap-0.5 rounded-md border border-border p-0.5" role="group" aria-label="歌曲显示方式">
              <Button type="button" variant={view === 'covers' ? 'secondary' : 'ghost'} size="sm" aria-label="封面浏览" aria-pressed={view === 'covers'} onClick={() => setView('covers')}><Grid2X2 aria-hidden="true" /></Button>
              <Button type="button" variant={view === 'list' ? 'secondary' : 'ghost'} size="sm" aria-label="列表整理" aria-pressed={view === 'list'} onClick={() => setView('list')}><List aria-hidden="true" /></Button>
            </div>
            {view === 'list' && <>
              <label className="flex min-h-10 cursor-pointer items-center gap-1.5 px-1 text-sm"><input type="checkbox" checked={compact} onChange={event => setCompact(event.target.checked)} />紧凑显示</label>
              <details>
                <summary className="rounded-md border border-border px-2 py-2 text-sm">显示列</summary>
                <div className="flex flex-wrap gap-2 pt-2">{columns.map(column => <label key={column.id} className="flex cursor-pointer items-center gap-1 text-sm">
                  <input type="checkbox" checked={visibleColumns.includes(column.id)} onChange={event => setVisibleColumns(current => event.target.checked ? [...current, column.id] : current.filter(id => id !== column.id))} />{column.name}
                </label>)}<Button type="button" variant="ghost" size="sm" onClick={() => setVisibleColumns(defaultColumns)}>恢复默认列</Button></div>
              </details>
            </>}
            {!selection && <Button type="button" variant="outline" size="sm" onClick={() => setSelection(new Set())}>批量操作</Button>}
            <Button type="button" aria-label="刷新歌曲" variant="ghost" size="sm" disabled={loading} onClick={() => reload()}><RefreshCw aria-hidden="true" />刷新</Button>
          </div>
          {hasSummary && <div id={summaryId} role="region" aria-label="当前页歌曲统计"
            className={cn('flex flex-wrap gap-3 py-2 text-xs text-muted-foreground', !mobileSummaryOpen && 'max-[651px]:hidden')}>
            <span className="font-medium">仅本页</span>
            <span>{items.filter(song => song.result.needsReview).length} 文件名识别不完整</span>
            <span>{items.filter(needsReview).length} 资料待复核</span>
            <span>{items.filter(song => song.result.parseStatus === 'SUCCESS').length} 文件名完整</span>
            <span>{items.filter(song => song.result.parseStatus === 'SKIPPED').length} 已跳过文件名识别</span>
            <span>{items.filter(isReviewed).length} 资料已确认</span>
            {tags.ready && <span>{items.filter(song => !songTagIds(song).some(id => tagIndex.get(id)?.active)).length} 未分类</span>}
          </div>}
        </header>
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
      <Dialog open={confirmDeep !== null} onOpenChange={open => { if (!open) setConfirmDeep(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>深入读取文件标签</DialogTitle><DialogDescription>为选中的 {confirmDeep?.length ?? 0} 首歌曲执行深度提取。每首最多读取 128 MiB，尝试查找普通读取未发现的标签，耗时与网络流量会增加。</DialogDescription></DialogHeader>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirmDeep(null)}>取消</Button>
            <Button type="button" disabled={extracting} onClick={() => { if (!confirmDeep) return; setConfirmDeep(null); void extract(confirmDeep, true) }}>加入提取队列</Button>
          </div>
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
