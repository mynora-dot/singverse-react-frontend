import { requestApi } from './http'

export interface Account {
  username: string
  defaultPassword: boolean
  mfaEnabled: boolean
  recoveryCodesRemaining: number
}

interface Problem {
  detail?: string
  type?: string
  [key: string]: unknown
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly details?: Problem) {
    super(message)
    this.name = 'ApiError'
  }
}

export const sessionExpiredEvent = 'singverse-react:session-expired'
const defaultTimeoutMs = 10_000

export async function authRequest<T = void>(path: string, method = 'GET', body?: unknown, timeoutMs = defaultTimeoutMs, signal?: AbortSignal): Promise<T> {
  if (!path.startsWith('/api/v1/')) throw new Error('接口必须使用同源 /api/v1/')
  signal?.throwIfAborted()
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (method !== 'GET') {
    // The CSRF lookup keeps its own deadline even for long-running operations.
    const { token } = await authRequest<{ token: string }>('/api/v1/auth/csrf', 'GET', undefined, defaultTimeoutMs, signal)
    signal?.throwIfAborted()
    headers['X-CSRF-Token'] = token
  }
  const payload = body === undefined ? undefined : JSON.stringify(body)
  if (payload !== undefined) headers['Content-Type'] = 'application/json'

  const response = await requestApi(path, { method, headers, body: payload, signal }, timeoutMs)
  if (!response.ok) {
    const details = await response.json().catch(() => ({})) as Problem | null
    signal?.throwIfAborted()
    if (response.status === 401 && path !== '/api/v1/auth/session' && details?.type === 'urn:singverse:auth:session-required') {
      window.dispatchEvent(new Event(sessionExpiredEvent))
    }
    throw new ApiError(response.status, details?.detail ?? `请求失败（${response.status}）`, details ?? undefined)
  }
  const text = await response.text()
  signal?.throwIfAborted()
  return (text ? JSON.parse(text) : undefined) as T
}

export async function readAccount(signal?: AbortSignal): Promise<Account | null> {
  try { return await authRequest<Account>('/api/v1/auth/session', 'GET', undefined, defaultTimeoutMs, signal) }
  catch (error) {
    if (error instanceof ApiError && error.status === 401) return null
    throw error
  }
}
