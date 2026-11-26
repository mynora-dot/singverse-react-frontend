import { FolderOpen, Plus, Search, SlidersHorizontal } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { detailsApi } from '@/admin/modules/song-detail/api'
import type { PlayerVolume } from '@/admin/player/playback-controller'
import { songTitle, type MediaSong } from '@/admin/songs-api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { requestId } from '@/lib/request-id'
import { cn } from '@/lib/utils'
import { formalArtists, formalLibrary, formalStateLabel, formalTitle, isFormalRevisionConflict, type DifferenceItem, type FormalDetail, type FormalDocument, type FormalLocation } from './api'
import { FormalMetadataDifferences } from './metadata-differences'
import { FormalMetadataEditor } from './metadata-editor'
import { BindFile, ConfirmMediaReplacement, MoveFile, NewVersion, Versions, type MediaAction } from './operations'
import { Artwork, ErrorAlert, field, PageControls, panel, problem } from './shared'

const Player = lazy(async () => ({ default: (await import('@/admin/player/song-player-dialog')).SongPlayerDialog }))

function changeDocument(value: FormalDetail | null, next: FormalDocument) {
  if (!value) return value
  return {
    ...value,
    document: value.document.id === next.id ? next : value.document,
    children: value.children.map(item => item.id === next.id ? next : item),
  }
}

function removeMedia(value: FormalDetail | null, id: string) {
  if (!value?.children.some(item => item.id === id)) return value
  const { childrenPage } = value
  return {
    ...value,
    children: value.children.filter(item => item.id !== id),
    locations: value.locations?.filter(item => item.media_id !== id),
    childrenPage: childrenPage && { ...childrenPage, totalElements: Math.max(0, childrenPage.totalElements - 1) },
  }
}

function bookmarkValue(query: URLSearchParams, name: string) {
  const [value, ...duplicates] = query.getAll(name)
  return duplicates.length ? '' : value ?? ''
}

