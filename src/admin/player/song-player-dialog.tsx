import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { AudioLines, Headphones, LoaderCircle, Maximize, Mic, Pause, Play, RotateCcw, Settings2, Volume2, VolumeX } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PlaybackController, initialPlayerState, isAudioSong, type PlayerSong, type PlayerVolume } from './playback-controller'
import type { Encoding, Quality } from './playback'

const roleOptions = [
  { key: 'original', label: '原唱', icon: Mic },
  { key: 'backing', label: '伴奏', icon: Headphones },
] as const

const qualityOptions: Quality[] = ['1080p', '720p', '480p']
const selectStyle = 'min-h-11 min-w-0 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50'

export function SongPlayerDialog({ song, sound, opener, onClose }: {
  song: PlayerSong; sound: RefObject<PlayerVolume | undefined>; opener?: HTMLElement; onClose: () => void
}) {
  const previousFocus = useRef<HTMLElement>(null)
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent
        scrollBody={{ className: 'p-0' }}
        className={`max-h-[90dvh] ${isAudioSong(song) ? 'sm:max-w-xl' : 'sm:max-w-4xl'}`}
        header={<DialogHeader className="text-left">
          <DialogDescription>在线播放</DialogDescription>
          <DialogTitle className="text-xl wrap-anywhere">{song.title}</DialogTitle>
        </DialogHeader>}
        onPointerDownOutside={event => event.preventDefault()}
        onOpenAutoFocus={() => {
          const active = document.activeElement
          if (active instanceof HTMLElement && active !== document.body) previousFocus.current = active
        }}
        onCloseAutoFocus={event => {
          const target = opener ?? previousFocus.current
          if (!target?.isConnected) return
          event.preventDefault()
          // A player opened over a detail drawer must wait for the drawer's focus trap to resume.
          requestAnimationFrame(() => { if (target.isConnected) target.focus({ preventScroll: true }) })
        }}
      >
        <Player key={song.id} song={song} sound={sound} />
      </DialogContent>
    </Dialog>
  )
}

