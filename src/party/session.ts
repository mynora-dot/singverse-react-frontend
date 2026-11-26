import { useEffect, useState, useSyncExternalStore } from 'react'
import { request, requestId, PartyHttpError, type CommandResult, type Credential, type FavoriteState, type QueueCommand, type Snapshot } from './api'
import { externalState } from './external-state'
import { readPartyNickname, rememberPartyNickname } from './nickname'

class DiscardedPartyResponse extends Error {}

const credentialKey = 'singverse-party'
const playbackLabels: Record<string, string> = {
  IDLE: '已停止', PREPARING: '正在准备', BUFFERING: '正在缓冲', PLAYING: '正在唱', PAUSED: '已暂停',
  ENDED: '等待下一首', ERROR: '播放失败',
}
export const playbackActions = ['PAUSE', 'RESUME', 'NEXT', 'RESTART', 'STOP', 'START', 'SEEK', 'AUDIO_ROLE', 'APPLY_AUDIO_ROLES']
export type Reaction = 'LIKE' | 'CLAP' | 'CHEER'

interface SessionState {
  credential: Credential | null
  snapshot: Snapshot | null
  preview: { sessionId: string; deviceName: string } | null
  invitation: string
  canRetryInvitation: boolean
  nickname: string
  online: boolean
  loading: boolean
  initialized: boolean
  busy: boolean
  error: string
  syncError: string
  notice: string
  pending: QueueCommand | null
  favoriteIds: string[]
  favoriteRevision: number
  favoriteBusy: string[]
  favoritesReady: boolean
  lastCommand: QueueCommand | null
  receivedAt: number
}

const invitationFromUrl = () => new URLSearchParams(location.hash.slice(1)).get('invite') ?? ''

function readCredential() {
  try {
    const raw = sessionStorage.getItem(credentialKey)
    if (!raw) return null
    const value: Credential = JSON.parse(raw)
    if (value?.token && value.sessionId && typeof value.name === 'string') return value
    sessionStorage.removeItem(credentialKey)
  } catch { /* A session is usable while storage is unavailable. */ }
  return null
}

