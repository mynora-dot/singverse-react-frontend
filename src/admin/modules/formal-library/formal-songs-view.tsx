import { ChevronDown, CircleAlert, Grid2X2, Layers, List, ListChecks, Pencil, Play, RectangleHorizontal } from 'lucide-react'
import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { detailsApi } from '@/admin/modules/song-detail/api'
import { toPlayerSong, useAdminPlayer } from '@/admin/player/admin-player'
import { TrackIdentity } from '@/admin/song-display'
import { SongColumnsMenu, SongLibraryToolbar, SongResultCount } from '@/admin/song-library-controls'
import { recognitionLabels, SongLibraryFilters } from '@/admin/song-library-filters'
import { listSongTags, listSourceOptions, sourceOptionLabel, type SongTag, type SourceOption } from '@/admin/songs-api'
import { AdminPage, DataPanel, FilterChip } from '@/components/admin'
import { MobileCellLabel, WorkbenchTable, type WorkbenchColumn } from '@/components/admin/workbench-table'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SelectionIndicator } from '@/components/ui/selection-indicator'
import { ApiError } from '@/lib/auth'
import { requestId } from '@/lib/request-id'
import { formalArtists, formalLibrary, formalStateLabel, formalTitle, isFormalRevisionConflict, type DifferenceItem, type FormalDetail, type FormalDocument, type FormalLocation } from './api'
import { FormalSongCards } from './formal-song-cards'
import { FormalMetadataDifferences } from './metadata-differences'
import { FormalMetadataEditor } from './metadata-editor'
import { BindFile, ConfirmMediaReplacement, MoveFile, NewVersion, Versions, type MediaAction } from './operations'
import { Artwork, ErrorAlert, PageControls, problem, versionLabel } from './shared'
import { extractMediaSummary, type SongMediaSummary } from './song-media-summary'
import '@/admin/song-library.css'
import './formal-library.css'

