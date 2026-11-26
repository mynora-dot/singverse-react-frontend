import { authRequest } from '@/lib/auth'
import { base, payload, query, type AudioRow, type Batch, type Filter, type Node } from './api'

export type Tab = 'songs' | 'recognition' | 'tasks'
export type PreviewTarget = { ids: string[]; all: boolean; filter: ReturnType<typeof payload> }
export type AudioPage = { items: AudioRow[]; totalElements: number; building?: boolean }
export type BatchPage = { items: Batch[]; totalElements: number }
const batchPath = (id: string) => `${base}/batches/${encodeURIComponent(id)}`
export const audioWorkbench = {
  node: (signal?: AbortSignal) => authRequest<Node>(base + '/node', 'GET', undefined, 60000, signal),
  batches: (kind: 'SEPARATE' | 'RECOGNIZE', page: number, signal?: AbortSignal) => authRequest<BatchPage>(`${base}/batches?kind=${kind}&page=${page}`, 'GET', undefined, 10000, signal),
  batch: (id: string, page: number, signal?: AbortSignal) => authRequest<Batch>(batchPath(id) + '?page=' + page, 'GET', undefined, 10000, signal),
  preview: (target: PreviewTarget, options: { kind: 'FAST' | 'ANALYZE' } | { backend: string; separationProfile?: string; outputFormat?: string }, signal?: AbortSignal) => authRequest<Batch>(base + '/batches/preview', 'POST', { ...target, ...options }, 120000, signal),
  submit: (id: string, signal?: AbortSignal) => authRequest<Batch>(batchPath(id) + '/submit', 'POST', undefined, 10000, signal),
  cancel: (id: string, signal?: AbortSignal) => authRequest<Batch>(batchPath(id) + '/cancel', 'POST', undefined, 10000, signal),
  cancelItem: (id: string, song: string, signal?: AbortSignal) => authRequest(batchPath(id) + '/items/' + encodeURIComponent(song) + '/cancel', 'POST', undefined, 10000, signal),
  retry: (id: string, kind?: 'ANALYZE', signal?: AbortSignal) => authRequest<Batch>(batchPath(id) + '/retry', 'POST', { backend: '', ...(kind ? { kind } : {}) }, 10000, signal),
  songs: (applied: Filter, page: number, size: number, signal?: AbortSignal) => authRequest<AudioPage>(base + '/songs?' + query(applied, page, size), 'GET', undefined, 60000, signal),
}
