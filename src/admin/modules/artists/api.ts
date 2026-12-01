import type { MediaSong } from '@/admin/songs-api'
import { ApiError, authRequest, sessionExpiredEvent } from '@/lib/auth'
import { requestApi } from '@/lib/http'
import type { Artist, ArtistFilter, ArtistSort, ArtworkBatch, ArtworkBatchInput, ArtworkPlatform, ImageKind, Page } from './types'

export interface ArtistCandidate {
  provider: string
  externalId: string
  attribution: string
  portrait: string
  background: string
}

const base = '/api/v1/artists'
const part = encodeURIComponent
const artistUrl = (id: string) => `${base}/${part(id)}`
const read = <T>(path: string, signal?: AbortSignal) => authRequest<T>(path, 'GET', undefined, 10000, signal)
export const artists = {
  artworkPlatforms: (signal: AbortSignal) => read<{ enabled: ArtworkPlatform[] }>(`${base}/artwork-platforms`, signal),
  startArtworkBatch: (input: ArtworkBatchInput) => authRequest<ArtworkBatch>(`${base}/artwork-batches`, 'POST', input, 30000),
  latestArtworkBatch: (signal: AbortSignal) => read<ArtworkBatch | null>(`${base}/artwork-batches/latest`, signal),
  artworkBatch: (id: string, page: number, signal: AbortSignal) => read<ArtworkBatch>(`${base}/artwork-batches/${part(id)}?page=${page}&size=20`, signal),
  categories: (selected: { id: string; revision: number }[], type: Artist['type']) =>
    authRequest<{ updated: number }>(`${base}/categories`, 'POST', { artists: selected, type }, 30000),
  merge: (target: Pick<Artist, 'id' | 'revision'>, sources: Pick<Artist, 'id' | 'revision'>[]) =>
    authRequest<Artist & { count: number }>(`${base}/merge`, 'POST', { target, sources }, 30000),
  artworkSettings: (signal: AbortSignal) => read<{ fanartConfigured: boolean }>(`${base}/artwork-settings`, signal),
  saveArtworkSettings: (fanartKey: string | null, clearFanartKey = false) =>
    authRequest<{ fanartConfigured: boolean }>(`${base}/artwork-settings`, 'PUT', { fanartKey, clearFanartKey }),
  candidates: (id: string, kind: ImageKind, signal: AbortSignal) => read<ArtistCandidate[]>(`${artistUrl(id)}/images/${kind}/candidates`, signal),
  candidatePreview: (id: string, kind: ImageKind, provider: string, externalId: string) =>
    `${artistUrl(id)}/images/${kind}/candidates/${part(provider)}/${part(externalId)}/preview`,
  selectCandidate: (id: string, kind: ImageKind, provider: string, externalId: string) =>
    authRequest<Artist>(`${artistUrl(id)}/images/${kind}/selection`, 'POST', { provider, externalId }),
  songs: (id: string, page: number, signal: AbortSignal) => read<Page<MediaSong>>(`${artistUrl(id)}/songs?page=${page}&size=12`, signal),
  retry: (id: string) => authRequest(`${artistUrl(id)}/images/retry`, 'POST', {}),
  override: (id: string, signal: AbortSignal) => read<{ revision: number; overridden: boolean }>(`${base}/song-overrides/${part(id)}`, signal),
  reset: (id: string, revision: number) => authRequest(`${base}/song-overrides/${part(id)}?revision=${revision}`, 'DELETE'),
  list(filter: ArtistFilter, page: number, sort: ArtistSort, signal: AbortSignal) {
    const query = new URLSearchParams({ q: filter.q, page: String(page), size: '20', type: filter.type })
    if (filter.countLessThan !== null) query.set('countLessThan', String(filter.countLessThan))
    if (filter.artwork) query.set('artwork', filter.artwork)
    if (sort !== 'NAME_ASC') query.set('sort', sort)
    return read<Page<Artist>>(`${base}?${query}`, signal)
  },
  category: (id: string, type: Artist['type'], revision: number) => authRequest<Artist>(`${artistUrl(id)}/category`, 'PUT', { type, revision }),
  get: (id: string, signal?: AbortSignal) => read<Artist>(artistUrl(id), signal),
  async upload(id: string, kind: ImageKind, version: string, file: File, signal: AbortSignal) {
    const csrf = await read<{ token: string }>('/api/v1/auth/csrf', signal)
    const body = new FormData()
    body.append('file', file)
    body.append('version', version)
    // The Go handler reads the query parameter, while the published contract includes the multipart field.
    const response = await requestApi(`${artistUrl(id)}/images/${kind}?version=${part(version)}`, {
      method: 'PUT', headers: { 'X-CSRF-Token': csrf.token }, body, signal,
    }, 30000)
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}))
      signal.throwIfAborted()
      if (response.status === 401) window.dispatchEvent(new Event(sessionExpiredEvent))
      throw new ApiError(response.status, problem.detail || '图片上传失败')
    }
    return response.json() as Promise<Artist>
  },
  removeImage: (id: string, kind: ImageKind, version: string) =>
    authRequest<Artist>(`${artistUrl(id)}/images/${kind}?version=${part(version)}`, 'DELETE'),
}
