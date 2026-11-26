import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { songTitle, type MediaSong } from '@/admin/songs-api'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { artists, type ArtistCandidate } from './api'
import { categories, Confirm, ErrorAlert, field, imageStates, imageUrl, Modal, Pages, problem } from './shared'
import type { Artist, ImageKind } from './types'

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
  return <Modal title={artist.name} description="查看歌手图片与曲库中关联的歌曲。" className="sm:max-w-[940px]" onClose={onClose} busy={busy}>
    <ErrorAlert error={error} />
    <div className="flex flex-wrap items-center justify-end gap-2">
      <label className="flex items-center gap-2 text-sm">歌手类型
        <select className={field} aria-label="设置歌手类型" value={artist.type === 'PERSON' ? 'UNKNOWN' : artist.type} disabled={busy}
          onChange={event => onType(event.target.value as Artist['type'])}>
          {categories.filter(value => value.value).map(value => <option key={value.value} value={value.value}>{value.label}</option>)}
        </select>
      </label>
    </div>
    <div className="grid grid-cols-[1fr_2fr] gap-3">
      <button type="button" className="relative grid aspect-square min-w-0 place-items-center overflow-hidden rounded-lg bg-secondary text-primary" onClick={() => onImages('portrait')}>
        {portrait ? <img src={portrait} className="absolute inset-0 size-full object-cover" alt="歌手头像" onError={() => onImageError(portrait)} /> : <span className="text-4xl">{artist.name.slice(0, 1)}</span>}
        <span className="absolute inset-x-0 bottom-0 bg-black/70 px-1 py-2 text-xs text-white sm:text-sm">上传 / 替换头像</span>
      </button>
      <button type="button" className="relative grid min-w-0 place-items-center overflow-hidden rounded-lg bg-secondary text-primary" onClick={() => onImages('background')}>
        {background ? <img src={background} className="absolute inset-0 size-full object-cover" alt="歌手背景图" onError={() => onImageError(background)} />
          : portrait ? <img src={portrait} className="absolute inset-0 size-full scale-110 object-cover opacity-75 blur-sm" alt="由歌手头像生成的背景预览" />
            : <span className="text-5xl">{artist.name.slice(0, 2)}</span>}
        {!artist.backgroundPath && artist.portraitPath && <em className="absolute top-2 left-2 rounded bg-black/60 p-1 text-xs text-white not-italic">头像生成预览</em>}
        <span className="absolute inset-x-0 bottom-0 bg-black/70 px-1 py-2 text-xs text-white sm:text-sm">上传 / 替换背景图</span>
      </button>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Button disabled={busy} onClick={() => onImages()}>选择平台获取封面</Button>
      <Button variant="outline" disabled={busy} onClick={onRetry}>重试自动补图</Button>
      <p className="text-sm text-muted-foreground">补齐缺少的图片，保留已有图片</p>
    </div>
    <div className="grid gap-2 rounded-lg bg-muted p-3 sm:grid-cols-2">
      {(['portrait', 'background'] as const).map(kind => <div className="flex flex-wrap items-center gap-2 text-sm" key={kind}>
        <strong>{kind === 'portrait' ? '头像' : '背景'}</strong><span className="text-muted-foreground">{imageStates[artist[`${kind}FetchState`] || 'PENDING']}</span>
        {artist[`${kind}FetchState`] === 'NEEDS_REVIEW' && <Button variant="ghost" size="sm" disabled={busy} onClick={() => onCandidates(kind)}>{kind === 'portrait' ? '查看头像候选' : '查看背景候选'}</Button>}
      </div>)}
    </div>
    {(artist.portraitAttribution || artist.backgroundAttribution) && <p className="text-sm text-muted-foreground">
      头像来源：{artist.portraitAttribution || '未获取'}；背景来源：{artist.backgroundAttribution || '未获取'}。
      {portraitUrl && <a href={portraitUrl} target="_blank" rel="noopener noreferrer" className="mr-2 text-primary underline">头像原图</a>}
      {backgroundUrl && <a href={backgroundUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">背景原图</a>}
    </p>}
    <h3 className="font-semibold">曲库中的歌曲 <small className="text-muted-foreground">{total}</small></h3>
    <ErrorAlert error={songsError}><Button variant="outline" size="sm" disabled={loading || busy} onClick={onRetrySongs}>重试读取歌曲</Button></ErrorAlert>
    {loading && <p className="text-sm text-muted-foreground" role="status">正在读取歌曲…</p>}
    {!loading && !songsError && <div className="divide-y divide-border">
      {songs.map(song => <div key={song.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
        <div className="min-w-0 basis-48">
          <h4 className="font-semibold wrap-anywhere">{songTitle(song)}</h4>
          <p className="text-sm text-muted-foreground wrap-anywhere">{song.relativePath}</p>
        </div>
        <div className="ml-auto flex gap-1">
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

  return <Modal title="确认歌手图片" description="对照来源并选择要使用的歌手图片。" className="sm:max-w-[660px]" busy={busy} onClose={onClose}>
    <ErrorAlert error={error}>{(stale || !items.length) && <Button variant="outline" size="sm" disabled={loading} onClick={() => setAttempt(value => value + 1)}>重新读取候选图片</Button>}</ErrorAlert>
    {loading ? <p role="status" className="text-sm text-muted-foreground">正在读取候选图片…</p>
      : blocked ? <p role="status" className="text-sm text-muted-foreground">当前已有图片或自动补图已暂停，可返回歌手详情查看。</p>
      : !error && !items.length ? <p className="text-sm text-muted-foreground">暂无候选图片</p>
      : <div className="grid gap-3 sm:grid-cols-2">
          {items.map(item => <article key={`${item.provider}:${item.externalId}`} className="grid gap-2 rounded-lg border border-border p-3">
            {item[kind] && <img src={artists.candidatePreview(artist.id, kind, item.provider, item.externalId)} alt="候选歌手图片" className={cn('w-full rounded-lg object-cover', kind === 'portrait' ? 'aspect-square' : 'aspect-video')} />}
            <p className="text-sm text-muted-foreground">{item.attribution} · {item.externalId}</p>
            <Button variant="outline" disabled={busy || stale} onClick={() => void choose(item)}>使用这张图片</Button>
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
    <Modal title="背景图补充来源" description="配置可选的 Fanart.tv 个人密钥。" onClose={close} busy={busy}>
      <p className="text-sm text-muted-foreground">Fanart.tv 个人密钥：{configured === null ? '正在检查…' : configured ? '已配置' : '未配置'}</p>
      <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void save() }}>
        <label className="grid gap-2 text-sm">Fanart.tv 个人 API 密钥
          <input className={field} type="password" autoComplete="new-password" aria-label="Fanart.tv 个人 API 密钥" value={key}
            placeholder="输入新密钥；留空则保持原设置" disabled={busy || configured === null} onChange={event => setKey(event.target.value)} />
        </label>
        <ErrorAlert error={error}>{configured === null && <Button type="button" variant="outline" size="sm" onClick={() => setAttempt(value => value + 1)}>重试</Button>}</ErrorAlert>
        <footer className="flex flex-wrap justify-end gap-2">
          {configured && <Button type="button" variant="ghost" className="text-destructive" disabled={busy} onClick={() => void save(true)}>清除密钥</Button>}
          <Button type="submit" disabled={busy || configured === null}>保存</Button>
        </footer>
      </form>
    </Modal>
    {discard && <Confirm value={{ title: '保留未保存内容', text: '新密钥尚未保存，确定离开？', approve: '放弃修改', cancel: '继续编辑', action: () => { setKey(''); onClose() } }} onClose={() => setDiscard(false)} />}
  </>
}
