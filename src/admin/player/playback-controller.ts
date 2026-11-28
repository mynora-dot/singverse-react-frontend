import type Hls from 'hls.js'
import { ApiError } from '@/lib/auth'
import { AdminPlaybackActivity } from './activity'
import { mediaSongUrl, playback, type AudioRole, type AudioRoles, type Encoding, type Quality, type Resource, type SourceTrack } from './playback'

const audioExtensions = new Set(['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wma', 'aif', 'aiff', 'ape'])
const burnSubtitleCodecs = new Set(['ass', 'ssa', 'hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'xsub'])
const expiredResourceStatuses = [404, 409, 410]

type NativeAudioTracks = EventTarget & ArrayLike<{ label: string; enabled: boolean }>
type MediaWithAudioTracks = HTMLMediaElement & { audioTracks?: NativeAudioTracks }

export interface PlayerSong {
  id: string
  title: string
  kind?: string
  relativePath?: string
  artist?: string
  specs?: string
}

interface PlayerState {
  loading: boolean
  playing: boolean
  buffering: boolean
  failure: string
  notice: string
  position: number
  duration: number
  role: AudioRole
  backingAvailable: boolean
  encoding: Encoding
  quality: Quality
  subtitles: SourceTrack[]
  subtitleId: string
  volume: number
  muted: boolean
}

export type PlayerVolume = Pick<PlayerState, 'volume' | 'muted'>

export const initialPlayerState: PlayerState = {
  loading: true, playing: false, buffering: false, failure: '', notice: '',
  position: 0, duration: 0, role: 'original', backingAvailable: false,
  encoding: 'auto', quality: 'auto', subtitles: [], subtitleId: '', volume: 70, muted: false,
}

export function isAudioSong(song: Pick<PlayerSong, 'kind' | 'relativePath'>) {
  return song.kind?.toLowerCase() === 'audio' || audioExtensions.has(song.relativePath?.split('.').pop()?.toLowerCase() ?? '')
}

function nextPoll(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    if (signal.aborted) {
      resolve()
      return
    }
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, 500)
    signal.addEventListener('abort', finish, { once: true })
  })
}

function resetMedia(media: HTMLMediaElement) {
  media.pause()
  media.removeAttribute('src')
  media.querySelectorAll('track').forEach(track => track.remove())
  media.load()
  media.remove()
}

function listenForStream(target: EventTarget, signal: AbortSignal, event: string, handler: () => void, once = false) {
  // Older WebViews ignore the signal option on media event listeners.
  target.addEventListener(event, handler, { once })
  signal.addEventListener('abort', () => target.removeEventListener(event, handler), { once: true })
}

/** Owns one song's media nodes, requests and activity across source rebuilds. */
export class PlaybackController {
  private state: PlayerState
  private readonly lifetime = new AbortController()
  private stream?: AbortController
  private media?: MediaWithAudioTracks
  private backing?: HTMLAudioElement
  private hls?: Hls
  private activity?: AdminPlaybackActivity
  private resource?: Resource
  private roles?: AudioRoles
  private keepalive?: ReturnType<typeof setTimeout>
  private waitingForBacking = false
  private backingFailed = false
  private backingAttempt = 0
  private compatibilityRetried = false
  private leaseRetried = false
  private switchableAudio = true

  constructor(
    private readonly song: Pick<PlayerSong, 'id' | 'kind' | 'relativePath'>,
    private readonly mount: HTMLElement,
    private readonly onChange: (state: PlayerState) => void,
    volume: PlayerVolume = initialPlayerState,
    private readonly onEnd?: () => void,
  ) {
    this.state = { ...initialPlayerState, ...volume }
  }

  open(autoplay = false) {
    // Strict Mode can clean up an effect and mount it again before the next microtask.
    queueMicrotask(() => {
      if (this.lifetime.signal.aborted) return
      this.connect(autoplay)
    })
  }

