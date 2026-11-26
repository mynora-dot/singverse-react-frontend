function requestSignal(source: AbortSignal | null | undefined, timeout: AbortSignal) {
  if (!source) return { signal: timeout }
  if (typeof AbortSignal.any === 'function') return { signal: AbortSignal.any([source, timeout]) }
  if (source.aborted) return { signal: source }
  if (timeout.aborted) return { signal: timeout }

  const controller = new AbortController()
  const dispose = () => {
    source.removeEventListener('abort', abort)
    timeout.removeEventListener('abort', abort)
  }
  const abort = (event: Event) => {
    dispose()
    controller.abort((event.currentTarget as AbortSignal).reason)
  }
  source.addEventListener('abort', abort, { once: true })
  timeout.addEventListener('abort', abort, { once: true })
  return { signal: controller.signal, dispose }
}

function openRequest(source: AbortSignal | null | undefined, timeoutMs: number) {
  const fallback = typeof AbortSignal.timeout === 'function' ? undefined : new AbortController()
  const timeout = fallback?.signal ?? AbortSignal.timeout(timeoutMs)
  const timer = fallback && setTimeout(() => fallback.abort(), timeoutMs)
  const combined = requestSignal(source, timeout)
  const { signal } = combined
  function dispose() {
    if (timer !== undefined) clearTimeout(timer)
    combined.dispose?.()
    signal.removeEventListener('abort', dispose)
  }
  if (signal.aborted) dispose()
  else if (fallback || combined.dispose) signal.addEventListener('abort', dispose, { once: true })
  return { signal, timeout, dispose }
}

function abortReason(signal: AbortSignal, error: unknown): unknown {
  return signal.reason === undefined ? error : signal.reason
}

async function fetchApi(path: string, options: RequestInit, scope: ReturnType<typeof openRequest>) {
  if (!path.startsWith('/api/')) throw new Error('接口必须使用同源 /api/')
  try {
    return await fetch(path, {
      ...options,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: scope.signal,
    })
  } catch (error) {
    if (options.signal?.aborted) throw abortReason(options.signal, error)
    if (scope.timeout.aborted) throw new Error('连接超时，请稍后重试')
    throw new Error('无法连接 NAS，请检查网络后重试')
  }
}

export async function requestApi(path: string, options: RequestInit = {}, timeoutMs = 5000) {
  const scope = openRequest(options.signal, timeoutMs)
  try {
    const response = await fetchApi(path, options, scope)
    // Keep the timeout and caller's abort signal active while the caller reads the body.
    if (!response.body) scope.dispose()
    return response
  } catch (error) {
    scope.dispose()
    throw error
  }
}

export async function getJson(path: string, timeoutMs = 5000, signal?: AbortSignal): Promise<unknown> {
  const scope = openRequest(signal, timeoutMs)
  try {
    const response = await fetchApi(path, { headers: { Accept: 'application/json' }, signal }, scope)
    const validType = response.headers.get('content-type')?.split(';')[0]?.trim() === 'application/json'
    if (!response.ok || !validType) {
      void response.body?.cancel().catch(() => {})
      throw new Error(response.ok ? '服务未返回有效的 JSON 响应' : `服务返回 HTTP ${response.status}`)
    }
    try { return await response.json() }
    catch (error) {
      if (signal?.aborted) throw abortReason(signal, error)
      if (scope.timeout.aborted || (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError'))) {
        throw new Error('连接超时，请稍后重试')
      }
      throw new Error('服务响应格式异常')
    }
  } finally {
    scope.dispose()
  }
}
