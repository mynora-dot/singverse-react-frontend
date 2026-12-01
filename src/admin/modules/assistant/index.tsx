import { ArrowRight, ClipboardCheck, Clock3, List, MessageSquare, Plus, Search, Settings, Sparkles, Trash2, X } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { AdminPage } from '@/components/admin'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useConfirmation } from '@/components/use-confirmation'
import { cn } from '@/lib/utils'
import { useVisiblePolling } from '../../use-visible-polling'
import { backgroundTasks, type BackgroundTask } from '../background-tasks/api'
import { activeTask, progressText, stageName, statusNames } from '../background-tasks/presentation'
import { ConversationPane } from './conversation-pane'
import { OperationCard } from './operation-card'
import { ResultContent, safeBusinessPage } from './result-content'
import { currentRun, deleteConversation, newConversation, pendingOperations, selectConversation, selectRun, useAssistant, useAssistantState } from './state'
import type { ToolDefinition } from './types'
import { fieldClass, TextInput } from '@/components/workbench/fields'

const runStatus: Record<string, string> = { RUNNING: '正在执行', WAITING: '等待确认', COMPLETED: '已完成', FAILED: '执行失败', STOPPED: '已停止', INTERRUPTED: '服务重启后已中断' }
const shortcuts = [
  ['歌曲', '/library/songs'], ['下载歌曲', '/library/downloads'], ['原唱与伴奏', '/library/audio-processing'],
  ['模型服务', '/system/ai/models'], ['后台任务', '/system/tasks'],
]
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

function taskIdsFrom(results: unknown[]) {
  const ids = new Set<string>()
  function add(item: unknown) {
    if (item && typeof item === 'object' && 'businessId' in item && 'progress' in item && 'id' in item && typeof item.id === 'string') ids.add(item.id)
  }
  for (const result of results) {
    if (!result || typeof result !== 'object') continue
    if ('tasks' in result && Array.isArray(result.tasks)) for (const task of result.tasks) if (typeof task?.id === 'string') ids.add(task.id)
    add(result)
    if ('items' in result && Array.isArray(result.items)) result.items.forEach(add)
  }
  return [...ids]
}

function AssistantTasks({ ids }: { ids: string[] }) {
  const [tasks, setTasks] = useState<BackgroundTask[]>([])
  const [failed, setFailed] = useState<string[]>([])
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(false)
  const scope = JSON.stringify(ids)
  const finished = useRef(false)
  useEffect(() => { finished.current = false; setTasks([]); setFailed([]) }, [scope])
  useVisiblePolling(async signal => {
    if (finished.current) return
    setLoading(true)
    const results = await Promise.allSettled(ids.map(id => backgroundTasks.detail(id, signal)))
    if (signal.aborted) return
    const loaded = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
    const errors = results.flatMap((result, index) => result.status === 'rejected' ? [ids[index]!] : [])
    setTasks(loaded)
    setFailed(errors)
    setLoading(false)
    finished.current = !errors.length && !loaded.some(task => activeTask(task.status))
  }, 5000, ids.length ? `${scope}:${attempt}` : undefined)

  if (!ids.length) return null
  return (
    <section className="grid min-w-0 gap-2 py-2.5" aria-label="业务任务进度">
      <header className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">业务任务进度</h3><span className="text-xs text-muted-foreground">停止对话后仍继续</span></header>
      {tasks.map(task => <article key={task.id} className="grid gap-1 border-t border-border pt-2 text-sm">
        <div className="flex items-center justify-between gap-2"><strong className="wrap-anywhere">{task.name}</strong><Badge variant="outline">{statusNames[task.status] ?? task.status}</Badge></div>
        <p>{stageName(task.stage)} · {progressText(task)}</p>
        {task.progress.percent != null && <Progress className="w-full" max={100} value={Math.max(0, Math.min(100, task.progress.percent))} aria-label={`${task.name}进度`} />}
        {(task.error || task.waitingReason) && <p role="status" className="wrap-anywhere">{task.error || task.waitingReason}</p>}
        <Link className="flex min-h-10 items-center text-primary" to={safeBusinessPage(task.relatedPath) || '/system/tasks'}>查看任务与逐项结果</Link>
        <details><summary className="min-h-9">查看任务标识</summary><code className="wrap-anywhere">{task.id}</code></details>
      </article>)}
      {!!failed.length && <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
        <span className="text-destructive">有 {failed.length} 项任务状态暂时无法读取。</span>
        <Button variant="ghost" size="sm" type="button" disabled={loading} onClick={() => setAttempt(value => value + 1)}>重新读取</Button>
        <Link to="/system/tasks" className="text-primary">打开任务中心</Link>
      </div>}
    </section>
  )
}

