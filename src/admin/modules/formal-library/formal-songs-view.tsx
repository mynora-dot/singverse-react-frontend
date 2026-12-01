import { ChevronDown, Layers, Pencil, Play, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { detailsApi } from '@/admin/modules/song-detail/api'
import { toPlayerSong, useAdminPlayer } from '@/admin/player/admin-player'
import { TrackIdentity } from '@/admin/song-display'
import { SongColumnsMenu, SongLibraryToolbar, SongResultCount } from '@/admin/song-library-controls'
import { AdminPage, DataPanel, FilterChip } from '@/components/admin'
import { MobileCellLabel, WorkbenchTable, type WorkbenchColumn } from '@/components/admin/workbench-table'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/auth'
import { requestId } from '@/lib/request-id'
import { cn } from '@/lib/utils'
import { formalArtists, formalLibrary, formalStateLabel, formalTitle, isFormalRevisionConflict, type DifferenceItem, type FormalDetail, type FormalDocument, type FormalLocation } from './api'
import { FormalMetadataDifferences } from './metadata-differences'
import { FormalMetadataEditor } from './metadata-editor'
import { BindFile, ConfirmMediaReplacement, MoveFile, NewVersion, Versions, type MediaAction } from './operations'
import { Artwork, ErrorAlert, field, PageControls, problem, versionLabel } from './shared'
import '@/admin/song-library.css'
import './formal-library.css'

const catalogColumns = [
  { id: 'album', name: '专辑', width: 184 },
  { id: 'source', name: '资料来源', width: 144 },
  { id: 'status', name: '资料状态', width: 166 },
] as const
type CatalogColumn = (typeof catalogColumns)[number]['id']
const defaultCatalogColumns: CatalogColumn[] = ['album']
const indexWidth = 52
const minTitleWidth = 200
const actionsWidth = 286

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

export function FormalSongsView({ searchParams, mediaId, lenses, addSource }: { searchParams?: string; mediaId?: string; lenses?: ReactNode; addSource?: ReactNode }) {
  const location = useLocation()
  const navigate = useNavigate()
  const currentQuery = searchParams ?? location.search
  const query = new URLSearchParams(currentQuery)
  const querySearch = bookmarkValue(query, 'search')
  const querySource = bookmarkValue(query, 'sourceId')
  const requestedPage = Number(bookmarkValue(query, 'page'))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  const listKey = JSON.stringify([querySearch, querySource, page])
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [visibleColumns, setVisibleColumns] = useState<CatalogColumn[]>(defaultCatalogColumns)
  const [compact, setCompact] = useState(false)
  const [listSnapshot, setListSnapshot] = useState<{ key: string; items: FormalDocument[]; totalElements: number }>()
  const [sources, setSources] = useState<{ id: string; name: string }[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [listPending, setListPending] = useState(true)
  const [listError, setListError] = useState<{ key: string; message: string }>()
  const [sourceError, setSourceError] = useState('')
  const [countsError, setCountsError] = useState('')
  const [actionError, setActionError] = useState('')
  const [detailError, setDetailError] = useState('')
  const [songError, setSongError] = useState('')
  const [variantError, setVariantError] = useState('')
  const [operationError, setOperationError] = useState('')
  const [notice, setNotice] = useState('')
  const [selectedSong, setSelectedSong] = useState('')
  const [expandedId, setExpandedId] = useState('')
  const [mediaAttempt, setMediaAttempt] = useState(0)
  const [versionCounts, setVersionCounts] = useState<Record<string, number>>({})
  const [selectedVariant, setSelectedVariant] = useState('')
  const [songPage, setSongPage] = useState(0)
  const [variantPage, setVariantPage] = useState(0)
  const [songLoading, setSongLoading] = useState(false)
  const [variantLoading, setVariantLoading] = useState(false)
  const [detail, setDetail] = useState<FormalDetail | null>(null)
  const [variant, setVariant] = useState<FormalDetail | null>(null)
  const [editing, setEditing] = useState<FormalDocument | null>(null)
  const { play } = useAdminPlayer()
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
  const filterTrigger = useRef<HTMLButtonElement>(null)
  const sourceSelect = useRef<HTMLSelectElement>(null)
  const filterPanelId = useId()
  const attempts = useRef(new Map<string, { body: string; id: string }>())
  const visibleList = listSnapshot?.key === listKey ? listSnapshot : undefined
  const items = visibleList?.items ?? []
  const total = visibleList?.totalElements ?? 0
  const error = listError?.key === listKey ? listError.message : ''
  const loading = listPending || (!visibleList && !error)

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      for (const read of [songRead, variantRead, diffRead, mediaRead]) read.current?.abort()
    }
  }, [])
  useEffect(() => { latestQuery.current = currentQuery }, [currentQuery])
  useEffect(() => {
    if (filtersOpen) sourceSelect.current?.focus({ preventScroll: true })
  }, [filtersOpen])

  useEffect(() => {
    if (mediaId) return
    const request = new AbortController()
    const { signal } = request
    setListPending(true)
    setListError(undefined)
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
        setListSnapshot({ ...result, key: listKey })
      })
      .catch(reason => { if (!signal.aborted) setListError({ key: listKey, message: problem(reason, '曲库读取失败') }) })
      .finally(() => { if (!signal.aborted) setListPending(false) })
    return () => request.abort()
  }, [listAttempt, listKey, mediaId, navigate, page, querySource, querySearch])
  useEffect(() => {
    const request = new AbortController()
    void formalLibrary.sources(request.signal)
      .then(value => { if (!request.signal.aborted) { setSources(value); setSourceError('') } })
      .catch(() => { if (!request.signal.aborted) setSourceError('媒体来源读取失败，请刷新重试') })
    return () => request.abort()
  }, [sourceAttempt])
  useEffect(() => {
    if (mediaId) return
    const request = new AbortController()
    setCountsError('')
    void formalLibrary.statistics(request.signal)
      .then(value => { if (!request.signal.aborted) setCounts(value) })
      .catch(reason => { if (!request.signal.aborted) setCountsError(problem(reason, '全库统计读取失败')) })
    return () => request.abort()
  }, [countsAttempt, mediaId])

  function refreshList() {
    listRead.current?.abort()
    setListAttempt(value => value + 1)
  }

  function searchCatalog(nextPage = 1, source = querySource, keyword = querySearch) {
    const params = new URLSearchParams(currentQuery)
    params.set('lens', 'formal')
    for (const [key, value] of [['search', keyword.trim()], ['sourceId', source], ['page', nextPage > 1 ? String(nextPage) : '']]) {
      if (value) params.set(key, value)
      else params.delete(key)
    }
    const next = { pathname: '/library/songs', search: '?' + params.toString(), hash: location.hash }
    if (next.search === location.search) refreshList()
    else void navigate(next, { replace: true })
  }
  function closeFilters() {
    setFiltersOpen(false)
    filterTrigger.current?.focus({ preventScroll: true })
  }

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
  async function openSong(id: string, childPage = 0, keepSelection = false, preferredVariant?: string) {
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
    if (preferredVariant) await openVariant(preferredVariant)
    else if (retained) await openVariant(selectedVariant, variantPage, true)
    else if (variants[0]) await openVariant(variants[0].id)
    else {
      setSelectedVariant('')
      setVariant(null)
      setVariantError('')
    }
  }
  const openMediaVersion = useEffectEvent((songId: string, variantId: string) => { void openSong(songId, 0, false, variantId) })
  useEffect(() => {
    if (!mediaId) return
    const request = new AbortController()
    const { signal } = request
    setSongLoading(true)
    setSongError('')
    void formalLibrary.detail(mediaId, 0, signal).then(async ({ document: media }) => {
      if (!media.parentId) throw new Error('文件尚未关联媒体版本')
      const { document: version } = await formalLibrary.detail(media.parentId, 0, signal)
      if (!version.parentId) throw new Error('版本尚未关联正式歌曲')
      if (!signal.aborted) openMediaVersion(version.parentId, version.id)
    }).catch(reason => {
      if (signal.aborted) return
      setSongLoading(false)
      setSongError(reason instanceof ApiError && reason.status === 404 ? '此文件还没有正式歌曲资料' : problem(reason, '版本读取失败'))
    })
    return () => request.abort()
  }, [mediaId, mediaAttempt])

  useEffect(() => {
    const songs = visibleList?.items
    if (!songs?.length) return
    const request = new AbortController()
    async function readCounts() {
      for (let offset = 0; offset < songs!.length && !request.signal.aborted; offset += 5) {
        const updates = await Promise.all(songs!.slice(offset, offset + 5).map(async item => {
          const [details, differences] = await Promise.allSettled([
            formalLibrary.detail(item.id, 0, request.signal),
            formalLibrary.differences(item.id, request.signal),
          ])
          return { id: item.id, details, differences }
        }))
        if (request.signal.aborted) return
        setVersionCounts(previous => ({ ...previous, ...Object.fromEntries(updates.flatMap(({ id, details }) =>
          details.status === 'fulfilled' ? [[id, details.value.childrenPage?.totalElements ?? details.value.children.length]] : [])) }))
        setDifferenceCounts(previous => ({ ...previous, ...Object.fromEntries(updates.flatMap(({ id, differences }) =>
          differences.status === 'fulfilled' ? [[id, differences.value.items.length]] : [])) }))
      }
    }
    void readCounts()
    return () => request.abort()
  }, [visibleList])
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
    setListSnapshot(current => current && { ...current, items: current.items.map(item => item.id === document.id ? document : item) })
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
      if (!request.signal.aborted) play(toPlayerSong(result.song))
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
  function openFileDetails(id: string) {
    const params = new URLSearchParams(currentQuery)
    params.set('lens', mediaId ? params.get('lens') ?? 'songs' : 'formal')
    params.set('detailSongId', id)
    params.delete('detailTab')
    params.delete('reviewSongId')
    closeVersions()
    void navigate({ pathname: '/library/songs', search: params.toString(), hash: location.hash })
  }

  const mediaOperationFeedback = {
    busy,
    error: operationError,
    reload: operation?.requiresReload ? () => void reloadOperation() : undefined,
    latestLocation: operation?.reloaded ? latestLocation : undefined,
  }

  const forms = <>
    {mediaId && <div className="flex flex-wrap items-center gap-2">
      {detail && <Button variant="outline" size="sm" onClick={() => void inspect(detail.document)} disabled={differenceId === detail.document.id}>查看资料差异</Button>}
      {detail && <Button variant="ghost" size="sm" onClick={() => setEditing(detail.document)}>订正正式资料</Button>}
    </div>}
    {mediaId && <ErrorAlert message={actionError} />}
      {(selectedSong || mediaId) && <Versions inline={!!mediaId} detail={detail} variant={variant} selectedVariant={selectedVariant} songLoading={songLoading} variantLoading={variantLoading}
        error={detailError} songError={songError} variantError={variantError} busy={busy}
        findSource={findSource}
        onClose={closeVersions} onSongPage={nextPage => void openSong(selectedSong, nextPage)} onVariant={(id, nextPage) => void openVariant(id, nextPage)}
        onRetrySong={() => { if (selectedSong) void openSong(selectedSong, songPage, true); else setMediaAttempt(value => value + 1) }} onRetryVariant={() => void openVariant(selectedVariant, variantPage, true)}
        onNew={() => { setOperationError(''); setOperation({ action: 'create' }) }} onEdit={setEditing} onPlay={document => void preview(document)}
        onOpenFile={openFileDetails} activeMediaId={mediaId} onAction={begin} />}
      {editing && <FormalMetadataEditor key={editing.id} document={editing} onClose={() => setEditing(null)} onReloaded={onReloaded} onSaved={onSaved} />}
      {difference && <FormalMetadataDifferences document={items.find(item => item.id === difference.document.id) ?? difference.document} items={difference.items}
        onClose={() => setDifference(null)} onEdit={() => { setEditing(items.find(item => item.id === difference.document.id) ?? difference.document); setDifference(null) }} />}
      {operation?.action === 'bind' && <BindFile sources={sources} location={operation.location} {...mediaOperationFeedback} onClose={() => setOperation(null)} onSave={saveBinding} />}
      {operation?.action === 'move' && <MoveFile {...mediaOperationFeedback} onClose={() => setOperation(null)} onSave={move} />}
      {operation?.action === 'replace' && <ConfirmMediaReplacement {...mediaOperationFeedback} onClose={() => setOperation(null)} onSave={replace} />}
      {operation?.action === 'create' && <NewVersion draft={versionDraft} onChange={setVersionDraft} busy={busy} error={operationError} onClose={() => setOperation(null)} onSave={create} />}
  </>
  if (mediaId) return forms

  const shownColumns = catalogColumns.filter(column => visibleColumns.includes(column.id))
  const minWidth = indexWidth + minTitleWidth + actionsWidth + shownColumns.reduce((total, column) => total + column.width, 0)
  const tableColumns: WorkbenchColumn<FormalDocument>[] = [
    { key: 'index', title: <span title="曲目序号">#</span>, width: indexWidth, align: 'center', className: 'sv-track-cell--lead sv-formal-index',
      render: (_, __, index) => <span className="sv-track-index">{String((page - 1) * 20 + index + 1).padStart(2, '0')}</span> },
    { key: 'song', title: '歌曲 / 歌手', className: 'sv-track-cell--identity', render: (_, item) => {
      const title = formalTitle(item)
      const differences = differenceCounts[item.id]
      return <TrackIdentity title={title} artists={formalArtists(item)} onOpen={() => void openSong(item.id)}
        artwork={<Artwork cover={item.fields.cover} className="sv-track-artwork" />}
        exception={differences > 0 && <button type="button" className="sv-track-alert" disabled={differenceId === item.id}
          onClick={() => void inspect(item)}>{differences} 项差异待核对</button>} />
    } },
    ...shownColumns.map(({ id, name, width }): WorkbenchColumn<FormalDocument> => ({
      key: id, title: name, width, className: id === 'album' ? 'sv-table-desktop-cell' : 'sv-track-cell--extra',
      render: (_, item) => {
        if (id === 'album') {
          const album = typeof item.fields.album === 'string' ? item.fields.album : ''
          return <div className="sv-track-column truncate" title={album || undefined}>{album}</div>
        }
        if (id === 'source') return <div className="sv-track-column">
          <MobileCellLabel>{name}</MobileCellLabel>{formalStateLabel(item.states.title)}
        </div>
        const differences = differenceCounts[item.id]
        return <div className="sv-track-column">
          <MobileCellLabel>{name}</MobileCellLabel>
          <span>{differences === undefined ? '差异尚未读取' : differences ? `${differences} 项待核对` : '资料已保存'}</span>
          <Button type="button" variant="ghost" size="sm" disabled={differenceId === item.id}
            onClick={() => void inspect(item)}>查看差异</Button>
        </div>
      },
    })),
    { key: 'actions', title: '版本', width: actionsWidth, align: 'right', className: 'sv-track-cell--tail', render: (_, item) => {
      const expanded = expandedId === item.id
      const count = versionCounts[item.id]
      return <div className="sv-formal-track-actions">
        <button className="sv-formal-version-button" type="button" aria-label={`${expanded ? '收起' : '展开'} ${formalTitle(item)} 的版本`}
          title={count === undefined ? '查看版本' : count + ' 个版本'} aria-expanded={expanded}
          onClick={() => setExpandedId(expanded ? '' : item.id)}>
          {count === undefined ? '版本' : <>{count}<span className="sv-formal-version-unit"> 个版本</span></>}<ChevronDown aria-hidden="true" />
        </button>
        <Button type="button" variant="ghost" size="sm" className="sv-track-reveal sv-formal-track-action"
          aria-label="版本管理" title="版本管理" onClick={() => void openSong(item.id)}>
          <Layers aria-hidden="true" /><span className="sv-track-action-label">版本管理</span>
        </Button>
        <Button type="button" variant="ghost" size="sm" className="sv-track-reveal sv-formal-track-action"
          aria-label="订正资料" title="订正资料" onClick={() => setEditing(item)}>
          <Pencil aria-hidden="true" /><span className="sv-track-action-label">订正资料</span>
        </Button>
      </div>
    } },
  ]

  return (
    <AdminPage aria-label="歌曲与版本" className="sv-song-library gap-2">
      {notice && <p className="text-sm text-primary" role="status">{notice}</p>}
      <div className="grid min-w-0 gap-1.5" aria-label="正式歌曲列表">
        <div className="min-w-0" onKeyDown={event => {
          if (!filtersOpen || event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          closeFilters()
        }}>
          <SongLibraryToolbar lenses={lenses}>
            <SongResultCount loading={loading} count={total} error={error} />
            <Button ref={filterTrigger} type="button" variant="ghost" size="sm" className="sv-song-filter-trigger"
              aria-label="媒体来源筛选" aria-expanded={filtersOpen} aria-controls={filterPanelId}
              onClick={() => filtersOpen ? closeFilters() : setFiltersOpen(true)}>
              <SlidersHorizontal aria-hidden="true" />筛选
              {querySource && <span aria-hidden="true" className="sv-song-filter-badge">1</span>}
            </Button>
            <SongColumnsMenu columns={catalogColumns} visible={visibleColumns} defaults={defaultCatalogColumns}
              onChange={setVisibleColumns} compact={compact} onCompactChange={setCompact} />
            {addSource}
          </SongLibraryToolbar>
          <div className="sv-song-filter-disclosure" data-open={filtersOpen}>
            <div className="min-h-0 overflow-hidden" inert={!filtersOpen} aria-hidden={!filtersOpen}>
              <section id={filterPanelId} aria-label="媒体来源筛选" className="sv-song-filter-panel">
                <label className="grid max-w-64 gap-1 text-sm font-medium">媒体来源
                  <select ref={sourceSelect} className={cn(field, 'w-full')} value={querySource}
                    onChange={event => searchCatalog(1, event.target.value)}>
                    <option value="">全部来源</option>
                    {querySource && !sources.some(source => source.id === querySource) && <option value={querySource}>当前来源</option>}
                    {sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
                  </select>
                </label>
                {countsError && <div className="grid justify-items-start gap-2">
                  <ErrorAlert message={countsError} /><Button variant="outline" size="sm" onClick={() => setCountsAttempt(value => value + 1)}>重试全库统计</Button>
                </div>}
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <p>全库 {counts.SONG ?? '—'} 首歌曲 · {counts.VARIANT ?? '—'} 个版本 · {counts.MEDIA ?? '—'} 个媒体文件</p>
                  <Button type="button" size="sm" variant="ghost" disabled={loading} onClick={refreshList}><RefreshCw aria-hidden="true" />刷新歌曲资料</Button>
                </div>
              </section>
            </div>
          </div>
        </div>
        {(querySearch || querySource) && <div className="flex min-w-0 flex-wrap gap-1.5" role="group" aria-label="当前筛选条件">
          {querySearch && <FilterChip label={querySearch} onRemove={() => searchCatalog(1, querySource, '')}>{querySearch}</FilterChip>}
          {querySource && <FilterChip label={findSource(querySource)} onRemove={() => searchCatalog(1, '')}>{findSource(querySource)}</FilterChip>}
        </div>}
        <ErrorAlert message={error || sourceError} />
        <ErrorAlert message={actionError} />
        {error && <Button variant="outline" size="sm" className="justify-self-start" onClick={refreshList}>重试读取歌曲列表</Button>}
        {sourceError && <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setSourceAttempt(value => value + 1)}>重试媒体来源</Button>}
        <DataPanel className="sv-track-panel" aria-busy={loading} loading={loading && !items.length} loadingLabel="正在读取歌曲资料"
          empty={!items.length && !error && <Button size="sm" variant="outline" asChild><Link to="/library/media">添加歌曲来源</Link></Button>}
          pagination={total > 20 && <PageControls page={page} total={total} loading={loading} onPage={next => searchCatalog(next)} />}>
          {!!items.length && <WorkbenchTable label="歌曲与版本" scrollLabel="聚合曲目表" minWidth={minWidth}
            className="sv-track-table sv-formal-song-table" stacked compact={compact}
            tableLayout="fixed" dataSource={items} rowKey="id"
            expandable={{ showExpandColumn: false, expandedRowKeys: expandedId ? [expandedId] : [],
              expandedRowClassName: () => 'sv-formal-expanded',
              expandedRowRender: item => <VersionPreview key={item.id} songId={item.id}
                onDetails={openFileDetails}
                onManage={id => void openSong(item.id, 0, false, id)} /> }}
            columns={tableColumns} />}
        </DataPanel>
      </div>
      {forms}
    </AdminPage>
  )
}

