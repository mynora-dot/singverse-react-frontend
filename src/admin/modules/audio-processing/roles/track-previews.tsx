import { Check, Download, LoaderCircle, Pause, Play, Square, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Badge } from '@/components/ui/badge'
import { Slider } from '@/components/ui/slider'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { accompanimentUrl, type AudioStream, type AudioVersion } from '../api'
import { streamLabel } from '../presentation'
import { initialPreview, PreviewController, type PreviewSource } from './preview-controller'

function usePreview(songId: string) {
  const audio = useRef<HTMLAudioElement>(null)
  const player = useRef<PreviewController | null>(null)
  const [state, setState] = useState(initialPreview)
  useEffect(() => {
    if (!audio.current) return
    const instance = new PreviewController(songId, audio.current, setState)
    setState(initialPreview)
    player.current = instance
    return () => { instance.dispose(); player.current = null }
  }, [songId])
  return { audio, player, state }
}

function clock(value: number) {
  const seconds = Math.max(0, Math.floor(value))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function TrackRoleSelector({ songId, streams, original, radioGroup, disabled, onSelect }: {
  songId: string
  streams: AudioStream[]
  original: string
  radioGroup: string
  disabled: boolean
  onSelect: (streamId: string) => void
}) {
  const { audio, player, state } = usePreview(songId)

  return (
    <div className="grid min-w-0 gap-2">
      {streams.map((stream, index) => {
        const isOriginal = original === stream.id
        const isBacking = !!original && !isOriginal
        const isActive = state.key === stream.id
        const isLoading = isActive && state.loading
        return (
          <div key={stream.id}
            className={cn(
              'flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors',
              isOriginal
                ? 'border-primary/45 bg-secondary/75 shadow-(--shadow-xs)'
                : 'border-(--border-subtle) bg-card/70 hover:bg-muted/40',
            )}>
            <Button type="button" size="icon" variant={isActive ? 'default' : 'secondary'}
              className="size-9 shrink-0 rounded-full"
              disabled={isLoading}
              aria-label={isActive ? `停止试听音轨 ${index + 1}` : `试听音轨 ${index + 1}`}
              title={isActive ? '停止试听' : `试听音轨 ${index + 1}`}
              onClick={() => isActive ? player.current?.stop() : void player.current?.select({ kind: 'stream', audioId: stream.id })}>
              {isLoading ? <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />
                : isActive ? <Square className="size-3.5 fill-current" aria-hidden="true" />
                : <Play className="size-4 fill-current" aria-hidden="true" />}
            </Button>
            <label className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-sm">
              <input type="radio" className="sr-only" name={radioGroup} value={stream.id}
                checked={isOriginal} disabled={disabled} onChange={() => onSelect(stream.id)} />
              <span className="min-w-0 truncate font-medium">{streamLabel(stream, index)}</span>
              <span className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
                isOriginal
                  ? 'bg-primary text-primary-foreground'
                  : isBacking
                    ? 'bg-muted text-muted-foreground'
                    : 'border border-(--border-subtle) bg-card text-muted-foreground hover:border-primary/40 hover:text-primary',
              )}>
                {isOriginal && <Check className="size-3 stroke-[2.5]" aria-hidden="true" />}
                {isOriginal ? '原唱' : isBacking ? '伴奏' : '设为原唱'}
              </span>
            </label>
          </div>
        )
      })}
      {state.loading && <div className="sv-skeleton sv-skeleton-line h-2.5 w-32" role="status" aria-label="正在准备音轨" />}
      {state.error && <p className="text-xs text-destructive" role="alert">{state.error}</p>}
      {state.notice && <p className="text-xs text-muted-foreground" role="status">{state.notice}</p>}
      <audio ref={audio} controls preload="none" hidden={!state.key || state.loading} className="mt-1 w-full"
        aria-label={`试听音轨 ${streams.findIndex(stream => stream.id === state.key) + 1}`} />
    </div>
  )
}

export function AudioTrackPreview({ songId, streams }: { songId: string; streams: AudioStream[] }) {
  const { audio, player, state } = usePreview(songId)
  return <section className="grid gap-2" aria-label="原始音轨试听">
    <div className="flex flex-wrap gap-2">
      {streams.map((stream, index) => <Button type="button" variant={state.key === stream.id ? 'secondary' : 'outline'} key={stream.id}
        disabled={state.key === stream.id && state.loading} onClick={() => void player.current?.select({ kind: 'stream', audioId: stream.id })}>
        试听音轨 {index + 1}
      </Button>)}
      {state.key && <Button type="button" variant="ghost" onClick={() => player.current?.stop()}>停止试听</Button>}
    </div>
    {state.loading && <p className="text-sm text-muted-foreground" role="status">正在准备音轨…</p>}
    {state.error && <p className="text-sm text-destructive" role="alert">{state.error}</p>}
    {state.notice && <p className="text-sm text-muted-foreground" role="status">{state.notice}</p>}
    <audio ref={audio} controls preload="none" hidden={!state.key || state.loading} className="w-full" aria-label={`试听音轨 ${streams.findIndex(stream => stream.id === state.key) + 1}`} />
  </section>
}

