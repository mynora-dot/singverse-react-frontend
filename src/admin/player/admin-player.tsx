import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { ArrowLeftRight, AudioLines, Disc3, Expand, ListMusic, LoaderCircle, Maximize, Pause, PictureInPicture2, Play, RotateCcw, Settings2, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react'
import { SongCover } from '@/components/song-cover'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Slider } from '@/components/ui/slider'
import { cn } from '@/lib/utils'
import { songArtists, songTitle, type MediaSong } from '../songs-api'
import { PlaybackController, initialPlayerState, isAudioSong, type PlayerSong, type PlayerVolume } from './playback-controller'
import type { Encoding, Quality } from './playback'
import './admin-player.css'

type Selection = { songs: PlayerSong[]; index: number; sequence: number }
type PlayerState = typeof initialPlayerState
type PlayerActions = {
  play: (song: PlayerSong) => void
  playQueue: (songs: PlayerSong[]) => void
  clock: ReturnType<typeof createClock>
}

const PlayerContext = createContext<PlayerActions | null>(null)
const LayoutContext = createContext<{ active: boolean; pip: 'left' | 'right' | null }>({ active: false, pip: null })

function createClock() {
  let position = { songId: '', seconds: 0 }
  const listeners = new Set<() => void>()
  return {
    get: () => position,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    write(songId: string, seconds: number) {
      const rounded = Math.floor(seconds * 4) / 4
      if (position.songId === songId && position.seconds === rounded) return
      position = { songId, seconds: rounded }
      for (const listener of listeners) listener()
    },
  }
}

export function useAdminPlayerClock() {
  const { clock } = useAdminPlayer()
  return useSyncExternalStore(clock.subscribe, clock.get)
}

export function useAdminPlayerLayout() {
  return useContext(LayoutContext)
}

const miniPreference = 'singverse.admin.mv-preview'

function readMiniPreference(): boolean {
  try { return localStorage.getItem(miniPreference) !== 'closed' }
  catch { return true }
}

export function toPlayerSong(song: MediaSong): PlayerSong {
  const extension = song.result.extension?.replace(/^\./, '') || song.relativePath.split('.').pop()
  const quality = song.result.qualityTags?.find(tag => /^(8K|4K|2K|UHD|2160P|1080P|720P)$/i.test(tag))
  return {
    id: song.id,
    title: songTitle(song),
    artist: songArtists(song).join(' / '),
    relativePath: song.relativePath,
    specs: [extension, quality].filter(Boolean).join(' · ').toUpperCase(),
  }
}

export function useAdminPlayer() {
  const context = useContext(PlayerContext)
  if (!context) throw new Error('AdminPlayerProvider 缺失')
  return context
}

