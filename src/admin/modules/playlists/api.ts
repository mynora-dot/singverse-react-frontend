import { authRequest } from '@/lib/auth'

export interface Song {
  id: string
  title: string
  artists: string[]
  coverPath?: string
  coverVersion?: string
  album?: string
  releaseDate?: string
  durationMs?: number
  version?: string
  sourceName?: string
  relativePath?: string
}

export interface Playlist {
  id: string
  name: string
  description: string
  revision: number
  count: number
  missingCount: number
  coverPath?: string
  coverVersion?: string
  songIds: string[]
  songs: Song[]
}

export interface Draft {
  name: string
  description: string
  songIds: string[]
  songs: Song[]
  candidateCount: number
  libraryCount: number
}

export interface Generation {
  prompt: string
  modelServiceId: string
  q: string
  limit: number
}

export interface Model {
  id: string
  name: string
  enabled: boolean
}

export interface PlaylistFields {
  name: string
  description: string
  songIds: string[]
}

export interface SavePlaylist extends PlaylistFields {
  requestId: string
  revision: number
}

export const playlistPageSize = 12
export const maxPlaylistSongs = 500
export const songPageSize = 20

interface SongFields {
  title?: string | null
  artists?: string[] | null
  album?: string | null
  releaseDate?: string | null
  durationMs?: number | null
  coverUrl?: string | null
}

interface LibrarySong {
  id: string
  sourceName: string
  relativePath: string
  result: SongFields & { originalFilename?: string; versionType?: string }
  metadata?: {
    stale?: boolean
    fields: string[]
    track: SongFields
    variant?: { kind?: string } | null
    media?: { durationMs?: number } | null
  } | null
}

function toPlaylistSong(song: LibrarySong): Song {
  const meta = song.metadata?.stale ? undefined : song.metadata
  const confirmed = <Key extends keyof SongFields>(field: Key) => meta?.fields.includes(field) ? meta.track[field] ?? undefined : undefined
  const cover = meta?.fields.includes('cover') ? meta.track.coverUrl : undefined
  return {
    id: song.id,
    title: meta?.fields.includes('title') ? meta.track.title || '未命名歌曲' : song.result.title || song.result.originalFilename || '未知歌曲',
    artists: meta?.fields.includes('artists') ? meta.track.artists ?? [] : song.result.artists ?? [],
    album: confirmed('album'),
    releaseDate: confirmed('releaseDate'),
    durationMs: meta?.media?.durationMs || confirmed('durationMs'),
    version: meta?.variant?.kind || song.result.versionType,
    sourceName: song.sourceName,
    relativePath: song.relativePath,
    coverPath: cover ? `/api/v1/metadata/songs/${encodeURIComponent(song.id)}/cover?variant=thumbnail` : undefined,
    coverVersion: cover?.match(/^asset:([0-9a-f]{64})$/)?.[1],
  }
}

const path = '/api/v1/playlists'

export const playlists = {
  list(q: string, page: number, sort: string, signal: AbortSignal) {
    const query = new URLSearchParams({ q, page: String(page), size: String(playlistPageSize), sort })
    return authRequest<{ items: Playlist[]; totalElements: number }>(`${path}?${query}`, 'GET', undefined, 10000, signal)
  },
  get: (id: string, signal?: AbortSignal) => authRequest<Playlist>(`${path}/${encodeURIComponent(id)}`, 'GET', undefined, 10000, signal),
  save: (input: SavePlaylist, id?: string) =>
    authRequest<Playlist>(id ? `${path}/${encodeURIComponent(id)}` : path, id ? 'PUT' : 'POST', input),
  remove: (id: string, revision: number) => authRequest(`${path}/${encodeURIComponent(id)}?revision=${revision}`, 'DELETE'),
  generate: (input: Generation) => authRequest<Draft>(`${path}/generate`, 'POST', input, 190000),
  models: (signal: AbortSignal) => authRequest<Model[]>('/api/v1/ai/models', 'GET', undefined, 10000, signal),
  async library(search: string, page: number, signal: AbortSignal) {
    const query = new URLSearchParams({ status: 'ALL', page: String(page), size: String(songPageSize) })
    if (search) query.set('search', search)
    const result = await authRequest<{ items: LibrarySong[]; totalElements: number }>(`/api/v1/media-songs?${query}`, 'GET', undefined, 10000, signal)
    return { ...result, items: result.items.map(toPlaylistSong) }
  },
}