function ToolDirectory({ tools, query, setQuery }: { tools: ToolDefinition[]; query: string; setQuery: (value: string) => void }) {
  const searchInput = useRef<HTMLInputElement>(null)
  const groups = new Map<string, ToolDefinition[]>()
  for (const tool of tools) {
    if (!`${tool.title} ${tool.description} ${tool.group}`.includes(query.trim())) continue
    groups.set(tool.group, [...(groups.get(tool.group) ?? []), tool])
  }

  return (
    <div className="grid gap-3">
      <div className="relative">
        <TextInput ref={searchInput} type="search" className={cn(fieldClass, 'pr-11 [&::-webkit-search-cancel-button]:hidden')}
          aria-label="搜索工具目录" placeholder="搜索工具或业务功能" value={query} onChange={event => setQuery(event.target.value)} />
        {query && <Button type="button" variant="ghost" size="icon" className="absolute top-0 right-0 size-11" aria-label="清除搜索"
          onClick={() => { setQuery(''); searchInput.current?.focus() }}><X aria-hidden="true" /></Button>}
      </div>
      <div className="max-h-[55dvh] overflow-y-auto">
        {[...groups].map(([name, entries]) => <section key={name} className="grid gap-2 py-2">
          <h3 className="flex items-center gap-2 font-semibold">{name}<Badge variant="outline">{entries.length}</Badge></h3>
          <div className="divide-y divide-border">
            {entries.map(tool => <article key={tool.name} className="grid gap-1 py-3">
              <div className="flex flex-wrap gap-2"><strong>{tool.title}</strong>{tool.write && <Badge variant="secondary">需要确认</Badge>}</div>
              <p className="text-sm text-muted-foreground wrap-anywhere">{tool.description}</p>
              {safeBusinessPage(tool.page) && <Button asChild variant="ghost" size="sm" className="justify-self-start"><Link to={tool.page}>打开页面</Link></Button>}
            </article>)}
          </div>
        </section>)}
        {!groups.size && <p className="text-sm text-muted-foreground">没有符合条件的工具。</p>}
      </div>
    </div>
  )
}