export interface AccompanimentPreviewHandle { stopVersion: (id: string) => void }

export function AccompanimentPreview({ songId, version, originalDuration, ref }: { songId: string; version: AudioVersion; originalDuration?: number; ref?: Ref<AccompanimentPreviewHandle> }) {
  const { audio, player, state } = usePreview(songId)
  const [track, setTrack] = useState<'original' | 'backing'>('backing')
  const [muted, setMuted] = useState(false)
  const lastVersion = useRef(version.jobId)
  const total = state.duration || (track === 'backing' ? version.duration : originalDuration) || 0
  const source: PreviewSource = track === 'original' ? { kind: 'original' } : { kind: 'version', jobId: version.jobId }
  const pending = track === 'backing' && state.key && state.key !== version.jobId

  useImperativeHandle(ref, () => ({ stopVersion: id => player.current?.stopVersion(id) }), [])
  useEffect(() => {
    if (lastVersion.current === version.jobId) return
    lastVersion.current = version.jobId
    if (!state.playing) player.current?.remountSource()
  }, [state.playing, version.jobId])

  function select(next: 'original' | 'backing') {
    if (track === next) return
    setTrack(next)
    if (state.playing || state.loading) {
      void player.current?.select(next === 'original' ? { kind: 'original' } : { kind: 'version', jobId: version.jobId })
    } else player.current?.remountSource(state.elapsed)
  }
  function toggle() {
    if (state.playing) player.current?.pause()
    else player.current?.play(source)
  }

  return <section className="grid min-w-0 gap-3 rounded-[var(--sv-radius-lg)] border border-[var(--border-subtle)] bg-[color-mix(in_oklab,var(--card)_84%,var(--muted))] px-4 py-3.5 shadow-[var(--surface-highlight),var(--shadow-xs)]" aria-label="试听当前伴奏">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">伴奏试听 <Badge variant="success">使用中</Badge></h3>
      <div className="sv-segmented" role="group" aria-label="切换试听音轨">
        <button type="button" aria-pressed={track === 'original'} onClick={() => select('original')}>原唱</button>
        <button type="button" aria-pressed={track === 'backing'} onClick={() => select('backing')}>伴奏</button>
      </div>
    </header>
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" size="icon" className="size-9 rounded-full" disabled={state.loading}
        aria-label={state.loading ? '正在准备试听' : state.playing ? '暂停试听' : '播放试听'} onClick={toggle}>
        {state.loading ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : state.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      </Button>
      <div className="grid min-w-28 flex-1 gap-1">
        <Slider className="w-full" min={0} max={total || 1} step={0.1} value={Math.min(state.elapsed, total || 1)}
          label="试听进度" valueText={clock(state.elapsed)} disabled={!state.key || state.loading} onChange={value => player.current?.seek(source, value)} />
      </div>
      <span className="text-xs text-muted-foreground tabular-nums">{clock(state.elapsed)} / {total ? clock(total) : '—:—'}</span>
      <Button type="button" variant="ghost" size="icon" className="size-8 rounded-full" aria-label={muted ? '取消静音' : '静音'} aria-pressed={muted} onClick={() => setMuted(value => !value)}>
        {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
      </Button>
      <Button variant="ghost" size="icon" className="size-8 rounded-full" asChild><a href={accompanimentUrl(songId, version.jobId)} download={`${songId}-${version.jobId}.m4a`} aria-label="下载当前伴奏"><Download aria-hidden="true" /></a></Button>
    </div>
    {pending && <p className="text-sm text-muted-foreground" role="status">当前伴奏已切换，下次播放时使用新版本。</p>}
    {state.error && <p className="text-sm text-destructive" role="alert">{state.error}</p>}
    {state.notice && <p className="text-sm text-muted-foreground" role="status">{state.notice}</p>}
    <audio ref={audio} preload="none" muted={muted} hidden aria-label={track === 'original' ? '试听原唱' : '试听生成的伴奏'} />
  </section>
}
