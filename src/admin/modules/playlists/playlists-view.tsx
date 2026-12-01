import { ChevronLeft, ChevronRight, ArrowUpRight, CircleAlert, Headphones, Heart, Play, Plus, Sparkles, Trash2 } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useAdminPlayer } from '@/admin/player/admin-player'
import { useAdminNavigationBlocker } from '@/admin/navigation-blocker'
import { NumberedPages } from '@/components/admin/numbered-pages'
import { SongCover } from '@/components/song-cover'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { AdminPage, SearchToolbar } from '@/components/admin'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ApiError } from '@/lib/auth'
import { requestId } from '@/lib/request-id'
import { cn } from '@/lib/utils'
import { maxPlaylistSongs, playlistPageSize, playlists, type Draft, type Generation, type Model, type Playlist, type PlaylistFields, type SavePlaylist, type Song } from './api'
import { PlaylistEditor, SongMetadata } from './playlist-editor'
import { fieldClass, problem } from './presentation'
import { FavoritesView } from '../favorites/favorites-view'
import { PlaylistCollage } from './playlist-collage'
import { PlaylistSongPicker } from './song-picker'
import './collections.css'

interface EditorSession {
  id?: string
  form: SavePlaylist
  original: PlaylistFields
  songs: Record<string, Song>
  stale?: boolean
  savedChanges?: Partial<PlaylistFields>
}

const initialFilters = { q: '', page: 1, sort: 'UPDATED_DESC' }
const initialGeneration: Generation = { prompt: '', q: '', limit: 20, modelServiceId: '' }

function editable({ name, description, songIds }: PlaylistFields): PlaylistFields {
  return { name, description, songIds: [...songIds] }
}

function indexSongs(songs: Song[]) {
  return Object.fromEntries(songs.map(song => [song.id, song]))
}

function staleRevision(error: unknown) {
  return error instanceof ApiError && error.status === 409 && error.message === '内容已变化，请刷新后重试'
}

function rebaseFields(previous: PlaylistFields, draft: PlaylistFields, latest: PlaylistFields) {
  const savedChanges: Partial<PlaylistFields> = {}
  function value<Key extends keyof PlaylistFields>(key: Key): PlaylistFields[Key] {
    const before = JSON.stringify(previous[key])
    const local = JSON.stringify(draft[key])
    const saved = JSON.stringify(latest[key])
    if (local === before) return latest[key]
    if (saved !== before && saved !== local) savedChanges[key] = latest[key]
    return draft[key]
  }
  const fields = { name: value('name'), description: value('description'), songIds: value('songIds') }
  return { fields, savedChanges }
}

function newEditor(item?: Playlist): EditorSession {
  const original = item ? editable(item) : { name: '', description: '', songIds: [] }
  return {
    id: item?.id,
    original,
    songs: indexSongs(item?.songs ?? []),
    form: { ...original, requestId: item ? '' : requestId(), revision: item?.revision ?? 0 },
  }
}

function PlaylistCover({ item, songs }: { item: Playlist; songs?: Song[] }) {
  const [failed, setFailed] = useState('')
  const path = item.coverPath?.startsWith('/api/v1/') ? item.coverPath : ''
  const url = path ? `${path}${path.includes('?') ? '&' : '?'}v=${encodeURIComponent(item.coverVersion ?? '')}` : ''
  if (songs?.length) return <PlaylistCollage songs={songs} />
  return (
    <div className="sv-playlist-collage">
      {url && url !== failed
        ? <img src={url} alt="" className="size-full object-cover" loading="lazy" decoding="async" onError={() => setFailed(url)} />
        : <span role="img" aria-label="暂无歌单封面" className="grid size-2/5 place-items-center rounded-full bg-secondary text-muted-foreground"><Headphones className="size-1/2" aria-hidden="true" /></span>}
    </div>
  )
}

