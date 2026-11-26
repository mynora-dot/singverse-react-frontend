import { ArrowRight, MessageSquare, Pause, RefreshCw, Send } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { OperationCard } from './operation-card'
import { safeBusinessPage } from './result-content'
import { currentRun, loadAssistant, pendingOperations, sendMessage, setAssistantDraft, stopRun, useAssistantState } from './state'

const suggestions = [
  '看看现在有哪些后台任务',
  '查询曲库里的陈奕迅歌曲',
  '检查模型和计算节点的可用状态',
]

export function ConversationPane({ compact = false, onResults, className }: { compact?: boolean; onResults?: () => void; className?: string }) {
  const state = useAssistantState()
  const prompt = useId()
  const messages = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const follow = useRef(true)
  const composing = useRef(false)
  const active = currentRun(state)
  const stopping = !!active && state.stopping.includes(active.id)
  const pending = pendingOperations(state)
  const error = state.error || state.readError
  const activity = state.events.filter(event => ['tool_started', 'tool_result', 'approval_required', 'operation_result'].includes(event.kind)).at(-1)
  const activityText = activity?.kind === 'tool_started' ? `正在${String(activity.data.title ?? '调用工具')}` : active?.status === 'RUNNING' ? '正在处理你的请求…' : ''
  const liveText = state.events.filter(event => event.kind === 'text_delta').map(event => String(event.data.text ?? '')).join('')
  const rows = (state.detail?.runs ?? []).map(run => {
    const entries = state.detail?.messages.filter(item => item.runId === run.id) ?? []
    const saved = entries.filter(item => item.role === 'assistant').map(item => item.content).join('\n\n')
    const live = state.selectedRunId === run.id ? liveText : ''
    return {
      run, user: entries.find(item => item.role === 'user')?.content ?? '',
      assistant: ['RUNNING', 'WAITING'].includes(run.status) ? live || saved : saved || live,
    }
  })
  const lastConversation = state.detail?.conversation.id
  const rowText = rows.map(row => row.assistant).join('')
  const entryCount = state.detail?.messages.length

  useEffect(() => { follow.current = true }, [lastConversation])
  useEffect(() => {
    if (messages.current && follow.current) messages.current.scrollTop = messages.current.scrollHeight
  }, [lastConversation, rowText, entryCount, active?.status, pending.length])

  const canSend = !!state.status?.ready && !!state.draft.trim() && !state.loading && !state.selecting && !state.busy && !active
  const canRetry = (id: string) => !active && !state.selecting && !state.busy && !state.detail?.operations.some(operation => operation.runId === id && ['APPROVED', 'EXECUTING', 'SUCCEEDED', 'UNCERTAIN'].includes(operation.state))

  return (
    <section className={cn('flex min-w-0 flex-col bg-card', compact && 'text-sm', className)} aria-label="助手对话">
      {!compact && <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <strong className="flex items-center gap-2"><MessageSquare className="size-4" aria-hidden="true" />与助手对话</strong>
        <small className="text-muted-foreground wrap-anywhere">{state.status?.model || '尚未配置模型'}</small>
      </header>}
      <div ref={messages} role="log" aria-label="对话记录" className={cn('grid min-h-0 flex-1 content-start gap-3 overflow-y-auto overscroll-contain p-3 sm:p-4', compact && 'max-h-72')}
        onScroll={() => { const element = messages.current; if (element) follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 100 }}>
        {state.selecting && <p role="status" className="text-sm text-muted-foreground">正在打开会话…</p>}
        {!rows.length && <div className="grid gap-3">
          <h2 className="font-semibold">新对话</h2>
          <div className="grid gap-1">{suggestions.map(value => <Button key={value} type="button" variant="outline" size="sm" className="h-auto min-h-10 justify-start whitespace-normal"
            onClick={() => { setAssistantDraft(value); input.current?.focus() }}>{value}</Button>)}</div>
        </div>}
        {rows.map(row => <div key={row.run.id} className="grid gap-2">
          <article className="ml-8 rounded-lg bg-secondary p-3 text-sm"><small className="text-muted-foreground">你</small><p className="whitespace-pre-wrap wrap-anywhere">{row.user}</p></article>
          {row.assistant && <article className="mr-5 rounded-lg border border-border p-3 text-sm"><small className="text-muted-foreground">SingVerse 助手</small><p className="whitespace-pre-wrap wrap-anywhere">{row.assistant}</p></article>}
          {row.run.error && <div role="status" className="rounded-md bg-muted p-2 text-sm">
            <p className="wrap-anywhere">{row.run.error}</p>
            {row.run.status === 'FAILED' && (canRetry(row.run.id)
              ? <Button type="button" variant="ghost" size="sm" onClick={() => { setAssistantDraft(row.user); void sendMessage() }}>重新尝试</Button>
              : <p>请先核对执行记录，再继续对话。</p>)}
          </div>}
        </div>)}
        {activityText && <p role="status" className="text-sm text-muted-foreground">{activityText}</p>}
        {!!pending.length && <div className="grid gap-2">
          <strong className="text-sm">{pending.length} 项操作等待确认</strong>
          {compact ? pending.map(operation => <OperationCard key={operation.id} operation={operation} />) : <Button type="button" variant="outline" onClick={onResults}>查看待确认操作</Button>}
        </div>}
      </div>
      {state.status && !state.status.ready && <div className="grid gap-1 border-t border-border px-3 py-2 text-sm">
        <strong>先配置助手模型</strong><p className="wrap-anywhere">{state.status.message}</p>
        <Link to={safeBusinessPage(state.status.settingsPage) || '/system/ai/features/assistant'} className="flex min-h-10 items-center gap-1 text-primary">前往助手设置<ArrowRight className="size-4" aria-hidden="true" /></Link>
      </div>}
      {error && <div className="flex flex-wrap items-center justify-between gap-1 border-t border-border px-3 py-2 text-sm text-destructive" role="alert">
        <p className="wrap-anywhere">{error}</p><Button type="button" variant="ghost" size="sm" disabled={state.loading || !!state.selecting || state.busy} onClick={() => void loadAssistant()}><RefreshCw aria-hidden="true" />重新加载</Button>
      </div>}
      <form className="grid gap-2 border-t border-border p-3" onSubmit={event => { event.preventDefault(); if (canSend) void sendMessage() }}>
        <label htmlFor={prompt} className="sr-only">给助手发送消息</label>
        <textarea id={prompt} ref={input} className="w-full resize-y rounded-md border border-border bg-background p-2 text-base leading-relaxed"
          rows={compact ? 2 : 3} maxLength={8000} value={state.draft} placeholder="输入消息" disabled={!state.status?.ready || state.loading || !!state.selecting}
          onChange={event => setAssistantDraft(event.target.value)} onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || composing.current) return
            event.preventDefault()
            if (canSend) void sendMessage()
          }} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {active && <span className="mr-auto text-sm text-muted-foreground" role="status">{stopping ? '停止请求已接受，正在读取最终状态' : active.status === 'WAITING' ? '等待确认' : '正在回复'}</span>}
          {active ? <Button type="button" variant="outline" disabled={state.busy || !!state.selecting || stopping} title="停止对话，业务任务继续运行" onClick={() => void stopRun()}><Pause aria-hidden="true" />停止对话</Button> :
            <Button type="submit" disabled={!canSend}><Send aria-hidden="true" />发送</Button>}
        </div>
      </form>
    </section>
  )
}
