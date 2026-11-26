import { authRequest } from '@/lib/auth'

export type AudioRole = 'original' | 'backing'
export type Encoding = 'auto' | 'source' | 'compatible'
export type Quality = 'auto' | '1080p' | '720p' | '480p'

export interface AudioRoles {
  state: string
  originalId?: string
  backingId?: string
  backingResource?: { jobId: string }
  streams?: unknown[]
}

export interface SourceTrack {
  id: string
  kind: string
  codec: string
  title: string
  language: string
}

interface MediaInfo {
  duration?: number
  streams?: SourceTrack[] | null
}

export interface Resource {
  id?: string
  mode: string
  status: string
  state?: string
  url: string
  offset: number
  error?: string
  audioRoles?: AudioRoles
  backingUrl?: string
  subtitleUrl?: string
  media?: MediaInfo
  execution?: {
    error?: string
    media?: MediaInfo
    trackMapping?: { kind: string; sourceId: string; outputIndex: number }[]
  }
}

interface NegotiationOptions {
  quality: Quality
  force?: boolean
  start: number
  audioRole?: AudioRole
  switchableAudio?: boolean
  audio_id?: string
  codec?: 'h264'
  subtitle_id?: string
  burn_subtitle?: boolean
}

function browserCapabilities() {
  const media = document.createElement('video')
  const supports = (mime: string) => !!media.canPlayType(mime)
  const nativeHls = supports('application/vnd.apple.mpegurl')
  const mse = typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E"')
  return {
    family: 'browser',
    containers: ['mp4', ...(supports('video/webm') ? ['webm'] : []), ...(supports('audio/mpeg') ? ['mp3'] : []), ...(supports('audio/flac') ? ['flac'] : [])],
    video: [
      ...(supports('video/mp4; codecs="avc1.42E01E"') ? ['h264'] : []),
      ...(supports('video/webm; codecs="vp9"') ? ['vp9'] : []),
      ...(supports('video/mp4; codecs="hvc1.1.6.L93.B0"') ? ['hevc'] : []),
      ...(supports('video/mp4; codecs="av01.0.05M.08"') ? ['av1'] : []),
    ],
    audio: [
      ...(supports('audio/mp4; codecs="mp4a.40.2"') ? ['aac'] : []),
      ...(supports('audio/mpeg') ? ['mp3'] : []),
      ...(supports('audio/flac') ? ['flac'] : []),
      ...(supports('audio/webm; codecs="opus"') ? ['opus'] : []),
    ],
    hls: nativeHls || mse,
    fmp4: mse,
    max_width: 1920,
    max_height: 1080,
    max_fps: 30,
    max_bitrate: 8000000,
    max_bit_depth: 8,
    max_channels: 2,
    hdr: false,
    profiles: { h264: ['Constrained Baseline', 'Baseline', 'Main', 'High'] },
    levels: { h264: 41 },
  }
}

export function mediaSongUrl(song: string) {
  return `/api/v1/media-songs/${encodeURIComponent(song)}`
}

export const playback = {
  roles: (song: string, signal: AbortSignal) =>
    authRequest<AudioRoles>(`${mediaSongUrl(song)}/audio-roles`, 'GET', undefined, 10000, signal),
  start: (song: string, options: NegotiationOptions) =>
    authRequest<Resource>(`/api/v1/transcoding/playback/${encodeURIComponent(song)}`, 'POST', { client: browserCapabilities(), ...options }, 45000),
  status: (id: string, signal: AbortSignal) =>
    authRequest<Resource>(`/api/v1/transcoding/sessions/${encodeURIComponent(id)}`, 'GET', undefined, 10000, signal),
  cancel: (id: string) => authRequest(`/api/v1/transcoding/sessions/${encodeURIComponent(id)}/cancel`, 'POST'),
}
