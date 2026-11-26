import { authRequest } from '@/lib/auth'
import type { MetadataBatch } from '../song-review/types'
export type { MetadataBatch, MetadataItem } from '../song-review/types'
export { itemStatusNames } from '../song-review/types'

export interface BatchFilters { page: number; status: string; q: string; sort: string }
export const defaultFilters: BatchFilters = { page: 0, status: '', q: '', sort: 'DEFAULT' }
const base = '/api/v1/metadata/batches'
const detail = (id: string) => base + '/' + encodeURIComponent(id)
export const metadataBatches = {
  latest: (signal?: AbortSignal) => authRequest<MetadataBatch | undefined>(base + '/latest', 'GET', undefined, 10000, signal),
  get: (id: string, filters: BatchFilters, signal?: AbortSignal) => authRequest<MetadataBatch>(detail(id) + '?' + new URLSearchParams({ ...filters, page: String(filters.page), size: '20' }), 'GET', undefined, 10000, signal),
  start: (all: boolean, songIds: string[], sourceId: string, signal?: AbortSignal) => authRequest<MetadataBatch>(base, 'POST', { all, songIds, ...(sourceId ? { sourceId } : {}) }, 30000, signal),
  control: (id: string, action: 'pause' | 'resume' | 'cancel', signal?: AbortSignal) => authRequest<MetadataBatch>(detail(id) + '/' + action, 'POST', undefined, 10000, signal),
  retry: (id: string, itemId: string, signal?: AbortSignal) => authRequest<MetadataBatch>(detail(id) + '/items/' + encodeURIComponent(itemId) + '/retry', 'POST', undefined, 10000, signal),
}