export function FormalSongsView({ searchParams }: { searchParams?: string }) {
  const location = useLocation()
  const navigate = useNavigate()
  const currentQuery = searchParams ?? location.search
  const query = new URLSearchParams(currentQuery)
  const querySearch = bookmarkValue(query, 'search')
  const querySource = bookmarkValue(query, 'sourceId')
  const requestedPage = Number(bookmarkValue(query, 'page'))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  const [search, setSearch] = useState(querySearch)
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const [items, setItems] = useState<FormalDocument[]>([])
  const [total, setTotal] = useState(0)
  const [sources, setSources] = useState<{ id: string; name: string }[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [sourceError, setSourceError] = useState('')
  const [countsError, setCountsError] = useState('')
  const [actionError, setActionError] = useState('')
  const [detailError, setDetailError] = useState('')
  const [songError, setSongError] = useState('')
  const [variantError, setVariantError] = useState('')
  const [operationError, setOperationError] = useState('')
  const [notice, setNotice] = useState('')
  const [selectedSong, setSelectedSong] = useState('')
  const [selectedVariant, setSelectedVariant] = useState('')
  const [songPage, setSongPage] = useState(0)
  const [variantPage, setVariantPage] = useState(0)
  const [songLoading, setSongLoading] = useState(false)
  const [variantLoading, setVariantLoading] = useState(false)
  const [detail, setDetail] = useState<FormalDetail | null>(null)
  const [variant, setVariant] = useState<FormalDetail | null>(null)
  const [editing, setEditing] = useState<FormalDocument | null>(null)
  const [playing, setPlaying] = useState<MediaSong | null>(null)
  const sound = useRef<PlayerVolume | undefined>(undefined)
  const [versionDraft, setVersionDraft] = useState({ title: '', kind: 'UNKNOWN' })
  const [difference, setDifference] = useState<{ document: FormalDocument; items: DifferenceItem[] } | null>(null)
  const [differenceId, setDifferenceId] = useState('')
  const [differenceCounts, setDifferenceCounts] = useState<Record<string, number>>({})
  const [operation, setOperation] = useState<{
    action: MediaAction | 'create'
    file?: FormalDocument
    location?: FormalLocation
    requiresReload?: boolean
    reloaded?: boolean
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [listAttempt, setListAttempt] = useState(0)
  const [sourceAttempt, setSourceAttempt] = useState(0)
  const [countsAttempt, setCountsAttempt] = useState(0)
  const active = useRef(false)
  const write = useRef(false)
  const latestQuery = useRef(currentQuery)
  const listRead = useRef<AbortController | null>(null)
  const songRead = useRef<AbortController | null>(null)
  const variantRead = useRef<AbortController | null>(null)
  const diffRead = useRef<AbortController | null>(null)
  const mediaRead = useRef<AbortController | null>(null)
  const attempts = useRef(new Map<string, { body: string; id: string }>())

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      for (const read of [songRead, variantRead, diffRead, mediaRead]) read.current?.abort()
    }
  }, [])
  useEffect(() => setSearch(querySearch), [page, querySearch, querySource])
  useEffect(() => { latestQuery.current = currentQuery }, [currentQuery])

  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    setLoading(true)
    setError('')
    listRead.current = request
    void formalLibrary.list(querySearch, page - 1, querySource, signal)
      .then(result => {
        if (signal.aborted) return
        const lastPage = Math.max(1, Math.ceil(result.totalElements / 20))
        if (page > lastPage) {
          const params = new URLSearchParams(latestQuery.current)
          if (lastPage === 1) params.delete('page')
          else params.set('page', String(lastPage))
          void navigate({ search: `?${params}` }, { replace: true })
          return
        }
        setItems(result.items)
        setTotal(result.totalElements)
      })
      .catch(reason => { if (!signal.aborted) setError(problem(reason, '曲库读取失败')) })
      .finally(() => { if (!signal.aborted) setLoading(false) })
    return () => request.abort()
  }, [listAttempt, navigate, page, querySource, querySearch])
  useEffect(() => {
    const request = new AbortController()
    void formalLibrary.sources(request.signal)
      .then(value => { if (!request.signal.aborted) { setSources(value); setSourceError('') } })
      .catch(() => { if (!request.signal.aborted) setSourceError('媒体来源读取失败，请刷新重试') })
    return () => request.abort()
  }, [sourceAttempt])
  useEffect(() => {
    const request = new AbortController()
    setCountsError('')
    void formalLibrary.statistics(request.signal)
      .then(value => { if (!request.signal.aborted) setCounts(value) })
      .catch(reason => { if (!request.signal.aborted) setCountsError(problem(reason, '全库统计读取失败')) })
    return () => request.abort()
  }, [countsAttempt])

  function refreshList() {
    listRead.current?.abort()
    setListAttempt(value => value + 1)
  }

  function target(lens: string, nextPage: number, source: string) {
    const params = new URLSearchParams({ lens })
    if (search.trim()) params.set('search', search.trim())
    if (source) params.set('sourceId', source)
    if (nextPage > 1) params.set('page', String(nextPage))
    return { pathname: '/library/songs', search: `?${params}` }
  }
  function searchCatalog(nextPage = 1, source = querySource) {
    const next = target('formal', nextPage, source)
    if (next.search === location.search && !location.hash) refreshList()
    else void navigate(next, { replace: true })
  }
  function submit(event: FormEvent) { event.preventDefault(); searchCatalog() }

  async function openVariant(id: string, childPage = 0, keepFiles = false) {
    variantRead.current?.abort()
    const request = new AbortController()
    variantRead.current = request
    setSelectedVariant(id)
    setVariantPage(childPage)
    setVariantLoading(true)
    if (!keepFiles) setVariant(null)
    setDetailError('')
    setVariantError('')
    try {
      let result = await formalLibrary.detail(id, childPage, request.signal)
      const info = result.childrenPage
      if (!request.signal.aborted && info && childPage > 0 && !result.children.length) {
        const lastPage = Math.max(0, Math.ceil(info.totalElements / info.size) - 1)
        if (childPage > lastPage) {
          setVariantPage(lastPage)
          result = await formalLibrary.detail(id, lastPage, request.signal)
        }
      }
      if (!request.signal.aborted) setVariant(result)
    } catch (reason) { if (!request.signal.aborted) setVariantError(problem(reason, '版本读取失败')) }
    finally { if (!request.signal.aborted) setVariantLoading(false) }
  }
  async function openSong(id: string, childPage = 0, keepSelection = false) {
    songRead.current?.abort()
    variantRead.current?.abort()
    const request = new AbortController()
    songRead.current = request
    setSelectedSong(id)
    setSongPage(childPage)
    if (!keepSelection) {
      setSelectedVariant('')
      setDetail(null)
      setVariant(null)
      setVariantError('')
    }
    setSongLoading(true)
    setVariantLoading(false)
    setDetailError('')
    setSongError('')
    let result: FormalDetail
    try {
      result = await formalLibrary.detail(id, childPage, request.signal)
    } catch (reason) {
      if (!request.signal.aborted) setSongError(problem(reason, '歌曲资料读取失败'))
      return
    } finally { if (!request.signal.aborted) setSongLoading(false) }
    if (request.signal.aborted) return
    setDetail(result)
    const variants = result.children.filter(item => item.type === 'VARIANT')
    const retained = keepSelection && variants.some(item => item.id === selectedVariant)
    if (retained) await openVariant(selectedVariant, variantPage, true)
    else if (variants[0]) await openVariant(variants[0].id)
    else {
      setSelectedVariant('')
      setVariant(null)
      setVariantError('')
    }
  }
  function closeVersions() {
    if (write.current) return
    songRead.current?.abort()
    variantRead.current?.abort()
    mediaRead.current?.abort()
    setSelectedSong('')
    setDetail(null)
    setVariant(null)
  }

  async function inspect(document: FormalDocument) {
    diffRead.current?.abort()
    const request = new AbortController()
    diffRead.current = request
    setDifferenceId(document.id)
    setActionError('')
    try {
      const result = await formalLibrary.differences(document.id, request.signal)
      if (request.signal.aborted) return
      setDifferenceCounts(value => ({ ...value, [document.id]: result.items.length }))
      setDifference({ document, items: result.items })
    } catch (reason) { if (!request.signal.aborted) setActionError(problem(reason, '差异读取失败')) }
    finally { if (!request.signal.aborted) setDifferenceId('') }
  }
  function updateSnapshots(document: FormalDocument) {
    setItems(current => current.map(item => item.id === document.id ? document : item))
    setDetail(current => changeDocument(current, document))
    setVariant(current => changeDocument(current, document))
  }
  function onReloaded(document: FormalDocument) {
    setEditing(document)
    updateSnapshots(document)
  }
  function onSaved(document: FormalDocument) {
    setEditing(null)
    updateSnapshots(document)
    setDifferenceCounts(value => ({ ...value, [document.id]: 0 }))
    setNotice('正式资料已保存')
    refreshList()
  }
  async function preview(document: FormalDocument) {
    mediaRead.current?.abort()
    const request = new AbortController()
    mediaRead.current = request
    setDetailError('')
    try {
      const result = await detailsApi.load(document.id, request.signal)
      if (!request.signal.aborted) setPlaying(result.song)
    } catch (reason) { if (!request.signal.aborted) setDetailError(problem(reason, '媒体读取失败')) }
  }

  async function perform(key: string, values: unknown, action: (id: string) => Promise<void>, errorTarget: 'detail' | 'operation' = 'operation') {
    if (write.current) return
    const body = JSON.stringify(values)
    const previous = attempts.current.get(key)
    const id = previous?.body === body ? previous.id : requestId()
    attempts.current.set(key, { body, id })
    write.current = true
    setBusy(true)
    setOperationError('')
    setDetailError('')
    try {
      await action(id)
      attempts.current.delete(key)
    } catch (reason) {
      if (!active.current) return
      const message = problem(reason)
      if (errorTarget === 'operation') {
        setOperationError(message)
        if (isFormalRevisionConflict(reason)) setOperation(current => current?.file ? { ...current, requiresReload: true, reloaded: false } : current)
      } else if (isFormalRevisionConflict(reason)) setVariantError(message)
      else setDetailError(message)
    } finally {
      write.current = false
      if (active.current) setBusy(false)
    }
  }
  function begin(action: MediaAction, document: FormalDocument, location?: FormalLocation) {
    if (action === 'split') {
      if (!variant) return
      const base = variant.document
      void perform('split', [base.id, base.revision, document.id], async id => {
        await formalLibrary.split(base, document.id, id)
        if (!active.current) return
        setVariant(current => current?.document.id === base.id ? removeMedia(current, document.id) : current)
        setNotice('已建立新版本，请单独确认歌词时间轴和音轨')
        setCountsAttempt(value => value + 1)
        await openSong(selectedSong, songPage, true)
      }, 'detail')
      return
    }
    setOperationError('')
    setOperation({ action, file: document, location })
  }
  function findSource(id?: string | null) {
    return id ? sources.find(source => source.id === id)?.name ?? '媒体来源暂不可用' : '位置已解绑'
  }
  async function reloadOperation() {
    if (write.current || !operation?.requiresReload || !operation.file) return
    const file = operation.file
    mediaRead.current?.abort()
    const request = new AbortController()
    mediaRead.current = request
    write.current = true
    setBusy(true)
    setOperationError('')
    try {
      const latest = await formalLibrary.detail(file.id, 0, request.signal)
      if (request.signal.aborted) return
      if (latest.document.parentId !== file.parentId) {
        setOperation(null)
        refreshList()
        await openVariant(selectedVariant, variantPage, true)
        if (active.current) setDetailError('媒体文件已移到其他版本。请在对应版本中继续操作。')
        return
      }
      const location = latest.locations?.find(item => item.media_id === file.id)
      if (location?.source_id !== operation.location?.source_id) refreshList()
      setVariant(current => current && {
        ...current,
        children: current.children.map(item => item.id === file.id ? latest.document : item),
        locations: [...(current.locations ?? []).filter(item => item.media_id !== file.id), ...(location ? [location] : [])],
      })
      setOperation({ ...operation, file: latest.document, location, requiresReload: false, reloaded: true })
    } catch (reason) {
      if (!request.signal.aborted) setOperationError(problem(reason, '最新媒体资料读取失败'))
    } finally {
      write.current = false
      if (active.current) setBusy(false)
    }
  }
  function saveBinding(source: string, path: string) {
    if (!operation?.file || operation.requiresReload) return
    const file = operation.file
    void perform('bind', [file.id, file.revision, source, path], async id => {
      const result = await formalLibrary.rebind(file, source, path, id)
      if (!active.current) return
      setOperation(null)
      setNotice('文件位置已保存，后台正在核验。已有资料已保留。')
      const location = { media_id: file.id, source_id: source, relative_path: path, state: result.state }
      setVariant(current => current && {
        ...current,
        locations: [location, ...(current.locations ?? []).filter(item => item.media_id !== file.id)],
      })
      if (source !== operation.location?.source_id) refreshList()
      if (variant) await openVariant(variant.document.id, variantPage, true)
    })
  }
  function move(destination: string) {
    if (!operation?.file || operation.requiresReload) return
    const file = operation.file
    void perform('move', [file.id, file.revision, destination], async id => {
      const updated = await formalLibrary.update(file, [], destination, id)
      if (!active.current) return
      setOperation(null)
      setNotice('已调整媒体版本关联')
      setVariant(current => current?.document.id === updated.parentId ? current : removeMedia(current, file.id))
      refreshList()
      setCountsAttempt(value => value + 1)
      await openSong(selectedSong, songPage, true)
    })
  }
  function replace() {
    if (!operation?.file || operation.requiresReload) return
    const file = operation.file
    void perform('replace', [file.id, file.revision], async id => {
      await formalLibrary.replaceMedia(file, id)
      if (!active.current) return
      setVariant(current => current?.locations ? {
        ...current,
        locations: current.locations.map(location => location.media_id === file.id
          ? { ...location, source_id: null, state: 'REPLACED' } : location),
      } : current)
      setOperation(null)
      setNotice('新媒体已登记，后台正在核验')
      setCountsAttempt(value => value + 1)
      await openSong(selectedSong, songPage, true)
    })
  }
  function create(title: string, kind: string) {
    if (!detail) return
    const owner = detail.document.id
    void perform('create', [owner, title, kind], async id => {
      await formalLibrary.createVariant(owner, title, kind, id)
      if (!active.current) return
      setVersionDraft(current => ({ ...current, title: '' }))
      setOperation(null)
      setNotice('已创建新版本')
      setCountsAttempt(value => value + 1)
      await openSong(owner, songPage, true)
    })
  }
  const currentLocation = operation?.location
  const latestLocation = currentLocation?.source_id ? `${findSource(currentLocation.source_id)} / ${currentLocation.relative_path}` : '位置已解绑'
  const mediaOperationFeedback = {
    busy,
    error: operationError,
    reload: operation?.requiresReload ? () => void reloadOperation() : undefined,
    latestLocation: operation?.reloaded ? latestLocation : undefined,
  }

  return (
    <section className="grid min-w-0 gap-4" aria-label="歌曲与版本">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-2">
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">歌曲与版本</h1>
          <p className="text-sm text-muted-foreground" aria-live="polite">全库 {counts.SONG ?? '—'} 首歌曲 · {counts.VARIANT ?? '—'} 个版本 · {counts.MEDIA ?? '—'} 个媒体文件</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void navigate(target('songs', page, querySource), { replace: true })}><FolderOpen aria-hidden="true" />按文件管理与筛选</Button>
          <Button asChild><Link to="/library/media"><Plus aria-hidden="true" />添加或导入歌曲</Link></Button>
        </div>
      </header>
      {countsError && <div className="grid justify-items-start gap-2"><ErrorAlert message={countsError} /><Button variant="outline" size="sm" onClick={() => setCountsAttempt(value => value + 1)}>重试全库统计</Button></div>}
      {notice && <p className="text-sm text-primary" role="status">{notice}</p>}
      <div className={panel} aria-label="正式歌曲列表" aria-busy={loading}>
        <form className="flex flex-wrap items-end gap-2" role="search" aria-label="歌曲资料搜索与筛选" onSubmit={submit}>
          <label className="grid min-w-0 grow gap-1 text-sm">
            <span className="sr-only">搜索正式歌曲资料</span>
            <input className={field} type="search" aria-label="搜索正式歌曲资料" maxLength={200} value={search} placeholder="搜索歌名、演唱者或别名"
              onChange={event => setSearch(event.target.value)} />
          </label>
          <Button type="button" className="lg:hidden" variant="outline" aria-expanded={mobileFiltersOpen} aria-controls="formal-source-filter" onClick={() => setMobileFiltersOpen(value => !value)}>
            <SlidersHorizontal aria-hidden="true" />筛选
          </Button>
          <select id="formal-source-filter" className={cn(field, !mobileFiltersOpen && 'hidden lg:block')} aria-label="媒体来源" value={querySource}
            onChange={event => searchCatalog(1, event.target.value)}>
            <option value="">全部来源</option>
            {querySource && !sources.some(source => source.id === querySource) && <option value={querySource}>当前来源</option>}
            {sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
          </select>
          <Button type="submit" variant="outline"><Search aria-hidden="true" />搜索</Button>
        </form>
        <ErrorAlert message={error || sourceError} />
        <ErrorAlert message={actionError} />
        {error && <Button variant="outline" size="sm" className="justify-self-start" onClick={refreshList}>重试读取歌曲列表</Button>}
        {sourceError && <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setSourceAttempt(value => value + 1)}>重试媒体来源</Button>}
        {loading && !items.length ? <div className="grid gap-3" role="status" aria-label="正在读取歌曲资料">
          {Array.from({ length: 4 }, (_, index) => <div key={index} className="h-16 rounded-lg bg-muted motion-safe:animate-pulse" />)}
        </div> : !items.length && !error ? <div className="grid justify-items-center gap-3 py-8">
          <p className="text-sm text-muted-foreground">还没有符合条件的歌曲资料</p>
          <Button variant="outline" asChild><Link to="/library/media">添加媒体来源或导入资料包</Link></Button>
        </div> : !!items.length && <table role="table" aria-label="歌曲与版本" className="block w-full text-sm lg:table lg:table-fixed">
          <thead role="rowgroup" className="hidden lg:table-header-group">
            <tr role="row" className="border-b border-border text-left text-xs text-muted-foreground">
              {['歌曲', '演唱者', '资料来源', '状态', '操作'].map((name, index) =>
                <th role="columnheader" key={name} scope="col" className={cn('p-2', index === 1 || index === 2 || index === 3 ? 'w-[13%]' : index === 4 && 'w-[37%]')}>{name}</th>)}
            </tr>
          </thead>
          <tbody role="rowgroup" className="block divide-y divide-border lg:table-row-group">
            {items.map(item => <tr role="row" key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-1 py-2 lg:table-row">
              <td role="cell" className="min-w-0 lg:p-2">
                <div className="flex items-center gap-2">
                  <Artwork cover={item.fields.cover} />
                  <button type="button" className="min-h-11 min-w-0 rounded-md text-left font-semibold wrap-anywhere hover:text-primary" onClick={() => void openSong(item.id)}>{formalTitle(item)}</button>
                </div>
              </td>
              <td role="cell" className="col-start-1 row-start-2 min-w-0 pl-13 text-muted-foreground wrap-anywhere lg:p-2">{formalArtists(item)}</td>
              <td role="cell" className="col-start-1 row-start-3 pl-13 text-muted-foreground lg:p-2">{formalStateLabel(item.states.title)}</td>
              <td role="cell" className="col-start-2 row-start-1 self-center lg:p-2">
                <Badge variant={differenceCounts[item.id] ? 'outline' : 'secondary'}>{differenceCounts[item.id] ? `${differenceCounts[item.id]} 项待核对` : '资料已保存'}</Badge>
              </td>
              <td role="cell" className="col-span-2 lg:p-2">
                <div className="flex flex-wrap gap-1">
                  <Button size="sm" variant="ghost" disabled={differenceId === item.id} onClick={() => void inspect(item)}>查看差异</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(item)}>订正资料</Button>
                  <Button size="sm" variant="outline" onClick={() => void openSong(item.id)}>查看版本与文件</Button>
                </div>
              </td>
            </tr>)}
          </tbody>
        </table>}
        <PageControls page={page} total={total} loading={loading} showTotal onPage={next => searchCatalog(next)} />
      </div>
      {selectedSong && <Versions detail={detail} variant={variant} selectedVariant={selectedVariant} songLoading={songLoading} variantLoading={variantLoading}
        error={detailError} songError={songError} variantError={variantError} busy={busy}
        findSource={findSource}
        onClose={closeVersions} onSongPage={nextPage => void openSong(selectedSong, nextPage)} onVariant={(id, nextPage) => void openVariant(id, nextPage)}
        onRetrySong={() => void openSong(selectedSong, songPage, true)} onRetryVariant={() => void openVariant(selectedVariant, variantPage, true)}
        onNew={() => { setOperationError(''); setOperation({ action: 'create' }) }} onEdit={setEditing} onPlay={document => void preview(document)} onAction={begin} />}
      {editing && <FormalMetadataEditor key={editing.id} document={editing} onClose={() => setEditing(null)} onReloaded={onReloaded} onSaved={onSaved} />}
      {difference && <FormalMetadataDifferences document={items.find(item => item.id === difference.document.id) ?? difference.document} items={difference.items}
        onClose={() => setDifference(null)} onEdit={() => { setEditing(items.find(item => item.id === difference.document.id) ?? difference.document); setDifference(null) }} />}
      {operation?.action === 'bind' && <BindFile sources={sources} location={operation.location} {...mediaOperationFeedback} onClose={() => setOperation(null)} onSave={saveBinding} />}
      {operation?.action === 'move' && <MoveFile {...mediaOperationFeedback} onClose={() => setOperation(null)} onSave={move} />}
      {operation?.action === 'replace' && <ConfirmMediaReplacement {...mediaOperationFeedback} onClose={() => setOperation(null)} onSave={replace} />}
      {operation?.action === 'create' && <NewVersion draft={versionDraft} onChange={setVersionDraft} busy={busy} error={operationError} onClose={() => setOperation(null)} onSave={create} />}
      {playing && <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">正在打开播放器…</p>}><Player song={{ ...playing, title: songTitle(playing) }} sound={sound} onClose={() => setPlaying(null)} /></Suspense>}
    </section>
  )
}
