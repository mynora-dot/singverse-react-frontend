import { Headphones, SlidersHorizontal } from 'lucide-react'
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { AdminPage, DataPanel, DataToolbar, SearchToolbar } from '@/components/admin'
import { PageHeader } from '@/components/ui/page-header'
import type { MediaSong } from '@/admin/songs-api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { artists } from './api'
import { ArtistProfile, BackgroundSettings, CandidatesDialog } from './artist-detail'
import { ArtworkDialog, ArtworkProgress } from './artwork'
import { ArtistImageEditor } from './image-editor'
import { categories, Confirm, ErrorAlert, field, imageStates, imageUrl, Modal, Pages, problem, type Confirmation } from './shared'
import { artistTypes, type Artist, type ArtistFilter, type ArtistSort, type ArtworkBatch, type ImageKind } from './types'

const Review = lazy(async () => ({ default: (await import('@/admin/modules/song-review')).SongReviewDialog }))
const emptyFilter: ArtistFilter = { q: '', type: '', countLessThan: null, artwork: '' }
const pageSize = 20
const maxSelection = 1000

function countThreshold(amount: number) {
  return Number.isInteger(amount) && amount > 0 ? amount : null
}

export function ArtistsView() {
  const location = useLocation()
  const navigate = useNavigate()
  const batches = new URLSearchParams(location.search).getAll('batch')
  const batchId = batches.length === 1 ? batches[0] || undefined : undefined
  const [query, setQuery] = useState('')
  const [countDraft, setCountDraft] = useState('')
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const [applied, setApplied] = useState(emptyFilter)
  const [sort, setSort] = useState<ArtistSort>('NAME_ASC')
  const [page, setPage] = useState(1)
  const [profiles, setProfiles] = useState<Artist[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [detailError, setDetailError] = useState('')
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState(new Map<string, Artist>())
  const [failedImages, setFailedImages] = useState(new Set<string>())
  const [profile, setProfile] = useState<Artist | null>(null)
  const [songs, setSongs] = useState<MediaSong[]>([])
  const [songPage, setSongPage] = useState(1)
  const [songTotal, setSongTotal] = useState(0)
  const [songsLoading, setSongsLoading] = useState(false)
  const [songsError, setSongsError] = useState('')
  const [editing, setEditing] = useState<MediaSong | null>(null)
  const [imageKind, setImageKind] = useState<ImageKind | null>(null)
  const [candidateKind, setCandidateKind] = useState<ImageKind | null>(null)
  const [artwork, setArtwork] = useState<{ ids: string[]; name: string } | null>(null)
  const [categoryTargets, setCategoryTargets] = useState<{ id: string; revision: number }[] | null>(null)
  const [bulkType, setBulkType] = useState('')
  const [categoryError, setCategoryError] = useState('')
  const [busy, setBusy] = useState(false)
  const [settings, setSettings] = useState(false)
  const [confirm, setConfirm] = useState<Confirmation | null>(null)
  const [listAttempt, setListAttempt] = useState(0)
  const [songAttempt, setSongAttempt] = useState(0)
  const [batchAttempt, setBatchAttempt] = useState(0)
  const countInput = useRef<HTMLInputElement>(null)
  const active = useRef(false)
  const writing = useRef(false)
  const listRead = useRef<AbortController | null>(null)
  const artworkPoll = useRef<AbortController | null>(null)
  const songsRead = useRef<AbortController | null>(null)
  const requestedArtist = useRef<AbortController | null>(null)
  const refreshedArtist = useRef<{ request: AbortController; afterSongChange: boolean } | null>(null)
  const artistWriteVersion = useRef(0)
  const overrideRead = useRef<AbortController | null>(null)
  const activeId = useRef('')
  const profileId = profile?.id
  const allPageSelected = profiles.length > 0 && profiles.every(artist => selected.has(artist.id))
  const hasFilters = !!(applied.q || applied.type || applied.artwork || applied.countLessThan)
  const commitCount = useEffectEvent((amount: number) => {
    const countLessThan = countThreshold(amount)
    if (countLessThan !== applied.countLessThan) search({ countLessThan })
  })
  const pollArtwork = useEffectEvent(() => {
    if (document.hidden || artworkPoll.current) return
    const request = new AbortController()
    artworkPoll.current = request
    void readList(request.signal)
      .catch(reason => { if (!request.signal.aborted) setListError(problem(reason)) })
      .finally(() => { if (artworkPoll.current === request) artworkPoll.current = null })
  })

  async function readList(signal: AbortSignal) {
    const result = await artists.list(applied, page - 1, sort, signal)
    if (signal.aborted) return
    const lastPage = Math.max(1, Math.ceil(result.totalElements / pageSize))
    if (page > lastPage) {
      setPage(lastPage)
      return
    }
    setProfiles(result.items)
    setTotal(result.totalElements)
  }

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      requestedArtist.current?.abort()
      refreshedArtist.current?.request.abort()
      overrideRead.current?.abort()
    }
  }, [])
  useEffect(() => {
    const input = countInput.current
    if (!input) return
    const commit = () => commitCount(input.valueAsNumber)
    input.addEventListener('change', commit)
    return () => input.removeEventListener('change', commit)
  }, [])
  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    listRead.current = request
    setLoading(true)
    setListError('')
    void readList(signal)
      .catch(reason => { if (!signal.aborted) setListError(problem(reason)) })
      .finally(() => { if (!signal.aborted) setLoading(false) })
    return () => request.abort()
  }, [applied, listAttempt, page, sort])
  useEffect(() => {
    if (!profileId) return
    const request = new AbortController()
    songsRead.current = request
    setSongsLoading(true)
    setSongsError('')
    void artists.songs(profileId, songPage - 1, request.signal)
      .then(result => {
        if (request.signal.aborted) return
        setSongs(result.items)
        setSongTotal(result.totalElements)
      })
      .catch(reason => { if (!request.signal.aborted) setSongsError(problem(reason)) })
      .finally(() => { if (!request.signal.aborted) setSongsLoading(false) })
    return () => request.abort()
  }, [profileId, songAttempt, songPage])
  const polling = !loading && !busy && !editing && !imageKind && !artwork && profiles.some(artist =>
    ['PENDING', 'RETRY', 'PROCESSING'].includes(artist.fetchState || '') || artist.portraitFetchState === 'PROCESSING')
  useEffect(() => {
    if (!polling) return
    const timer = setInterval(() => pollArtwork(), 8000)
    return () => {
      clearInterval(timer)
      artworkPoll.current?.abort()
      artworkPoll.current = null
    }
  }, [polling, applied, page, sort, listAttempt])

  function search(patch: Partial<ArtistFilter> = {}) {
    setPage(1)
    setApplied(value => ({ ...value, q: query.trim(), countLessThan: countThreshold(Number(countDraft)), ...patch }))
  }
  function clearFilters() {
    setPage(1)
    setQuery('')
    setCountDraft('')
    setApplied({ ...emptyFilter })
  }
  function toggleArtists(items: Artist[], checked: boolean) {
    const next = new Map(selected)
    let limited = false
    for (const artist of items) {
      if (!checked) next.delete(artist.id)
      else if (next.has(artist.id) || next.size < maxSelection) next.set(artist.id, artist)
      else limited = true
    }
    if (limited) setNotice('每批最多选择 1000 位歌手')
    setSelected(next)
  }
  function refreshList() {
    listRead.current?.abort()
    artworkPoll.current?.abort()
    setListAttempt(value => value + 1)
  }

  function forgetImages(artist: Artist) {
    setFailedImages(value => {
      const next = new Set(value)
      next.delete(imageUrl(artist))
      next.delete(imageUrl(artist, 'background'))
      return next
    })
  }
  function usableImage(artist: Artist, kind: ImageKind = 'portrait') {
    const url = imageUrl(artist, kind)
    return failedImages.has(url) ? '' : url
  }
  function failImage(url: string) { setFailedImages(value => new Set([...value, url])) }
  function caption(artist: Artist) {
    if (artist.portraitPath && failedImages.has(imageUrl(artist))) return '封面读取失败，打开详情重试'
    if (artist.portraitPath) return artist.portraitOrigin === 'UPLOAD' ? '已上传封面' : artist.portraitAttribution ? `${artist.portraitAttribution} · 已获取` : '封面已就绪'
    return imageStates[artist.portraitFetchState || 'PENDING'] || '等待获取封面'
  }
  function openArtist(artist: Artist) {
    requestedArtist.current?.abort()
    refreshedArtist.current?.request.abort()
    overrideRead.current?.abort()
    songsRead.current?.abort()
    activeId.current = artist.id
    setDetailError('')
    setSongsError('')
    setSongsLoading(true)
    forgetImages(artist)
    setProfile(artist)
    setSongs([])
    setSongTotal(0)
    setSongPage(1)
    setSongAttempt(value => value + 1)
    setCandidateKind(null)
  }
  async function openById(id: string) {
    const local = profiles.find(artist => artist.id === id)
    if (local) { openArtist(local); return }
    requestedArtist.current?.abort()
    const request = new AbortController()
    requestedArtist.current = request
    try {
      const artist = await artists.get(id, request.signal)
      if (!request.signal.aborted) openArtist(artist)
    } catch (reason) { if (!request.signal.aborted) setListError(problem(reason)) }
  }
  function closeArtist() {
    activeId.current = ''
    requestedArtist.current?.abort()
    refreshedArtist.current?.request.abort()
    overrideRead.current?.abort()
    songsRead.current?.abort()
    setProfile(null)
    setImageKind(null)
    setCandidateKind(null)
    setEditing(null)
  }
  function acceptArtist(artist: Artist) {
    const update = (item: Artist) => item.id === artist.id ? { ...artist, count: artist.count ?? item.count } : item
    setProfiles(items => items.map(update))
    setProfile(current => current && update(current))
    setSelected(value => {
      const item = value.get(artist.id)
      return item ? new Map(value).set(artist.id, update(item)) : value
    })
    forgetImages(artist)
  }
  function imageChanged(artist: Artist) {
    artistWriteVersion.current += 1
    acceptArtist(artist)
    refreshList()
    setBatchAttempt(value => value + 1)
  }

  async function refreshProfile(id: string, afterSongChange: boolean) {
    const pending = refreshedArtist.current
    if (!afterSongChange && pending?.afterSongChange && !pending.request.signal.aborted) return
    pending?.request.abort()
    const request = new AbortController()
    refreshedArtist.current = { request, afterSongChange }
    const writeVersion = artistWriteVersion.current
    try {
      const artist = await artists.get(id, request.signal)
      if (request.signal.aborted || activeId.current !== id) return
      if (afterSongChange && !artist.count) { closeArtist(); return }
      if (writeVersion === artistWriteVersion.current) acceptArtist(artist)
      if (afterSongChange) {
        setSongPage(value => Math.min(value, Math.max(1, Math.ceil((artist.count ?? 0) / 12))))
        setSongAttempt(value => value + 1)
      }
    } catch (reason) {
      if (!request.signal.aborted && activeId.current === id && (afterSongChange || writeVersion === artistWriteVersion.current)) {
        setDetailError(problem(reason))
      }
    } finally {
      if (refreshedArtist.current?.request === request) refreshedArtist.current = null
    }
  }
  function refreshAfterArtwork() {
    if (writing.current || imageKind || editing) return
    refreshList()
    if (profileId) void refreshProfile(profileId, false)
  }
  function batchCreated(batch: ArtworkBatch) {
    const params = new URLSearchParams(location.search)
    params.set('batch', batch.id)
    void navigate({ search: `?${params}`, hash: location.hash }, { replace: true })
    refreshAfterArtwork()
  }
  async function changedSong(song?: MediaSong) {
    if (song) setSongs(items => items.map(item => item.id === song.id ? song : item))
    setEditing(null)
    refreshList()
    if (profileId) await refreshProfile(profileId, true)
  }
  function changeSongPage(next: number) {
    if (next === songPage) return
    songsRead.current?.abort()
    overrideRead.current?.abort()
    setSongsError('')
    setSongsLoading(true)
    setSongPage(next)
  }

  async function perform(action: () => Promise<void>, onFailure: (reason: unknown) => void = reason => setDetailError(problem(reason))) {
    if (writing.current) return
    writing.current = true
    setBusy(true)
    setDetailError('')
    try { await action() }
    catch (reason) { if (active.current) onFailure(reason) }
    finally {
      writing.current = false
      if (active.current) setBusy(false)
    }
  }
  function changeType(type: Artist['type']) {
    if (!profile) return
    const { id, revision } = profile
    void perform(async () => {
      const next = await artists.category(id, type, revision)
      if (!active.current) return
      artistWriteVersion.current += 1
      acceptArtist(next)
      refreshList()
    })
  }
  function retry() {
    if (!profileId) return
    const id = profileId
    void perform(async () => {
      await artists.retry(id)
      if (!active.current) return
      setNotice('已恢复自动补图，已有图片会保留')
      refreshList()
      setBatchAttempt(value => value + 1)
      await refreshProfile(id, false)
    })
  }
  function resetSong(song: MediaSong) {
    overrideRead.current?.abort()
    const request = new AbortController()
    overrideRead.current = request
    const id = profileId
    void artists.override(song.id, request.signal)
      .then(state => {
        if (request.signal.aborted || id !== activeId.current) return
        if (!state.overridden) { setDetailError('这首歌没有 NAS 歌手订正'); return }
        setConfirm({ title: '恢复扫描值', text: '恢复扫描的歌手信息？原文件不会修改。', approve: '恢复', cancel: '保留订正', action: () => void perform(async () => {
          await artists.reset(song.id, state.revision)
          if (active.current) await changedSong()
        }) })
      })
      .catch(reason => { if (!request.signal.aborted) setDetailError(problem(reason)) })
  }
  function openCategories() {
    setCategoryTargets([...selected.values()].map(artist => ({ id: artist.id, revision: artist.revision })))
    setBulkType('')
    setCategoryError('')
  }
  function saveCategories() {
    if (!categoryTargets?.length || !bulkType) return
    setCategoryError('')
    void perform(async () => {
      await artists.categories(categoryTargets, bulkType as Artist['type'])
      if (!active.current) return
      setCategoryTargets(null)
      setSelected(new Map())
      setNotice('已更新所选歌手类型')
      refreshList()
    }, reason => setCategoryError(reason instanceof ApiError && reason.status === 409
      ? `${reason.message}。本次未更新，请取消后刷新并重新选择。`
      : '未能确认更新结果，已保留选择。请刷新核对后再试。'))
  }
  function openArtwork(artist?: Artist) {
    setArtwork({ ids: artist ? [artist.id] : [...selected.keys()], name: artist?.name || '' })
  }
  function submit(event: FormEvent) { event.preventDefault(); search() }

  return (
    <AdminPage aria-label="歌手" className="gap-3 sm:gap-4">
      <PageHeader title="歌手" badge={<span className="text-sm text-muted-foreground" aria-live="polite">{total} 位</span>}
        actions={<><Button size="sm" variant="outline" onClick={() => setSettings(true)}>背景图来源</Button><Button size="sm" disabled={!total && !selected.size} onClick={() => openArtwork()}>获取歌手封面</Button></>} />
      <ErrorAlert error={listError}><Button variant="outline" size="sm" onClick={refreshList}>重新读取</Button></ErrorAlert>
      {notice && <p className="text-sm text-primary" role="status">{notice}</p>}
      <ArtworkProgress batchId={batchId} refresh={batchAttempt} onChanged={refreshAfterArtwork} onArtist={id => void openById(id)} />
      <div className="grid min-w-0 gap-1.5">
        <SearchToolbar className="[&>div:first-child]:flex-wrap" label="搜索歌手库" placeholder="歌手、别名或拼音" clearLabel="清除搜索" maxLength={200}
          value={query} onChange={setQuery} onSubmit={submit} filters={<>
            <Button variant="outline" type="button" className="px-2.5 lg:hidden" aria-expanded={mobileFiltersOpen} aria-controls="artist-extra-filters" onClick={() => setMobileFiltersOpen(value => !value)}>
              <SlidersHorizontal aria-hidden="true" />筛选
            </Button>
            <div id="artist-extra-filters" className={cn('min-w-0 flex-wrap items-center gap-2 max-lg:basis-full', mobileFiltersOpen ? 'flex' : 'hidden lg:flex')}>
              <select className={field} aria-label="按封面状态筛选" value={applied.artwork} onChange={event => search({ artwork: event.target.value })}>
                <option value="">全部封面状态</option><option value="MISSING">还没有封面</option><option value="REVIEW">有候选待确认</option>
              </select>
              <label className="flex min-w-0 items-center gap-1.5 text-sm">歌曲少于
                <input ref={countInput} className={cn(field, 'w-20')} min={1} max={1000000} type="number" step={1} aria-label="歌曲数量小于" value={countDraft} placeholder="不限"
                  onChange={event => setCountDraft(event.target.value)} onKeyDown={event => {
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                    event.preventDefault()
                    search()
                  }} />首
              </label>
            </div>
          </>} />
        <DataToolbar actions={<>
          <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={allPageSelected} disabled={!profiles.length || loading}
            onChange={event => toggleArtists(profiles, event.target.checked)} />本页全选</label>
          <span className="text-xs text-muted-foreground sm:text-sm">{loading ? '正在读取…' : `第 ${(page - 1) * pageSize + (profiles.length ? 1 : 0)}–${(page - 1) * pageSize + profiles.length} 位`}</span>
          <select className={cn(field, 'ml-1 min-h-9')} aria-label="歌手排序" value={sort} disabled={loading}
            onChange={event => { setSort(event.target.value as ArtistSort); search() }}>
            <option value="NAME_ASC">名称排序</option><option value="UPDATED_DESC">最新更新</option>
          </select>
        </>}>
          <div className="flex flex-wrap gap-0.5" role="group" aria-label="按歌手类型筛选">
            {categories.map(item => <Button variant={applied.type === item.value ? 'secondary' : 'ghost'} size="sm" type="button" key={item.value}
              className="rounded-full px-2 text-xs sm:px-3 sm:text-sm" aria-pressed={applied.type === item.value}
              onClick={() => search({ type: item.value })}>{item.label}</Button>)}
            {hasFilters && <Button type="button" size="sm" variant="ghost" className="px-2 text-xs" onClick={clearFilters}>重置</Button>}
          </div>
        </DataToolbar>
        {selected.size > 0 && <div className="flex flex-wrap items-center gap-1.5 rounded-[0.625rem] bg-secondary px-2.5 py-1 text-sm">
          <span className="mr-auto">已选 <strong>{selected.size}</strong> 位 · 跨页保留</span>
          <Button variant="outline" size="sm" onClick={() => openArtwork()}>批量获取封面</Button>
          <Button variant="outline" size="sm" onClick={openCategories}>标注歌手类型</Button>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Map())}>取消选择</Button>
        </div>}
        {loading && !profiles.length ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" role="status" aria-label="正在读取歌手">
          {Array.from({ length: 5 }, (_, index) => <div key={index} className="aspect-square rounded-lg bg-muted motion-safe:animate-pulse" />)}
        </div> : !profiles.length && !listError ? <DataPanel empty={<>
          <Headphones className="size-9 text-muted-foreground" aria-hidden="true" />
          <h2 className="font-semibold">{hasFilters ? '没有找到符合条件的歌手' : '暂无歌手'}</h2>
          {hasFilters ? <Button variant="outline" onClick={clearFilters}>查看全部歌手</Button>
            : <Button variant="outline" asChild><Link to="/library/media">添加歌曲来源 →</Link></Button>}
        </>} /> : !!profiles.length && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-busy={loading}>
          {profiles.map(artist => {
            const avatar = usableImage(artist)
            const backdrop = usableImage(artist, 'background')
            return <article key={artist.id} className={cn('group grid min-w-0 overflow-hidden rounded-[0.625rem] border border-border bg-card', selected.has(artist.id) && 'border-primary ring-1 ring-primary')}>
              <div className="relative">
                <button type="button" className="grid aspect-square w-full min-w-0 place-items-center overflow-hidden rounded-t-lg bg-secondary text-primary ring-1 ring-inset ring-border/40" aria-label={`查看歌手 ${artist.name}`} onClick={() => openArtist(artist)}>
                  {avatar || backdrop ? <img className="size-full object-cover" src={avatar || backdrop} loading="lazy" alt={avatar ? `${artist.name}封面` : ''} onError={() => failImage(avatar || backdrop)} />
                    : <span className="text-3xl font-semibold sm:text-4xl" aria-hidden="true">{artist.name.slice(0, 2)}</span>}
                </button>
                <label className="absolute top-1 left-1 z-10 grid size-11 cursor-pointer place-items-center">
                  <span className="grid size-7 place-items-center rounded-lg border border-border/80 bg-card/85 shadow-sm backdrop-blur-xs transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 group-has-[:checked]:border-primary group-has-[:checked]:bg-card group-has-[:checked]:opacity-100">
                    <input type="checkbox" className="size-4 accent-primary" aria-label={`选择歌手 ${artist.name}`}
                      checked={selected.has(artist.id)} onChange={event => toggleArtists([artist], event.target.checked)} />
                  </span>
                </label>
                <Badge variant="secondary" className="absolute right-2 bottom-2">{artistTypes[artist.type] || '待分类'}</Badge>
              </div>
              <div className="grid min-w-0 gap-0.5 p-2.5">
                <button type="button" className="min-h-8 min-w-0 truncate rounded-md text-left text-[15px] font-semibold hover:text-primary sm:text-base" onClick={() => openArtist(artist)} title={artist.name}>{artist.name}</button>
                <p className="text-sm text-muted-foreground">{artist.count || 0} 首歌曲</p>
                <p className="text-xs text-muted-foreground wrap-anywhere">{caption(artist)}</p>
              </div>
            </article>
          })}
        </div>}
        <Pages page={page} size={pageSize} total={total} busy={loading} onPage={setPage} />
      </div>

      {profile && <ArtistProfile artist={profile} songs={songs} page={songPage} total={songTotal} loading={songsLoading} busy={busy} error={detailError} songsError={songsError}
        usableImage={usableImage} onImageError={failImage} onClose={closeArtist} onType={changeType}
        onImages={kind => kind ? setImageKind(kind) : openArtwork(profile)} onRetry={retry} onCandidates={setCandidateKind}
        onEdit={setEditing} onReset={resetSong} onPage={changeSongPage} onRetrySongs={() => setSongAttempt(value => value + 1)} />}
      <ArtworkDialog open={!!artwork} selectedIds={artwork?.ids ?? []} single={artwork?.name ?? ''} filter={applied} total={total}
        onClose={() => setArtwork(null)} onCreated={batchCreated} />
      {categoryTargets && <Modal title="标注歌手类型" description="为选中的歌手标注相同类型。" onClose={() => setCategoryTargets(null)} busy={busy} footer={<>
          <Button variant="outline" disabled={busy} onClick={() => setCategoryTargets(null)}>取消</Button>
          <Button disabled={busy || !bulkType} onClick={saveCategories}>确认标注</Button>
        </>}>
        <p className="text-sm text-muted-foreground">将为已选的 <strong>{categoryTargets.length} 位歌手</strong> 设置相同类型，包含跨页选择。请选择你已确认的类型。</p>
        <select className={field} aria-label="批量标注歌手类型" value={bulkType} disabled={busy} onChange={event => setBulkType(event.target.value)}>
          <option value="" disabled>选择歌手类型</option>{categories.filter(item => item.value).map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        <ErrorAlert error={categoryError} />
      </Modal>}
      {profile && candidateKind && <CandidatesDialog key={profile.id + candidateKind} artist={profile} kind={candidateKind} onClose={() => setCandidateKind(null)} onChanged={imageChanged} />}
      {settings && <BackgroundSettings onClose={() => setSettings(false)} />}
      {profile && imageKind && <ArtistImageEditor key={profile.id + imageKind} artist={profile} kind={imageKind} onClose={() => setImageKind(null)} onChanged={imageChanged} />}
      {editing && <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">正在打开歌曲订正…</p>}>
        <Review songId={editing.id} onClose={() => setEditing(null)} onApplied={song => void changedSong(song)} />
      </Suspense>}
      {confirm && <Confirm value={confirm} onClose={() => setConfirm(null)} />}
    </AdminPage>
  )
}
