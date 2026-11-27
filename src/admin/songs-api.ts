import { authRequest } from '@/lib/auth'
import type { Lyrics } from './modules/song-detail/api'

export const songLanguageNames: Record<string, string> = { MANDARIN: '国语', CANTONESE: '粤语', ENGLISH: '英语', JAPANESE: '日语', KOREAN: '韩语', MULTILINGUAL: '多语种', OTHER: '其他', UNKNOWN: '语种未知' }
export const songVersionNames: Record<string, string> = { ORIGINAL: '原唱', ACCOMPANIMENT: '伴奏', LIVE: '现场', COVER: '翻唱', UNKNOWN: '版本未知' }

interface SongIdentity {
  title?: string | null
  artists?: string[] | null
  album?: string | null
  releaseDate?: string | null
  durationMs?: number | null
}

export interface MediaSong {
  id: string
  relativePath: string
  sourceName: string
  sourceId?: string
  fileSize?: number | null
  modifiedAt?: string | null
  scannedAt?: string | null
  mediaVerification?: string
  result: SongIdentity & { originalFilename?: string; extension?: string; needsReview?: boolean; parseStatus?: string; language?: string; versionType?: string; songCode?: string | null; qualityTags?: string[] }
  classification?: { dimensions?: Record<string, { tagIds?: string[]; locked?: boolean }> }
  metadata?: {
    stale?: boolean
    fields: string[]
    track: SongIdentity & { coverUrl?: string | null }
    media?: { durationMs?: number | null }
    variant?: { kind?: string | null; lyrics?: Lyrics | null; lyricsAsset?: { assetId: string } | null }
    origins?: Record<string, { kind?: string; appliedAt?: string }>
    fieldStates?: Record<string, { revision?: string }>
  } | null
}

export interface SongPage {
  items: MediaSong[]
  page: number
  size: number
  totalElements: number
}

export function songTitle(song: MediaSong) {
  const metadata = song.metadata
  if (metadata && !metadata.stale && metadata.fields?.includes('title')) return metadata.track.title || '未命名歌曲'
  return song.result.title || song.result.originalFilename || song.relativePath
}

export function songArtists(song: MediaSong) {
  const metadata = song.metadata
  if (metadata && !metadata.stale && metadata.fields?.includes('artists')) return metadata.track.artists ?? []
  return song.result.artists ?? []
}

export function songPageIndex(value: string | null) {
  const page = Number(value)
  return Number.isSafeInteger(page) && page > 0 && page <= 1000001 ? page - 1 : 0
}

export function listSongs(query: URLSearchParams, signal: AbortSignal) {
  const requestedSize = Number(query.get('size'))
  const output = new URLSearchParams({
    page: String(songPageIndex(query.get('page'))),
    size: String([20, 50, 100].includes(requestedSize) ? requestedSize : 20),
    status: 'ALL',
  })
  for (const key of ['search', 'q', 'sourceId', 'status', 'sort', 'unclassified']) {
    const value = query.get(key)
    if (value) output.set(key, value)
  }
  for (const id of query.getAll('tagIds').flatMap(value => value.split(',')).filter(Boolean)) output.append('tagIds', id)
  return authRequest<SongPage>(`/api/v1/media-songs?${output}`, 'GET', undefined, 10000, signal)
}

export interface SourceOption { id: string; name: string; location: string }
export interface SongTag { id: string; name: string; active: boolean; dimension?: string; aliases?: string[]; count?: number }

export async function listSourceOptions(signal: AbortSignal) {
  const items: SourceOption[] = []
  for (let page = 0; ; page++) {
    const result = await authRequest<{ items: SourceOption[]; totalElements: number }>(`/api/v1/media-sources?page=${page}&size=100`, 'GET', undefined, 10000, signal)
    items.push(...result.items)
    if (!result.items.length || items.length >= result.totalElements) return items
  }
}

export function listSongTags(signal: AbortSignal) {
  return authRequest<SongTag[]>('/api/v1/classification/tags', 'GET', undefined, 10000, signal)
}

export function sourceOptionLabel(source: SourceOption, sources: SourceOption[]) {
  if (sources.filter(item => item.name === source.name).length < 2) return source.name
  let location = source.location.split('/').filter(Boolean).slice(-2).join('/')
  try {
    const url = new URL(source.location)
    location = `${url.host}/${decodeURIComponent(url.pathname).split('/').filter(Boolean).slice(-2).join('/')}`
  } catch { /* Local paths need no URL parsing. */ }
  return `${source.name} · ${location || source.id.slice(0, 8)}`
}

export function songTagIds(song: MediaSong) {
  return Object.values(song.classification?.dimensions ?? {}).flatMap(value => value?.tagIds ?? [])
}