export function AdminPlayerProvider({ children }: { children: ReactNode }) {
  const [selection, setSelection] = useState<Selection | null>(null)
  const [mini, setMini] = useState(readMiniPreference)
  const [theater, setTheater] = useState(false)
  const [clock] = useState(createClock)
  const [left, setLeft] = useState(false)
  const controller = useRef<PlaybackController>(null)
  const current = useRef<Selection | null>(null)
  const volume = useRef<PlayerVolume>(initialPlayerState)
  const sequence = useRef(0)

  const select = useCallback((next: Selection | null) => {
    current.current = next
    setSelection(next)
    clock.write(next?.songs[next.index]?.id ?? '', 0)
    if (!next) setTheater(false)
  }, [clock])

  const playQueue = useCallback((songs: PlayerSong[]) => {
    if (songs.length) select({ songs, index: 0, sequence: ++sequence.current })
  }, [select])
  const play = useCallback((song: PlayerSong) => {
    const selection = current.current
    if (selection?.songs[selection.index]?.id === song.id) {
      controller.current?.play()
      return
    }
    playQueue([song])
  }, [playQueue])
  const actions = useMemo(() => ({ play, playQueue, clock }), [play, playQueue, clock])

  function jump(offset: number) {
    const previous = current.current
    if (!previous) return
    const index = previous.index + offset
    if (previous.songs[index]) select({ ...previous, index, sequence: ++sequence.current })
  }

  function toggleMini(open: boolean) {
    setMini(open)
    try { localStorage.setItem(miniPreference, open ? 'open' : 'closed') }
    catch { /* The preference is still available for this session. */ }
  }

  const song = selection?.songs[selection.index]
  const pip = song && !isAudioSong(song) && mini && !theater ? (left ? 'left' : 'right') : null
  const layout = useMemo(() => ({ active: !!song, pip } as const), [!!song, pip])
  const queue = <PlayerQueue selection={selection} jump={jump} />
  return <PlayerContext.Provider value={actions}>
    <LayoutContext.Provider value={layout}>{children}</LayoutContext.Provider>
    {selection && song ? <ActivePlayer
      sessionKey={selection.sequence} song={song} clock={clock} theater={theater} setTheater={setTheater}
      controller={controller} sound={volume} mini={mini} left={left}
      previous={selection.index > 0} next={selection.index < selection.songs.length - 1}
      queue={queue} jump={jump} onEnded={key => { if (current.current?.sequence === key) jump(1) }}
      toggleMini={toggleMini} switchSide={() => setLeft(value => !value)} onStop={() => select(null)} />
      : <footer className="sv-player-dock sv-player-idle" aria-label="底部播放坞">
        <div className="sv-player-identity">
          <span className="sv-player-idle-icon"><Disc3 aria-hidden="true" /></span>
          <div className="min-w-0"><strong>未播放</strong><p className="sv-player-idle-hint">从曲库或歌单选择歌曲</p></div>
        </div>
        <div className="sv-player-end">
          <Roles />
          <button type="button" className="sv-player-icon sv-player-skip" aria-label="下一首" disabled><SkipForward aria-hidden="true" /></button>
          {queue}
        </div>
      </footer>}
  </PlayerContext.Provider>
}

function PlayerQueue({ selection, jump }: { selection: Selection | null; jump: (offset: number) => void }) {
  const [open, setOpen] = useState(false)
  const count = selection?.songs.length ?? 0
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <button type="button" className="sv-player-action sv-player-queue-button" aria-label={`已点歌单（${count} 首）`} title="已点歌单">
        <ListMusic aria-hidden="true" /><span className="sv-player-queue-label">已点歌单</span><span className="sv-player-queue-count">{count}</span>
      </button>
    </DialogTrigger>
    <DialogContent className="sv-admin-compact-dialog max-w-md" header={<DialogHeader>
      <DialogTitle>已点歌单</DialogTitle>
      <DialogDescription>{count ? `当前播放队列 · ${count} 首` : '暂无已点歌曲'}</DialogDescription>
    </DialogHeader>}>
      {selection ? <ol className="sv-player-queue-list" aria-label="播放顺序">{selection.songs.map((song, index) => (
        <li key={song.id + ':' + index}>
          <button type="button" aria-current={index === selection.index ? 'true' : undefined} disabled={index === selection.index}
            onClick={() => { jump(index - selection.index); setOpen(false) }}>
            <span className="sv-player-queue-position">{index + 1}</span>
            <span className="sv-player-queue-song"><strong>{song.title}</strong>{song.artist && <small>{song.artist}</small>}</span>
            {index === selection.index ? <span className="sv-player-queue-current">当前曲目</span> : <Play aria-hidden="true" />}
          </button>
        </li>
      ))}</ol> : <p className="text-sm text-muted-foreground">点唱一首歌曲或播放歌单后，可以在这里查看播放顺序。</p>}
    </DialogContent>
  </Dialog>
}

