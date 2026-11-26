import { CircleAlert, ChevronLeft, ChevronRight, Plus, RefreshCw, Search, Star, Trash2 } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState, type ComponentProps, type FormEvent } from 'react'
import { NumberedPages } from '@/admin/modules/classification/numbered-pages'
import { CollectionSearchInput } from '@/admin/modules/playlists/search-input'
import { SongCover } from '@/components/song-cover'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { favoritePageSize, favoritesApi, type FavoritePage, type FavoriteSong } from './api'

const fieldClass = 'min-h-11 min-w-0 rounded-md border border-border bg-card px-3 text-sm'
const rowClass = 'grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-2 sm:px-4 lg:grid-cols-[44px_minmax(11rem,1.6fr)_minmax(7rem,1fr)_8rem_6.5rem]'
const checkboxTargetClass = 'grid size-11 shrink-0 place-items-center'
const maxSelection = 500
const initialFilters = { q: '', availability: 'ALL', sort: 'RECENT', page: 1 }

function artist(song: FavoriteSong) {
  return song.artists?.join(' / ') || '歌手未知'
}

function displayDate(value: string) {
  return value ? new Date(value).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }) : '—'
}

function problem(error: unknown) {
  return error instanceof Error ? error.message : '连接失败，请重试'
}

function toggled(previous: Set<string>, id: string, checked: boolean) {
  const next = new Set(previous)
  if (checked) next.add(id)
  else next.delete(id)
  return next
}

function Checkbox({ indeterminate, ...props }: ComponentProps<'input'> & { indeterminate?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!indeterminate }, [indeterminate])
  return <input type="checkbox" className="size-4 accent-primary" ref={ref} {...props} />
}