export function PlaylistsView({ searchParams = '' }: { searchParams?: string }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { playQueue } = useAdminPlayer()
  const overview = new URLSearchParams(searchParams).get('tab') !== 'playlists'
  const [favoriteCount, setFavoriteCount] = useState<number>()
  const [cardSongs, setCardSongs] = useState<Record<string, Song[]>>({})
  const [startWithAi, setStartWithAi] = useState(false)
  const [items, setItems] = useState<Playlist[]>([])
  const [total, setTotal] = useState(0)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState(initialFilters)
  const [loading, setLoading] = useState(true)
  const [readError, setReadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [editorError, setEditorError] = useState('')
  const [models, setModels] = useState<Model[]>()
  const [modelError, setModelError] = useState('')
  const [generation, setGeneration] = useState(initialGeneration)
  const [proposal, setProposal] = useState<Draft | null>(null)
  const [detail, setDetail] = useState<Playlist | null>(null)
  const [removing, setRemoving] = useState<Playlist | null>(null)
  const [removeError, setRemoveError] = useState('')
  const [removeConflict, setRemoveConflict] = useState(false)
  const [editor, setEditor] = useState<EditorSession | null>(null)
  const [picker, setPicker] = useState(false)
  const [undo, setUndo] = useState<(PlaylistFields & { label: string }) | null>(null)
  const [busy, setBusy] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [discarding, setDiscarding] = useState<'page' | 'editor' | null>(null)
  const mounted = useRef(false)
  const handledEntry = useRef('')
  const processing = useRef(false)
  const listRequest = useRef<AbortController | null>(null)
  const discardResolver = useRef<((agreed: boolean) => void) | null>(null)
  const discardOpener = useRef<HTMLElement | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const createButton = useRef<HTMLButtonElement>(null)

  const pageCount = Math.max(1, Math.ceil(total / playlistPageSize))
  const dirty = !!editor && JSON.stringify(editable(editor.form)) !== JSON.stringify(editor.original)
  const blocked = busy || generating
  const pageActionError = actionError || (editor ? '' : modelError)

  function askDiscard(target: 'page' | 'editor') {
    if (discardResolver.current) return Promise.resolve(false)
    const focused = document.activeElement
    discardOpener.current = focused instanceof HTMLElement ? focused : null
    setDiscarding(target)
    return new Promise<boolean>(resolve => { discardResolver.current = resolve })
  }

  useAdminNavigationBlocker(dirty || blocked ? next => {
    const params = new URLSearchParams(next.search)
    if (next.path === location.pathname && !params.has('create') && !params.has('playlist')) return true
    if (processing.current) {
      const message = '正在处理歌单，请稍候再离开。'
      if (editor) setEditorError(message)
      else if (removing) setRemoveError(message)
      else setActionError(message)
      return false
    }
    return dirty ? askDiscard('page') : true
  } : undefined)

  useEffect(() => {
    mounted.current = true
    const controller = new AbortController()
    void playlists.models(controller.signal)
      .then(result => {
        if (controller.signal.aborted) return
        const enabled = result.filter(model => model.enabled)
        setModels(enabled)
        setGeneration(value => ({ ...value, modelServiceId: enabled[0]?.id ?? '' }))
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setModelError(problem(reason))
      })
    return () => {
      mounted.current = false
      controller.abort()
      discardResolver.current?.(false)
      discardResolver.current = null
    }
  }, [])

  const openBookmarkedPlaylist = useEffectEvent((id: string) => { void loadPlaylist(id, false) })
  useEffect(() => {
    const params = new URLSearchParams(searchParams)
    const create = params.getAll('create')
    const detail = params.getAll('playlist')
    if (handledEntry.current === location.key || (create.length !== 1 || create[0] !== '1') && detail.length !== 1) return
    handledEntry.current = location.key
    opener.current = createButton.current
    if (create.length === 1 && create[0] === '1') showEditor(undefined, params.get('mode') === 'ai')
    else if (detail[0]) openBookmarkedPlaylist(detail[0])
    params.delete('create')
    params.delete('mode')
    params.delete('playlist')
    void navigate({ search: params.size ? '?' + params.toString() : '', hash: location.hash }, { replace: true })
  }, [location.hash, location.key, navigate, searchParams])

  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    const withSongs = items.filter(item => item.count)
    async function loadCovers() {
      for (let offset = 0; offset < withSongs.length && !signal.aborted; offset += 2) {
        const results = await Promise.allSettled(withSongs.slice(offset, offset + 2).map(async item => {
          const detail = await playlists.get(item.id, signal)
          return [item.id + ':' + item.revision, detail.songs.slice(0, 4)] as const
        }))
        if (!signal.aborted) setCardSongs(previous => ({ ...previous,
          ...Object.fromEntries(results.flatMap(item => item.status === 'fulfilled' ? [item.value] : [])) }))
      }
    }
    void loadCovers()
    return () => request.abort()
  }, [items])

  useEffect(() => {
    const request = new AbortController()
    listRequest.current = request
    setLoading(true)
    void playlists.list(filter.q, filter.page - 1, filter.sort, request.signal)
      .then(result => {
        if (request.signal.aborted) return
        setItems(result.items)
        setTotal(result.totalElements)
        setReadError('')
        const last = Math.max(1, Math.ceil(result.totalElements / playlistPageSize))
        if (filter.page > last) setFilter(current => ({ ...current, page: last }))
      })
      .catch((reason: unknown) => { if (!request.signal.aborted) setReadError(problem(reason)) })
      .finally(() => { if (!request.signal.aborted) setLoading(false) })
    return () => request.abort()
  }, [filter])

  function refresh() {
    listRequest.current?.abort()
    setFilter(current => ({ ...current, q: query }))
  }

  function changePage(page: number) {
    setFilter(current => ({ ...current, q: query, page }))
  }

  function restoreFocus(event: Event) {
    const target = opener.current?.isConnected ? opener.current : createButton.current
    if (!target?.isConnected) return
    event.preventDefault()
    target.focus()
  }

  function confirmDiscard(confirmed: boolean) {
    const resolve = discardResolver.current
    discardResolver.current = null
    setDiscarding(null)
    resolve?.(confirmed)
  }

  function showEditor(item?: Playlist, ai = false) {
    setStartWithAi(ai)
    setEditor(newEditor(item))
    setEditorError('')
    setProposal(null)
    setUndo(null)
  }

  function closeDetail() {
    setDetail(null)
    setActionError('')
  }

  async function loadPlaylist(id: string, editing: boolean) {
    if (processing.current) return
    processing.current = true
    setBusy(true)
    setActionError('')
    try {
      const result = await playlists.get(id)
      if (!mounted.current) return
      setActionError('')
      if (editing) {
        setDetail(null)
        showEditor(result)
      } else setDetail(result)
    } catch (reason) {
      if (mounted.current) setActionError(problem(reason))
    } finally {
      processing.current = false
      if (mounted.current) setBusy(false)
    }
  }

  async function closeEditor() {
    if (processing.current) return
    if (dirty && !(await askDiscard('editor'))) return
    setEditor(null)
    setPicker(false)
    setProposal(null)
    setUndo(null)
  }

  function updateForm(patch: Partial<PlaylistFields>) {
    if (patch.name !== undefined || patch.description !== undefined) setUndo(null)
    setEditor(current => current && ({ ...current, form: { ...current.form, ...patch } }))
  }

  function changeSongs(songIds: string[], label: string, songs: Song[] = []) {
    if (!editor || processing.current) return
    setUndo({ ...editable(editor.form), label })
    setEditor({ ...editor, form: { ...editor.form, songIds }, songs: { ...editor.songs, ...indexSongs(songs) } })
  }

  function reorder(from: number, to: number) {
    if (!editor || from === to || from < 0 || to < 0 || from >= editor.form.songIds.length || to >= editor.form.songIds.length) return
    const songIds = [...editor.form.songIds]
    const [id] = songIds.splice(from, 1)
    songIds.splice(to, 0, id!)
    changeSongs(songIds, '已调整歌曲顺序')
  }

  function removeSong(index: number) {
    if (!editor) return
    const id = editor.form.songIds[index]
    if (!id) return
    changeSongs(editor.form.songIds.filter((_, position) => position !== index), `已移除「${editor.songs[id]?.title || '歌曲'}」`)
  }

  function useProposal() {
    if (!editor || !proposal || processing.current) return
    setUndo({ ...editable(editor.form), label: '已使用 AI 歌单建议' })
    setEditor({
      ...editor,
      songs: { ...editor.songs, ...indexSongs(proposal.songs) },
      form: { ...editor.form, ...editable(proposal) },
    })
    setProposal(null)
  }

  function undoChange() {
    if (!editor || !undo || processing.current) return
    setEditor({ ...editor, form: { ...editor.form, ...editable(undo) } })
    setUndo(null)
  }

  async function save() {
    if (!editor || editor.stale || processing.current || !editor.form.name.trim() || editor.form.songIds.length > maxPlaylistSongs) return
    processing.current = true
    setBusy(true)
    setEditorError('')
    try {
      const result = await playlists.save(editor.form, editor.id)
      if (!mounted.current) return
      refresh()
      if (editor.id) setItems(current => current.map(item => item.id === result.id ? result : item))
      else {
        setItems(current => [result, ...current.filter(item => item.id !== result.id)])
        if (!items.some(item => item.id === result.id)) setTotal(value => value + 1)
      }
      setEditor(null)
      setUndo(null)
    } catch (reason) {
      if (mounted.current) {
        setEditorError(problem(reason))
        if (editor.id && staleRevision(reason)) setEditor(current => current && ({ ...current, stale: true, savedChanges: undefined }))
      }
    } finally {
      processing.current = false
      if (mounted.current) setBusy(false)
    }
  }

  async function reloadEditor() {
    if (!editor?.id || !editor.stale || processing.current) return
    processing.current = true
    setBusy(true)
    setEditorError('')
    try {
      const latest = await playlists.get(editor.id)
      if (!mounted.current) return
      const original = editable(latest)
      const { fields, savedChanges } = rebaseFields(editor.original, editor.form, original)
      setEditor({ ...editor, original, form: { ...editor.form, ...fields, revision: latest.revision },
        songs: { ...editor.songs, ...indexSongs(latest.songs) }, stale: false, savedChanges })
      setUndo(current => current && { ...rebaseFields(editor.original, current, original).fields, label: current.label })
      setItems(current => current.map(item => item.id === latest.id ? latest : item))
      refresh()
    } catch (reason) {
      if (mounted.current) setEditorError(problem(reason))
    } finally {
      processing.current = false
      if (mounted.current) setBusy(false)
    }
  }

  async function generate() {
    if (processing.current || !generation.prompt.trim() || !generation.modelServiceId) return
    if (!Number.isInteger(generation.limit) || generation.limit < 1 || generation.limit > 50) return
    processing.current = true
    setGenerating(true)
    setEditorError('')
    try {
      const result = await playlists.generate(generation)
      if (mounted.current) { setEditorError(''); setProposal(result) }
    } catch (reason) {
      if (mounted.current) setEditorError(problem(reason))
    } finally {
      processing.current = false
      if (mounted.current) setGenerating(false)
    }
  }

  function acceptRemoval(id: string) {
    refresh()
    setItems(current => current.filter(item => item.id !== id))
    setTotal(current => Math.max(0, current - 1))
    setRemoving(null)
  }

  async function removePlaylist() {
    if (!removing || removeConflict || processing.current) return
    processing.current = true
    setBusy(true)
    setRemoveError('')
    try {
      await playlists.remove(removing.id, removing.revision)
      if (mounted.current) acceptRemoval(removing.id)
    } catch (reason) {
      if (!mounted.current) return
      if (reason instanceof ApiError && reason.status === 404) acceptRemoval(removing.id)
      else {
        setRemoveError(problem(reason))
        if (staleRevision(reason)) setRemoveConflict(true)
      }
    } finally {
      processing.current = false
      if (mounted.current) setBusy(false)
    }
  }

  async function reloadRemoval() {
    if (!removing || !removeConflict || processing.current) return
    processing.current = true
    setBusy(true)
    setRemoveError('')
    try {
      const latest = await playlists.get(removing.id)
      if (!mounted.current) return
      setRemoving(latest)
      setItems(current => current.map(item => item.id === latest.id ? latest : item))
      setRemoveConflict(false)
      refresh()
    } catch (reason) {
      if (!mounted.current) return
      if (reason instanceof ApiError && reason.status === 404) acceptRemoval(removing.id)
      else setRemoveError(problem(reason))
    } finally {
      processing.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <AdminPage aria-label="歌单与收藏" className="sv-collections-page">
      {readError && <Alert variant="destructive">
        <CircleAlert aria-hidden="true" />
        <AlertTitle>{readError}</AlertTitle>
        <AlertDescription>
          {items.length ? <p>当前显示上次成功读取的歌单。</p> : null}
          <Button type="button" size="sm" variant="outline" disabled={loading} onClick={refresh}>重新读取</Button>
        </AlertDescription>
      </Alert>}
      {!detail && pageActionError && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{pageActionError}</AlertTitle></Alert>}
      <div className="grid min-w-0 gap-2">
        <div className="sv-inline-tools">
          <SearchToolbar inline label="搜索歌单" placeholder="歌单名称或简介" clearLabel="清除搜索" maxLength={200}
            value={query} onChange={setQuery} onClear={() => { setQuery(''); setFilter({ ...filter, q: '', page: 1 }) }}
            onSubmit={event => { event.preventDefault(); setFilter({ ...filter, q: query, page: 1 }) }}
            filters={<p role="status" className="text-sm text-muted-foreground">{loading ? <span className="sv-skeleton sv-skeleton-line inline-block h-3 w-14 align-middle" aria-label="正在读取歌单" /> : `共 ${total} 张歌单`}</p>} />
          <div className="flex flex-wrap items-center gap-2">
            <select className={cn(fieldClass, 'min-h-9')} aria-label="歌单排序" value={filter.sort} onChange={event => setFilter({ q: query, page: 1, sort: event.target.value })}>
              <option value="UPDATED_DESC">最近更新</option><option value="NAME_ASC">名称排序</option><option value="SONGS_DESC">歌曲最多</option>
            </select>
            <Button ref={createButton} type="button" disabled={busy} onClick={event => { opener.current = event.currentTarget; showEditor() }}><Plus aria-hidden="true" />创建歌单</Button>
          </div>
        </div>
        {filter.q && !items.length && !loading && !readError && <p className="text-sm text-muted-foreground">没有找到符合条件的歌单</p>}
        <div className="sv-collection-grid" data-three={overview && items.length === 1 || undefined} aria-busy={loading}>
          {overview && <Link to="/library/favorites" className="sv-collection-favorites sv-motion-stagger" style={{ '--stagger-index': 0 } as CSSProperties}>
            <div className="flex items-center justify-between gap-2">
              <span className="sv-collection-heart"><Heart aria-hidden="true" /></span>
              <ArrowUpRight className="text-muted-foreground" aria-hidden="true" />
            </div>
            <div><h2>家庭红心收藏</h2>{favoriteCount !== undefined && <p>{favoriteCount} 首</p>}</div>
          </Link>}
          {loading && !items.length && Array.from({ length: overview ? 2 : 3 }, (_, index) => (
            <article key={index} className="grid min-w-0 overflow-hidden p-3" aria-hidden="true">
              <div className="sv-playlist-collage sv-skeleton sv-skeleton-cover" />
              <div className="grid gap-1.5 px-0.5 pt-2.5">
                <div className="sv-skeleton sv-skeleton-line h-3.5 w-2/3" />
                <div className="sv-skeleton sv-skeleton-line h-2.5 w-1/3 opacity-70" />
              </div>
            </article>
          ))}
          {items.map((item, idx) => (
            <article key={item.id} className="sv-motion-stagger grid min-w-0 overflow-hidden" style={{ '--stagger-index': Math.min(idx + 1, 10) } as CSSProperties}>
              <button type="button" className="grid min-w-0 gap-2.5 p-3 text-left" aria-label={`查看歌单 ${item.name}`}
                disabled={busy} onClick={event => { opener.current = event.currentTarget; void loadPlaylist(item.id, false) }}>
                <PlaylistCover item={item} songs={cardSongs[item.id + ':' + item.revision]} />
                <div className="grid min-w-0 gap-0.5 px-0.5">
                  <h2 className="truncate text-[15px] font-semibold" title={item.name}>{item.name}</h2>
                  <p className="text-xs text-muted-foreground">{item.count} 首{item.missingCount ? ` · ${item.missingCount} 首失效` : ''}</p>
                  {item.description && <p className="truncate text-xs text-muted-foreground/80" title={item.description}>{item.description}</p>}
                </div>
              </button>
              <div className="flex flex-wrap items-center justify-between gap-1 border-t border-[var(--border-subtle)] px-2.5 py-1.5">
                <Button variant="ghost" size="sm" className="px-2" disabled={busy} onClick={event => { opener.current = event.currentTarget; void loadPlaylist(item.id, true) }}>编辑</Button>
                <Button variant="ghost" size="sm" className="px-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" disabled={busy} onClick={event => { opener.current = event.currentTarget; setRemoving(item); setRemoveError(''); setRemoveConflict(false) }}><Trash2 className="hidden sm:inline" aria-hidden="true" />删除</Button>
              </div>
            </article>
          ))}
          <button type="button" disabled={busy} className="sv-collection-create" onClick={event => { opener.current = event.currentTarget; showEditor(undefined, true) }}>
            <Sparkles aria-hidden="true" />AI 灵感创建歌单
          </button>
        </div>
        {pageCount > 1 && (
          <nav className="flex flex-wrap items-center justify-end gap-2 text-sm text-muted-foreground" aria-label="歌单分页">
            <span>共 {total} 张</span>
            <Button type="button" size="icon" variant="ghost" aria-label="上一页" disabled={loading || filter.page <= 1} onClick={() => changePage(filter.page - 1)}><ChevronLeft aria-hidden="true" /></Button>
            <NumberedPages page={filter.page} pages={pageCount} loading={loading} onPage={changePage} jump={5} />
            <Button type="button" size="icon" variant="ghost" aria-label="下一页" disabled={loading || filter.page >= pageCount} onClick={() => changePage(filter.page + 1)}><ChevronRight aria-hidden="true" /></Button>
          </nav>
        )}

      </div>
      {overview && <FavoritesView embedded onCount={setFavoriteCount} />}

      {detail && (
        <Dialog open onOpenChange={open => { if (!open && !busy) closeDetail() }}>
          <DialogContent className="sm:max-w-[760px]" onCloseAutoFocus={event => editor ? event.preventDefault() : restoreFocus(event)}
            header={<DialogHeader>
              <DialogTitle>{detail.name}</DialogTitle>
              <DialogDescription className="wrap-anywhere whitespace-pre-wrap">{detail.description || '歌单详情'}</DialogDescription>
            </DialogHeader>}
            footer={<>
              <Button type="button" variant="secondary" disabled={!detail.songs?.length} onClick={() => {
                playQueue(detail.songs.map(song => ({ id: song.id, title: song.title, artist: song.artists.join(' / '), relativePath: song.relativePath })))
                closeDetail()
              }}><Play aria-hidden="true" />播放歌单</Button>
              <Button variant="outline" disabled={busy} onClick={closeDetail}>关闭</Button><Button disabled={busy} onClick={() => void loadPlaylist(detail.id, true)}>编辑歌单</Button></>}>
            <p className="text-sm text-muted-foreground">{detail.count} 首可用歌曲{detail.missingCount ? ` · ${detail.missingCount} 首歌曲已移除` : ''}</p>
            {actionError && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{actionError}</AlertTitle></Alert>}
            {detail.songs.length > 0 ? (
              <ol className="divide-y divide-border" aria-label="歌单歌曲">
                {detail.songs.map(song => (
                  <li key={song.id} className="flex min-w-0 items-center gap-3 py-3">
                    <SongCover songId={song.id} title={song.title} artist={song.artists.join(' / ')} coverVersion={song.coverVersion} fallbackOnly={!song.coverPath} />
                    <div className="min-w-0 space-y-1">
                      <Link className="font-semibold hover:text-primary wrap-anywhere" to={`/library/songs?${new URLSearchParams({ lens: 'songs', detailSongId: song.id })}`} onClick={closeDetail}>{song.title}</Link>
                      <p className="text-sm text-muted-foreground wrap-anywhere">{song.artists.join(' / ') || '歌手未补充'}</p>
                      <SongMetadata song={song} />
                    </div>
                  </li>
                ))}
              </ol>
            ) : <p className="py-8 text-center text-muted-foreground">这张歌单还没有可用歌曲</p>}
          </DialogContent>
        </Dialog>
      )}

      {editor && <PlaylistEditor
        editing={!!editor.id} startWithAi={startWithAi} form={editor.form} songs={editor.songs} generation={generation} models={models} modelError={modelError} proposal={proposal} busy={busy} generating={generating}
        dirty={dirty} error={editorError} undoLabel={undo?.label ?? ''} restoreFocus={restoreFocus} savedChanges={editor.savedChanges}
        reload={editor.stale ? () => void reloadEditor() : undefined}
        onClose={() => void closeEditor()} onSave={() => void save()} onForm={updateForm}
        onGeneration={patch => setGeneration(current => ({ ...current, ...patch }))}
        onOpenPicker={() => setPicker(true)} onReorder={reorder} onRemove={removeSong} onGenerate={() => void generate()}
        onDismissProposal={() => setProposal(null)} onUseProposal={useProposal} onUndo={undoChange}
      />}
      {editor && picker && <PlaylistSongPicker selectedIds={editor.form.songIds} onClose={() => setPicker(false)} onConfirm={(ids, songs) => {
        changeSongs(ids, '已更新所选歌曲', songs)
        setPicker(false)
      }} />}

      <Dialog open={!!discarding} onOpenChange={open => { if (!open) confirmDiscard(false) }}>
        <DialogContent showCloseButton={false} onPointerDownOutside={event => event.preventDefault()} onCloseAutoFocus={event => {
          if (!discardOpener.current?.isConnected) return
          event.preventDefault()
          discardOpener.current.focus()
        }}
          header={<DialogHeader>
            <DialogTitle>{discarding === 'page' ? '有未保存的歌单' : '关闭编辑'}</DialogTitle>
            <DialogDescription>{discarding === 'page' ? '离开将放弃尚未保存的歌单编辑。' : '关闭将放弃未保存的歌单编辑。'}</DialogDescription>
          </DialogHeader>}
          footer={<><Button variant="outline" onClick={() => confirmDiscard(false)}>继续编辑</Button><Button variant="destructive-outline" onClick={() => confirmDiscard(true)}>放弃编辑</Button></>}>
        </DialogContent>
      </Dialog>

      <Dialog open={!!removing} onOpenChange={open => { if (!open && !busy) setRemoving(null) }}>
        <DialogContent showCloseButton={!busy} onCloseAutoFocus={restoreFocus} onPointerDownOutside={event => event.preventDefault()}
          header={<DialogHeader>
            <DialogTitle>删除歌单</DialogTitle>
            <DialogDescription>删除歌单“{removing?.name}”？歌曲文件和聚会队列会保留。</DialogDescription>
          </DialogHeader>}
          footer={<><Button variant="outline" disabled={busy} onClick={() => setRemoving(null)}>保留</Button>{removeConflict && <Button variant="outline" disabled={busy} onClick={() => void reloadRemoval()}>{busy ? '正在读取歌单…' : '读取最新歌单'}</Button>}<Button variant="destructive" disabled={busy || removeConflict} onClick={() => void removePlaylist()}>{busy && !removeConflict ? '正在删除…' : '删除歌单'}</Button></>}>
          {removeError && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{removeError}</AlertTitle></Alert>}
        </DialogContent>
      </Dialog>
    </AdminPage>
  )
}
