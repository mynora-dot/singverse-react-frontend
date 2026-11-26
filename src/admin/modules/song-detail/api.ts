import { authRequest } from '@/lib/auth'
import type { MediaSong } from '../../songs-api'
import type { AudioRoles } from '../audio-processing/api'
import { singleReview } from '../song-review/api'

export interface Lyrics {
  text?: string
  timing?: string
  lines?: { time: number; text: string }[]
}

export interface EmbeddedDetail {
  state: string
  changed?: number
  missing_scans?: number
  bytes_read?: number
  request_count?: number
  result?: {
    evidence?: string
    cover?: string
    lyrics?: Lyrics
    technical?: {
      container?: string
      duration?: string | number
      streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; channels?: number; sample_rate?: string }[]
    }
  }
}

interface TextTracks {
  items: { id: string; format: string; text: string }[]
  warnings: string[]
}

const songPath = (id: string) => `/api/v1/media-songs/${encodeURIComponent(id)}`
export const detailsApi = {
  load: singleReview.load,
  embedded: (id: string, signal?: AbortSignal) => authRequest<EmbeddedDetail>(songPath(id) + '/embedded-metadata', 'GET', undefined, 10000, signal),
  refreshEmbedded: (songIds: string[], deep: boolean, signal: AbortSignal) => authRequest<{ accepted: number }>('/api/v1/media-songs/embedded-metadata/refresh', 'POST', { songIds, deep }, 10000, signal),
  embeddedCover: (id: string) => songPath(id) + '/embedded-metadata/cover',
  audio: (id: string, signal: AbortSignal) => authRequest<AudioRoles>(songPath(id) + '/audio-roles', 'GET', undefined, 10000, signal),
}

export async function readLyrics(song: MediaSong, signal: AbortSignal): Promise<{ lyrics?: Lyrics | null; warning?: boolean }> {
  const variant = song.metadata?.variant
  if (variant && Object.hasOwn(variant, 'lyrics')) return { lyrics: variant.lyrics }
  if (variant && Object.hasOwn(variant, 'lyricsAsset')) {
    if (!variant.lyricsAsset) return { lyrics: null }
    return authRequest<{ lyrics: Lyrics | null }>(`/api/v1/metadata/entities/${encodeURIComponent(song.id)}/lyrics`, 'GET', undefined, 10000, signal)
  }
  const data = await authRequest<TextTracks>(songPath(song.id) + '/text-tracks', 'GET', undefined, 10000, signal)
  const readable = data.items.filter(item => item.format === 'lrc' || item.format === 'text')
  const item = readable.find(track => track.id === 'metadata-lyrics') ?? readable.find(track => track.text.trim())
  return {
    lyrics: item ? { text: item.text, timing: item.format === 'lrc' ? 'lrc' : 'none' } : undefined,
    warning: !item && data.warnings.length > 0,
  }
}

export const embeddedState = (value: string) => ({
  IMPORTED: '共享资料已保存', PENDING: '等待提取', QUEUED: '等待提取', RUNNING: '正在提取', COMPLETE: '已处理，有内嵌信息',
  EMPTY: '已处理，文件没有内嵌标签', PARTIAL: '部分完成', BUDGET_EXCEEDED: '已达读取上限', UNSUPPORTED: '格式暂不支持',
  RANGE_UNSUPPORTED: '来源不支持分段读取', UNSTABLE: '读取期间文件发生变化', NETWORK_ERROR: '网络异常', AUTH_REQUIRED: '需要检查来源权限', RATE_LIMITED: '访问冷却中',
}[value] ?? value)
