import { ImagePlus, Play } from 'lucide-react'
import { toPlayerSong, useAdminPlayer } from '@/admin/player/admin-player'
import { StatusDot } from '@/components/admin'
import { SongCover } from '@/components/song-cover'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { songTitle, type MediaSong } from '@/admin/songs-api'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { artists, type ArtistCandidate } from './api'
import { categories, Confirm, ErrorAlert, field, imageStates, Modal, Pages, problem } from './shared'
import type { Artist, ImageKind } from './types'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'

function externalSource(value?: string) {
  return value && /^https?:\/\//i.test(value) ? value : ''
}

export function ArtistProfile({ artist, songs, page, total, loading, busy, error, songsError, usableImage, onImageError, onClose, onType, onImages, onRetry, onCandidates, onEdit, onReset, onPage, onRetrySongs }: {
  artist: Artist; songs: MediaSong[]; page: number; total: number; loading: boolean; busy: boolean; error: string; songsError: string;
  usableImage: (artist: Artist, kind?: ImageKind) => string; onImageError: (url: string) => void;
  onClose: () => void; onType: (type: Artist['type']) => void; onImages: (kind?: ImageKind) => void; onRetry: () => void;
  onCandidates: (kind: ImageKind) => void; onEdit: (song: MediaSong) => void; onReset: (song: MediaSong) => void; onPage: (page: number) => void; onRetrySongs: () => void;
}) {
  const portrait = usableImage(artist)
  const background = usableImage(artist, 'background')
  const portraitUrl = externalSource(artist.portraitSource)
  const backgroundUrl = externalSource(artist.backgroundSource)
  const { play } = useAdminPlayer()
  return <Modal title={artist.name} description="歌手与关联曲目" drawer hideTitle className="sv-artist-profile max-w-[760px]" onClose={onClose} busy={busy}
    footer={<Button variant="outline" disabled={busy} onClick={onClose}>返回歌手库</Button>}>
    <ErrorAlert error={error} />
    <div className="sv-artist-hero">
      {background ? <img src={background} alt="" onError={() => onImageError(background)} />
        : portrait && <img src={portrait} alt="" className="is-blurred" />}
      <div className="sv-artist-hero-content">
        <button type="button" className="sv-artist-hero-portrait" aria-label="管理歌手头像" onClick={() => onImages('portrait')}>
          {portrait ? <img src={portrait} alt="" onError={() => onImageError(portrait)} /> : artist.name.slice(0, 2)}
        </button>
        <div className="grid min-w-0 gap-1">
          <h2 className="text-xl font-bold leading-tight wrap-anywhere sm:text-3xl">{artist.name}</h2>
          <small>{total} 首歌曲</small>
          <select className="sv-artist-hero-type" aria-label="设置歌手类型" value={artist.type === 'PERSON' ? 'UNKNOWN' : artist.type} disabled={busy}
            onChange={event => onType(event.currentTarget.value as Artist['type'])}>
            {categories.filter(value => value.value).map(value => <option key={value.value} value={value.value}>{value.label}</option>)}
          </select>
        </div>
      </div>
    </div>
    {!!artist.aliases?.length && <p className="text-sm text-muted-foreground wrap-anywhere"><strong className="mr-2 text-foreground">别名</strong>{artist.aliases.join('、')}</p>}
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2" aria-label="歌手图片操作">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onImages('portrait')}><ImagePlus aria-hidden="true" />管理头像</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onImages('background')}>管理背景</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onImages()}>指定平台获取</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onRetry}>重试自动补图</Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {(['portrait', 'background'] as const).map(kind => {
          const state = artist[`${kind}FetchState`] || 'PENDING'
          return <div className="flex flex-wrap items-center gap-1" key={kind}>
            <StatusDot tone={state === 'NEEDS_REVIEW' ? 'warning' : state === 'READY' ? 'success' : 'neutral'}>
              {kind === 'portrait' ? '头像' : '背景'} · {imageStates[state] ?? state}
            </StatusDot>
            {state === 'NEEDS_REVIEW' && <Button variant="secondary" size="sm" disabled={busy} onClick={() => onCandidates(kind)}>{kind === 'portrait' ? '查看头像候选' : '查看背景候选'}</Button>}
          </div>
        })}
      </div>
    </div>
    {(artist.portraitAttribution || artist.backgroundAttribution) && <p className="text-sm text-muted-foreground">
      头像来源：{artist.portraitAttribution || '未获取'}；背景来源：{artist.backgroundAttribution || '未获取'}。
      {portraitUrl && <a href={portraitUrl} target="_blank" rel="noopener noreferrer" className="mr-2 text-primary underline">头像原图</a>}
      {backgroundUrl && <a href={backgroundUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">背景原图</a>}
    </p>}
    <h3 className="font-semibold">曲库中的歌曲 <small className="text-muted-foreground">{total}</small></h3>
    <ErrorAlert error={songsError}><Button variant="outline" size="sm" disabled={loading || busy} onClick={onRetrySongs}>重试读取歌曲</Button></ErrorAlert>
    {loading && <p className="text-sm text-muted-foreground" role="status">正在读取歌曲…</p>}
    {!loading && !songsError && <div className="divide-y divide-border rounded-lg border border-border">
      {songs.map(song => <div key={song.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5 hover:bg-muted/40">
        <SongCover songId={song.id} title={songTitle(song)} metadata={song.metadata} className="size-9" />
        <div className="min-w-0 grow basis-32">
          <h4 className="font-semibold wrap-anywhere">{songTitle(song)}</h4>
          <p className="text-sm text-muted-foreground wrap-anywhere">{song.relativePath}</p>
        </div>
        <div className="ml-auto flex flex-wrap gap-1">
          <Button type="button" variant="ghost" size="sm" aria-label={'播放 ' + songTitle(song)} onClick={() => play(toPlayerSong(song))}><Play aria-hidden="true" /></Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => onEdit(song)}>订正歌曲</Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => onReset(song)}>恢复歌手</Button>
        </div>
      </div>)}
    </div>}
    <Pages page={page} size={12} total={total} busy={loading || busy} onPage={onPage} />
  </Modal>
}

