import type Hls from 'hls.js'
import { AdminPlaybackActivity } from '@/admin/player/activity'
import { playback, type Resource } from '@/admin/player/playback'
import { accompanimentUrl } from '../api'

export type PreviewSource =
  | { kind: 'stream'; audioId: string }
  | { kind: 'original' }
  | { kind: 'version'; jobId: string }

export interface PreviewState {
  key: string
  loading: boolean
  playing: boolean
  elapsed: number
  duration: number
  error: string
  notice: string
}

export const initialPreview: PreviewState = {
  key: '', loading: false, playing: false, elapsed: 0, duration: 0, error: '', notice: '',
}

function sourceKey(source: PreviewSource) {
  return source.kind === 'stream' ? source.audioId : source.kind === 'version' ? source.jobId : 'original'
}

function afterDelay(signal: AbortSignal, milliseconds: number) {
  return new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, milliseconds)
    if (signal.aborted) finish()
    else signal.addEventListener('abort', finish, { once: true })
  })
}

/** Owns one logical preview over multiple server sessions and media sources. */
export class PreviewController {
  private state = initialPreview
  private session?: AbortController
  private resource?: Resource
  private hls?: Hls
  private activity?: AdminPlaybackActivity
  private heartbeat?: ReturnType<typeof setTimeout>
  private closed = false

  constructor(
    private readonly songId: string,
    private readonly audio: HTMLAudioElement,
    private readonly update: (state: PreviewState) => void,
  ) {}

  async select(source: PreviewSource, position = this.position) {
    if (this.closed) return
    this.release()
    const session = new AbortController()
    this.session = session
    const { signal } = session
    this.patch({ key: sourceKey(source), elapsed: position, duration: 0, loading: true, playing: false, error: '', notice: '' })
    try {
      const resource = source.kind === 'version' ? undefined : await this.negotiate(source, position, signal)
      if (signal.aborted) return
      if (source.kind === 'stream' && resource?.mode !== 'HLS') {
        throw new Error('当前无法选择原始音轨，请检查计算节点连接后重试')
      }
      this.bindEvents(position, signal, source)
      this.audio.preload = 'metadata'
      if (resource?.mode === 'HLS') {
        const { default: Adapter } = await import('hls.js')
        if (signal.aborted) return
        if (Adapter.isSupported()) {
          this.hls = new Adapter()
          this.hls.on(Adapter.Events.ERROR, (_event, information) => {
            if (!signal.aborted && information.fatal) this.fail(source.kind === 'stream' ? '音轨播放中断，请重新试听' : '原唱播放中断，请重新试听')
          })
          this.hls.loadSource(resource.url)
          this.hls.attachMedia(this.audio)
        } else {
          if (!this.audio.canPlayType('application/vnd.apple.mpegurl')) throw new Error('当前浏览器不支持音轨试听，请使用支持 HLS 的浏览器')
          this.audio.src = resource.url
          this.audio.load()
        }
      } else {
        const url = resource?.url ?? (source.kind === 'version' ? accompanimentUrl(this.songId, source.jobId) : '')
        if (!url) throw new Error('试听地址不可用，请重试')
        this.audio.src = url
        this.audio.load()
      }
      if (resource?.id) this.maintain(resource.id, signal)
    } catch (reason) { if (!signal.aborted) this.fail(reason instanceof Error ? reason.message : '试听失败') }
  }

  play(source: PreviewSource) {
    if (this.state.loading || this.closed) return
    if (this.state.key !== sourceKey(source) || !this.session) void this.select(source)
    else this.resume(this.session.signal)
  }

  pause() { this.audio.pause() }

  remountSource(position = 0) {
    this.release()
    this.patch({ ...initialPreview, elapsed: position })
  }

  seek(source: PreviewSource, position: number) {
    if (!Number.isFinite(position) || this.state.loading || !this.session) return
    this.patch({ elapsed: position })
    if (position < this.offset) { void this.select(source, position); return }
    this.audio.currentTime = Math.max(0, position - this.offset)
  }

  stop() {
    this.activity?.transition('STOPPED')
    this.activity = undefined
    this.remountSource()
  }

  stopVersion(id: string) {
    if (this.state.key === id) this.stop()
  }

  dispose() {
    this.closed = true
    this.stop()
  }

  private get offset() { return this.resource?.offset || 0 }
  private get position() { return this.session && this.audio.readyState >= 1 ? this.offset + this.audio.currentTime : this.state.elapsed }

