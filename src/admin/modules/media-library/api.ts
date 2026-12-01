import { authRequest } from '@/lib/auth'

import type { MediaSource, SourceInput, SourcePage, ScanResult, ScanTask, DirectoryPage } from './types'
export type { MediaSource, SourceInput, SourcePage, SourceType, ScanTask, DirectoryPage } from './types'

const base = '/api/v1/media-sources'
export const media = {
  get: (id: string, signal?: AbortSignal) => authRequest<MediaSource>(base + '/' + encodeURIComponent(id), 'GET', undefined, 10000, signal),
  directories: (path = '', page = 0, q = '', signal?: AbortSignal) => authRequest<DirectoryPage>(`${base}/local-directories?${new URLSearchParams({ path, page: String(page), q })}`, 'GET', undefined, 10000, signal),
  list: (page = 0, size = 20, filters?: { q: string; type: string; profileId: string }, signal?: AbortSignal) => {
    const query = new URLSearchParams({ page: String(page), size: String(size) })
    if (filters) for (const [key, value] of Object.entries(filters)) if (value.trim()) query.set(key, value.trim())
    return authRequest<SourcePage>(`${base}?${query}`, 'GET', undefined, 10000, signal)
  },
  save: (input: SourceInput, id?: string, signal?: AbortSignal) => authRequest<MediaSource>(id ? `${base}/${encodeURIComponent(id)}` : base, id ? 'PUT' : 'POST', input, 10000, signal),
  latestIngest: (id: string) => authRequest<{ id: string; state: string; error?: string } | undefined>(`${base}/${encodeURIComponent(id)}/ingest-tasks/latest`),
  scan: (id: string) => authRequest<ScanResult>(`${base}/${encodeURIComponent(id)}/scan`, 'POST', undefined, 60000),
  createTask: (id: string) => authRequest<ScanTask>(`${base}/${encodeURIComponent(id)}/scan-tasks`, 'POST'),
  latestTask: (id: string) => authRequest<ScanTask | undefined>(`${base}/${encodeURIComponent(id)}/scan-tasks/latest`),
  task: (id: string, taskId: string) => authRequest<ScanTask>(`${base}/${encodeURIComponent(id)}/scan-tasks/${encodeURIComponent(taskId)}`),
  cancelTask: (id: string, taskId: string) => authRequest<ScanTask>(`${base}/${encodeURIComponent(id)}/scan-tasks/${encodeURIComponent(taskId)}/cancel`, 'POST'),
  remove: (id: string) => authRequest(`${base}/${encodeURIComponent(id)}`, 'DELETE'),
}