const catalogColumns = [
  { id: 'album', name: '专辑', width: 184 },
  { id: 'source', name: '资料来源', width: 144 },
  { id: 'status', name: '歌曲信息状态', width: 166 },
] as const
type CatalogColumn = (typeof catalogColumns)[number]['id']
const defaultCatalogColumns: CatalogColumn[] = ['album']
const indexWidth = 52
const minTitleWidth = 200
const specsWidth = 118
const durationWidth = 76
const actionsWidth = 252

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
  const viewParam = bookmarkValue(query, 'view')
  const view: 'list' | 'covers' | 'wide' = viewParam === 'covers' || viewParam === 'wide' ? viewParam : 'list'
  const requestedPage = Number(bookmarkValue(query, 'page'))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  const listKey = JSON.stringify([querySearch, querySource, page])
  const [visibleColumns, setVisibleColumns] = useState<CatalogColumn[]>(defaultCatalogColumns)
  const [compact, setCompact] = useState(false)
  const [listSnapshot, setListSnapshot] = useState<{ key: string; items: FormalDocument[]; totalElements: number }>()
  const [sources, setSources] = useState<SourceOption[]>([])
  const [sourcesReady, setSourcesReady] = useState(false)
  const [tags, setTags] = useState<SongTag[]>([])
  const [tagsReady, setTagsReady] = useState(false)
  const [tagsError, setTagsError] = useState('')
  const [listPending, setListPending] = useState(true)
  const [listError, setListError] = useState<{ key: string; message: string }>()
  const [sourceError, setSourceError] = useState('')
  const [actionError, setActionError] = useState('')
  const [detailError, setDetailError] = useState('')
  const [songError, setSongError] = useState('')
  const [variantError, setVariantError] = useState('')
  const [operationError, setOperationError] = useState('')
  const [notice, setNotice] = useState('')
  const [selectedSong, setSelectedSong] = useState('')
  const [expandedId, setExpandedId] = useState('')
  const [mediaAttempt, setMediaAttempt] = useState(0)
  const [summaries, setSummaries] = useState<Record<string, SongMediaSummary>>({})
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
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const [extractionFeedback, setExtractionFeedback] = useState<{ message: string; error?: boolean }>()
  const [extracting, setExtracting] = useState(false)
  const [confirmDeep, setConfirmDeep] = useState<string[] | null>(null)
  const [resolvingBatch, setResolvingBatch] = useState(false)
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
  const [tagAttempt, setTagAttempt] = useState(0)
  const active = useRef(false)
  const write = useRef(false)
  const latestQuery = useRef(currentQuery)
  const listRead = useRef<AbortController | null>(null)
  const songRead = useRef<AbortController | null>(null)
  const variantRead = useRef<AbortController | null>(null)
  const diffRead = useRef<AbortController | null>(null)
  const mediaRead = useRef<AbortController | null>(null)
  const extraction = useRef<AbortController | null>(null)
  const batchEntry = useRef<HTMLButtonElement>(null)
  const batchSelectAll = useRef<HTMLInputElement>(null)
  const batchExit = useRef<HTMLButtonElement>(null)
  const returnBatchFocus = useRef(false)
  const viewGroupId = useId()
  const attempts = useRef(new Map<string, { body: string; id: string }>())
  const visibleList = listSnapshot?.key === listKey ? listSnapshot : undefined
  const items = visibleList?.items ?? []
  const total = visibleList?.totalElements ?? 0
  const error = listError?.key === listKey ? listError.message : ''
  const loading = listPending || (!visibleList && !error)
  const batchMode = selection !== null
  const allSelected = items.length > 0 && items.every(song => selection?.has(song.id))
  const sourceLabels = useMemo(
    () => Object.fromEntries(sources.map(source => [source.id, sourceOptionLabel(source, sources)])),
    [sources],
  )

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      for (const read of [songRead, variantRead, diffRead, mediaRead, extraction]) read.current?.abort()
    }
  }, [])
  useEffect(() => { latestQuery.current = currentQuery }, [currentQuery])
  useLayoutEffect(() => {
    if (!returnBatchFocus.current) return
    returnBatchFocus.current = false
    const selectAll = batchSelectAll.current
    const target = batchMode ? (selectAll?.disabled ? batchExit.current : selectAll) : batchEntry.current
    target?.focus({ preventScroll: true })
  }, [batchMode])

  useEffect(() => {
    if (mediaId) return
    const request = new AbortController()
    const { signal } = request
    setListPending(true)
    setListError(undefined)
    setSelection(current => current && new Set())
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
    void listSourceOptions(request.signal)
      .then(value => { if (!request.signal.aborted) { setSources(value); setSourcesReady(true); setSourceError('') } })
      .catch(() => { if (!request.signal.aborted) setSourceError('暂时无法读取歌曲来源，请重试') })
    return () => request.abort()
  }, [sourceAttempt])
  useEffect(() => {
    if (mediaId) return
    const request = new AbortController()
    setTagsError('')
    void listSongTags(request.signal)
      .then(value => { if (!request.signal.aborted) { setTags(value); setTagsReady(true) } })
      .catch(reason => { if (!request.signal.aborted) setTagsError(problem(reason, '暂时无法读取分类标签')) })
    return () => request.abort()
  }, [tagAttempt, mediaId])

  function refreshList() {
    listRead.current?.abort()
    setListAttempt(value => value + 1)
  }

  function applyFilter(values: Record<string, string> = {}, nextPage = 1) {
    const params = new URLSearchParams(currentQuery)
    params.delete('lens')
    for (const [key, value] of Object.entries(values)) {
      if (value) params.set(key, value)
      else params.delete(key)
    }
    if (nextPage > 1) params.set('page', String(nextPage))
    else params.delete('page')
    const search = params.toString()
    const next = { pathname: '/library/songs', search: search ? '?' + search : '', hash: location.hash }
    if (next.search === location.search) refreshList()
    else void navigate(next, { replace: true })
  }

  function setView(next: 'list' | 'covers' | 'wide') {
    const params = new URLSearchParams(currentQuery)
    params.delete('lens')
    if (next === 'list') params.delete('view')
    else params.set('view', next)
    const search = params.toString()
    void navigate({ pathname: '/library/songs', search: search ? '?' + search : '', hash: location.hash }, { replace: false })
  }

  function searchCatalog(nextPage = 1, source = querySource, keyword = querySearch) {
    applyFilter({ search: keyword.trim(), sourceId: source }, nextPage)
  }

  function toggleSongSelection(songId: string, checked: boolean) {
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
      if (!media.parentId) throw new Error('这个文件还没有归到任何歌曲版本')
      const { document: version } = await formalLibrary.detail(media.parentId, 0, signal)
      if (!version.parentId) throw new Error('这个版本还没有归到任何歌曲')
      if (!signal.aborted) openMediaVersion(version.parentId, version.id)
    }).catch(reason => {
      if (signal.aborted) return
      setSongLoading(false)
      setSongError(reason instanceof ApiError && reason.status === 404 ? '还没有为这个文件保存歌曲信息' : problem(reason, '版本读取失败'))
    })
    return () => request.abort()
  }, [mediaId, mediaAttempt])

  useEffect(() => {
    const songs = visibleList?.items
    if (!songs?.length) return
    const request = new AbortController()
    async function readSummaries() {
      for (let offset = 0; offset < songs!.length && !request.signal.aborted; offset += 5) {
        const updates = await Promise.all(songs!.slice(offset, offset + 5).map(async item => {
          const [details, differences] = await Promise.allSettled([
            formalLibrary.detail(item.id, 0, request.signal),
            formalLibrary.differences(item.id, request.signal),
          ])
          let summary: SongMediaSummary | undefined
          if (details.status === 'fulfilled') {
            const firstVariant = details.value.children.find(child => child.type === 'VARIANT')
            let firstVariantDetail: FormalDetail | undefined
            if (firstVariant) {
              try {
                firstVariantDetail = await formalLibrary.detail(firstVariant.id, 0, request.signal)
              } catch { /* Variant detail is best-effort for list summary. */ }
            }
            summary = extractMediaSummary(item, details.value, firstVariantDetail)
          }
          return { id: item.id, summary, differences }
        }))
        if (request.signal.aborted) return
        setSummaries(previous => ({ ...previous, ...Object.fromEntries(updates.flatMap(({ id, summary }) =>
          summary ? [[id, summary]] : [])) }))
        setDifferenceCounts(previous => ({ ...previous, ...Object.fromEntries(updates.flatMap(({ id, differences }) =>
          differences.status === 'fulfilled' ? [[id, differences.value.items.length]] : [])) }))
      }
    }
    void readSummaries()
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
    setNotice('已保存修改')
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
        await openSong(selectedSong, songPage, true)
      }, 'detail')
      return
    }
    setOperationError('')
    setOperation({ action, file: document, location })
  }
  function findSource(id?: string | null) {
    return id ? sources.find(source => source.id === id)?.name ?? '歌曲来源暂不可用' : '还没有文件位置'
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
      await openSong(owner, songPage, true)
    })
  }
  const currentLocation = operation?.location
  const latestLocation = currentLocation?.source_id ? `${findSource(currentLocation.source_id)} / ${currentLocation.relative_path}` : '还没有文件位置'
  function openFileDetails(id: string) {
    const params = new URLSearchParams(currentQuery)
    params.delete('lens')
    params.set('detailSongId', id)
    params.delete('detailTab')
    params.delete('reviewSongId')
    closeVersions()
    void navigate({ pathname: '/library/songs', search: params.toString(), hash: location.hash })
  }

  async function resolvePrimaryMediaId(songId: string, signal?: AbortSignal): Promise<string | undefined> {
    const cached = summaries[songId]?.primaryMediaId
    if (cached) return cached
    const songDetail = await formalLibrary.detail(songId, 0, signal)
    const variants = songDetail.children.filter(child => child.type === 'VARIANT')
    for (const v of variants) {
      const vDetail = await formalLibrary.detail(v.id, 0, signal)
      const present = vDetail.locations?.find(loc => loc.state === 'PRESENT')
      if (present) return present.media_id
    }
    return undefined
  }

  async function playSong(item: FormalDocument) {
    mediaRead.current?.abort()
    const request = new AbortController()
    mediaRead.current = request
    setActionError('')
    try {
      const targetMediaId = await resolvePrimaryMediaId(item.id, request.signal)
      if (request.signal.aborted) return
      if (!targetMediaId) {
        setActionError(`「${formalTitle(item)}」还没有可播放的文件`)
        return
      }
      const { song } = await detailsApi.load(targetMediaId, request.signal)
      if (!request.signal.aborted) play(toPlayerSong(song))
    } catch (reason) {
      if (!request.signal.aborted) setActionError(problem(reason, '媒体读取失败'))
    }
  }

  function openSongDetail(item: FormalDocument) {
    const primary = summaries[item.id]?.primaryMediaId
    if (primary) openFileDetails(primary)
    else void openSong(item.id)
  }

  async function resolveSelectedMediaIds(): Promise<string[]> {
    if (!selection?.size) return []
    setResolvingBatch(true)
    setActionError('')
    try {
      const ids = new Set<string>()
      for (const songId of selection) {
        const cached = summaries[songId]?.mediaIds
        if (cached?.length) {
          for (const id of cached) ids.add(id)
        } else {
          const resolved = await resolvePrimaryMediaId(songId)
          if (resolved) ids.add(resolved)
        }
      }
      return [...ids]
    } catch (reason) {
      setActionError(problem(reason, '无法获取选中歌曲的文件信息'))
      return []
    } finally {
      if (active.current) setResolvingBatch(false)
    }
  }

  async function extractSelected(deep: boolean, preResolved?: string[]) {
    if (extraction.current) return
    const ids = preResolved ?? await resolveSelectedMediaIds()
    if (!ids.length) {
      if (!preResolved) setExtractionFeedback({ error: true, message: '选中的歌曲暂无关联文件' })
      return
    }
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

  async function navigateWithSelectedFiles(path: string) {
    const ids = await resolveSelectedMediaIds()
    if (!ids.length) {
      setActionError('选中的歌曲暂无可处理的关联文件')
      return
    }
    void navigate(`${path}?${new URLSearchParams({ songIds: ids.join(',') })}`)
  }

  const mediaOperationFeedback = {
    busy,
    error: operationError,
    reload: operation?.requiresReload ? () => void reloadOperation() : undefined,
    latestLocation: operation?.reloaded ? latestLocation : undefined,
  }

  const forms = <>
    {mediaId && <div className="flex flex-wrap items-center gap-2">
      {detail && <Button variant="outline" size="sm" onClick={() => void inspect(detail.document)} disabled={differenceId === detail.document.id}>对比歌曲信息</Button>}
      {detail && <Button variant="ghost" size="sm" onClick={() => setEditing(detail.document)}>编辑歌曲信息</Button>}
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
  const minWidth = indexWidth + minTitleWidth + specsWidth + durationWidth + actionsWidth + shownColumns.reduce((sum, column) => sum + column.width, 0)
  const tableColumns: WorkbenchColumn<FormalDocument>[] = [
    { key: 'index', title: selection ? <span className="sr-only">选择</span> : <span title="曲目序号">#</span>, width: indexWidth, align: 'center', className: 'sv-track-cell--lead',
      render: (_, item, index) => {
        const title = formalTitle(item)
        return selection ? <label className="sv-track-select">
          <input type="checkbox" className="size-4 accent-primary" aria-label={`选择 ${title}`} checked={selection.has(item.id)}
            onChange={event => toggleSongSelection(item.id, event.target.checked)} />
        </label> : <button type="button" className="sv-track-number" aria-label={`播放 ${title}`} title="播放" disabled={loading}
          onClick={() => void playSong(item)}>
          <span aria-hidden="true">{String((page - 1) * 20 + index + 1).padStart(2, '0')}</span>
          <Play className="size-3.5 fill-current" aria-hidden="true" />
        </button>
      } },
    { key: 'song', title: '歌曲 / 歌手', className: 'sv-track-cell--identity', render: (_, item) => {
      const title = formalTitle(item)
      const differences = differenceCounts[item.id]
      const album = typeof item.fields.album === 'string' ? item.fields.album : undefined
      return <TrackIdentity title={title} artists={formalArtists(item)} collection={album} onOpen={() => openSongDetail(item)}
        artwork={<button type="button" className="sv-track-cover-button" aria-label={`通过封面播放 ${title}`} title="播放"
          disabled={loading} tabIndex={selection ? 0 : -1} onClick={() => void playSong(item)}>
          <Artwork cover={item.fields.cover} className="sv-track-artwork" />
          <span className="sv-track-cover-play"><Play className="size-3.5 fill-current" aria-hidden="true" /></span>
        </button>}
        exception={differences > 0 && <button type="button" className="sv-track-alert" disabled={differenceId === item.id}
          onClick={() => void inspect(item)}>{differences} 项信息待核对</button>} />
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
          <span>{differences === undefined ? '等待对比' : differences ? `${differences} 项待核对` : '资料已保存'}</span>
          <Button type="button" variant="ghost" size="sm" disabled={differenceId === item.id}
            onClick={() => void inspect(item)}>对比信息</Button>
        </div>
      },
    })),
    { key: 'specs', title: '音视频信息', width: specsWidth, className: 'sv-table-desktop-cell',
      render: (_, item) => {
        const specs = summaries[item.id]?.specs
        return specs ? <span className="sv-track-spec" title={specs}>{specs}</span> : null
      } },
    { key: 'duration', title: <span className="sv-track-time-heading">时长</span>, width: durationWidth, align: 'right', className: 'sv-table-desktop-cell',
      render: (_, item) => {
        const duration = summaries[item.id]?.duration
        return <span className="sv-track-time" aria-label={duration ? undefined : '时长未知'}>{duration ?? '—'}</span>
      } },
    { key: 'actions', title: '版本', width: actionsWidth, align: 'right', className: 'sv-track-cell--tail', render: (_, item) => {
      const expanded = expandedId === item.id
      const count = summaries[item.id]?.versionCount
      return <div className="sv-formal-track-actions">
        <button className="sv-formal-version-button" type="button" aria-label={`${expanded ? '收起' : '展开'} ${formalTitle(item)} 的版本`}
          title={count === undefined ? '查看版本' : count + ' 个版本'} aria-expanded={expanded}
          onClick={() => setExpandedId(expanded ? '' : item.id)}>
          {count === undefined ? '版本' : <>{count}<span className="sv-formal-version-unit"> 个版本</span></>}<ChevronDown aria-hidden="true" />
        </button>
        <Button type="button" variant="ghost" size="sm" className="sv-track-reveal sv-formal-track-action"
          aria-label="管理版本" title="管理版本" onClick={() => void openSong(item.id)}>
          <Layers aria-hidden="true" /><span className="sv-track-action-label">管理版本</span>
        </Button>
        <Button type="button" variant="ghost" size="sm" className="sv-track-reveal sv-formal-track-action"
          aria-label="编辑信息" title="编辑信息" onClick={() => setEditing(item)}>
          <Pencil aria-hidden="true" /><span className="sv-track-action-label">编辑信息</span>
        </Button>
      </div>
    } },
  ]

  const paginationControls = total > 20 ? <PageControls page={page} total={total} loading={loading} onPage={next => searchCatalog(next)} /> : undefined
  const batchBusy = extracting || resolvingBatch

  return (
    <AdminPage aria-label="曲库" className="sv-song-library gap-2">
      {notice && <p className="text-sm text-primary" role="status">{notice}</p>}
      {extractionFeedback && <Alert role={extractionFeedback.error ? 'alert' : 'status'} variant={extractionFeedback.error ? 'destructive' : 'default'}>
        {extractionFeedback.error && <CircleAlert aria-hidden="true" />}
        <AlertDescription>{extractionFeedback.message}</AlertDescription>
      </Alert>}
      <div className="grid min-w-0 gap-1.5" aria-label="歌曲列表">
        <SongLibraryFilters
          sources={{ values: sources, ready: sourcesReady, error: sourceError, retry: () => setSourceAttempt(value => value + 1) }}
          labels={sourceLabels}
          tags={{ values: tags, ready: tagsReady, error: tagsError, retry: () => setTagAttempt(value => value + 1) }}
          sourceId={querySource}
          status="ALL"
          selectedTags={[]}
          unclassified={false}
          onChange={values => applyFilter(values)}
        >
          {filterTrigger => <SongLibraryToolbar lenses={lenses} shortcuts={
            <div role="group" className="sv-library-quick-filters" aria-label="歌曲快捷筛选">
              <button type="button" aria-pressed={true} onClick={() => applyFilter({ status: '', unclassified: '' })}>全部</button>
              <button type="button" aria-pressed={false} title={recognitionLabels.REVIEW} onClick={() => applyFilter({ status: 'REVIEW', unclassified: '' })}>识别不全</button>
              <button type="button" aria-pressed={false} onClick={() => applyFilter({ unclassified: 'true', status: '' })}>未分类</button>
            </div>
          }>
            <SongResultCount loading={loading} count={total} error={error} />
            <select className="sv-song-toolbar-sort" aria-label="歌曲排序" title="歌曲排序" disabled={loading}
              value="SCANNED_DESC"
              onChange={event => applyFilter({ sort: event.target.value === 'SCANNED_DESC' ? '' : event.target.value })}>
              <option value="SCANNED_DESC">最近扫描</option>
              <option value="UPDATED_DESC">最近更新</option>
            </select>
            {filterTrigger}
            <div className="sv-segmented sv-song-toolbar-views" role="group" aria-label="歌曲显示方式">
              <Button type="button" variant="ghost" size="icon"
                aria-label="列表" title="列表" aria-pressed={view === 'list'} onClick={() => setView('list')}>
                {view === 'list' && <SelectionIndicator id={viewGroupId + '-view'} />}<List aria-hidden="true" /><span>列表</span></Button>
              <Button type="button" variant="ghost" size="icon"
                aria-label="封面" title="封面" aria-pressed={view === 'covers'} onClick={() => setView('covers')}>
                {view === 'covers' && <SelectionIndicator id={viewGroupId + '-view'} />}<Grid2X2 aria-hidden="true" /><span>封面</span></Button>
              <Button type="button" variant="ghost" size="icon"
                aria-label="宽屏" title="宽屏封面" aria-pressed={view === 'wide'} onClick={() => setView('wide')}>
                {view === 'wide' && <SelectionIndicator id={viewGroupId + '-view'} />}<RectangleHorizontal aria-hidden="true" /><span>宽屏</span></Button>
            </div>
            {view === 'list' && <SongColumnsMenu columns={catalogColumns} visible={visibleColumns} defaults={defaultCatalogColumns}
              onChange={setVisibleColumns} compact={compact} onCompactChange={setCompact} />}
            {!batchMode && <Button ref={batchEntry} type="button" variant="ghost" size="sm" className="sv-song-tool-button"
              aria-label="多选处理" title="多选处理" onClick={toggleBatchMode}>
              <ListChecks aria-hidden="true" /><span>多选处理</span>
            </Button>}
            {addSource}
          </SongLibraryToolbar>}
        </SongLibraryFilters>
        {(querySearch || querySource) && <div className="flex min-w-0 flex-wrap gap-1.5" role="group" aria-label="当前筛选条件">
          {querySearch && <FilterChip label={querySearch} onRemove={() => searchCatalog(1, querySource, '')}>{querySearch}</FilterChip>}
          {querySource && <FilterChip label={findSource(querySource)} onRemove={() => searchCatalog(1, '')}>{findSource(querySource)}</FilterChip>}
        </div>}
        <ErrorAlert message={error || sourceError} />
        <ErrorAlert message={actionError} />
        {error && <Button variant="outline" size="sm" className="justify-self-start" onClick={refreshList}>重试读取歌曲列表</Button>}
        {sourceError && <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setSourceAttempt(value => value + 1)}>重新加载来源</Button>}
        {view !== 'list' && items.length > 0 ? <div aria-busy={loading} className="grid min-w-0 gap-3">
          <FormalSongCards
            items={items}
            summaries={summaries}
            differenceCounts={differenceCounts}
            selection={selection}
            loading={loading}
            wide={view === 'wide'}
            onOpen={openSongDetail}
            onPlay={item => void playSong(item)}
            onEdit={setEditing}
            onManageVersions={item => void openSong(item.id)}
            onInspectDiff={item => void inspect(item)}
            onSelect={toggleSongSelection}
          />
          {paginationControls}
        </div> : <DataPanel className="sv-track-panel" aria-busy={loading} loading={loading && !items.length} loadingLabel="正在读取歌曲资料"
          empty={!items.length && !error && <Button size="sm" variant="outline" asChild><Link to="/library/media">添加歌曲来源</Link></Button>}
          pagination={paginationControls}>
          {!!items.length && <WorkbenchTable label="歌曲与版本" scrollLabel="歌曲与版本表" minWidth={minWidth}
            className="sv-track-table sv-formal-song-table" stacked compact={compact}
            tableLayout="fixed" dataSource={items} rowKey="id"
            rowClassName={song => selection?.has(song.id) ? 'sv-row-selected' : ''}
            expandable={{ showExpandColumn: false, expandedRowKeys: expandedId ? [expandedId] : [],
              expandedRowClassName: () => 'sv-formal-expanded',
              expandedRowRender: item => <VersionPreview key={item.id} songId={item.id}
                onDetails={openFileDetails}
                onManage={id => void openSong(item.id, 0, false, id)} /> }}
            columns={tableColumns} />}
        </DataPanel>}
        {selection && <section className="sv-song-toolbar sv-song-batch-dock sv-admin-batch-dock sv-panel" data-batch aria-label="处理多首歌曲">
          <div className="sv-song-batch-selection">
            <label>
              <input ref={input => {
                batchSelectAll.current = input
                if (input) input.indeterminate = selection.size > 0 && !allSelected
              }} type="checkbox" className="size-4 shrink-0" checked={allSelected} disabled={loading || !items.length}
                onChange={event => setSelection(new Set(event.target.checked ? items.map(song => song.id) : []))} />
              全选本页
            </label>
            <span role="status">已选 <strong className="tabular-nums">{selection.size}</strong> 首</span>
            {loading && <p role="status" className="sr-only">正在读取曲库…</p>}
          </div>
          <div className="sv-song-batch-actions" role="group" aria-label="对选中的歌曲执行操作">
            <Button type="button" variant="outline" size="sm" disabled={!selection.size || batchBusy}
              onClick={() => void navigateWithSelectedFiles('/library/songs/metadata')}>查找歌曲信息</Button>
            <Button type="button" variant="outline" size="sm" disabled={!selection.size || batchBusy}
              onClick={() => void extractSelected(false)}>读取文件信息</Button>
            <Button type="button" variant="outline" size="sm" disabled={!selection.size || batchBusy}
              onClick={() => void resolveSelectedMediaIds().then(ids => { if (ids.length) setConfirmDeep(ids); else setActionError('选中的歌曲暂无可处理的关联文件') })}>读取更多文件信息</Button>
            <Button type="button" variant="outline" size="sm" disabled={!selection.size || batchBusy}
              onClick={() => void navigateWithSelectedFiles('/library/classification')}>用 AI 分类</Button>
          </div>
          <div className="sv-song-batch-end">
            <Button ref={batchExit} type="button" variant="ghost" size="sm" className="sv-song-batch-exit" onClick={toggleBatchMode}>退出多选</Button>
          </div>
        </section>}
      </div>
      <Dialog open={confirmDeep !== null} onOpenChange={open => { if (!open) setConfirmDeep(null) }}>
        <DialogContent
          header={<DialogHeader><DialogTitle>读取更多文件信息</DialogTitle><DialogDescription>从选中的 {confirmDeep?.length ?? 0} 个文件中多读一些内容，尝试找到歌名、歌手和封面。每个文件最多读取约 134 MB，可能需要更多时间和流量。</DialogDescription></DialogHeader>}
          footer={<>
            <Button type="button" variant="outline" onClick={() => setConfirmDeep(null)}>取消</Button>
            <Button type="button" disabled={extracting} onClick={() => { if (!confirmDeep) return; const ids = confirmDeep; setConfirmDeep(null); void extractSelected(true, ids) }}>开始读取</Button>
          </>}>
        </DialogContent>
      </Dialog>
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
      if (!signal.aborted) setError('这个版本还没有可播放的文件')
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
    {detail && !versions.length && <p className="text-sm text-muted-foreground">这首歌还没有版本</p>}
    {versions.map(version =>
      <div key={version.id} className="flex min-w-0 flex-wrap items-center gap-1 border-b border-border pb-1 last:border-0">
        <strong className="mr-auto min-w-0 text-sm wrap-anywhere">{versionLabel(version)}</strong>
        <Button type="button" variant="ghost" size="sm" disabled={!!busy} onClick={() => void openMedia(version.id, 'details')}>歌曲详情</Button>
        <Button type="button" variant="ghost" size="sm" disabled={!!busy} onClick={() => void openMedia(version.id, 'play')}><Play aria-hidden="true" />试听</Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onManage(version.id)}>管理文件</Button>
      </div>
    )}
    {!!detail?.childrenPage?.totalElements && detail.childrenPage.totalElements > 20 &&
      <PageControls label="展开版本分页" total={detail.childrenPage.totalElements} page={page + 1} onPage={value => setPage(value - 1)} />}
  </div>
}