  private async negotiate(source: Exclude<PreviewSource, { kind: 'version' }>, position: number, signal: AbortSignal) {
    // Let a slow POST return its session ID so a dismissed preview can cancel it.
    let resource = await playback.start(this.songId, {
      quality: 'auto', start: position,
      ...(source.kind === 'stream' ? { audio_id: source.audioId } : { audioRole: 'original' as const }),
    })
    if (signal.aborted) {
      if (resource.id) void playback.cancel(resource.id).catch(() => {})
      return
    }
    const label = source.kind === 'stream' ? '音轨' : '原唱'
    const deadline = Date.now() + 60000
    for (;;) {
      this.resource = resource
      if (resource.status === 'READY') return resource
      if (['FAILED', 'CANCELLED'].includes(resource.state || resource.status)) throw new Error(resource.execution?.error || resource.error || `${label}准备失败`)
      if (!resource.id || Date.now() > deadline) throw new Error(`${label}准备超时，请重试`)
      await afterDelay(signal, 500)
      if (signal.aborted) return
      const next = await playback.status(resource.id, signal)
      if (signal.aborted) return
      resource = { ...next, id: next.id ?? resource.id }
    }
  }

  private bindEvents(position: number, signal: AbortSignal, source: PreviewSource) {
    const audio = this.audio
    const listen = (name: keyof HTMLMediaElementEventMap, handler: () => void, once = false) => {
      // The audio element is reused, including in WebViews that ignore the signal option.
      audio.addEventListener(name, handler, { once })
      signal.addEventListener('abort', () => audio.removeEventListener(name, handler), { once: true })
    }
    const playing = () => {
      if (audio.paused || audio.seeking || this.state.loading || signal.aborted) return
      if (!this.activity || this.activity.closed) this.activity = new AdminPlaybackActivity(this.songId)
      this.activity.transition('PLAYING', this.state.duration ? this.state.duration * 1000 : undefined)
      this.patch({ playing: true, notice: '', error: '' })
    }
    const ended = () => {
      this.activity?.transition('COMPLETED')
      this.activity = undefined
      this.patch({ playing: false })
    }
    listen('loadedmetadata', () => {
      const local = Math.max(0, position - this.offset)
      audio.currentTime = Number.isFinite(audio.duration) ? Math.min(local, audio.duration) : local
      this.updateTime()
      this.patch({ loading: false })
      this.resume(signal)
    }, true)
    listen('timeupdate', () => this.updateTime())
    listen('durationchange', () => this.updateTime())
    listen('playing', playing)
    listen('pause', () => {
      this.activity?.transition('PAUSED')
      this.patch({ playing: false })
    })
    listen('waiting', () => this.activity?.transition('BUFFERING'))
    listen('seeking', () => this.activity?.transition('BUFFERING'))
    listen('seeked', () => { if (audio.readyState >= 3) playing() })
    listen('ended', ended)
    listen('error', () => {
      if (audio.error) this.fail(source.kind === 'stream' ? '音轨解码失败，请重新试听' : '音频读取失败，请重新试听')
    })
  }

  private updateTime() {
    const { duration, currentTime } = this.audio
    const known = this.resource?.media?.duration || this.resource?.execution?.media?.duration
    this.patch({
      elapsed: this.offset + currentTime,
      duration: known && known > 0 ? known : Number.isFinite(duration) && duration > 0 ? duration + this.offset : this.state.duration,
    })
  }

  private resume(signal: AbortSignal) {
    void this.audio.play().catch(() => {
      if (!signal.aborted) this.patch({ notice: '点击播放器的播放按钮开始试听' })
    })
  }

  private maintain(id: string, signal: AbortSignal) {
    this.heartbeat = setTimeout(async () => {
      if (signal.aborted) return
      await playback.status(id, signal).catch(() => {})
      if (!signal.aborted) this.maintain(id, signal)
    }, 10000)
  }

  private release() {
    this.activity?.transition('PREPARING')
    this.session?.abort()
    this.session = undefined
    clearTimeout(this.heartbeat)
    this.hls?.destroy()
    this.hls = undefined
    this.audio.pause()
    if (this.audio.hasAttribute('src')) {
      this.audio.removeAttribute('src')
      this.audio.load()
    }
    if (this.resource?.id) void playback.cancel(this.resource.id).catch(() => {})
    this.resource = undefined
  }

  private fail(error: string) {
    this.activity?.transition('ERROR')
    this.stop()
    this.patch({ error })
  }

  private patch(values: Partial<PreviewState>) {
    this.state = { ...this.state, ...values }
    if (!this.closed) this.update(this.state)
  }
}
