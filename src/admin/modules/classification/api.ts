import { ApiError, authRequest, sessionExpiredEvent } from '@/lib/auth'
import { requestApi } from '@/lib/http'
import type { ClassState, Dimension, History, Preview, Settings, Start, Tag, Task } from './types'

const root = '/api/v1/classification'
const read = <T>(path: string, signal?: AbortSignal) => authRequest<T>(root + path, 'GET', undefined, 10000, signal)
const send = <T>(path: string, method: string, body?: unknown) => authRequest<T>(root + path, method, body, 60000)
const part = encodeURIComponent

export const classification = {
  tags: (signal?: AbortSignal) => read<Tag[]>('/tags', signal),
  saveTag: (tag: Omit<Tag, 'id' | 'count'>, id?: string) => send<Tag>(id ? '/tags/' + part(id) : '/tags', id ? 'PUT' : 'POST', tag),
  async uploadCover(id: string, version: string, file: File, signal: AbortSignal): Promise<Tag> {
    const { token } = await authRequest<{ token: string }>('/api/v1/auth/csrf', 'GET', undefined, 10000, signal)
    const body = new FormData()
    body.append('file', file)
    body.append('version', version)
    // The Go handler reads the query parameter, while the published contract includes the multipart field.
    const response = await requestApi(`${root}/tags/${part(id)}/cover?version=${part(version)}`, { method: 'PUT', headers: { 'X-CSRF-Token': token }, body, signal }, 30000)
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}))
      signal.throwIfAborted()
      if (response.status === 401) window.dispatchEvent(new Event(sessionExpiredEvent))
      throw new ApiError(response.status, problem.detail ?? '封面上传失败')
    }
    return response.json() as Promise<Tag>
  },
  removeCover: (id: string, version: string) => send<Tag>(`/tags/${part(id)}/cover?version=${part(version)}`, 'DELETE'),
  settings: (signal?: AbortSignal) => read<Settings>('/settings', signal),
  state: (id: string, signal?: AbortSignal) => read<ClassState>(`/songs/${part(id)}`, signal),
  change: (id: string, body: { requestId: string; revision: number; dimensions: Partial<Record<Dimension, string[]>>; lockedDimensions: Dimension[] }) =>
    send<ClassState>(`/songs/${part(id)}`, 'PUT', body),
  history: (id: string, page: number, signal?: AbortSignal) => read<History[]>(`/songs/${part(id)}/history?page=${page}&size=20`, signal),
  undo: (id: string, requestId: string, revision: number) => send<ClassState>(`/history/${part(id)}/undo`, 'POST', { requestId, revision }),
  preview: (input: Start) => send<Preview>('/preview', 'POST', input),
  start: (input: Start) => send<Task>('/tasks', 'POST', input),
  tasks: (page: number, signal?: AbortSignal) => read<Task[]>(`/tasks?page=${page}&size=20`, signal),
  task(id: string, page: number, status: string, signal?: AbortSignal) {
    const query = new URLSearchParams({ size: '20', page: String(page) })
    if (status) query.set('status', status)
    return read<Task>(`/tasks/${part(id)}?${query}`, signal)
  },
  control: (id: string, action: 'pause' | 'resume' | 'cancel') => send<Task>(`/tasks/${part(id)}/${action}`, 'POST'),
  retry: (task: string, item: string) => send<Task>(`/tasks/${part(task)}/items/${part(item)}/retry`, 'POST'),
  apply: (task: string, item: string, requestId: string, revision: number, dimensions: Dimension[]) =>
    send<ClassState>(`/tasks/${part(task)}/items/${part(item)}/apply`, 'POST', { requestId, revision, dimensions }),
  async sources(signal: AbortSignal) {
    const items: { id: string; name: string }[] = []
    for (let page = 0; ; page++) {
      const result = await authRequest<{ items: typeof items; totalElements: number }>(`/api/v1/media-sources?size=100&page=${page}`, 'GET', undefined, 10000, signal)
      items.push(...result.items)
      if (!result.items.length || items.length >= result.totalElements) return items
    }
  },
}