export function CandidatesDialog({ artist, kind, onClose, onChanged }: {
  artist: Artist; kind: ImageKind; onClose: () => void; onChanged: (artist: Artist) => void
}) {
  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState<ArtistCandidate[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [stale, setStale] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const active = useRef(false)
  const writing = useRef(false)
  const needsProfile = useRef(false)
  const profileChanged = useEffectEvent((profile: Artist) => onChanged(profile))
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    setLoading(true)
    setError('')
    async function load() {
      try {
        if (needsProfile.current) {
          const latest = await artists.get(artist.id, signal)
          if (signal.aborted) return
          profileChanged(latest)
          if (latest[`${kind}Version`] || latest[`${kind}FetchState`] === 'BLOCKED') {
            setItems([])
            setBlocked(true)
            return
          }
        }
        const result = await artists.candidates(artist.id, kind, signal)
        if (signal.aborted) return
        setItems(result)
        setStale(false)
        needsProfile.current = false
      } catch (reason) { if (!signal.aborted) setError(problem(reason)) }
      finally { if (!signal.aborted) setLoading(false) }
    }
    void load()
    return () => request.abort()
  }, [artist.id, attempt, kind])

  async function choose(candidate: ArtistCandidate) {
    if (writing.current || loading || stale || blocked) return
    writing.current = true
    setBusy(true)
    setError('')
    try {
      const result = await artists.selectCandidate(artist.id, kind, candidate.provider, candidate.externalId)
      if (active.current) { onChanged(result); onClose() }
    } catch (reason) {
      if (active.current) {
        setError(problem(reason))
        if (reason instanceof ApiError && (reason.status === 409 || reason.status === 404)) {
          setStale(true)
          needsProfile.current = reason.message === '已有图片或暂停补图，请刷新'
        }
      }
    }
    finally { writing.current = false; if (active.current) setBusy(false) }
  }

  return <Modal title="确认歌手图片" description="对照来源并选择要使用的歌手图片。" className="sm:max-w-[660px]" busy={busy} onClose={onClose}
    footer={<Button variant="outline" disabled={busy} onClick={onClose}>返回歌手详情</Button>}>
    <ErrorAlert error={error}>{(stale || !items.length) && <Button variant="outline" size="sm" disabled={loading} onClick={() => setAttempt(value => value + 1)}>重新读取候选图片</Button>}</ErrorAlert>
    {loading ? <p role="status" className="text-sm text-muted-foreground">正在读取候选图片…</p>
      : blocked ? <p role="status" className="text-sm text-muted-foreground">当前已有图片或自动补图已暂停，可返回歌手详情查看。</p>
      : !error && !items.length ? <p className="text-sm text-muted-foreground">暂无候选图片</p>
      : <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {items.map(item => <article key={`${item.provider}:${item.externalId}`} className="grid content-start gap-2 rounded-lg border border-border bg-card p-2.5">
            {item[kind] && <img src={artists.candidatePreview(artist.id, kind, item.provider, item.externalId)} alt="候选歌手图片" className={cn('w-full rounded-md border border-border object-cover', kind === 'portrait' ? 'aspect-square' : 'aspect-video')} />}
            <p className="text-xs text-muted-foreground wrap-anywhere">{item.attribution} · {item.externalId}</p>
            <Button variant="outline" size="sm" disabled={busy || stale} onClick={() => void choose(item)}>使用这张图片</Button>
          </article>)}
        </div>}
  </Modal>
}