  private connect(autoplay: boolean) {
    void this.start({ at: 0, resume: autoplay })
    void playback.roles(this.song.id, this.lifetime.signal).then(roles => {
      if (!roles || this.lifetime.signal.aborted || this.roles) return
      this.updateRoles(roles)
      this.attachBacking()
    }).catch(() => {
      // Role lookup cannot prevent original-file playback.
    })
  }

  dispose() {
    this.lifetime.abort()
    this.activity?.transition('STOPPED')
    this.release()
  }

  togglePlay() {
    if (this.state.playing || this.waitingForBacking) {
      this.pause()
      return
    }
    this.play()
  }

  play() {
    if (this.state.playing || this.state.loading || this.state.failure || this.waitingForBacking) return
    // Only a new user play should begin recording again after Go closes an activity lease.
    if (this.activity?.closed) this.activity = undefined
    void this.resume()
  }

  seek(at: number) {
    if (!this.media || !this.resource || this.state.loading) return
    if (this.resource.mode === 'HLS') {
      void this.start({ at })
    } else if (!this.media.readyState) {
      this.patch({ position: at })
    } else {
      this.media.currentTime = Math.max(0, at - this.resource.offset)
      this.updatePosition()
    }
  }

  setVolume(volume: number) {
    this.patch({ volume })
    this.applyVolume()
  }

  toggleMute() {
    this.patch({ muted: !this.state.muted })
    this.applyVolume()
  }

  setNotice(notice: string) {
    this.patch({ notice })
  }

  setEncoding(encoding: Encoding) {
    this.patch({ encoding })
    void this.start()
  }

  setQuality(quality: Quality) {
    this.patch({ quality })
    void this.start()
  }

  setSubtitle(subtitleId: string) {
    this.patch({ subtitleId })
    void this.start()
  }

  retry() {
    this.patch({ encoding: 'compatible' })
    void this.start()
  }

  selectRole(role: AudioRole) {
    if (this.state.loading || role === this.state.role || (role === 'backing' && !this.state.backingAvailable)) return
    if (this.backing && this.media) {
      const wasWaiting = this.waitingForBacking
      this.waitingForBacking = false
      this.patch({ role, notice: '', ...(wasWaiting ? { buffering: false } : {}) })
      if (this.backingFailed && role === 'backing') {
        this.backingFailed = false
        this.backing.load()
      }
      this.applyVolume()
      this.syncBacking()
      if (wasWaiting) void this.resume()
      else if (role === 'backing' && this.backing.readyState < 3) this.waitForBacking()
      void this.playBacking()
    } else if (this.selectEmbeddedRole(role)) {
      this.patch({ role, notice: '' })
    } else {
      this.patch({ role })
      // Ask Go for the selected single track if the browser cannot switch renditions.
      const tracks = this.resource?.execution?.trackMapping?.filter(track => track.kind === 'audio')
      const tracksReady = this.hls ? this.hls.audioTracks.length > 0 : (this.media?.readyState ?? 0) >= HTMLMediaElement.HAVE_METADATA
      if (this.resource?.mode === 'HLS' && tracks && tracks.length > 1 && tracksReady) {
        this.switchableAudio = false
      }
      void this.start({ switchableAudio: false })
    }
  }

  private patch(update: Partial<PlayerState>) {
    if (this.lifetime.signal.aborted) return
    this.state = { ...this.state, ...update }
    this.onChange(this.state)
  }

  private updateRoles(roles: AudioRoles) {
    this.roles = roles
    this.patch({ backingAvailable: !!roles.backingResource || (roles.state === 'CONFIRMED' && !!roles.backingId) })
  }

  private release() {
    this.stream?.abort()
    this.stream = undefined
    clearTimeout(this.keepalive)
    ++this.backingAttempt
    const { media, backing, resource, hls } = this
    this.media = undefined
    this.backing = undefined
    this.resource = undefined
    this.hls = undefined
    this.waitingForBacking = false
    this.backingFailed = false
    hls?.destroy()
    if (media) resetMedia(media)
    if (backing) resetMedia(backing)
    if (resource?.id) void playback.cancel(resource.id).catch(() => {})
  }