function Pagination({ label, page, total, disabled, onChange }: { label: string; page: number; total: number; disabled: boolean; onChange: (page: number) => void }) {
  const count = Math.max(1, Math.ceil(total / favoritePageSize))
  if (count < 2) return null
  return (
    <nav className="flex flex-wrap items-center gap-1.5" aria-label={label}>
      <Button type="button" variant="ghost" size="icon" aria-label="上一页" disabled={disabled || page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft aria-hidden="true" />
      </Button>
      <NumberedPages page={page} pages={count} loading={disabled} onPage={onChange} jump={5} />
      <Button type="button" variant="ghost" size="icon" aria-label="下一页" disabled={disabled || page >= count} onClick={() => onChange(page + 1)}>
        <ChevronRight aria-hidden="true" />
      </Button>
    </nav>
  )
}

function SongIdentity({ song, fallbackOnly, showMobileMetadata }: { song: FavoriteSong; fallbackOnly?: boolean; showMobileMetadata?: boolean }) {
  return (
    <>
      <SongCover songId={song.id} title={song.title} coverVersion={song.coverVersion || (song.coverPath ? song.revision : undefined)} fallbackOnly={fallbackOnly} />
      <span className="grid min-w-0 gap-1">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2">
          <strong className="min-w-0 wrap-anywhere font-semibold">{song.title}</strong>
          {fallbackOnly && <Badge variant="outline" className="shrink-0">暂不可用</Badge>}
        </span>
        <span className="text-sm text-muted-foreground wrap-anywhere">{artist(song)}</span>
        {showMobileMetadata && (
          <span className="flex min-w-0 gap-2 text-xs text-muted-foreground lg:hidden">
            <span className="truncate" title={song.album || undefined}>{song.album || '专辑未知'}</span>
            <time className="shrink-0" dateTime={song.addedAt}>{displayDate(song.addedAt)}</time>
          </span>
        )}
      </span>
    </>
  )
}

export function FavoritesView() {
  const [filter, setFilter] = useState(initialFilters)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState<FavoritePage | null>(null)
  const [loading, setLoading] = useState(true)
  const [lastRead, setLastRead] = useState('')
  const [readError, setReadError] = useState('')
  const [notice, setNotice] = useState('')
  const [mutationError, setMutationError] = useState('')
  const [busy, setBusy] = useState(false)
  const [bulk, setBulk] = useState(false)
  const [selected, setSelected] = useState(new Set<string>())
  const [detail, setDetail] = useState<FavoriteSong | null>(null)
  const [removing, setRemoving] = useState<FavoriteSong[]>([])
  const [adding, setAdding] = useState(false)
  const mounted = useRef(false)
  const saving = useRef(false)
  const reading = useRef<AbortController>(null)
  const dialogOpener = useRef<HTMLElement | null>(null)
  const items = page?.items ?? []
  const allSelected = items.length > 0 && items.every((song) => selected.has(song.id))
  const filtered = !!filter.q || filter.availability !== 'ALL'

  function refresh() {
    const q = query.trim()
    const requested = { ...filter, q }
    if (q !== filter.q) setFilter(requested)
    return load(requested)
  }
  function changeFilter(values: Partial<typeof initialFilters>) {
    const next = { ...filter, q: query.trim(), page: 1, ...values }
    setSelected(new Set())
    setFilter(next)
    void load(next)
  }

  useEffect(() => {
    mounted.current = true
    void load(initialFilters)
    return () => {
      mounted.current = false
      reading.current?.abort()
    }
  }, [])

  async function load(requested: typeof initialFilters) {
    reading.current?.abort()
    const controller = new AbortController()
    reading.current = controller
    const { signal } = controller
    setLoading(true)
    try {
      const { q, availability, sort } = requested
      let pageNumber = requested.page
      for (;;) {
        const result = await favoritesApi.list(q, availability, sort, pageNumber - 1, signal)
        if (signal.aborted) return
        setPage(result)
        setReadError('')
        setLastRead(new Date().toLocaleTimeString('zh-CN', { hour12: false }))
        const ids = new Set(result.items.map(song => song.id))
        setSelected(current => new Set([...current].filter(id => ids.has(id))))
        const last = Math.max(1, Math.ceil(result.totalElements / favoritePageSize))
        if (pageNumber <= last) return
        pageNumber = last
        setFilter({ ...requested, page: pageNumber })
      }
    } catch (error) {
      if (!signal.aborted) setReadError(problem(error))
    } finally {
      if (!signal.aborted) {
        reading.current = null
        setLoading(false)
      }
    }
  }

  const refreshVisible = useEffectEvent(() => {
    if (document.visibilityState === 'visible' && !saving.current && !reading.current) void refresh()
  })
  useEffect(() => {
    const onVisible = () => refreshVisible()
    const timer = setInterval(onVisible, 30000)
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  function rememberFocus(opener: HTMLElement) { dialogOpener.current = opener }
  function restoreFocus(event: Event) {
    if (!dialogOpener.current?.isConnected) return
    event.preventDefault()
    dialogOpener.current.focus()
  }

  function openAdd(opener: HTMLElement) {
    rememberFocus(opener)
    setNotice('')
    setMutationError('')
    setAdding(true)
  }
  function beginRemove(songs: FavoriteSong[], opener: HTMLElement) {
    if (!songs.length || busy || readError) return
    rememberFocus(opener)
    setNotice('')
    setMutationError('')
    setRemoving(songs)
  }
  async function save(ids: string[], checked: boolean) {
    if (saving.current || !ids.length) return
    saving.current = true
    setBusy(true)
    setMutationError('')
    try {
      await favoritesApi.set(ids, checked)
      if (!mounted.current) return
      setAdding(false)
      setRemoving([])
      setSelected(new Set())
      setNotice(checked ? `已添加 ${ids.length} 首收藏` : `已取消 ${ids.length} 首收藏`)
      await refresh()
    } catch (error) {
      if (mounted.current) setMutationError(problem(error))
    } finally {
      saving.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <section className="grid min-w-0 gap-4" aria-label="收藏管理">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">收藏管理</h1>
        <Button disabled={busy} onClick={event => openAdd(event.currentTarget)}><Plus aria-hidden="true" />添加歌曲</Button>
      </header>
      {readError && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>收藏读取失败：{readError}</AlertTitle>
          <AlertDescription>
            <p>{page ? '当前显示上次成功读取的内容。' : '请检查连接后重试。'}</p>
            <Button variant="outline" size="sm" className="mt-2" disabled={loading || busy} onClick={refresh}>重新读取</Button>
          </AlertDescription>
        </Alert>
      )}
      {notice && <p className="text-sm text-primary" role="status">{notice}</p>}

      <form className="sv-panel flex flex-wrap items-center gap-2 rounded-xl border border-border p-4" onSubmit={event => { event.preventDefault(); changeFilter({}) }}>
        <CollectionSearchInput className="w-full sm:w-auto sm:grow" label="搜索收藏" placeholder="搜索歌名或歌手"
          value={query} onChange={setQuery} onClear={() => { setQuery(''); changeFilter({ q: '' }) }} />
        <select className={fieldClass} aria-label="收藏可用状态" value={filter.availability} onChange={event => changeFilter({ availability: event.target.value })}>
          <option value="ALL">全部状态</option><option value="AVAILABLE">可用歌曲</option><option value="UNAVAILABLE">暂不可用</option>
        </select>
        <select className={fieldClass} aria-label="收藏排序" value={filter.sort} onChange={event => changeFilter({ sort: event.target.value })}>
          <option value="RECENT">最近收藏</option><option value="TITLE">歌名排序</option><option value="ARTIST">歌手排序</option>
        </select>
        <Button type="submit" variant="outline"><Search aria-hidden="true" />搜索</Button>
        <Button type="button" variant="ghost" aria-label="刷新收藏" disabled={busy || loading} onClick={refresh}><RefreshCw aria-hidden="true" />刷新</Button>
      </form>

      <div className={cn('flex flex-wrap items-center gap-3 text-sm text-muted-foreground', bulk && 'rounded-lg bg-secondary px-3 py-2')}>
        <strong className="font-semibold text-foreground">
          {bulk ? `已选 ${selected.size} 首（仅当前页）` : page ? `${page.totalFavorites} 首收藏` : loading ? '正在读取收藏…' : '收藏尚未读取'}
        </strong>
        {!bulk && page && filtered && <span>找到 {page.totalElements} 首</span>}
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          {bulk && <Button variant="outline" className="text-destructive" disabled={!selected.size || busy || loading || !!readError} onClick={event =>
            beginRemove(items.filter(song => selected.has(song.id)), event.currentTarget)
          }>取消所选收藏</Button>}
          <Button variant="outline" disabled={busy} onClick={() => { setBulk(value => !value); setSelected(new Set()) }}>{bulk ? '完成' : '批量管理'}</Button>
        </div>
      </div>

      <div className="sv-panel divide-y divide-border overflow-hidden rounded-xl border border-border" aria-busy={loading}>
        {!!items.length && (
          <div className={cn(rowClass, 'min-h-11 bg-muted text-xs text-muted-foreground', !bulk && 'hidden lg:grid')}>
            {bulk
              ? <label className={checkboxTargetClass}>
                <Checkbox aria-label="选择当前页全部收藏" checked={allSelected} indeterminate={selected.size > 0 && !allSelected}
                  disabled={busy || loading || !!readError} onChange={event => setSelected(event.target.checked ? new Set(items.map(song => song.id)) : new Set())} />
              </label>
              : <span />}
            <span className="lg:pl-15">歌曲</span>
            <span className="hidden lg:block">专辑</span><span className="hidden lg:block">收藏时间</span><span className="hidden text-center lg:block">操作</span>
          </div>
        )}
        {items.map(song => (
          <article key={song.id} className={cn(rowClass, 'min-h-20 hover:bg-muted/40', selected.has(song.id) && 'bg-secondary')}>
            {bulk
              ? <label className={checkboxTargetClass}>
                <Checkbox aria-label={`选择 ${song.title}`} checked={selected.has(song.id)}
                  disabled={busy || loading || !!readError} onChange={event => setSelected(current => toggled(current, song.id, event.target.checked))} />
              </label>
              : <span className="hidden lg:block" />}
            <button type="button" aria-label={`查看 ${song.title} 的详情`} className={cn('flex min-h-18 min-w-0 items-center gap-3 rounded-md text-left', !bulk && 'col-span-2 lg:col-span-1')} onClick={event => { rememberFocus(event.currentTarget); setDetail(song) }}>
              <SongIdentity song={song} fallbackOnly={!song.available} showMobileMetadata />
            </button>
            <span className="hidden truncate text-sm text-muted-foreground lg:block" title={song.album ?? ''}>{song.album || '—'}</span>
            <time className="hidden text-sm text-muted-foreground lg:block" dateTime={song.addedAt}>{displayDate(song.addedAt)}</time>
            <Button type="button" variant="ghost" className="justify-self-end hover:text-destructive lg:justify-self-center" disabled={busy || loading || !!readError} aria-label={`取消收藏 ${song.title}`} onClick={event => beginRemove([song], event.currentTarget)}>
              <Trash2 className="lg:hidden" aria-hidden="true" /><span className="hidden lg:inline">取消收藏</span>
            </Button>
          </article>
        ))}
        {loading && !page && (
          <div className="grid gap-4 p-5" role="status" aria-label="正在读取收藏">
            {Array.from({ length: 4 }, (_, index) => <span key={index} className="h-14 rounded-lg bg-muted motion-safe:animate-pulse" />)}
          </div>
        )}
        {!items.length && !loading && (
          <div className="grid min-h-64 content-center justify-items-center gap-4 p-5 text-center" role="status">
            <Star className="size-8 text-muted-foreground" aria-hidden="true" />
            <h2 className="text-lg font-semibold">{readError ? '暂时无法读取收藏' : filtered ? '没有找到匹配的收藏' : '把想唱的歌留在一起'}</h2>
            {!readError && (filtered
              ? <Button variant="outline" onClick={() => { setQuery(''); changeFilter({ q: '', availability: 'ALL' }) }}>查看全部收藏</Button>
              : <Button variant="outline" onClick={event => openAdd(event.currentTarget)}><Plus aria-hidden="true" />添加第一首歌</Button>)}
          </div>
        )}
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>{loading ? '正在刷新…' : lastRead ? `最近读取 ${lastRead}` : '等待服务器响应'}</span>
        <Pagination label="收藏分页" page={filter.page} total={page?.totalElements ?? 0} disabled={busy || loading} onChange={page => changeFilter({ page })} />
      </footer>

      {adding && <AddFavoritesDialog busy={busy} mutationError={mutationError} onClose={() => { if (!saving.current) setAdding(false) }} restoreFocus={restoreFocus} onSave={ids => void save(ids, true)} />}

      <Dialog open={removing.length > 0} onOpenChange={open => { if (!open && !saving.current) setRemoving([]) }}>
        <DialogContent showCloseButton={!busy} onCloseAutoFocus={restoreFocus} onPointerDownOutside={event => event.preventDefault()}>
          <DialogHeader>
            <DialogTitle>{removing.length === 1 ? '取消这首收藏？' : `取消 ${removing.length} 首收藏？`}</DialogTitle>
            <DialogDescription>此 NAS 的手机和电视也会取消这些收藏，歌曲文件和练唱记录会保留。</DialogDescription>
          </DialogHeader>
          <ul className="max-h-[35dvh] list-disc space-y-1 overflow-y-auto pl-5 text-sm">{removing.map(song => <li key={song.id}>{song.title}（{artist(song)}）</li>)}</ul>
          {mutationError && <Alert variant="destructive"><AlertTitle>{mutationError}</AlertTitle></Alert>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setRemoving([])}>保留收藏</Button>
            <Button variant="outline" className="border-destructive text-destructive hover:bg-destructive/10" disabled={busy} onClick={() => void save(removing.map(song => song.id), false)}>{busy ? '正在取消…' : '确认取消'}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!detail} onOpenChange={open => { if (!open) setDetail(null) }}>
        <DialogContent onCloseAutoFocus={restoreFocus}>
          <DialogHeader>
            <DialogTitle>收藏歌曲详情</DialogTitle>
            <DialogDescription className="sr-only">查看歌曲、专辑和收藏状态。</DialogDescription>
          </DialogHeader>
          {detail && (
            <>
              <div className="flex items-center gap-3"><SongIdentity song={detail} fallbackOnly={!detail.available} /></div>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm [&_dt]:text-muted-foreground">
                <dt>专辑</dt><dd className="wrap-anywhere">{detail.album || '未知'}</dd>
                <dt>收藏时间</dt><dd>{displayDate(detail.addedAt)}</dd>
                <dt>歌曲状态</dt><dd>{detail.available ? '曲库内歌曲' : '暂不可用，仍可取消收藏'}</dd>
              </dl>
            </>
          )}
          <div className="flex justify-end"><Button variant="outline" onClick={() => setDetail(null)}>关闭</Button></div>
        </DialogContent>
      </Dialog>
    </section>
  )
}

interface AddFavoritesProps {
  busy: boolean
  mutationError: string
  onClose: () => void
  restoreFocus: (event: Event) => void
  onSave: (ids: string[]) => void
}

function AddFavoritesDialog({ busy, mutationError, onClose, restoreFocus, onSave }: AddFavoritesProps) {
  const [input, setInput] = useState('')
  const [filter, setFilter] = useState({ q: '', page: 1 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [items, setItems] = useState<FavoriteSong[]>([])
  const [total, setTotal] = useState(0)
  const [added, setAdded] = useState(new Set<string>())
  const [selected, setSelected] = useState(new Map<string, FavoriteSong>())

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLoading(true)
    setError('')
    void Promise.all([favoritesApi.library(filter.q, filter.page - 1, signal), favoritesApi.ids(signal)])
      .then(([result, existing]) => {
        if (signal.aborted) return
        const ids = new Set(existing.songIds)
        setAdded(ids)
        setItems(result.items)
        setTotal(result.totalElements)
        setSelected(current => new Map([...current].filter(([id]) => !ids.has(id))))
        const last = Math.max(1, Math.ceil(result.totalElements / favoritePageSize))
        if (filter.page > last) setFilter(current => ({ ...current, page: last }))
      })
      .catch((reason: unknown) => { if (!signal.aborted) setError(problem(reason)) })
      .finally(() => { if (!signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [filter])

  function search(event: FormEvent) {
    event.preventDefault()
    setFilter({ q: input.trim(), page: 1 })
  }
  function selectSong(song: FavoriteSong, checked: boolean) {
    setSelected(current => {
      const next = new Map(current)
      if (checked) next.set(song.id, song)
      else next.delete(song.id)
      return next
    })
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-[720px]" showCloseButton={!busy} onCloseAutoFocus={restoreFocus} onPointerDownOutside={event => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>添加收藏歌曲</DialogTitle>
          <DialogDescription className="sr-only">从当前曲库选择要收藏的歌曲。</DialogDescription>
        </DialogHeader>
        {(error || mutationError) && <Alert variant="destructive">
          <AlertTitle>{error || mutationError}</AlertTitle>
          <AlertDescription>
            <Button type="button" size="sm" variant="outline" disabled={busy || loading}
              onClick={() => {
                const q = input.trim()
                setFilter({ q, page: q === filter.q ? filter.page : 1 })
              }}>重新读取备选歌曲</Button>
          </AlertDescription>
        </Alert>}
        <form onSubmit={search} className="flex gap-2">
          <CollectionSearchInput className="flex-1" label="搜索曲库" placeholder="搜索歌名或歌手"
            value={input} onChange={setInput} onClear={() => { setInput(''); setFilter({ q: '', page: 1 }) }} />
          <Button type="submit" variant="outline" disabled={busy}>搜索</Button>
        </form>
        {loading && <p className="text-sm text-muted-foreground" role="status">正在读取曲库与收藏状态…</p>}
        <div className="max-h-[40dvh] divide-y divide-border overflow-y-auto" aria-busy={loading}>
          {items.map(song => (
            <label key={song.id} className="flex min-w-0 items-center gap-2 py-2">
              <span className={checkboxTargetClass}>
                <Checkbox aria-label={`添加 ${song.title}`} checked={added.has(song.id) || selected.has(song.id)} disabled={busy || loading || !!error || added.has(song.id) || (selected.size >= maxSelection && !selected.has(song.id))}
                  onChange={event => selectSong(song, event.currentTarget.checked)} />
              </span>
              <SongIdentity song={song} />
              {added.has(song.id) && <Badge variant="secondary" className="ml-auto shrink-0">已收藏</Badge>}
            </label>
          ))}
          {!loading && !error && !items.length && <p className="p-4 text-center text-muted-foreground">{filter.q ? '没有匹配的歌曲' : '曲库暂无歌曲'}</p>}
        </div>
        <Pagination label="添加收藏分页" page={filter.page} total={total} disabled={busy || loading} onChange={page => setFilter({ q: input.trim(), page })} />
        {selected.size > 0 && <details open={!!mutationError} className="rounded-md border border-border px-3 py-2 text-sm">
          <summary className="cursor-pointer">查看已选歌曲</summary>
          <ul className="mt-2 max-h-32 divide-y divide-border overflow-y-auto" aria-label="待添加收藏">
            {[...selected.values()].map(song => <li key={song.id} className="flex items-center justify-between gap-2 py-1">
              <span className="min-w-0 wrap-anywhere">{song.title}<small className="block text-muted-foreground">{[artist(song), song.album].filter(Boolean).join(' · ')}</small></span>
              <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={`移除 ${song.title}`} onClick={() => selectSong(song, false)}>移除</Button>
            </li>)}
          </ul>
        </details>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <p className="mr-auto text-sm text-muted-foreground">已选 {selected.size} / {maxSelection} 首</p>
          <Button variant="outline" disabled={busy} onClick={onClose}>取消</Button>
          <Button disabled={busy || !selected.size || loading || !!error} onClick={() => onSave([...selected.keys()])}>{busy ? '正在添加…' : '添加所选'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
