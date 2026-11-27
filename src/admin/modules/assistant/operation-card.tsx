import { useState } from 'react'
import { BadgeCheck, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import { Link } from 'react-router'
import { StatusDot } from '@/components/admin'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { assistantApi } from './api'
import { currentRun, decideOperation, useAssistantState } from './state'
import { ResultContent, safeBusinessPage } from './result-content'
import type { Operation } from './types'

const labels: Record<string, string> = { PENDING: '等待你确认', APPROVED: '已确认，等待执行', EXECUTING: '正在执行', SUCCEEDED: '执行完成', FAILED: '执行失败', STALE: '原确认已失效', REJECTED: '已拒绝', UNCERTAIN: '执行结果需要核对' }

export function OperationCard({ operation }: { operation: Operation }) {
  const state = useAssistantState()
  const run = currentRun(state)
  const [evidence, setEvidence] = useState<unknown>()
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const pending = operation.state === 'PENDING'
  const canDecide = !state.busy && !state.selecting && run?.status === 'WAITING' && run.id === operation.runId && !state.stopping.includes(run.id)
  const Icon = operation.state === 'SUCCEEDED' ? BadgeCheck : operation.state === 'REJECTED' ? X : TriangleAlert
  const page = safeBusinessPage(operation.preview.page)

  async function reconcile() {
    if (checking) return
    setChecking(true)
    setError('')
    try { setEvidence(await assistantApi.reconcile(operation.runId, operation.id)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '核对失败') }
    finally { setChecking(false) }
  }

  return (
    <article aria-label={operation.preview.summary} className={cn('grid min-w-0 gap-2 bg-card py-3', pending && 'border-l-2 border-primary pl-2.5')}>
      <header className="flex items-center gap-2">
        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-secondary text-primary"><Icon className="size-5" aria-hidden="true" /></span>
        <div className="min-w-0"><StatusDot tone={pending ? 'warning' : operation.state === 'SUCCEEDED' ? 'success' : operation.state === 'FAILED' ? 'destructive' : 'neutral'}>{labels[operation.state] ?? operation.state}</StatusDot><h3 className="font-semibold wrap-anywhere">{operation.preview.summary}</h3></div>
      </header>
      <div className="rounded-md bg-muted/65 p-2.5"><h4 className="text-sm font-semibold">将进行的改动</h4><ResultContent value={operation.preview.changes} /></div>
      <p className="text-sm text-muted-foreground wrap-anywhere">{operation.preview.impact}</p>
      <div className="grid gap-1">
        <h4 className="text-sm font-semibold">操作对象</h4>
        <div tabIndex={0} aria-label="操作对象详情，可滚动查看" className={cn('min-w-0', pending && 'max-h-40 overflow-auto overscroll-contain')}><ResultContent value={operation.preview.targets} /></div>
      </div>
      {operation.error && <p role="status" className="rounded-md bg-muted p-2 text-sm wrap-anywhere">{operation.error}</p>}
      {pending && <div className="sticky bottom-0 flex flex-wrap gap-2 border-t border-border bg-card pt-2 pb-1">
        <Button type="button" size="sm" disabled={!canDecide} onClick={() => void decideOperation(operation, true)}>确认执行</Button>
        <Button type="button" variant="outline" size="sm" disabled={!canDecide} onClick={() => void decideOperation(operation, false)}>拒绝</Button>
        {run?.status === 'RUNNING' && <small role="status" className="basis-full text-muted-foreground">正在保存确认内容…</small>}
      </div>}
      {operation.result != null && <ResultContent value={operation.result} />}
      {(page || operation.state === 'UNCERTAIN') && <footer className="flex flex-wrap gap-2">
        {page && <Button asChild variant="ghost" size="sm"><Link to={page}>打开业务页面</Link></Button>}
        {operation.state === 'UNCERTAIN' && <>
          <Button type="button" variant="outline" size="sm" disabled={checking} aria-busy={checking} onClick={() => void reconcile()}>
            {checking && <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />}
            {checking ? '正在核对业务结果…' : '核对业务结果'}
          </Button>
          <span className="sr-only" role="status">{checking ? '正在核对业务结果…' : ''}</span>
        </>}
      </footer>}
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      {evidence != null && <ResultContent value={evidence} />}
    </article>
  )
}