  private fail(failure: string) {
    this.activity?.transition('ERROR')
    this.release()
    this.patch({ failure, loading: false, playing: false, buffering: false })
  }

  private async start({
    at = this.state.position, resume = this.state.playing || this.waitingForBacking,
    recovery, forceCompatible = false, switchableAudio = this.switchableAudio,
  }: { at?: number; resume?: boolean; recovery?: 'codec' | 'lease'; forceCompatible?: boolean; switchableAudio?: boolean } = {}) {
    if (this.lifetime.signal.aborted) return
    if (!recovery) {
      this.compatibilityRetried = false
      this.leaseRetried = false
    }
    this.activity?.transition('PREPARING')
    this.release()
    const stream = new AbortController()
    this.stream = stream
    const { signal } = stream
    this.patch({
      position: at, loading: true, playing: resume, buffering: resume, failure: '',
      notice: recovery === 'codec' ? '当前格式不兼容，正在自动切换兼容播放…' : recovery === 'lease' ? '播放资源已失效，正在恢复…' : '',
    })
    let encoding = this.state.encoding
    const audioRole = this.roles?.backingResource ? 'original' : this.state.role
    const selectedId = audioRole === 'original' ? this.roles?.originalId : this.roles?.backingId
    const { quality, subtitleId, subtitles } = this.state
    if (encoding === 'source' && ((this.roles?.state === 'CONFIRMED' && selectedId && (this.roles.streams?.length ?? 0) > 1) || subtitleId || quality !== 'auto')) {
      encoding = 'auto'
      this.patch({ encoding, notice: '当前音轨、画质或字幕需要处理，已切换为自动编码' })
    }

    try {
      const compatible = recovery === 'codec' || forceCompatible || encoding === 'compatible'
      const first: Resource = encoding === 'source'
        ? { mode: 'DIRECT', status: 'READY', offset: 0, url: `${mediaSongUrl(this.song.id)}/video` }
        : await playback.start(this.song.id, {
            quality, force: compatible, start: at, audioRole, switchableAudio,
            ...(compatible && !isAudioSong(this.song) ? { codec: 'h264' } : {}),
            ...(subtitleId ? {
              subtitle_id: subtitleId,
              burn_subtitle: burnSubtitleCodecs.has(subtitles.find(track => track.id === subtitleId)?.codec ?? ''),
            } : {}),
          })

      if (signal.aborted) {
        // The POST may have already allocated a Go session before close or a song change.
        if (first.id) void playback.cancel(first.id).catch(() => {})
        return
      }

      const resource = await this.waitUntilReady(first, signal)
      if (!resource || signal.aborted) return
      if (this.state.role === 'backing' && !resource.backingUrl && !this.roles?.backingId && !this.roles?.backingResource) {
        throw new Error('伴奏已失效，请重新加载歌曲')
      }
      await this.attach(resource, compatible, switchableAudio, signal)
      if (signal.aborted) return
      if (recovery === 'codec') this.patch({ notice: '已自动切换为兼容播放' })
      if (recovery === 'lease') this.patch({ notice: '已恢复播放资源' })
      if (resource.id) this.maintainSession(resource.id, compatible, switchableAudio, signal)
    } catch (error) {
      if (!signal.aborted) this.fail(error instanceof Error ? error.message : '播放失败')
    }
  }

  private async waitUntilReady(first: Resource, signal: AbortSignal) {
    let resource = first
    const deadline = Date.now() + 60_000
    for (;;) {
      this.resource = resource
      if (resource.audioRoles) this.updateRoles(resource.audioRoles)
      const duration = resource.execution?.media?.duration ?? resource.media?.duration
      const tracks = resource.execution?.media?.streams ?? resource.media?.streams
      if (duration || tracks) {
        this.patch({
          duration: duration || this.state.duration,
          subtitles: tracks?.filter(track => track.kind === 'subtitle') ?? this.state.subtitles,
        })
      }
      if (resource.status === 'READY') return resource
      if (['FAILED', 'CANCELLED'].includes(resource.state ?? resource.status)) {
        throw new Error(resource.execution?.error || resource.error || '转换失败')
      }
      if (!resource.id || Date.now() > deadline) throw new Error('转换准备超时，请降低画质或稍后重试')
      await nextPoll(signal)
      if (signal.aborted) return
      const next = await playback.status(resource.id, signal)
      if (signal.aborted) return
      resource = {
        ...next,
        id: next.id ?? resource.id,
        audioRoles: next.audioRoles ?? resource.audioRoles,
        backingUrl: next.backingUrl ?? resource.backingUrl,
      }
    }
  }

