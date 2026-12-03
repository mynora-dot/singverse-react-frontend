import { ArrowRight, Pause, RefreshCw, Send, Sparkles } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { AssistantMarkdown } from './assistant-markdown'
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

  const ready = !!state.status?.ready
  const needsSetup = state.status && !ready ? state.status : undefined
  const centeredSetup = needsSetup && !rows.length && !pending.length && !state.selecting && !activityText
  const canSend = ready && !!state.draft.trim() && !state.loading && !state.selecting && !state.busy && !active
  const canRetry = (id: string) => ready && !active && !state.selecting && !state.busy && !state.detail?.operations.some(operation => operation.runId === id && ['APPROVED', 'EXECUTING', 'SUCCEEDED', 'UNCERTAIN'].includes(operation.state))

  return (
    <section className={cn('flex min-w-0 flex-col bg-transparent', compact && 'text-sm', className)} aria-label="助手对话">
      <div ref={messages} role="log" aria-label="对话记录" className={cn('grid min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain',
        compact ? 'max-h-72 p-3' : 'max-h-[min(55dvh,32rem)] p-4 sm:px-6 sm:py-5 md:max-h-none',
        centeredSetup || (ready && !rows.length && !state.selecting && !pending.length && !activityText)
          ? 'min-h-64 content-center justify-items-center' : 'content-start')}
        onScroll={() => { const element = messages.current; if (element) follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 100 }}>
        {needsSetup && <div className="grid w-full max-w-[25rem] justify-items-center gap-2 rounded-2xl border border-(--border-subtle) bg-card/90 px-5 py-6 text-center shadow-(--shadow-sm)">
          <span className="grid size-10 place-items-center rounded-xl bg-secondary text-primary"><Sparkles className="size-5" aria-hidden="true" /></span>
          <h2 className="text-base font-semibold">先配置助手模型</h2>
          <p className="text-sm text-muted-foreground wrap-anywhere">{needsSetup.message}</p>
          <Button asChild size="sm" className="mt-1">
            <Link to={safeBusinessPage(needsSetup.settingsPage) || '/system/ai/features/assistant'}>前往助手设置<ArrowRight aria-hidden="true" /></Link>
          </Button>
        </div>}
        {state.selecting && <div role="status" aria-label="正在打开会话" className="grid w-full max-w-xl gap-3">
          <div className="sv-skeleton sv-skeleton-line ml-auto h-9 w-48 rounded-2xl" />
          <div className="sv-skeleton sv-skeleton-line h-16 w-4/5 rounded-2xl" />
        </div>}
        {ready && !rows.length && !state.selecting && <div className={cn('grid w-full justify-items-center gap-4 text-center', !compact && 'max-w-lg')}>
          <span className="grid size-11 place-items-center rounded-2xl bg-secondary text-primary shadow-(--shadow-xs)">
            <Sparkles className="size-5" aria-hidden="true" />
          </span>
          <h2 className="text-base font-semibold tracking-tight">有什么可以帮你？</h2>
          <div className="flex flex-wrap justify-center gap-2">{suggestions.map(value => <Button key={value} type="button" variant="outline" size="sm"
            className="h-auto min-h-9 max-w-full rounded-full border-(--border-subtle) bg-card/85 px-3.5 py-1.5 text-left text-xs font-normal whitespace-normal shadow-(--shadow-xs) hover:border-primary/35 hover:bg-card"
            onClick={() => { setAssistantDraft(value); input.current?.focus() }}>{value}</Button>)}</div>
        </div>}
        {rows.map(row => <div key={row.run.id} className="grid gap-3.5">
          {row.user && (
            <article className="ml-auto max-w-[82%] rounded-2xl rounded-br-md bg-primary/11 px-4 py-2.5 text-sm leading-relaxed text-foreground">
              <span className="sr-only">你：</span>
              <p className="whitespace-pre-wrap wrap-anywhere">{row.user}</p>
            </article>
          )}
          {row.assistant && (
            <article className="flex max-w-[92%] items-start gap-3 text-sm leading-relaxed">
              <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-xl bg-secondary text-primary" aria-hidden="true">
                <Sparkles className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <span className="sr-only">SingVerse 助手：</span>
                <AssistantMarkdown content={row.assistant} streaming={row.run.status === 'RUNNING'} />
              </div>
            </article>
          )}
          {row.run.error && <div role="status" className="ml-10 rounded-xl border border-destructive/20 bg-destructive/8 px-3.5 py-2.5 text-xs text-destructive">
            <p className="wrap-anywhere">{row.run.error}</p>
            {row.run.status === 'FAILED' && (canRetry(row.run.id)
              ? <Button type="button" variant="ghost" size="sm" className="mt-1 h-7 px-2 text-xs" onClick={() => { setAssistantDraft(row.user); void sendMessage() }}>重新尝试</Button>
              : <p className="mt-1 text-muted-foreground">请先核对执行记录，再继续对话。</p>)}
          </div>}
        </div>)}
        {activityText && <div role="status" className="flex items-center gap-2 pl-10 text-xs text-muted-foreground">
          <span className="sv-status-breathe size-1.5 rounded-full bg-primary" aria-hidden="true" />
          <span>{activityText}</span>
        </div>}
        {!!pending.length && <div className="grid gap-2 pl-10">
          <strong className="text-xs font-semibold text-warning">{pending.length} 项操作等待确认</strong>
          {compact ? pending.map(operation => <OperationCard key={operation.id} operation={operation} />) : <Button type="button" size="sm" variant="outline" className="justify-self-start" onClick={onResults}>查看待确认操作</Button>}
        </div>}
      </div>
      {error && <div className="flex flex-wrap items-center justify-between gap-1 border-t border-(--border-subtle) px-4 py-2 text-xs text-destructive" role="alert">
        <p className="wrap-anywhere">{error}</p><Button type="button" variant="ghost" size="sm" disabled={state.loading || !!state.selecting || state.busy} onClick={() => void loadAssistant()}><RefreshCw aria-hidden="true" />重新加载</Button>
      </div>}
      {(ready || active) && <form className={cn('p-3', !compact && 'sm:px-5 sm:pb-4')} onSubmit={event => { event.preventDefault(); if (canSend) void sendMessage() }}>
        <div className="grid min-w-0 gap-1.5 rounded-2xl border border-(--border-subtle) bg-card/95 px-3.5 py-2.5 shadow-(--shadow-sm) transition-shadow focus-within:border-primary/45 focus-within:shadow-(--control-glow)">
          <label htmlFor={prompt} className="sr-only">给助手发送消息</label>
          <textarea id={prompt} ref={input}
            className="max-h-40 min-h-0 w-full resize-none border-0 bg-transparent p-0.5 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground/75 focus:outline-none focus-visible:outline-none"
            rows={compact ? 2 : 2} maxLength={8000} value={state.draft} placeholder="问点什么，或让我帮你整理曲库…" disabled={!ready || state.loading || !!state.selecting}
            onChange={event => setAssistantDraft(event.target.value)} onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || composing.current) return
              event.preventDefault()
              if (canSend) void sendMessage()
            }} />
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[11px] text-muted-foreground" role="status">
              {active ? (stopping ? '正在停止…' : active.status === 'WAITING' ? '等待确认' : '正在回复…') : ''}
            </span>
            {active ? (
              <Button type="button" size="sm" variant="outline" className="h-8 rounded-full px-3 text-xs" disabled={state.busy || !!state.selecting || stopping} title="停止对话，业务任务继续运行" onClick={() => void stopRun()}>
                <Pause className="size-3.5" aria-hidden="true" />停止
              </Button>
            ) : (
              <Button type="submit" size="sm" className="h-8 rounded-full px-3.5 text-xs" disabled={!canSend}>
                <Send className="size-3.5" aria-hidden="true" />发送
              </Button>
            )}
          </div>
        </div>
      </form>}
    </section>
  )
}
