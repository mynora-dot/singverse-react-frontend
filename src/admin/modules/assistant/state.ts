import { useEffect, useSyncExternalStore } from 'react'
import { requestId } from '@/lib/request-id'
import { assistantApi } from './api'
import type { AssistantStatus, Conversation, Detail, Operation, Run, RunEvent, ToolDefinition } from './types'

type AssistantState = {
  status: AssistantStatus | null
  conversations: Conversation[]
  detail: Detail | null
  tools: ToolDefinition[]
  events: RunEvent[]
  selectedRunId: string
  loading: boolean
  selecting: string | null
  busy: boolean
  error: string
  readError: string
  stopping: string[]
  connected: boolean
  draft: string
}

const empty: AssistantState = { status: null, conversations: [], detail: null, tools: [], events: [], selectedRunId: '', loading: false, selecting: null, busy: false, error: '', readError: '', stopping: [], connected: false, draft: '' }
let state = empty
const listeners = new Set<() => void>()

function patch(next: Partial<AssistantState>) {
  state = { ...state, ...next }
  listeners.forEach(listener => listener())
}

function listen(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function conversationsWith(conversation: Conversation) {
  return state.conversations.some(item => item.id === conversation.id)
    ? state.conversations.map(item => item.id === conversation.id ? conversation : item)
    : [conversation, ...state.conversations]
}

export function useAssistantState() {
  return useSyncExternalStore(listen, () => state)
}

export const currentRun = (value = state) => value.detail?.runs.find(run => run.id === value.detail?.conversation.activeRunId) ?? null
export const pendingOperations = (value = state) => value.detail?.operations.filter(operation => operation.state === 'PENDING') ?? []
const activeRunStatus = (status: string) => status === 'RUNNING' || status === 'WAITING'

function pendingStops(detail: Detail) {
  return state.stopping.filter(id => !detail.runs.some(run => run.id === id && !activeRunStatus(run.status)))
}
let draftVersion = 0
export function setAssistantDraft(value: string) {
  draftVersion++
  patch({ draft: value })
}

let generation = 0
let reads = 0
let account = 0
let conversationWrites = 0
let users = 0
let source: EventSource | undefined
let retry: ReturnType<typeof setTimeout> | undefined
let poll: ReturnType<typeof setInterval>
let startup: { preferred?: string } | undefined
let pendingSend: { conversation: string; content: string; id: string } | undefined
let refreshing: { generation: number; promise: Promise<void> } | undefined
const decisions = new Map<string, { id: string; approve: boolean; revision: string }>()
const storageKey = 'singverse-react.assistant.conversation'
const message = (error: unknown) => error instanceof Error ? error.message : '助手暂时不可用，请重试'

function remember(id: string) {
  try { localStorage.setItem(storageKey, id) }
  catch { /* Server history remains available. */ }
}

function remembered() {
  try { return localStorage.getItem(storageKey) ?? localStorage.getItem('singverse.assistant.conversation') ?? '' }
  catch { return '' }
}

function disconnect() {
  source?.close()
  source = undefined
  clearTimeout(retry)
  retry = undefined
  if (state.connected) patch({ connected: false })
}

export function resetAssistant() {
  generation++
  reads++
  account++
  disconnect()
  startup = undefined
  pendingSend = undefined
  decisions.clear()
  patch(empty)
}

export function useAssistant(preferred?: string) {
  useEffect(() => {
    if (users++ === 0) {
      const start = { preferred }
      startup = start
      queueMicrotask(() => {
        if (startup !== start) return
        startup = undefined
        void loadAssistant(start.preferred)
      })
      poll = setInterval(() => {
        if (!document.hidden && !state.busy) void refreshConversation()
      }, 5000)
    }
    if (preferred) {
      if (startup) startup.preferred = preferred
      else if (state.detail?.conversation.id !== preferred) void selectConversation(preferred)
    }
    return () => {
      users--
      if (users) return
      startup = undefined
      reads++
      generation++
      disconnect()
      clearInterval(poll)
      patch({ loading: false, selecting: null })
    }
  }, [preferred])
}

export async function loadAssistant(preferred?: string) {
  const token = ++reads
  const selection = generation
  const writes = conversationWrites
  patch({ loading: true, error: '', readError: '' })
  try {
    const [status, listed, tools] = await Promise.all([assistantApi.status(), assistantApi.conversations(), assistantApi.tools()])
    if (token !== reads) return
    const conversations = writes === conversationWrites ? listed : state.conversations
    patch({ status, conversations, tools })
    const id = preferred || state.detail?.conversation.id || remembered()
    if (selection !== generation || state.selecting) return
    const found = conversations.find(item => item.id === id) ?? conversations.find(item => item.activeRunId) ?? conversations[0]
    if (found) await selectConversation(found.id)
    else patch({ detail: null, selectedRunId: '', events: [] })
  } catch (error) {
    if (token === reads) patch({ error: message(error) })
  } finally {
    if (token === reads) patch({ loading: false })
  }
}

export async function selectConversation(id: string) {
  const token = ++generation
  disconnect()
  patch({ selecting: id, error: '', readError: '' })
  try {
    const detail = await assistantApi.detail(id)
    if (token !== generation) return
    const run = detail.runs.at(-1)?.id ?? ''
    patch({ detail, conversations: conversationsWith(detail.conversation), selectedRunId: run, events: [], selecting: null, stopping: pendingStops(detail) })
    remember(id)
    if (run) subscribeRun(run, token)
  } catch (error) {
    if (token !== generation) return
    patch({ selecting: null, error: message(error) })
    if (state.selectedRunId) subscribeRun(state.selectedRunId, token)
  }
}

export function selectRun(id: string) {
  if (state.selecting) return
  generation++
  disconnect()
  patch({ events: [], selectedRunId: id })
  if (id) subscribeRun(id, generation)
}

export function refreshConversation(fresh = false) {
  const id = state.detail?.conversation.id
  if (!id || state.selecting) return Promise.resolve()
  const token = generation
  if (!fresh && refreshing?.generation === token) return refreshing.promise
  const latestRead = () => refreshing?.generation === token ? refreshing.promise : undefined
  const promise: Promise<void> = assistantApi.detail(id).then(detail => {
    if (token !== generation) return
    if (latestRead() !== promise) return latestRead()
    const followLatest = !state.selectedRunId || state.detail?.runs.at(-1)?.id === state.selectedRunId
    patch({ detail, conversations: conversationsWith(detail.conversation), readError: '', stopping: pendingStops(detail) })
    const latest = detail.runs.at(-1)
    if (followLatest && latest && latest.id !== state.selectedRunId && detail.conversation.activeRunId === latest.id) selectRun(latest.id)
  }, error => {
    if (token !== generation) return
    if (latestRead() !== promise) return latestRead()
    patch({ readError: message(error) })
  }).finally(() => {
    if (refreshing?.promise === promise) {
      refreshing = undefined
      scheduleStreamResume(token)
    }
  })
  refreshing = { generation: token, promise }
  return promise
}

type CommandContext = { valid: () => boolean; conversationId: string | undefined }

function showing(context: CommandContext) {
  return context.valid() && !state.selecting && state.detail?.conversation.id === context.conversationId
}

function acceptRun(run: Run, context: CommandContext, content?: string, decision?: { operation: Operation; approve: boolean; id: string }) {
  if (!context.valid()) return
  const conversation = state.conversations.find(item => item.id === run.conversationId)
  const updateConversation = (value: Conversation) => ({ ...value,
    activeRunId: activeRunStatus(run.status) ? run.id : value.activeRunId === run.id ? null : value.activeRunId,
  })
  if (!showing(context) || state.detail?.conversation.id !== run.conversationId) {
    if (conversation) patch({ conversations: conversationsWith(updateConversation(conversation)) })
    return
  }
  const previous = state.detail
  const existing = previous.runs.find(item => item.id === run.id)
  const latest = existing && existing.lastSequence > run.lastSequence ? existing : run
  const selectedConversation = updateConversation(previous.conversation)
  if (latest !== run && !activeRunStatus(latest.status) && selectedConversation.activeRunId === run.id) selectedConversation.activeRunId = null
  const messages = content && !previous.messages.some(item => item.runId === run.id && item.role === 'user')
    ? [...previous.messages, { id: run.requestId, conversationId: run.conversationId, runId: run.id, role: 'user', content, createdAt: run.createdAt }]
    : previous.messages
  const operations = decision ? previous.operations.map(item => item.id === decision.operation.id && item.state === 'PENDING'
    ? { ...item, state: decision.approve ? 'APPROVED' : 'REJECTED', decisionId: decision.id } : item) : previous.operations
  patch({
    detail: { conversation: selectedConversation, messages, operations, runs: existing ? previous.runs.map(item => item.id === run.id ? latest : item) : [...previous.runs, run] },
    conversations: conversationsWith(selectedConversation),
  })
}

async function command(action: (context: CommandContext) => Promise<void>, refreshOnError = false) {
  if (state.busy || state.selecting) return
  patch({ busy: true, error: '' })
  const token = account
  const valid = () => token === account
  const context = { valid, conversationId: state.detail?.conversation.id }
  try { await action(context) }
  catch (error) {
    if (!valid()) return
    const failure = message(error)
    if (showing(context)) {
      patch({ error: failure })
      if (refreshOnError) await refreshConversation(true)
    }
    return failure
  } finally { if (valid()) patch({ busy: false }) }
}

function recordNewConversation(conversation: Conversation, context: CommandContext) {
  conversationWrites++
  const conversations = conversationsWith(conversation)
  if (!showing(context)) { patch({ conversations }); return false }
  context.conversationId = conversation.id
  generation++
  disconnect()
  patch({
    conversations, detail: { conversation, messages: [], runs: [], operations: [] },
    selectedRunId: '', events: [], selecting: null,
  })
  remember(conversation.id)
  return true
}

export function newConversation() {
  const draft = draftVersion
  return command(async context => {
    const conversation = await assistantApi.create()
    if (context.valid() && recordNewConversation(conversation, context) && draftVersion === draft) setAssistantDraft('')
  })
}

export function deleteConversation(id: string) {
  return command(async context => {
    await assistantApi.remove(id)
    if (!context.valid()) return
    conversationWrites++
    const remaining = state.conversations.filter(item => item.id !== id)
    const displayed = state.detail?.conversation.id === id
    const selectingDeleted = state.selecting === id
    const chooseFallback = displayed && (!state.selecting || selectingDeleted)
    if (selectingDeleted || chooseFallback) {
      generation++
      disconnect()
    }
    patch({ conversations: remaining, ...(displayed ? { detail: null, selectedRunId: '', events: [] } : {}), ...(selectingDeleted ? { selecting: null } : {}) })
    if (displayed) {
      remember('')
      if (chooseFallback && remaining[0]) await selectConversation(remaining[0].id)
    } else if (selectingDeleted && state.selectedRunId) subscribeRun(state.selectedRunId, generation)
  })
}

export function sendMessage() {
  const content = state.draft.trim()
  const draft = draftVersion
  if (!content || currentRun()) return Promise.resolve()
  return command(async context => {
    let id = context.conversationId
    if (!id) {
      const conversation = await assistantApi.create(content.slice(0, 35))
      if (!context.valid()) return
      id = conversation.id
      recordNewConversation(conversation, context)
    }
    if (pendingSend?.conversation !== id || pendingSend.content !== content) pendingSend = { conversation: id, content, id: requestId() }
    const run = await assistantApi.submit(id, pendingSend.id, content)
    if (!context.valid()) return
    pendingSend = undefined
    if (draftVersion === draft && state.draft.trim() === content) setAssistantDraft('')
    acceptRun(run, context, content)
    if (!showing(context) || context.conversationId !== id) return
    if (state.selectedRunId !== run.id) selectRun(run.id)
    await refreshConversation(true)
  }, true)
}

export function decideOperation(operation: Operation, approve: boolean) {
  const run = currentRun()
  if (run?.status !== 'WAITING' || state.stopping.includes(run.id) || run.id !== operation.runId || !state.detail?.operations.some(item =>
    item.id === operation.id && item.runId === run.id && item.state === 'PENDING' && item.revision === operation.revision)) return Promise.resolve()
  return command(async context => {
    let decision = decisions.get(operation.id)
    if (!decision || decision.approve !== approve || decision.revision !== operation.revision) {
      decision = { id: requestId(), approve, revision: operation.revision }
      decisions.set(operation.id, decision)
    }
    const receipt = await assistantApi.decide(operation.runId, operation.id, decision.id, operation.revision, approve)
    acceptRun(receipt, context, undefined, { operation, approve, id: decision.id })
    if (!showing(context)) return
    if (state.selectedRunId === operation.runId) subscribeRun(operation.runId, generation)
    await refreshConversation(true)
  }, true)
}

export function stopRun() {
  const run = currentRun()
  if (!run || state.stopping.includes(run.id)) return Promise.resolve()
  return command(async context => {
    await assistantApi.stop(run.id)
    if (!context.valid()) return
    patch({ stopping: [...state.stopping, run.id] })
    if (showing(context)) await refreshConversation(true)
  })
}

function scheduleStreamResume(token: number) {
  if (token !== generation || !users || source || retry !== undefined || state.selecting || typeof EventSource === 'undefined') return
  const id = state.selectedRunId
  const run = state.detail?.runs.find(item => item.id === id)
  const receivedThrough = state.events.at(-1)?.sequence ?? 0
  // Go closes an SSE stream at WAITING. A later status read can see an approval from another client.
  if (run && (run.status === 'RUNNING' || run.lastSequence > receivedThrough)) {
    retry = setTimeout(() => {
      retry = undefined
      subscribeRun(id, token)
    }, 2000)
  }
}

function subscribeRun(id: string, token: number) {
  if (token !== generation || state.selecting) return
  disconnect()
  if (!users || typeof EventSource === 'undefined') return
  const after = state.events.at(-1)?.sequence ?? 0
  const stream = new EventSource(assistantApi.eventsUrl(id, after), { withCredentials: true })
  source = stream
  stream.onopen = () => { if (token === generation && source === stream) patch({ connected: true }) }
  stream.onmessage = event => {
    if (token !== generation || source !== stream) return
    try {
      const value = JSON.parse(event.data) as RunEvent
      if (value.runId !== id || value.sequence <= (state.events.at(-1)?.sequence ?? 0)) return
      patch({ events: [...state.events, value] })
      if (['approval_required', 'operation_result', 'approval_decided', 'run_status'].includes(value.kind)) void refreshConversation(true)
    } catch { patch({ error: '事件格式无效，请重新加载会话' }) }
  }
  stream.onerror = () => {
    if (token !== generation || source !== stream) return
    disconnect()
    void refreshConversation()
  }
}