export function BackgroundSettings({ onClose }: { onClose: () => void }) {
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [discard, setDiscard] = useState(false)
  const alive = useRef(false)
  const writing = useRef(false)

  useEffect(() => {
    alive.current = true
    const request = new AbortController()
    setError('')
    void artists.artworkSettings(request.signal)
      .then(result => { if (!request.signal.aborted) setConfigured(result.fanartConfigured) })
      .catch(reason => { if (!request.signal.aborted) setError(problem(reason)) })
    return () => { alive.current = false; request.abort() }
  }, [attempt])
  async function save(clear = false) {
    if (writing.current || configured === null) return
    writing.current = true
    setBusy(true)
    setError('')
    try {
      await artists.saveArtworkSettings(clear ? null : key, clear)
      if (alive.current) { setKey(''); onClose() }
    } catch (reason) { if (alive.current) setError(problem(reason)) }
    finally { writing.current = false; if (alive.current) setBusy(false) }
  }
  function close() {
    if (busy) return
    if (key) setDiscard(true)
    else onClose()
  }
  return <>
    <Modal title="背景图补充来源" description="配置可选的 Fanart.tv 个人密钥。" onClose={close} busy={busy} footer={<>
          {configured && <Button type="button" variant="destructive-outline" disabled={busy} onClick={() => void save(true)}>清除密钥</Button>}
          <Button type="submit" form="artist-background-form" disabled={busy || configured === null}>保存</Button>
      </>}>
      <p className="text-sm text-muted-foreground">Fanart.tv 个人密钥：{configured === null ? '正在检查…' : configured ? '已配置' : '未配置'}</p>
      <WorkbenchForm id="artist-background-form" className="grid gap-3" onSubmit={event => { event.preventDefault(); void save() }}>
        <label className="grid gap-2 text-sm">Fanart.tv 个人 API 密钥
          <TextInput className={field} type="password" autoComplete="new-password" aria-label="Fanart.tv 个人 API 密钥" value={key}
            placeholder="输入新密钥；留空则保持原设置" disabled={busy || configured === null} onChange={event => setKey(event.target.value)} />
        </label>
        <ErrorAlert error={error}>{configured === null && <Button type="button" variant="outline" size="sm" onClick={() => setAttempt(value => value + 1)}>重试</Button>}</ErrorAlert>
      </WorkbenchForm>
    </Modal>
    {discard && <Confirm value={{ title: '保留未保存内容', text: '新密钥尚未保存，确定离开？', approve: '放弃修改', cancel: '继续编辑', action: () => { setKey(''); onClose() } }} onClose={() => setDiscard(false)} />}
  </>
}
