import { ChevronLeft, ChevronRight, CircleAlert, Headphones, Plus, Search, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useAdminNavigationBlocker } from '@/admin/navigation-blocker'
import { NumberedPages } from '@/admin/modules/classification/numbered-pages'
import { SongCover } from '@/components/song-cover'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ApiError } from '@/lib/auth'
import { requestId } from '@/lib/request-id'
import { cn } from '@/lib/utils'
import { maxPlaylistSongs, playlistPageSize, playlists, type Draft, type Generation, type Model, type Playlist, type PlaylistFields, type SavePlaylist, type Song } from './api'
import { PlaylistEditor, SongMetadata } from './playlist-editor'
import { fieldClass, problem } from './presentation'
import { PlaylistSongPicker } from './song-picker'
import { CollectionSearchInput } from './search-input'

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

function PlaylistCover({ item }: { item: Playlist }) {
  const [failed, setFailed] = useState('')
  const path = item.coverPath?.startsWith('/api/v1/') ? item.coverPath : ''
  const url = path ? `${path}${path.includes('?') ? '&' : '?'}v=${encodeURIComponent(item.coverVersion ?? '')}` : ''
  return (
    <div className="grid aspect-square w-full place-items-center overflow-hidden rounded-lg bg-muted">
      {url && url !== failed
        ? <img src={url} alt="" className="size-full object-cover" loading="lazy" decoding="async" onError={() => setFailed(url)} />
        : <span role="img" aria-label="暂无歌单封面" className="grid size-2/5 place-items-center rounded-full bg-secondary text-muted-foreground"><Headphones className="size-1/2" aria-hidden="true" /></span>}
    </div>
  )
}