  private maintainSession(id: string, compatible: boolean, switchableAudio: boolean, signal: AbortSignal) {
    this.keepalive = setTimeout(async () => {
      if (signal.aborted) return
      try {
        const resource = await playback.status(id, signal)
        if (signal.aborted) return
        const status = resource.state ?? resource.status
        if (status === 'CANCELLED') {
          this.recoverLease(compatible, switchableAudio, signal)
          return
        }
        if (status === 'FAILED') {
          this.fail(resource.execution?.error || resource.error || '转换失败')
          return
        }
        this.leaseRetried = false
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof ApiError && expiredResourceStatuses.includes(error.status)) {
          this.recoverLease(compatible, switchableAudio, signal)
          return
        }
      }
      this.maintainSession(id, compatible, switchableAudio, signal)
    }, 10_000)
  }

  private recoverLease(compatible: boolean, switchableAudio: boolean, signal: AbortSignal) {
    if (signal.aborted) return
    if (this.leaseRetried) {
      this.fail('播放资源无法恢复，请重新加载')
      return
    }
    this.leaseRetried = true
    void this.start({ recovery: 'lease', forceCompatible: compatible, switchableAudio })
  }

  private async attach(resource: Resource, compatible: boolean, switchableAudio: boolean, signal: AbortSignal) {
    const audio = isAudioSong(this.song)
    const element = document.createElement(audio ? 'audio' : 'video')
    element.preload = 'metadata'
    element.dataset.media = 'main'
    if (audio) element.hidden = true
    if (element instanceof HTMLVideoElement) {
      element.playsInline = true
      element.className = 'size-full object-contain'
    }
    if (resource.subtitleUrl) {
      const track = document.createElement('track')
      track.kind = 'subtitles'
      track.label = '字幕'
      track.default = true
      track.src = resource.subtitleUrl
      element.append(track)
      track.track.mode = 'showing'
    }
    this.media = element
    this.mount.prepend(element)
    this.attachBacking()
    this.applyVolume()
    this.watchMedia(element, compatible, signal)

    if (resource.mode === 'HLS') {
      const { default: Hls } = await import('hls.js')
      if (signal.aborted) return
      // A growing EVENT playlist can fail in browsers that advertise native HLS.
      if (Hls.isSupported()) {
        this.hls = new Hls()
        this.hls.on(Hls.Events.ERROR, (_event, data) => {
          if (signal.aborted || !data.fatal) return
          if (resource.id && expiredResourceStatuses.includes(data.response?.code ?? 0)) this.recoverLease(compatible, switchableAudio, signal)
          else if (data.type === 'mediaError') this.decodeFailed('兼容播放解码失败，请检查媒体文件或更换浏览器重试', compatible)
          else this.fail(data.type === 'networkError' ? '兼容播放网络中断，请检查连接后重新加载' : '兼容播放中断，请重新加载')
        })
        this.hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => this.selectEmbeddedRole(this.state.role))
        this.hls.loadSource(resource.url)
        this.hls.attachMedia(element)
      } else if (element.canPlayType('application/vnd.apple.mpegurl')) {
        element.src = resource.url
      } else {
        throw new Error('当前浏览器不支持此播放方式，请更换浏览器重试')
      }
    } else {
      element.src = resource.url
    }
    if (!signal.aborted) this.patch({ loading: false })
  }

  private watchMedia(element: MediaWithAudioTracks, compatible: boolean, signal: AbortSignal) {
    const listen = (name: keyof HTMLMediaElementEventMap, handler: () => void, once = false) =>
      listenForStream(element, signal, name, handler, once)
    listen('loadedmetadata', () => {
      const initialPosition = Math.max(0, this.state.position - (this.resource?.offset ?? 0))
      if (Math.abs(element.currentTime - initialPosition) > 0.05) element.currentTime = initialPosition
      this.selectEmbeddedRole(this.state.role)
      this.updatePosition()
      if (this.state.playing && element.paused) void this.resume()
    }, true)
    const tracks = element.audioTracks
    if (tracks?.addEventListener) listenForStream(tracks, signal, 'addtrack', () => this.selectEmbeddedRole(this.state.role))
    listen('timeupdate', () => this.updatePosition())
    listen('ratechange', () => this.syncBacking())
    listen('play', () => this.patch({ playing: true }))
    listen('playing', () => this.onPlaying())
    listen('pause', () => {
      if (element.error || !element.paused) return
      this.backing?.pause()
      this.activity?.transition(this.waitingForBacking ? 'BUFFERING' : 'PAUSED')
      if (!this.waitingForBacking) this.patch({ playing: false, buffering: false })
    })
    listen('ended', () => {
      this.activity?.transition('COMPLETED')
      this.activity = undefined
      this.pause()
      this.onEnd?.()
    })
    listen('seeking', () => {
      this.activity?.transition('BUFFERING')
      this.backing?.pause()
    })
    listen('seeked', () => {
      this.updatePosition()
      if (!element.paused && element.readyState >= 3) this.onPlaying()
      else void this.playBacking()
    })
    listen('waiting', () => {
      if (element.paused) return
      this.activity?.transition('BUFFERING')
      this.backing?.pause()
      this.patch({ buffering: true })
    })
    listen('error', () => {
      const code = element.error?.code
      if (code === 1) return
      if (code === 3 || code === 4) {
        this.decodeFailed('播放器无法解码此媒体，请选择兼容编码重试', compatible)
      } else {
        this.fail(code === 2 ? '媒体读取失败，请检查网络或媒体来源后重试' : '媒体加载失败，请检查媒体来源或重新加载')
      }
    })
  }

  private decodeFailed(message: string, compatible: boolean) {
    if (this.state.encoding === 'auto' && !compatible && !this.compatibilityRetried) {
      this.compatibilityRetried = true
      void this.start({ recovery: 'codec' })
    } else {
      this.fail(message)
    }
  }

  private selectEmbeddedRole(role: AudioRole) {
    if (this.backing || this.resource?.mode !== 'HLS') return false
    const sourceId = role === 'original' ? this.roles?.originalId : this.roles?.backingId
    const mapping = this.resource.execution?.trackMapping?.filter(track => track.kind === 'audio') ?? []
    const index = mapping.findIndex(track => sourceId && track.sourceId === sourceId)
    if (index < 0) return false

    if (this.hls) {
      const renditionPath = new RegExp(`/stream_audio${index}\\.m3u8(?:[?#]|$)`)
      const track = this.hls.audioTracks?.findIndex(track => renditionPath.test(track.url)) ?? -1
      if (track < 0) return false
      if (this.hls.audioTrack !== track) this.hls.audioTrack = track
      return true
    }

    const native = this.media?.audioTracks
    if (!native || native.length !== mapping.length) return false
    const tracks = Array.from(native)
    const track = tracks.find(item => item.label === `audio_${mapping[index]?.outputIndex}`) ?? tracks[index]
    if (!track) return false
    tracks.forEach(item => { item.enabled = item === track })
    return true
  }

  private attachBacking() {
    const { resource, media, stream } = this
    if (!resource || !media || !stream || stream.signal.aborted || this.backing) return
    const job = this.roles?.backingResource?.jobId
    const url = resource.backingUrl || (job ? `${mediaSongUrl(this.song.id)}/accompaniment/${encodeURIComponent(job)}` : '')
    if (!url) return

    const backing = document.createElement('audio')
    backing.dataset.media = 'backing'
    backing.hidden = true
    backing.preload = 'auto'
    backing.setAttribute('aria-label', '独立伴奏')
    this.backing = backing
    this.applyVolume()
    const listen = (name: keyof HTMLMediaElementEventMap, handler: () => void) =>
      listenForStream(backing, stream.signal, name, handler)
    const ready = () => {
      this.syncBacking()
      if (backing.readyState < 3) return
      if (this.waitingForBacking) {
        this.waitingForBacking = false
        this.patch({ buffering: false })
        void this.resume()
      } else {
        void this.playBacking()
      }
    }
    listen('loadedmetadata', ready)
    listen('canplay', ready)
    listen('waiting', () => this.waitForBacking())
    listen('error', () => {
      if (backing.error?.code === 1) return
      this.backingFailed = true
      backing.pause()
      if (this.state.role === 'backing') this.restoreOriginal('伴奏暂时无法播放，已恢复原唱，请再次切换重试')
    })
    this.mount.append(backing)
    backing.src = url
  }

  private waitForBacking() {
    if (this.state.role !== 'backing' || !this.media || this.media.paused) return
    this.waitingForBacking = true
    this.activity?.transition('BUFFERING')
    this.patch({ buffering: true })
    this.media.pause()
  }

  private restoreOriginal(notice: string) {
    const shouldResume = this.waitingForBacking
    this.waitingForBacking = false
    this.patch({ role: 'original', buffering: false, notice })
    this.applyVolume()
    if (shouldResume) void this.resume()
  }

  private applyVolume() {
    const { volume, muted, role } = this.state
    if (this.media) {
      this.media.volume = volume / 100
      this.media.muted = muted || (role === 'backing' && !!this.backing)
    }
    if (this.backing) {
      this.backing.volume = volume / 100
      this.backing.muted = muted || role !== 'backing'
    }
  }

  private syncBacking() {
    const { media, backing, resource } = this
    if (!media || !backing || !backing.readyState) return
    const target = media.currentTime + (resource?.offset ?? 0)
    const drift = target - backing.currentTime
    if (Math.abs(drift) > 0.25) backing.currentTime = target
    const trim = Math.abs(drift) > 0.04 && Math.abs(drift) <= 0.25 ? (drift > 0 ? 1.03 : 0.97) : 1
    backing.playbackRate = media.playbackRate * trim
  }

  private async playBacking() {
    const { media, backing } = this
    if (!media || media.paused || media.seeking || !backing || this.backingFailed || this.state.buffering) return
    this.applyVolume()
    this.syncBacking()
    if (!backing.paused) return
    const attempt = ++this.backingAttempt
    try {
      await backing.play()
      if (this.backing !== backing || media.paused) backing.pause()
    } catch {
      if (attempt === this.backingAttempt && this.backing === backing && !media.paused && this.state.role === 'backing') {
        this.restoreOriginal('伴奏未能播放，已恢复原唱，请再次切换重试')
      }
    }
  }

  private updatePosition() {
    const { media, resource } = this
    if (!media || !resource) return
    const duration = this.state.duration || (Number.isFinite(media.duration) ? media.duration + resource.offset : 0)
    this.patch({ position: media.currentTime + resource.offset, duration })
    this.syncBacking()
  }

  private onPlaying() {
    const media = this.media
    if (!media || media.paused || media.seeking) return
    if (this.state.role === 'backing' && this.backing && this.backing.readyState < 3) {
      this.waitForBacking()
      return
    }
    this.patch({ buffering: false, playing: true })
    void this.playBacking()
    this.activity ??= new AdminPlaybackActivity(this.song.id)
    this.activity.transition('PLAYING', this.state.duration * 1000)
  }

  private pause() {
    ++this.backingAttempt
    this.waitingForBacking = false
    this.media?.pause()
    this.backing?.pause()
    this.activity?.transition('PAUSED')
    this.patch({ playing: false, buffering: false })
  }

  private async resume() {
    const media = this.media
    if (!media) return
    this.patch({ playing: true, buffering: true })
    try {
      await media.play()
    } catch {
      if (media === this.media && !this.waitingForBacking) {
        this.pause()
        this.setNotice('请点击播放继续')
      }
    }
  }
}