function VersionPreview({ songId, onDetails, onManage }: { songId: string; onDetails: (mediaId: string) => void; onManage: (id: string) => void }) {
  const [detail, setDetail] = useState<FormalDetail>()
  const [page, setPage] = useState(0)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState('')
  const preview = useRef<AbortController>(null)
  const { play } = useAdminPlayer()

  useEffect(() => {
    const request = new AbortController()
    setDetail(undefined)
    setError('')
    void formalLibrary.detail(songId, page, request.signal).then(value => {
      if (!request.signal.aborted) setDetail(value)
    }, reason => { if (!request.signal.aborted) setError(problem(reason, '版本读取失败')) })
    return () => request.abort()
  }, [songId, page, attempt])
  useEffect(() => () => preview.current?.abort(), [])

  async function openMedia(variantId: string, action: 'play' | 'details') {
    preview.current?.abort()
    const request = new AbortController()
    preview.current = request
    const { signal } = request
    setBusy(variantId)
    setError('')
    try {
      for (let page = 0; ; page++) {
        const version = await formalLibrary.detail(variantId, page, signal)
        const file = version.locations?.find(item => item.state === 'PRESENT')
        if (file) {
          if (signal.aborted) return
          if (action === 'details') onDetails(file.media_id)
          else {
            const { song } = await detailsApi.load(file.media_id, signal)
            if (!signal.aborted) play(toPlayerSong(song))
          }
          return
        }
        const pagination = version.childrenPage
        if (!pagination || (page + 1) * pagination.size >= pagination.totalElements) break
      }
      if (!signal.aborted) setError('此版本暂无可播放的媒体文件')
    } catch (reason) {
      if (!signal.aborted) setError(problem(reason, '媒体读取失败'))
    } finally {
      if (!signal.aborted) setBusy('')
      if (preview.current === request) preview.current = null
    }
  }

  const versions = detail?.children.filter(item => item.type === 'VARIANT') ?? []
  return <div className="grid min-w-0 gap-2 rounded-[var(--sv-radius-md)] border border-[var(--border-subtle)] bg-[color-mix(in_oklab,var(--card)_72%,var(--muted))] p-3.5">
    <ErrorAlert message={error} />
    {!detail && (error ? <Button type="button" size="sm" variant="outline" className="justify-self-start" onClick={() => setAttempt(value => value + 1)}>重试</Button>
      : <p role="status" className="text-sm text-muted-foreground">正在读取版本…</p>)}
    {detail && !versions.length && <p className="text-sm text-muted-foreground">暂无媒体版本</p>}
    {versions.map(version =>
      <div key={version.id} className="flex min-w-0 flex-wrap items-center gap-1 border-b border-border pb-1 last:border-0">
        <strong className="mr-auto min-w-0 text-sm wrap-anywhere">{versionLabel(version)}</strong>
        <Button type="button" variant="ghost" size="sm" disabled={!!busy} onClick={() => void openMedia(version.id, 'details')}>单曲详情</Button>
        <Button type="button" variant="ghost" size="sm" disabled={!!busy} onClick={() => void openMedia(version.id, 'play')}><Play aria-hidden="true" />试听</Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onManage(version.id)}>管理文件</Button>
      </div>
    )}
    {!!detail?.childrenPage?.totalElements && detail.childrenPage.totalElements > 20 &&
      <PageControls label="展开版本分页" total={detail.childrenPage.totalElements} page={page + 1} onPage={value => setPage(value - 1)} />}
  </div>
}
