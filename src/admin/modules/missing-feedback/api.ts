import { authRequest } from '@/lib/auth'

export type FeedbackStatus = 'PENDING' | 'PROCESSING' | 'RESOLVED' | 'CLOSED'
export interface MissingFeedback {
  id: string
  title: string
  artist: string
  versionLabel: string
  description: string
  submittedBy: string
  source: 'ADMIN' | 'PARTY'
  status: FeedbackStatus
  handlingNote: string
  resolvedSongId: string | null
  resolvedSongTitle: string | null
  resolvedSongArtists: string[]
  resolvedSongAvailable: boolean
  revision: number
  createdAt: string
  updatedAt: string
  resolvedAt: string | null
}
export interface FeedbackCreate {
  requestId: string
  title: string
  artist: string
  versionLabel: string
  description: string
  submittedBy: string
}
interface FeedbackUpdate {
  revision: number
  status: FeedbackStatus
  handlingNote: string
  resolvedSongId: string | null
}
export interface FeedbackPage { items: MissingFeedback[]; page: number; size: number; totalElements: number }
const base = '/api/v1/missing-song-feedback'
export const missingFeedback = {
  list: (q = '', status = 'ALL', page = 0, signal?: AbortSignal, size = 20) => authRequest<FeedbackPage>(`${base}?${new URLSearchParams({ q, status, page: String(page), size: String(size) })}`, 'GET', undefined, 10000, signal),
  get: (id: string, signal?: AbortSignal) => authRequest<MissingFeedback>(`${base}/${encodeURIComponent(id)}`, 'GET', undefined, 10000, signal),
  create: (input: FeedbackCreate, signal?: AbortSignal) => authRequest<MissingFeedback>(base, 'POST', input, 10000, signal),
  update: (id: string, input: FeedbackUpdate, signal?: AbortSignal) => authRequest<MissingFeedback>(`${base}/${encodeURIComponent(id)}`, 'PUT', input, 10000, signal),
}
