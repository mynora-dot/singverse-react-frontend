import { authRequest } from '@/lib/auth'

export interface FavoriteSong {
  id: string
  title: string
  artists: string[]
  album?: string | null
  addedAt: string
  available: boolean
  coverPath?: string
  coverVersion?: string
  revision?: string
}

interface FavoriteState {
  songIds: string[]
  revision: number
}

export interface FavoritePage {
  items: FavoriteSong[]
  page: number
  size: number
  totalElements: number
  totalFavorites: number
  revision: number
}

export const favoritePageSize = 20

export const favoritesApi = {
  list(q: string, availability: string, sort: string, page: number, signal?: AbortSignal) {
    const params = new URLSearchParams({ q, availability, sort, page: String(page), size: String(favoritePageSize) })
    return authRequest<FavoritePage>(`/api/v1/favorites?${params}`, 'GET', undefined, 10000, signal)
  },
  ids: (signal: AbortSignal) => authRequest<FavoriteState>('/api/v1/favorites/ids', 'GET', undefined, 10000, signal),
  set: (songIds: string[], selected: boolean) => authRequest<FavoriteState>('/api/v1/favorites', 'PUT', { songIds, selected }),
  library(q: string, page: number, signal: AbortSignal) {
    const params = new URLSearchParams({ q, page: String(page), size: String(favoritePageSize) })
    return authRequest<{ items: FavoriteSong[]; totalElements: number }>(`/api/v1/mobile/library/songs?${params}`, 'GET', undefined, 10000, signal)
  },
}
