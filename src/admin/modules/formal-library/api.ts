import { ApiError, authRequest, sessionExpiredEvent } from '@/lib/auth'
import { requestApi } from '@/lib/http'
import { requestId as newRequestId } from '@/lib/request-id'

export interface FormalState {
  decision: 'AUTO' | 'SET' | 'CLEAR'
  status: 'PRESENT' | 'UNREAD' | 'MISSING' | 'NOT_APPLICABLE' | 'CLEARED'
  revision: string
  origin: { kind: string; provider?: string; collectionId?: string; revision?: string }
}

export interface FormalDocument {
  schemaVersion: '1.0'
  id: string
  type: 'WORK' | 'SONG' | 'VARIANT' | 'MEDIA' | 'ARTIST' | 'RELEASE' | 'TAG'
  revision: string
  parentId?: string
  fields: Record<string, unknown>
  states: Record<string, FormalState>
}

export interface FormalLocation {
  media_id: string
  source_id: string | null
  relative_path: string
  state: string
}

export interface FormalDetail {
  document: FormalDocument
  children: FormalDocument[]
  childrenPage?: { totalElements: number; page: number; size: number }
  locations?: FormalLocation[]
  saveStatus?: { attachmentsPending: number; derivativesPending: number }
}

export interface FieldOperation {
  field: string
  op: 'SET' | 'CLEAR' | 'RESET'
  value?: unknown
}

export interface DifferenceItem {
  field_name: string
  source_key: string
  incoming_json: string
}

const entity = (id: string) => `/api/v1/metadata/entities/${encodeURIComponent(id)}`
const read = <T>(path: string, signal?: AbortSignal) => authRequest<T>(path, 'GET', undefined, 10000, signal)

export function isFormalRevisionConflict(error: unknown) {
  return error instanceof ApiError && error.status === 409 && error.message.startsWith('资料已变化')
}

export const formalLibrary = {
  async uploadAsset(file: File, signal?: AbortSignal): Promise<{ id: string; mime: string }> {
    const { token } = await read<{ token: string }>('/api/v1/auth/csrf', signal)
    const response = await requestApi('/api/v1/metadata/assets', { method: 'POST', headers: { 'X-CSRF-Token': token, 'Content-Type': file.type }, body: file, signal }, 120000)
    const value = await response.json().catch(() => ({}))
    signal?.throwIfAborted()
    if (!response.ok) {
      if (response.status === 401) window.dispatchEvent(new Event(sessionExpiredEvent))
      throw new ApiError(response.status, value?.detail || '附件保存失败')
    }
    if (typeof value?.id !== 'string' || !value.id) throw new Error('附件保存响应无效')
    return value
  },
  statistics: (signal?: AbortSignal) => read<Record<string, number>>('/api/v1/metadata/statistics', signal),
  list(search: string, page: number, sourceId = '', signal?: AbortSignal) {
    const query = new URLSearchParams({ search, page: String(page), size: '20' })
    if (sourceId) query.set('sourceId', sourceId)
    return read<{ items: FormalDocument[]; totalElements: number }>(`/api/v1/songs?${query}`, signal)
  },
  detail: (id: string, page = 0, signal?: AbortSignal) => read<FormalDetail>(entity(id) + `?page=${page}&size=20`, signal),
  update: (document: FormalDocument, operations: FieldOperation[], parentId?: string, requestId = newRequestId()) =>
    authRequest<FormalDocument>(entity(document.id), 'PATCH', { expectedRevision: document.revision, requestId, operations, ...(parentId ? { parentId } : {}) }),
  createVariant: (songId: string, title: string, kind: string, requestId: string) =>
    authRequest<FormalDocument>('/api/v1/metadata/entities', 'POST', { type: 'VARIANT', parentId: songId, requestId, fields: { title, kind } }),
  split: (variant: FormalDocument, mediaId: string, requestId: string) =>
    authRequest<FormalDocument>(entity(variant.id) + '/split', 'POST', { expectedRevision: variant.revision, requestId, mediaIds: [mediaId] }),
  rebind: (document: FormalDocument, sourceId: string, relativePath: string, requestId: string) =>
    authRequest<{ state: string }>(entity(document.id) + '/location', 'POST', { sourceId, relativePath, expectedRevision: document.revision, requestId }),
  replaceMedia: (document: FormalDocument, requestId: string) =>
    authRequest<FormalDocument>(entity(document.id) + '/replacement', 'POST', { expectedRevision: document.revision, requestId }),
  differences: (id: string, signal?: AbortSignal) => read<{ items: DifferenceItem[] }>(entity(id) + '/differences', signal),
  async sources(signal: AbortSignal) {
    const items: { id: string; name: string }[] = []
    for (let page = 0; ; page++) {
      const response = await read<{ items: typeof items; totalElements: number }>(`/api/v1/media-sources?page=${page}&size=100`, signal)
      items.push(...response.items)
      if (!response.items.length || items.length >= response.totalElements) return items
    }
  },
}

export function formalTitle(document: FormalDocument) {
  return String(document.fields.title || document.fields.name || (document.type === 'VARIANT' ? '尚未命名的版本' : '尚未识别歌名'))
}

export function formalArtists(document: FormalDocument) {
  const credits = document.fields.credits as { name: string }[] | undefined
  return credits?.map(credit => credit.name).join('、') || (Array.isArray(document.fields.artists) ? document.fields.artists.join('、') : '演唱者待补齐')
}

export function formalStateLabel(state?: FormalState) {
  if (!state) return '尚未读取'
  if (state.decision === 'CLEAR') return '已人工清空'
  if (state.status === 'CLEARED') return '来源已清空'
  if (state.decision === 'SET') return '已人工确认'
  if (state.status === 'MISSING') return '确实缺失'
  if (state.status === 'NOT_APPLICABLE') return '不适用'
  if (state.status === 'UNREAD') return '尚未读取'
  return ({ FILE: '文件标签', FILENAME: '文件名推断', SHARED: '共享资料', PLATFORM: '平台资料' })[state.origin.kind] || '已保存'
}