export function PlaylistsView({ searchParams = '' }: { searchParams?: string }) {
  const location = useLocation()
  const navigate = useNavigate()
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
  const handledInitialCreate = useRef(false)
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
    if (next.path === location.pathname) return true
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

  useEffect(() => {
    if (handledInitialCreate.current) return
    handledInitialCreate.current = true
    const params = new URLSearchParams(searchParams)
    const create = params.getAll('create')
    if (create.length !== 1 || create[0] !== '1') return
    opener.current = createButton.current
    setEditor(newEditor())
    setEditorError('')
    setProposal(null)
    setUndo(null)
    params.delete('create')
    void navigate({ search: params.size ? `?${params}` : '', hash: location.hash }, { replace: true })
  }, [location.hash, navigate, searchParams])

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

  function showEditor(item?: Playlist) {
    setEditor(newEditor(item))
    setEditorError('')
    setProposal(null)
    setUndo(null)
  }

  function closeDetail() {
    setDetail(null)
    setActionError('')
  }

  async function loadPlaylist(item: Playlist, editing: boolean) {
    if (processing.current) return
    processing.current = true
    setBusy(true)
    setActionError('')
    try {
      const result = await playlists.get(item.id)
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
    <section className="grid min-w-0 gap-4" aria-label="歌单">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3"><h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">歌单</h1><span className="pb-1 text-sm text-muted-foreground" aria-live="polite">{total} 张</span></div>
        <Button ref={createButton} disabled={busy} onClick={event => { opener.current = event.currentTarget; showEditor() }}><Plus aria-hidden="true" />创建歌单</Button>
      </header>
      {readError && <Alert variant="destructive">
        <CircleAlert aria-hidden="true" />
        <AlertTitle>{readError}</AlertTitle>
        <AlertDescription>
          {items.length ? <p>当前显示上次成功读取的歌单。</p> : null}
          <Button type="button" size="sm" variant="outline" disabled={loading} onClick={refresh}>重新读取</Button>
        </AlertDescription>
      </Alert>}
      {!detail && pageActionError && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{pageActionError}</AlertTitle></Alert>}
      <form className="sv-panel flex flex-wrap items-center gap-2 rounded-xl border border-border p-4" onSubmit={event => {
        event.preventDefault()
        setFilter({ ...filter, q: query, page: 1 })
      }}>
        <CollectionSearchInput className="w-full sm:w-auto sm:grow" label="搜索歌单" placeholder="搜索歌单名称或简介"
          value={query} onChange={setQuery} onClear={() => { setQuery(''); setFilter({ ...filter, q: '', page: 1 }) }} />
        <label className="flex items-center gap-2 text-sm">排序
          <select className={fieldClass} aria-label="歌单排序" value={filter.sort} onChange={event => setFilter({ q: query, page: 1, sort: event.target.value })}>
            <option value="UPDATED_DESC">最近更新</option><option value="NAME_ASC">名称排序</option><option value="SONGS_DESC">歌曲最多</option>
          </select>
        </label>
        <Button type="submit" variant="outline"><Search aria-hidden="true" />搜索 / 刷新</Button>
      </form>
      {loading && items.length > 0 && <p className="text-sm text-muted-foreground" role="status">正在刷新歌单…</p>}
      {loading && !items.length ? <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" role="status" aria-label="正在读取歌单">
        {Array.from({ length: 4 }, (_, index) => <Card key={index} className="sv-panel gap-3 p-3"><span className="aspect-square w-full rounded-lg bg-muted motion-safe:animate-pulse" /><span className="h-4 w-3/5 rounded bg-muted motion-safe:animate-pulse" /><span className="h-3 w-2/5 rounded bg-muted motion-safe:animate-pulse" /></Card>)}
      </div> : !items.length && !readError ? <div className="grid min-h-64 place-content-center justify-items-center gap-4 text-center">
        <Headphones className="size-10 text-muted-foreground" aria-hidden="true" /><h2 className="text-lg font-semibold">{filter.q ? '没有找到歌单' : '暂无歌单'}</h2>
        <Button variant="outline" disabled={busy} onClick={event => { opener.current = event.currentTarget; showEditor() }}>创建第一张歌单</Button>
      </div> : items.length > 0 && (
        <div className="grid grid-cols-1 gap-4 min-[440px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {items.map(item => (
            <article key={item.id} className="sv-panel grid min-w-0 overflow-hidden rounded-xl border border-border">
              <button type="button" className="grid min-w-0 gap-3 rounded-lg p-3 text-left hover:bg-muted/60" aria-label={`查看歌单 ${item.name}`}
                disabled={busy} onClick={event => { opener.current = event.currentTarget; void loadPlaylist(item, false) }}>
                <PlaylistCover item={item} />
                <div className="grid min-w-0 gap-1 px-1">
                  <h2 className="truncate font-semibold" title={item.name}>{item.name}</h2>
                  <p className="text-sm text-muted-foreground">{item.count} 首可用歌曲{item.missingCount ? ` · ${item.missingCount} 首已移除` : ''}</p>
                  {item.description && <p className="truncate text-xs text-muted-foreground" title={item.description}>{item.description}</p>}
                </div>
              </button>
              <div className="flex flex-wrap items-center justify-between gap-1 border-t border-border px-2 py-1">
                <Button variant="ghost" size="sm" disabled={busy} onClick={event => { opener.current = event.currentTarget; void loadPlaylist(item, true) }}>编辑歌单</Button>
                <Button variant="ghost" size="sm" className="text-destructive" disabled={busy} onClick={event => { opener.current = event.currentTarget; setRemoving(item); setRemoveError(''); setRemoveConflict(false) }}><Trash2 aria-hidden="true" />删除</Button>
              </div>
            </article>
          ))}
        </div>
      )}
      {total > 0 && (
        <nav className="flex flex-wrap items-center justify-end gap-2 text-sm text-muted-foreground" aria-label="歌单分页">
          <span>共 {total} 张</span>
          <Button type="button" size="icon" variant="ghost" aria-label="上一页" disabled={loading || filter.page <= 1} onClick={() => changePage(filter.page - 1)}><ChevronLeft aria-hidden="true" /></Button>
          <NumberedPages page={filter.page} pages={pageCount} loading={loading} onPage={changePage} jump={5} />
          <Button type="button" size="icon" variant="ghost" aria-label="下一页" disabled={loading || filter.page >= pageCount} onClick={() => changePage(filter.page + 1)}><ChevronRight aria-hidden="true" /></Button>
        </nav>
      )}

      {detail && (
        <Dialog open onOpenChange={open => { if (!open && !busy) closeDetail() }}>
          <DialogContent className="sm:max-w-[760px]" onCloseAutoFocus={event => editor ? event.preventDefault() : restoreFocus(event)}>
            <DialogHeader>
              <DialogTitle>{detail.name}</DialogTitle>
              <DialogDescription className="wrap-anywhere whitespace-pre-wrap">{detail.description || '歌单详情'}</DialogDescription>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">{detail.count} 首可用歌曲{detail.missingCount ? ` · ${detail.missingCount} 首歌曲已移除` : ''}</p>
            {actionError && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{actionError}</AlertTitle></Alert>}
            {detail.songs.length > 0 ? (
              <ol className="max-h-[55dvh] divide-y divide-border overflow-y-auto" aria-label="歌单歌曲">
                {detail.songs.map(song => (
                  <li key={song.id} className="flex min-w-0 items-center gap-3 py-3">
                    <SongCover songId={song.id} title={song.title} coverVersion={song.coverVersion} fallbackOnly={!song.coverPath} />
                    <div className="min-w-0 space-y-1">
                      <Link className="font-semibold hover:text-primary wrap-anywhere" to={`/library/songs?${new URLSearchParams({ lens: 'songs', detailSongId: song.id })}`} onClick={closeDetail}>{song.title}</Link>
                      <p className="text-sm text-muted-foreground wrap-anywhere">{song.artists.join(' / ') || '歌手未补充'}</p>
                      <SongMetadata song={song} />
                    </div>
                  </li>
                ))}
              </ol>
            ) : <p className="py-8 text-center text-muted-foreground">这张歌单还没有可用歌曲</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={closeDetail}>关闭</Button>
              <Button disabled={busy} onClick={() => void loadPlaylist(detail, true)}>编辑歌单</Button>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {editor && <PlaylistEditor
        editing={!!editor.id} form={editor.form} songs={editor.songs} generation={generation} models={models} modelError={modelError} proposal={proposal} busy={busy} generating={generating}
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
        }}>
          <DialogHeader>
            <DialogTitle>{discarding === 'page' ? '有未保存的歌单' : '关闭编辑'}</DialogTitle>
            <DialogDescription>{discarding === 'page' ? '离开将放弃尚未保存的歌单编辑。' : '关闭将放弃未保存的歌单编辑。'}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => confirmDiscard(false)}>继续编辑</Button>
            <Button variant="outline" className="text-destructive" onClick={() => confirmDiscard(true)}>放弃编辑</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!removing} onOpenChange={open => { if (!open && !busy) setRemoving(null) }}>
        <DialogContent showCloseButton={!busy} onCloseAutoFocus={restoreFocus} onPointerDownOutside={event => event.preventDefault()}>
          <DialogHeader>
            <DialogTitle>删除歌单</DialogTitle>
            <DialogDescription>删除歌单“{removing?.name}”？歌曲文件和聚会队列会保留。</DialogDescription>
          </DialogHeader>
          {removeError && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{removeError}</AlertTitle></Alert>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setRemoving(null)}>保留</Button>
            {removeConflict && <Button variant="outline" disabled={busy} onClick={() => void reloadRemoval()}>{busy ? '正在读取歌单…' : '读取最新歌单'}</Button>}
            <Button variant="outline" className="text-destructive" disabled={busy || removeConflict} onClick={() => void removePlaylist()}>{busy && !removeConflict ? '正在删除…' : '删除歌单'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