function formatTime(value: number) {
  const seconds = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

function Timeline({ state, controller }: { state: PlayerState; controller: RefObject<PlaybackController | null> }) {
  const [draft, setDraft] = useState<number>()
  const dragging = useRef(false)
  const position = state.loading ? state.position : draft ?? state.position
  function release() {
    dragging.current = false
    setDraft(undefined)
  }

  return <div className="sv-player-timeline">
    <span>{formatTime(position)}</span>
    <Slider min={0} max={state.duration || 1} step={1}
      value={Math.min(position, state.duration || 1)} disabled={state.loading || !!state.failure || !state.duration}
      label="播放进度" valueText={formatTime(position)}
      onPointerDown={() => { dragging.current = true }}
      onChange={value => { if (dragging.current) setDraft(value) }}
      onCommit={value => { controller.current?.seek(value); release() }}
      onLostPointerCapture={release} onPointerCancel={release} />
    <span>{formatTime(state.duration)}</span>
  </div>
}

function Roles({ state, controller }: { state?: PlayerState; controller?: RefObject<PlaybackController | null> }) {
  const disabled = !state || state.loading || !!state.failure
  return <div className="sv-player-roles" role="group" aria-label="声音切换">
    <button type="button" aria-pressed={state?.role === 'original'} disabled={disabled}
      onClick={() => controller?.current?.selectRole('original')}>原唱</button>
    <button type="button" aria-pressed={state?.role === 'backing'} disabled={disabled || !state?.backingAvailable}
      title={state && !state.backingAvailable ? '伴奏未就绪' : undefined} onClick={() => controller?.current?.selectRole('backing')}>伴奏</button>
  </div>
}

function Volume({ state, controller }: { state: PlayerState; controller: RefObject<PlaybackController | null> }) {
  const Icon = state.muted || state.volume === 0 ? VolumeX : Volume2
  return <div className="sv-player-volume">
    <button className="sv-player-icon" type="button" aria-label={state.muted ? '取消静音' : '静音'} onClick={() => controller.current?.toggleMute()}><Icon aria-hidden="true" /></button>
    <Slider min={0} max={100} value={state.volume} label="音量" valueText={state.volume + '%'} onChange={value => controller.current?.setVolume(value)} />
  </div>
}

function ActivePlayer({ song, sessionKey, controller, sound, mini, left, previous, next, queue, jump, onEnded, toggleMini, switchSide, onStop, theater, setTheater, clock }: {
  song: PlayerSong
  sessionKey: number
  theater: boolean
  setTheater: (value: boolean) => void
  clock: ReturnType<typeof createClock>
  controller: RefObject<PlaybackController | null>
  sound: RefObject<PlayerVolume>
  mini: boolean
  left: boolean
  previous: boolean
  next: boolean
  queue: ReactNode
  jump: (offset: number) => void
  onEnded: (key: number) => void
  toggleMini: (open: boolean) => void
  switchSide: () => void
  onStop: () => void
}) {
  const [state, setState] = useState<PlayerState>(() => ({ ...initialPlayerState, ...sound.current }))
  const video = !isAudioSong(song)
  const dialog = useRef<HTMLDialogElement>(null)
  const screenLayout = useRef<HTMLDivElement>(null)
  const mount = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement>(null)
  const theaterClose = useRef<HTMLButtonElement>(null)
  const { id, kind, relativePath } = song
  const ended = useRef(onEnded)
  useLayoutEffect(() => { ended.current = onEnded }, [onEnded])
  useEffect(() => {
    const player = new PlaybackController({ id, kind, relativePath }, mount.current!, value => {
      sound.current = { muted: value.muted, volume: value.volume }
      setState(value)
      clock.write(id, value.position)
    }, sound.current, () => ended.current(sessionKey))
    setState({ ...initialPlayerState, ...sound.current })
    controller.current = player
    player.open(true)
    return () => {
      if (controller.current === player) controller.current = null
      player.dispose()
    }
  }, [id, kind, relativePath, sessionKey, controller, sound, clock])

  const mode = theater ? 'theater' : video && mini ? 'pip' : 'hidden'
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    if (element.open) element.close()
    if (mode === 'theater') {
      element.showModal()
      theaterClose.current?.focus({ preventScroll: true })
    } else {
      // Open the nonmodal preview without moving focus from the song list.
      if (mode === 'pip') element.setAttribute('open', '')
      const target = returnFocus.current
      returnFocus.current = null
      if (target?.getClientRects().length) target.focus({ preventScroll: true })
    }
  }, [mode])

  function openTheater() {
    if (document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement
    setTheater(true)
  }

  async function fullscreen() {
    try {
      if (document.fullscreenElement === screenLayout.current) await document.exitFullscreen()
      else if (screenLayout.current?.requestFullscreen) await screenLayout.current.requestFullscreen()
      else throw new Error()
    } catch {
      controller.current?.setNotice('当前浏览器不支持全屏播放')
    }
  }

  function leaveTheater() {
    if (document.fullscreenElement === screenLayout.current) void document.exitFullscreen().catch(() => {})
    setTheater(false)
  }

  const PlayIcon = state.playing ? Pause : Play
  const playButton = <button type="button" className="sv-player-icon sv-player-play" aria-label={state.playing ? '暂停' : '播放'}
    disabled={state.loading || !!state.failure} onClick={() => controller.current?.togglePlay()}><PlayIcon aria-hidden="true" /></button>
  const statusLabel = state.failure || (state.loading ? '正在准备播放…' : state.buffering ? '正在缓冲…' :
    state.playing ? '播放中' : state.duration > 0 && state.position >= state.duration ? '播放结束' : '已暂停')
  const detail = !state.failure && state.notice || song.artist
  const stageTitle = video ? '剧场与编码' : '播放设置'
  const StageIcon = video ? Expand : Settings2

  return <>
    <footer className="sv-player-dock" data-player="active" aria-label="底部播放坞">
      <div className="sv-player-identity">
        <button type="button" className={cn('sv-player-art', video && 'is-video')} aria-label={stageTitle} onClick={openTheater}>
          <SongCover songId={id} title={song.title} className="size-full rounded-none" />
        </button>
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2"><strong className="truncate" title={song.title}>{song.title}</strong>
            {song.specs && <small className={cn('sv-media-spec', video && 'is-video')}>{song.specs}</small>}</div>
          <div className="sv-player-meta">
            <span className="sv-player-status" data-playing={statusLabel === '播放中' || undefined} data-error={!!state.failure || undefined} role="status" title={statusLabel}>
              <i aria-hidden="true" /><span>{statusLabel}</span>
            </span>
            {detail && <span className="truncate" title={detail}>{detail}</span>}
          </div>
        </div>
      </div>
      <div className="sv-player-center">
        <div className="sv-player-transport">
          <button type="button" className="sv-player-icon sv-player-skip sv-player-previous" aria-label="上一首" disabled={!previous} onClick={() => jump(-1)}><SkipBack aria-hidden="true" /></button>
          {state.failure ? <button type="button" className="sv-player-icon" aria-label="重新加载播放" onClick={() => controller.current?.retry()}><RotateCcw aria-hidden="true" /></button> : playButton}
          <button type="button" className="sv-player-icon sv-player-skip" aria-label="下一首" title="切歌" disabled={!next} onClick={() => jump(1)}><SkipForward aria-hidden="true" /></button>
          <Roles state={state} controller={controller} />
        </div>
        <Timeline key={sessionKey} state={state} controller={controller} />
      </div>
      <div className="sv-player-end">
        {video && <button type="button" className="sv-player-action" aria-label="悬浮 MV 小窗" aria-pressed={mini} onClick={() => toggleMini(!mini)}>
          <PictureInPicture2 aria-hidden="true" /><span>小窗</span></button>}
        <button type="button" className="sv-player-action sv-player-settings" aria-label={stageTitle} onClick={openTheater}><StageIcon aria-hidden="true" /><span>{stageTitle}</span></button>
        <Volume state={state} controller={controller} />
        {queue}
        <button type="button" className="sv-player-icon sv-player-stop" aria-label="关闭播放器" onClick={onStop}><X aria-hidden="true" /></button>
      </div>
    </footer>
    <dialog ref={dialog} className="sv-player-stage" data-mode={mode} data-side={left ? 'left' : 'right'}
      aria-label={mode === 'pip' ? 'MV 悬浮小窗' : stageTitle}
      onCancel={event => { event.preventDefault(); leaveTheater() }}>
      <div className="sv-player-stage-layout" ref={screenLayout}>
        <div className="sv-player-screen">
          <div className="sv-player-mount" ref={mount} />
          {video && !state.loading && !state.failure && <button className="sv-player-screen-toggle" type="button"
            aria-label={state.playing ? '从画面暂停' : '从画面播放'} onClick={() => controller.current?.togglePlay()}><PlayIcon aria-hidden="true" /></button>}
          {!video && <div className="sv-player-disc"><SongCover songId={id} title={song.title} className="size-28 rounded-full" /></div>}
          {state.loading && <div className="sv-player-screen-status" role="status"><LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden="true" />准备播放…</div>}
          {state.failure && <div className="sv-player-screen-status" role="status"><p>{state.failure}</p>
            <button className="sv-player-action" type="button" onClick={() => controller.current?.retry()}><RotateCcw aria-hidden="true" />重新加载</button></div>}
          {mode === 'pip' && <div className="sv-player-pip-controls">
            <button type="button" className="sv-player-pip-role" aria-label="切换原唱和伴奏" disabled={state.loading || !!state.failure || !state.backingAvailable}
              onClick={() => controller.current?.selectRole(state.role === 'original' ? 'backing' : 'original')}>{state.role === 'original' ? '原唱' : '伴奏'}</button>
            <span className="grow" />
            <button type="button" className="sv-player-icon" aria-label={left ? '停靠右下角' : '停靠左下角'} onClick={switchSide}><ArrowLeftRight aria-hidden="true" /></button>
            <button type="button" className="sv-player-icon" aria-label="展开剧场" onClick={openTheater}><Expand aria-hidden="true" /></button>
            <button type="button" className="sv-player-icon" aria-label="收起画面仅听歌" onClick={() => toggleMini(false)}><X aria-hidden="true" /></button>
          </div>}
        </div>
        {theater && <>
          <div className="sv-player-theater-controls">
            <Timeline key={sessionKey} state={state} controller={controller} />
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {playButton}<strong className="min-w-0 flex-1 truncate">{song.title}</strong>
              <Volume state={state} controller={controller} />
              {video && <button type="button" className="sv-player-action" onClick={() => void fullscreen()}><Maximize aria-hidden="true" />全屏</button>}
              <button type="button" className="sv-player-action" onClick={onStop}><X aria-hidden="true" />结束播放</button>
            </div>
            {state.notice && <p className="text-xs text-white/75" role="status">{state.notice}</p>}
          </div>
          <aside className="sv-player-theater-settings" aria-label="播放设置">
            <header className="flex min-w-0 items-center gap-2">
              <AudioLines className="size-4 shrink-0" aria-hidden="true" /><strong className="grow">{stageTitle}</strong>
              <button ref={theaterClose} type="button" className="sv-player-icon" aria-label="退出剧场" onClick={leaveTheater}><X aria-hidden="true" /></button>
            </header>
            <Roles state={state} controller={controller} />
            <label>编码模式<select aria-label="播放编码" value={state.encoding} disabled={state.loading}
              onChange={event => controller.current?.setEncoding(event.currentTarget.value as Encoding)}>
              <option value="auto">自动选择</option><option value="source">原始编码</option><option value="compatible">{video ? 'H.264 / AAC · 兼容' : 'AAC · 兼容'}</option>
            </select></label>
            {video && <label>画质<select aria-label="播放画质" value={state.quality} disabled={state.loading}
              onChange={event => controller.current?.setQuality(event.currentTarget.value as Quality)}>
              <option value="auto">自动</option><option value="1080p">1080p</option><option value="720p">720p</option><option value="480p">480p</option>
            </select></label>}
            {state.subtitles.length > 0 && <label>字幕<select value={state.subtitleId} disabled={state.loading}
              onChange={event => controller.current?.setSubtitle(event.currentTarget.value)}>
              <option value="">关闭</option>
              {state.subtitles.map(track => <option key={track.id} value={track.id}>{track.title || [track.language || '字幕', track.codec].filter(Boolean).join(' · ')}</option>)}
            </select></label>}
          </aside>
        </>}
      </div>
    </dialog>
  </>
}