export function AssistantWorkbench() {
  const state = useAssistantState()
  const navigate = useNavigate()
  const location = useLocation()
  const conversationParams = new URLSearchParams(location.search).getAll('conversation')
  const requested = conversationParams.length === 1 ? conversationParams[0] : undefined
  const initial = useRef(requested)
  const requestedRef = useRef(requested)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [clearing, setClearing] = useState(false)
  const [toolQuery, setToolQuery] = useState('')
  const [tab, setTab] = useState<'chat' | 'results'>('chat')
  const { confirm, dialog } = useConfirmation()
  const conversationId = state.detail?.conversation.id
  const priorConversation = useRef(conversationId)
  const run = currentRun(state)
  const pending = pendingOperations(state)
  const operations = state.detail?.operations.filter(operation => operation.runId === state.selectedRunId) ?? []
  const results = state.events.filter(event => event.kind === 'tool_result')
  const resultCount = operations.length + results.length
  const selected = state.detail?.runs.find(item => item.id === state.selectedRunId)
  const taskIds = taskIdsFrom([...operations.map(item => item.result), ...results.map(event => event.data.result)])
  const statusLabel = state.status ? (state.status.ready ? '已就绪' : '等待配置') : state.error ? '状态暂不可用' : '正在读取状态'

  useAssistant(initial.current)
  useEffect(() => {
    if (requested !== requestedRef.current && requested && requested !== conversationId) void selectConversation(requested)
    requestedRef.current = requested
  }, [requested, conversationId])
  const reflectConversation = useEffectEvent((id: string) => {
    if (requested === id) return
    const search = new URLSearchParams(location.search)
    search.set('conversation', id)
    void navigate({ pathname: '/system/assistant', search: search.toString(), hash: location.hash }, { replace: true })
  })
  useEffect(() => {
    const changed = priorConversation.current !== conversationId
    priorConversation.current = conversationId
    if (conversationId && (changed || !requested)) reflectConversation(conversationId)
  }, [conversationId])
  useEffect(() => { if (pending.length) setTab('results') }, [pending.length])

  async function remove(id: string) {
    if (!await confirm({
      title: '删除会话', text: '将删除这个会话的消息、运行记录和确认记录。已创建的歌单和业务任务会保留。',
      accept: '删除会话', cancel: '保留', tone: 'destructive',
    })) return
    setHistoryError('')
    setHistoryError(await deleteConversation(id) ?? '')
  }

  async function clearHistory() {
    const items = [...state.conversations]
    if (!items.length || items.some(item => item.activeRunId) || clearing || state.busy) return
    if (!await confirm({ title: '清空会话历史', text: '删除当前会话历史中的消息、运行及确认记录。', accept: '清空历史', cancel: '保留', tone: 'destructive' })) return
    setClearing(true)
    setHistoryError('')
    try {
      for (const [index, item] of items.entries()) {
        const error = await deleteConversation(item.id)
        if (error) { setHistoryError('已删除 ' + index + ' 个会话。' + error); return }
      }
    } finally {
      setClearing(false)
    }
  }

  function showPendingResults() {
    if (run && run.id !== state.selectedRunId && pending.some(operation => operation.runId === run.id)) selectRun(run.id)
    setTab('results')
  }

  const initialLoading = !state.status && !state.error && !state.detail
  const needsSetup = !!state.status && !state.status.ready && !state.detail?.messages.length && !state.conversations.length

  if (initialLoading) {
    return (
      <AdminPage className="items-center justify-center py-12">
        <div role="status" aria-label="正在读取 AI 助手状态" className="grid w-full max-w-md justify-items-center gap-4 rounded-2xl border border-(--border-subtle) bg-card/86 px-6 py-10 shadow-(--shadow-sm)">
          <div className="sv-skeleton sv-skeleton-cover size-12 rounded-2xl" aria-hidden="true" />
          <div className="sv-skeleton sv-skeleton-line h-4 w-24" aria-hidden="true" />
          <div className="sv-skeleton sv-skeleton-pill h-6 w-20" aria-hidden="true" />
          <div className="flex gap-2 pt-1" aria-hidden="true">
            <div className="sv-skeleton sv-skeleton-pill h-9 w-28" />
            <div className="sv-skeleton sv-skeleton-pill h-9 w-24" />
          </div>
        </div>
        {dialog}
      </AdminPage>
    )
  }

  if (needsSetup) {
    return (
      <AdminPage className="items-center justify-center py-12">
        <section className="sv-glass-panel sv-motion-modal grid w-full max-w-md justify-items-center gap-4 rounded-2xl border border-(--border-subtle) px-6 py-10 text-center shadow-(--shadow-md)" aria-label="AI 助手配置引导">
          <span className="grid size-12 place-items-center rounded-2xl bg-secondary text-primary">
            <Sparkles className="size-6" aria-hidden="true" />
          </span>
          <div className="grid gap-1">
            <h2 className="text-lg font-semibold tracking-tight">AI 助手</h2>
            <Badge variant="secondary" className="mx-auto" role="status">等待配置</Badge>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Button asChild size="sm">
              <Link to="/system/ai/features/assistant"><Settings aria-hidden="true" />配置 AI 助手</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/system/ai/models">模型服务<ArrowRight aria-hidden="true" /></Link>
            </Button>
          </div>
        </section>
        {dialog}
      </AdminPage>
    )
  }

  return (
    <AdminPage className="gap-3 sm:gap-4">
      <div className="grid min-w-0 overflow-hidden rounded-2xl border border-(--border-subtle) bg-card/88 shadow-(--shadow-sm) md:h-[max(28rem,calc(100dvh-var(--sv-player-floor)-6.75rem))] md:grid-cols-[minmax(0,1.65fr)_minmax(15rem,1fr)] md:grid-rows-[auto_minmax(0,1fr)]">
        <header className="sv-inline-tools border-b border-border/50 px-3 py-2.5 md:col-span-full sm:px-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-2 font-semibold"><MessageSquare className="size-4 text-primary" aria-hidden="true" />与助手对话</h2>
            <Badge variant={state.status?.ready ? 'success' : 'secondary'} role="status">{statusLabel}</Badge>
            {state.status?.model && <small className="max-w-48 truncate text-muted-foreground" title={state.status.model}>{state.status.model}</small>}
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
            <Button asChild variant="ghost" size="icon"><Link to="/system/ai/features/assistant" aria-label="助手设置" title="助手设置"><Settings aria-hidden="true" /></Link></Button>
            <Dialog open={historyOpen} onOpenChange={open => { if (open) setHistoryError(''); setHistoryOpen(open) }}>
              <DialogTrigger asChild><Button type="button" variant="outline" size="sm"><Clock3 aria-hidden="true" />会话历史</Button></DialogTrigger>
              <DialogContent className="max-w-xl" footer={<Button type="button" variant="destructive-outline" size="sm"
                disabled={clearing || state.busy || !state.conversations.length || state.conversations.some(item => !!item.activeRunId)}
                onClick={() => void clearHistory()}>{clearing ? '正在清空…' : '清空会话历史'}</Button>} onPointerDownOutside={event => event.preventDefault()}
                header={<DialogHeader><DialogTitle>会话历史</DialogTitle><DialogDescription className="sr-only">切换或删除已保存会话</DialogDescription></DialogHeader>}>
                {historyError && <Alert variant="destructive"><AlertDescription>{historyError}</AlertDescription></Alert>}
                <div className="divide-y divide-border">
                  {state.conversations.map(item => <div className={cn('flex items-center gap-2', item.id === conversationId && 'bg-muted')} key={item.id}>
                    <button type="button" className="grid min-w-0 flex-1 gap-0.5 rounded-md p-2.5 text-left text-sm hover:bg-muted/40" onClick={() => { setHistoryOpen(false); void selectConversation(item.id) }}>
                      <strong className="wrap-anywhere">{item.title}</strong><small className="text-muted-foreground">{time(item.updatedAt)}{item.activeRunId && ' · 有活动运行'}</small>
                    </button>
                    <Button type="button" variant="destructive-outline" size="icon" className="size-9 border-transparent bg-transparent" aria-label={`删除会话 ${item.title}`} disabled={clearing || state.busy || !!state.selecting || !!item.activeRunId}
                      onClick={() => void remove(item.id)}><Trash2 aria-hidden="true" /></Button>
                  </div>)}
                  {!state.conversations.length && <p className="text-sm text-muted-foreground">还没有对话记录。</p>}
                </div>
              </DialogContent>
            </Dialog>
            <Button type="button" size="sm" disabled={state.busy || !!state.selecting} onClick={() => void newConversation()}><Plus aria-hidden="true" />新建对话</Button>
          </div>
        </header>
        <nav className="flex flex-wrap gap-2 border-b border-border px-3 md:hidden" aria-label="助手视图">
          <Button type="button" variant="ghost" size="sm" className="rounded-none border-b-2 border-transparent px-1.5 aria-current:border-primary aria-current:text-primary" aria-current={tab === 'chat' ? 'page' : undefined} onClick={() => setTab('chat')}><MessageSquare aria-hidden="true" />对话</Button>
          <Button type="button" variant="ghost" size="sm" className="rounded-none border-b-2 border-transparent px-1.5 aria-current:border-primary aria-current:text-primary" aria-current={tab === 'results' ? 'page' : undefined} onClick={showPendingResults}><ClipboardCheck aria-hidden="true" />结果与操作 {pending.length ? `${pending.length} 待确认` : ''}</Button>
        </nav>
        <ConversationPane className={cn('min-h-0', tab === 'chat' ? 'flex' : 'hidden md:flex')} onResults={showPendingResults} />
        <section className={cn('min-h-0 min-w-0 flex-col border-border md:flex md:border-l', tab === 'results' ? 'flex' : 'hidden')} aria-label="结果与操作">
          <header className="flex flex-wrap items-center justify-between gap-1.5 border-b border-border bg-muted/65 px-3 py-1.5 sm:px-4">
            <strong className="flex items-center gap-2"><ClipboardCheck className="size-4" aria-hidden="true" />结果与操作 {!!resultCount && <Badge variant="secondary">{resultCount}</Badge>}</strong>
            <Dialog>
              <DialogTrigger asChild><Button type="button" variant="ghost" size="sm"><List aria-hidden="true" />工具目录</Button></DialogTrigger>
              <DialogContent className="max-w-3xl"
                header={<DialogHeader><DialogTitle>内置工具目录</DialogTitle><DialogDescription className="sr-only">按业务分区查找助手支持的工具</DialogDescription></DialogHeader>}>
                <ToolDirectory tools={state.tools} query={toolQuery} setQuery={setToolQuery} />
              </DialogContent>
            </Dialog>
          </header>
          {!!state.detail?.runs.length && <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <select className={fieldClass + ' min-w-0 flex-1'} aria-label="查看哪次运行的结果" value={state.selectedRunId} disabled={!!state.selecting} onChange={event => selectRun(event.target.value)}>
              {state.detail.runs.map((item, index) => <option key={item.id} value={item.id}>
                {index + 1}. {state.detail?.messages.find(message => message.runId === item.id && message.role === 'user')?.content.slice(0, 30) ?? '对话'} · {runStatus[item.status] ?? item.status}
              </option>)}
            </select>
            {selected && <Badge variant="secondary" className="hidden md:flex">{runStatus[selected.status] ?? selected.status}</Badge>}
          </div>}
          <div className="grid min-h-0 flex-1 content-start gap-0 divide-y divide-border overflow-y-auto overscroll-contain px-3 sm:px-4">
            <AssistantTasks ids={taskIds} />
            {resultCount ? <>
              {operations.map(operation => <OperationCard key={operation.id} operation={operation} />)}
              {results.map(event => <article key={event.sequence} className="grid min-w-0 gap-2 py-3">
                <header className="flex min-w-0 items-center gap-2"><Search className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <h3 className="min-w-0 grow text-sm font-semibold wrap-anywhere">{String(event.data.title ?? '查询结果')}</h3>
                  <time className="shrink-0 text-xs text-muted-foreground">{time(event.createdAt)}</time></header>
                {event.data.error ? <p role="status" className="text-sm wrap-anywhere">{String(event.data.error)}</p> : <ResultContent value={event.data.result} />}
                {safeBusinessPage(event.data.page) && <Button asChild variant="ghost" size="sm" className="justify-self-start"><Link to={safeBusinessPage(event.data.page)}>在业务页面查看<ArrowRight aria-hidden="true" /></Link></Button>}
              </article>)}
            </> : <div className="grid gap-2 py-3">
              <h2 className="font-semibold">{run ? '正在处理…' : '快捷入口'}</h2>
              <div className="grid grid-cols-2 gap-2">{shortcuts.map(([name, path]) => <Button key={path} asChild variant="outline" className="justify-between"><Link to={path!}>{name}<ArrowRight aria-hidden="true" /></Link></Button>)}</div>
            </div>}
          </div>
          <footer className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-t border-border p-3 text-sm text-muted-foreground">
            <span>{state.status?.toolCount ?? 0} 个内置工具</span><Link to="/system/tasks" className="text-primary">后台任务中心</Link>
          </footer>
        </section>
      </div>
      {dialog}
    </AdminPage>
  )
}