function Player({ song, sound }: { song: PlayerSong; sound: RefObject<PlayerVolume | undefined> }) {
  const [state, setState] = useState(() => ({ ...initialPlayerState, ...sound.current }))
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [seekPosition, setSeekPosition] = useState<number>()
  const controller = useRef<PlaybackController>(null)
  const mediaNodes = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLElement>(null)
  const { id, kind, relativePath } = song
  const audio = isAudioSong(song)

  useEffect(() => {
    if (!mediaNodes.current) return
    const player = new PlaybackController({ id, kind, relativePath }, mediaNodes.current, value => {
      sound.current = { volume: value.volume, muted: value.muted }
      setState(value)
      if (value.loading || value.failure) setSeekPosition(undefined)
    }, sound.current)
    controller.current = player
    player.open()
    return () => {
      controller.current = null
      player.dispose()
    }
  }, [id, kind, relativePath, sound])

  const { loading, failure, playing, buffering, role, volume, muted, duration } = state
  const playbackStatus = buffering ? '正在缓冲…' : `${playing ? '正在播放' : '已暂停'} · ${role === 'original' ? '原唱' : '伴奏'}`
  const status = failure ? '播放失败' : loading ? '正在准备…' : playbackStatus
  const ready = !loading && !failure
  const PlayPause = playing ? Pause : Play
  const VolumeIcon = muted || volume === 0 ? VolumeX : Volume2
  const canAdjustSettings = !audio || state.subtitles.length > 0

  const bindTimeline = useCallback((input: HTMLInputElement | null) => {
    if (!input) return
    const commit = () => {
      controller.current?.seek(input.valueAsNumber)
      setSeekPosition(undefined)
    }
    // The native change event fires when the range interaction is committed.
    input.addEventListener('change', commit)
    return () => input.removeEventListener('change', commit)
  }, [])

  function reload(change: (player: PlaybackController) => void) {
    if (!controller.current) return
    setSeekPosition(undefined)
    change(controller.current)
  }

  async function fullscreen() {
    try {
      if (document.fullscreenElement === stage.current) await document.exitFullscreen()
      else if (stage.current?.requestFullscreen) await stage.current.requestFullscreen()
      else controller.current?.setNotice('当前浏览器不支持全屏播放')
    } catch {
      controller.current?.setNotice('当前浏览器不支持全屏播放')
    }
  }

  return (
    <section
      ref={stage}
      aria-label="歌曲播放器"
      className="group bg-card [&:fullscreen]:flex [&:fullscreen]:flex-col [&:fullscreen]:overflow-y-auto"
    >
      <div className={`relative grid items-center ${audio ? 'min-h-44 bg-muted' : 'aspect-video bg-[#141415] text-white group-[:fullscreen]:aspect-auto group-[:fullscreen]:min-h-0 group-[:fullscreen]:grow'}`}>
        <div ref={mediaNodes} className="absolute inset-0" />
        {ready && (audio ? (
          <button type="button" className="relative mx-auto grid cursor-pointer justify-items-center gap-2 rounded-lg text-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            aria-label={playing ? '从唱片暂停' : '从唱片播放'} onClick={() => controller.current?.togglePlay()}>
            <span className="grid size-24 place-items-center rounded-full bg-primary/10 text-primary"><AudioLines className="size-10" aria-hidden="true" /></span>
            <span>音频播放</span>
          </button>
        ) : (
          <button type="button" className="group/screen absolute inset-0 grid cursor-pointer place-items-center focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
            aria-label={playing ? '从画面暂停' : '从画面播放'} onClick={() => controller.current?.togglePlay()}>
            <span className="grid size-14 place-items-center rounded-full bg-black/55 opacity-0 transition-opacity group-hover/screen:opacity-100 group-focus-visible/screen:opacity-100 motion-reduce:transition-none">
              <PlayPause className="size-7" aria-hidden="true" />
            </span>
          </button>
        ))}
        {loading && (
          <p role="status" className="relative mx-auto flex items-center gap-2 px-4 py-6 text-sm">
            <LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden="true" />
            正在准备播放…
          </p>
        )}
        {failure && (
          <Alert variant="destructive" className="relative mx-auto my-5 w-[calc(100%-2rem)] max-w-sm bg-card">
            <AlertTitle>媒体暂时无法播放</AlertTitle>
            <AlertDescription>
              <p className="wrap-anywhere">{failure}</p>
              <Button type="button" size="sm" variant="outline" className="mt-2 min-h-11" onClick={() => controller.current?.retry()}>
                <RotateCcw aria-hidden="true" /> 重新加载
              </Button>
            </AlertDescription>
          </Alert>
        )}
      </div>

      <div className="space-y-3 px-4 pt-3 pb-5 sm:px-6">
        <div className="flex items-center gap-3 text-xs tabular-nums text-muted-foreground">
          <span>{formatTime(seekPosition ?? state.position)}</span>
          <input
            ref={bindTimeline}
            type="range"
            min="0"
            max={duration || 1}
            step="1"
            value={Math.min(seekPosition ?? state.position, duration || 1)}
            disabled={!ready || !duration}
            aria-label="播放进度"
            aria-valuetext={formatTime(seekPosition ?? state.position)}
            className="h-11 min-w-0 grow accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onInput={event => setSeekPosition(event.currentTarget.valueAsNumber)}
            onPointerCancel={() => setSeekPosition(undefined)}
          />
          <span>{formatTime(duration)}</span>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="icon"
            className="size-11 shrink-0 rounded-full"
            aria-label={playing ? '暂停' : '播放'}
            disabled={!ready}
            onClick={() => controller.current?.togglePlay()}
          >
            <PlayPause aria-hidden="true" />
          </Button>
          <span role="status" className="mr-auto text-sm text-muted-foreground">{status}</span>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-11 shrink-0"
            aria-label={muted ? '取消静音' : '静音'}
            onClick={() => controller.current?.toggleMute()}
          >
            <VolumeIcon aria-hidden="true" />
          </Button>
          <input
            type="range"
            min="0"
            max="100"
            value={volume}
            aria-label="音量"
            className="h-11 w-20 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [@media(max-width:600px)]:hidden"
            onChange={event => controller.current?.setVolume(Number(event.currentTarget.value))}
          />
          {!audio && (
            <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0" aria-label="全屏" onClick={() => void fullscreen()}>
              <Maximize aria-hidden="true" />
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <div role="group" aria-label="声音切换" className="inline-flex gap-1 rounded-lg bg-muted p-1">
            {roleOptions.map(({ key, label, icon: Icon }) => (
              <Button
                key={key}
                type="button"
                variant={state.role === key ? 'default' : 'ghost'}
                size="sm"
                className="min-h-11"
                disabled={loading || (key === 'backing' && !state.backingAvailable)}
                aria-pressed={state.role === key}
                onClick={() => controller.current?.selectRole(key)}
              >
                <Icon aria-hidden="true" /> {label}
              </Button>
            ))}
          </div>
          <label className="flex grow items-center gap-2 text-sm text-muted-foreground">
            编码
            <select
              value={state.encoding}
              aria-label="播放编码"
              className={selectStyle}
              disabled={loading}
              onChange={event => reload(player => player.setEncoding(event.currentTarget.value as Encoding))}
            >
              <option value="auto">自动选择</option>
              <option value="source">原始编码</option>
              <option value="compatible">{audio ? 'AAC · 兼容' : 'H.264 / AAC · 兼容'}</option>
            </select>
          </label>
          {canAdjustSettings && (
            <Button type="button" variant="ghost" className="min-h-11" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(open => !open)}>
              <Settings2 aria-hidden="true" /> 设置
            </Button>
          )}
        </div>
        {!loading && !state.backingAvailable && <p className="text-xs text-muted-foreground">伴奏未就绪</p>}
        {canAdjustSettings && settingsOpen && (
          <section aria-label="播放设置" className="flex flex-wrap gap-3 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
            {!audio && (
              <label className="flex items-center gap-2">
                画质
                <select
                  value={state.quality}
                  aria-label="播放画质"
                  className={selectStyle}
                  disabled={loading}
                  onChange={event => reload(player => player.setQuality(event.currentTarget.value as Quality))}
                >
                  <option value="auto">自动</option>
                  {qualityOptions.map(quality => <option key={quality}>{quality}</option>)}
                </select>
              </label>
            )}
            {state.subtitles.length > 0 && (
              <label className="flex min-w-0 items-center gap-2">
                字幕
                <select aria-label="字幕" value={state.subtitleId} className={selectStyle} disabled={loading}
                  onChange={event => reload(player => player.setSubtitle(event.currentTarget.value))}>
                  <option value="">关闭</option>
                  {state.subtitles.map(track => <option key={track.id} value={track.id}>{track.title || `${track.language || '字幕'} · ${track.codec}`}</option>)}
                </select>
              </label>
            )}
          </section>
        )}
        {state.notice && <p role="status" className="text-sm text-muted-foreground">{state.notice}</p>}
      </div>
    </section>
  )
}

function formatTime(value: number) {
  const seconds = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
