import { authRequest } from '@/lib/auth'

export type Period = '7d' | '30d' | 'all'
export type PlaybackStatus = 'PLAYING' | 'COMPLETED' | 'SKIPPED' | 'STOPPED' | 'ERROR' | 'INTERRUPTED'
export interface PlaybackEntry {
  id: string
  songId: string
  title: string
  artists: string[]
  versionLabel: string
  sourceName: string
  clientType: 'TV' | 'MOBILE' | 'ADMIN'
  deviceName: string
  requestedBy: string
  startedAt: string
  endedAt: string | null
  playedMs: number
  durationMs: number | null
  status: PlaybackStatus
  effective: boolean
}
export interface PopularSong {
  songId: string
  title: string
  artists: string[]
  versionLabel: string
  sourceName: string
  playCount: number
  effectivePlayCount: number
  completedCount: number
  lastPlayedAt: string
}
export interface PlaybackSummary { totalPlays: number; effectivePlays: number; playedSongs: number; playedMs: number }
export interface Page<T> { items: T[]; page: number; size: number; totalElements: number }
interface PlaybackQuery { q?: string; period?: Period; songId?: string; page?: number; size?: number }
function query(input: PlaybackQuery) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(input)) if (value !== undefined && value !== '') params.set(key, String(value))
  return params.toString()
}
export const playbackHistory = {
  list: (input: PlaybackQuery, signal?: AbortSignal) => authRequest<Page<PlaybackEntry>>(`/api/v1/playback-history?${query(input)}`, 'GET', undefined, 10000, signal),
  popular: (input: PlaybackQuery, signal?: AbortSignal) => authRequest<Page<PopularSong>>(`/api/v1/playback-history/popular?${query(input)}`, 'GET', undefined, 10000, signal),
  summary: (input: Pick<PlaybackQuery, 'q' | 'period' | 'songId'>, signal?: AbortSignal) => authRequest<PlaybackSummary>(`/api/v1/playback-history/summary?${query(input)}`, 'GET', undefined, 10000, signal),
}


/** The backend ranks effective plays first. Read all pages before ordering by total plays. */
export async function rankingByTotal(input: Pick<PlaybackQuery, 'q' | 'period'>, signal: AbortSignal) {
  const songs = new Map<string, PopularSong>()
  for (let page = 0, size = 100; ; page++) {
    const result = await playbackHistory.popular({ ...input, page, size }, signal)
    for (const song of result.items) songs.set(song.songId, song)
    if (!result.items.length || (page + 1) * size >= result.totalElements) break
  }
  return [...songs.values()].sort((a, b) => b.playCount - a.playCount || b.lastPlayedAt.localeCompare(a.lastPlayedAt) || a.songId.localeCompare(b.songId))
}

/** Completion and device breakdowns are derived from recorded sessions. */
export async function playbackSessionStats(input: Pick<PlaybackQuery, 'q' | 'period'>, signal: AbortSignal) {
  const seen = new Set<string>()
  const devices = new Set<string>()
  let completed = 0
  for (let page = 0, size = 100; ; page++) {
    const result = await playbackHistory.list({ ...input, page, size }, signal)
    for (const item of result.items) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      if (item.status === 'COMPLETED') completed++
      if (item.deviceName?.trim()) devices.add(JSON.stringify([item.clientType, item.deviceName.trim()]))
    }
    if (!result.items.length || (page + 1) * size >= result.totalElements) break
  }
  return { total: seen.size, completed, namedDevices: devices.size }
}
