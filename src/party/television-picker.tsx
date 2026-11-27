import { useEffect, useRef, useState } from 'react'
import { ApiError, authRequest } from '@/lib/auth'
import type { Credential } from './api'
import { PartyIcon } from './icon'

type Television = { deviceId: string; deviceName: string; sessionId: string; acceptingRequests: boolean }
const endpoint = '/api/v1/admin/party/televisions'
type Access = 'checking' | 'ready' | 'guest'

export function TelevisionPicker({ nickname, busy, onJoined }: {
  nickname: string
  busy: boolean
  onJoined: (credential: Credential) => void
}) {
  const [access, setAccess] = useState<Access>('checking')
  const [televisions, setTelevisions] = useState<Television[]>([])
  const [reading, setReading] = useState(false)
  const [joining, setJoining] = useState('')
  const [readError, setReadError] = useState('')
  const [joinError, setJoinError] = useState('')
  const operations = useRef<{ refresh: () => void; join: (tv: Television, name: string) => void }>(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    let activeAccess: Access = 'checking'
    let pending = false
    let selected = false
    let refreshAfterPending = false

    function schedule() {
      clearTimeout(timer)
      if (signal.aborted || document.hidden || activeAccess !== 'ready') return
      timer = setTimeout(() => { void refresh(false) }, 5000)
    }

    async function refresh(showLoading = true) {
      if (signal.aborted || document.hidden || activeAccess === 'guest' || selected) return
      if (pending) {
        if (showLoading) refreshAfterPending = true
        return
      }
      clearTimeout(timer)
      pending = true
      if (showLoading) setReading(true)
      try {
        const result = await authRequest<{ items: Television[] }>(endpoint, 'GET', undefined, 10000, signal)
        if (signal.aborted) return
        setTelevisions(result.items)
        activeAccess = 'ready'
        setAccess(activeAccess)
        setReadError('')
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof ApiError && (error.status === 401 || error.status === 404)) {
          activeAccess = 'guest'
          setAccess(activeAccess)
        } else {
          setReadError(error instanceof Error ? error.message : '读取电视列表失败')
        }
      } finally {
        pending = false
        if (!signal.aborted) setReading(false)
        if (refreshAfterPending) {
          refreshAfterPending = false
          void refresh()
        } else schedule()
      }
    }

    async function join(tv: Television, name: string) {
      if (selected || signal.aborted) return
      clearTimeout(timer)
      selected = true
      setJoining(tv.deviceId)
      setJoinError('')
      let refreshList = false
      try {
        const value = await authRequest<Credential>(`${endpoint}/${encodeURIComponent(tv.deviceId)}/join`, 'POST', {
          sessionId: tv.sessionId, name: name.trim() || '网页点歌',
        }, 10000, signal)
        if (!signal.aborted) onJoined(value)
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof ApiError && error.status === 401) {
          activeAccess = 'guest'
          setAccess(activeAccess)
        } else {
          setJoinError(error instanceof Error ? error.message : '加入电视失败')
          refreshList = error instanceof ApiError && (error.status === 404 || error.status === 409)
        }
      } finally {
        selected = false
        if (!signal.aborted) setJoining('')
        if (refreshList) void refresh()
        else schedule()
      }
    }

    function visibilityChanged() {
      if (document.hidden) clearTimeout(timer)
      else void refresh()
    }
    operations.current = { refresh: () => { void refresh() }, join: (tv, name) => { void join(tv, name) } }
    document.addEventListener('visibilitychange', visibilityChanged)
    queueMicrotask(() => { void refresh() })
    return () => {
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibilityChanged)
      operations.current = null
    }
  }, [onJoined])

  if (access === 'guest') return <>
    <h1>亲友点歌</h1>
    <div className="join-room"><PartyIcon name="tv" /><p>扫描电视上的二维码加入点歌。</p></div>
  </>

  const counts = new Map<string, number>()
  for (const { deviceName } of televisions) counts.set(deviceName, (counts.get(deviceName) ?? 0) + 1)
  return <>
    <div className="television-heading">
      <h1>选择电视</h1>
      <button type="button" className="text-button" disabled={reading || !!joining || busy} onClick={() => operations.current?.refresh()}>刷新</button>
    </div>
    {readError && <p className="inline-error" role="alert">{readError}</p>}
    {joinError && <p className="inline-error" role="alert">{joinError}</p>}
    {televisions.length ? <ul className="television-list" aria-label="正在运行的电视" aria-busy={reading}>
      {televisions.map(tv => <li key={tv.deviceId}>
        <button type="button" className="television-choice glass-card" disabled={!!joining || busy} aria-busy={joining === tv.deviceId}
          onClick={() => operations.current?.join(tv, nickname)}>
          <PartyIcon name="tv" />
          <span className="television-name">
            <strong>{tv.deviceName}</strong>
            {(counts.get(tv.deviceName) ?? 0) > 1 && <small>{tv.deviceId.slice(-6)}</small>}
            {joining === tv.deviceId ? <small role="status">正在加入…</small> : !tv.acceptingRequests && <small>点歌已暂停</small>}
          </span>
          <PartyIcon name="chevron" />
        </button>
      </li>)}
    </ul> : reading ? <p className="join-empty" role="status">正在查找电视…</p> : access === 'ready' && !readError
      ? <p className="join-empty" role="status">暂无正在运行的电视</p> : null}
  </>
}