export function createPartySession() {
  const state = externalState<SessionState>({
    credential: null, snapshot: null, preview: null,
    invitation: invitationFromUrl(), canRetryInvitation: false,
    nickname: readPartyNickname(), online: false, loading: false, initialized: false, busy: false,
    error: '', syncError: '', notice: '', pending: null, favoriteIds: [], favoriteRevision: -1, favoriteBusy: [],
    favoritesReady: false, lastCommand: null, receivedAt: 0,
  })
  const { get, update } = state
  let requestOrder = 0
  let lastAuthenticated = 0
  let generation = 0
  let stopped = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let favoriteTimer: ReturnType<typeof setTimeout> | undefined
  let favoriteRequest: { generation: number; result: Promise<void> } | undefined
  let controller = new AbortController()

  function accept(value: Snapshot) {
    const { credential, snapshot } = get()
    if (value.id !== credential?.sessionId) return
    if (snapshot?.id === value.id && (value.stateRevision ?? value.revision) < (snapshot.stateRevision ?? snapshot.revision)) return
    update({ snapshot: value, receivedAt: Date.now() })
  }

  function replaceCredential(value: Credential | null, keepStored = false) {
    generation++
    controller.abort()
    controller = new AbortController()
    update({
      credential: value, snapshot: null, pending: null, favoriteIds: [], favoriteBusy: [], favoriteRevision: -1,
      favoritesReady: false, online: false, syncError: '', lastCommand: null, busy: false,
      ...(value ? { nickname: value.name } : {}),
    })
    if (value && !value.deviceName) rememberPartyNickname(value.name)
    try {
      if (value) sessionStorage.setItem(credentialKey, JSON.stringify(value))
      else if (!keepStored) sessionStorage.removeItem(credentialKey)
    } catch { /* Keep the active session with storage disabled. */ }
  }

  function failure(error: unknown) {
    if (stopped || error instanceof DiscardedPartyResponse) return
    if (error instanceof PartyHttpError && error.status === 401) {
      const selectedTelevision = !!get().credential?.deviceName
      replaceCredential(null)
      update({
        preview: null,
        error: selectedTelevision ? '电视会话已失效，请重新选择电视。' : '参与权限已失效，请重新扫描电视二维码。',
      })
      return
    }
    const message = error instanceof Error ? error.message : '连接失败，请重试'
    update({ error: error instanceof Error && error.name === 'AbortError' ? '请求超时，请检查连接后重试' : message })
  }

  async function call<T>(path: string, method = 'GET', body?: unknown) {
    const turn = generation
    const order = ++requestOrder
    try {
      const result = await request<T>(path, method, body, get().credential?.token, controller.signal)
      if (stopped || turn !== generation) throw new DiscardedPartyResponse('连接已更换')
      lastAuthenticated = Math.max(lastAuthenticated, order)
      return result
    } catch (error) {
      const staleSnapshotFailure = method === 'GET' && path.includes('/snapshot') && !(error instanceof PartyHttpError)
      const expired = error instanceof PartyHttpError && error.status === 401
      if (stopped || turn !== generation || (order < lastAuthenticated && (staleSnapshotFailure || expired))) {
        throw new DiscardedPartyResponse('已忽略旧响应')
      }
      if (expired) {
        failure(error)
        throw new DiscardedPartyResponse('参与权限已失效')
      }
      throw error
    }
  }

  function snapshotWaitMs() {
    const { snapshot, online } = get()
    if (!online || snapshot?.status !== 'ACTIVE') return 0
    const { stateRevision, snapshotWaitMs } = snapshot
    return Number.isSafeInteger(stateRevision) && stateRevision! >= 0 && Number.isInteger(snapshotWaitMs) && snapshotWaitMs! > 0
      ? Math.min(8000, snapshotWaitMs!) : 0
  }

  async function refresh(waitForChanges = false) {
    const { credential, snapshot } = get()
    if (!credential) return
    try {
      const waitMs = waitForChanges ? snapshotWaitMs() : 0
      const query = waitMs ? `?afterStateRevision=${snapshot!.stateRevision}&waitMs=${waitMs}` : ''
      const value = await call<Snapshot>(`sessions/${encodeURIComponent(credential.sessionId)}/snapshot${query}`)
      if (credential.token !== get().credential?.token) return
      if (value.id !== credential.sessionId) {
        update({ online: false, syncError: '返回的电视状态与本场不符，请重新连接。' })
        return
      }
      accept(value)
      update({ online: true, syncError: '', preview: null })
    } catch (error) {
      if (error instanceof DiscardedPartyResponse) return
      update({ online: false, syncError: error instanceof PartyHttpError ? error.message : '与 NAS 同步失败，正在重连…' })
    }
  }

  function acceptFavorites(value: FavoriteState) {
    if (value.revision >= get().favoriteRevision) update({ favoriteIds: value.songIds, favoriteRevision: value.revision, favoritesReady: true })
  }

  function refreshFavorites() {
    if (favoriteRequest?.generation === generation) return favoriteRequest.result
    const result = call<FavoriteState>('favorites/ids').then(acceptFavorites).finally(() => {
      if (favoriteRequest?.result === result) favoriteRequest = undefined
    })
    favoriteRequest = { generation, result }
    return result
  }

  function refreshSession() {
    const snapshot = refresh()
    void refreshFavorites().catch(failure)
    return snapshot
  }

  async function setFavorite(songId: string, selected: boolean) {
    const { favoritesReady, favoriteBusy } = get()
    if (!favoritesReady || favoriteBusy.includes(songId)) return
    const turn = generation
    update({ favoriteBusy: [...favoriteBusy, songId] })
    try {
      acceptFavorites(await call<FavoriteState>('favorites', 'PUT', { songIds: [songId], selected }))
      update({ lastCommand: null, notice: selected ? '已加入家庭收藏' : '已从家庭收藏移除' })
    } catch (error) { failure(error) }
    finally {
      if (turn === generation) update({ favoriteBusy: get().favoriteBusy.filter(id => id !== songId) })
    }
  }

  async function sendPending() {
    const { credential, pending, busy } = get()
    if (!credential || !pending || busy) return
    const turn = generation
    update({ busy: true, error: '', notice: '', lastCommand: null })
    try {
      const value = await call<Snapshot>(`sessions/${encodeURIComponent(credential.sessionId)}/commands`, 'POST', pending)
      accept(value)
      if (value.id !== credential.sessionId) throw new Error('返回的电视状态与本场不符，操作结果尚未确认。')
      update({ pending: null, online: true, syncError: '', lastCommand: pending })
      return { requestId: pending.requestId, snapshot: value }
    } catch (error) {
      if (turn !== generation || error instanceof DiscardedPartyResponse) throw new DiscardedPartyResponse('连接已更换')
      if (error instanceof PartyHttpError && error.status >= 400 && error.status < 500) update({ pending: null })
      failure(error)
      await refresh()
      if (turn !== generation) throw new DiscardedPartyResponse('连接已更换')
      throw error
    } finally {
      if (turn === generation) update({ busy: false })
    }
  }

  async function command(action: string, fields: Partial<QueueCommand> = {}) {
    const { snapshot, credential, busy, pending, online } = get()
    if (!snapshot || !credential) throw new Error('请先加入聚会')
    if (busy || pending) throw new Error('上一项操作结果尚未确认，请先重试原请求')
    if (!online) throw new Error('与 NAS 连接已断开，请先重连')
    if (playbackActions.includes(action) && snapshot.queuePolicy !== 'FAIR') throw new Error('请更新 TV 版本后使用全员遥控')
    if (['SEEK', 'AUDIO_ROLE', 'APPLY_AUDIO_ROLES'].includes(action) && !snapshot.capabilities?.includes(action)) {
      throw new Error('请更新 TV 版本以使用此功能')
    }
    update({ pending: {
      ...fields, action, requestId: fields.requestId ?? requestId(), expectedRevision: fields.expectedRevision ?? snapshot.revision,
      attemptId: 'attemptId' in fields ? fields.attemptId : snapshot.playback?.attemptId,
    } })
    return sendPending()
  }

  async function react(kind: Reaction) {
    const { snapshot, online } = get()
    if (!snapshot || !online || !snapshot.tvOnline) throw new Error('电视离线，连接后再互动')
    if (!snapshot.capabilities?.includes('REACTIONS')) throw new Error('请更新 TV 版本后发送互动')
    await call(`sessions/${encodeURIComponent(snapshot.id)}/reactions`, 'POST', { requestId: requestId(), kind })
  }

  let lifecycle = 0
  let invitationCandidate: Credential | null = null
  async function initialize(invitation = invitationFromUrl()) {
    const run = ++lifecycle
    const saved = get().credential ?? invitationCandidate ?? readCredential()
    invitationCandidate = invitation ? saved : null
    stopped = false
    clearTimeout(timer)
    clearTimeout(favoriteTimer)
    // Suspend the old room until the invitation identifies its room.
    replaceCredential(invitation ? null : saved, !!invitation)
    update({ invitation, preview: null, canRetryInvitation: false, error: '', notice: '', loading: true })
    try {
      if (invitation) {
        const preview = await request<NonNullable<SessionState['preview']>>('invitations/preview', 'POST', { invitation }, undefined, controller.signal)
        if (run !== lifecycle) return
        invitationCandidate = null
        if (saved?.sessionId === preview.sessionId) {
          replaceCredential(saved)
          await refreshSession()
          if (run === lifecycle && get().credential?.token === saved.token && !get().snapshot) update({ preview })
        } else {
          replaceCredential(null)
          update({ preview })
        }
      } else if (get().credential) await refreshSession()
    } catch (error) {
      if (run !== lifecycle) return
      const canRetryInvitation = !!invitation && (!(error instanceof PartyHttpError) || error.status === 429 || error.status >= 500)
      if (invitation && !canRetryInvitation) {
        invitationCandidate = null
        replaceCredential(null)
      }
      update({ canRetryInvitation })
      failure(error)
    } finally {
      if (run === lifecycle) {
        update({ loading: false, initialized: true })
        schedulePoll(run)
        scheduleFavoritePoll(run)
      }
    }
  }

  async function openSession(value: Credential) {
    replaceCredential(value)
    update({ preview: null })
    await refreshSession()
  }

  async function join(name: string) {
    const { invitation, loading } = get()
    if (loading || !invitation || !name.trim()) return
    const run = lifecycle
    const turn = generation
    update({ loading: true, error: '' })
    try {
      const value = await request<Credential>('join', 'POST', { invitation, name: name.trim() }, undefined, controller.signal)
      if (stopped || turn !== generation) return
      update({ invitation: '' })
      history.replaceState(null, '', location.pathname)
      await openSession(value)
    } catch (error) { if (run === lifecycle) failure(error) }
    finally { if (run === lifecycle) update({ loading: false }) }
  }

  async function connectTelevision(value: Credential) {
    if (get().loading || stopped) return
    const run = lifecycle
    update({ loading: true, error: '' })
    try { await openSession(value) }
    catch (error) { if (run === lifecycle) failure(error) }
    finally { if (run === lifecycle) update({ loading: false }) }
  }

  function schedulePoll(run: number) {
    if (run !== lifecycle || stopped) return
    clearTimeout(timer)
    timer = setTimeout(async () => {
      try { if (get().credential) await refresh(true) }
      finally { schedulePoll(run) }
    }, snapshotWaitMs() ? 50 : 1000)
  }

  function scheduleFavoritePoll(run: number) {
    if (run !== lifecycle || stopped) return
    clearTimeout(favoriteTimer)
    favoriteTimer = setTimeout(async () => {
      try { if (get().credential) await refreshFavorites() }
      catch (error) { if (run === lifecycle) failure(error) }
      finally { scheduleFavoritePoll(run) }
    }, 5000)
  }

  function leave() {
    invitationCandidate = null
    replaceCredential(null)
    update({ preview: null, notice: '', error: '' })
  }

  function close() {
    stopped = true
    lifecycle++
    generation++
    controller.abort()
    clearTimeout(timer)
    clearTimeout(favoriteTimer)
  }

  return {
    ...state, call, refresh, setFavorite, sendPending, command, react, initialize, join, connectTelevision, leave, close, failure,
    setNickname: (nickname: string) => update({ nickname }),
    dismissFeedback: () => update({ error: '', syncError: '', notice: '', lastCommand: null }),
    dismissPending: () => update({ pending: null, error: '', syncError: '', notice: '', lastCommand: null }),
  }
}

export function usePartySession() {
  const [actions] = useState(createPartySession)
  const state = useSyncExternalStore(actions.subscribe, actions.get)
  useEffect(() => {
    let active = true
    function followInvitation() {
      const invitation = invitationFromUrl()
      if (invitation !== actions.get().invitation) void actions.initialize(invitation)
    }
    window.addEventListener('hashchange', followInvitation)
    queueMicrotask(() => { if (active) void actions.initialize() })
    return () => {
      active = false
      window.removeEventListener('hashchange', followInvitation)
      actions.close()
    }
  }, [actions])

  const { snapshot, lastCommand } = state
  const waiting = snapshot?.queue.filter(item => item.status === 'WAITING') ?? []
  const current = snapshot?.queue.find(item => item.id === snapshot.playback?.itemId)
  const playbackStatus = snapshot?.tvOnline ? playbackLabels[snapshot.playback?.state ?? ''] ?? '等待开唱' : '电视离线'
  const execution: CommandResult | undefined = lastCommand
    ? snapshot?.commandResults?.find(result => result.requestId === lastCommand.requestId)
    : undefined
  return { ...actions, state, waiting, current, playbackStatus, execution }
}

export type PartySession = ReturnType<typeof usePartySession>
