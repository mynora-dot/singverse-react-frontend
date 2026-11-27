import { Check, CircleAlert, Clock, Headphones, Info } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { BackgroundTask } from './api'
import { activeTask, childTaskCount, date, frameProgress, isScan, progressStatus, progressText, stageName, statusNames, tone } from './presentation'

export function TaskStatus({ status }: { status: string }) {
  const variant = tone(status)
  const badgeVariant = variant === 'primary' ? 'default' : variant === 'success' ? 'success' : variant === 'warning' ? 'warning' : variant === 'danger' ? 'destructive' : 'secondary'
  return <Badge variant={badgeVariant}>{status === 'QUEUED' && <Clock className="size-3" aria-hidden="true" />}{statusNames[status] || status}</Badge>
}

export function ProgressBar({ task, showNumber = false }: { task: BackgroundTask; showNumber?: boolean }) {
  const percent = task.progress.percent
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return null
  const value = Math.max(0, Math.min(100, Math.floor(percent)))
  const status = progressStatus(task.status)
  const color = status === 'exception' ? 'bg-destructive' : status === 'warning' ? 'bg-warning' : status === 'success' ? 'bg-success' : 'bg-primary'
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 min-w-0 grow overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="任务进度" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}><div style={{ width: value + '%' }} className={`h-full rounded-full ${color}`} /></div>
      {showNumber && <span className="text-xs tabular-nums text-muted-foreground">{value}%</span>}
    </div>
  )
}

export function TaskProgressOverview({ task }: { task: BackgroundTask }) {
  const scan = isScan(task)
  const scanPipeline = task.isBatch && scan && ['WAITING_RECOGNITION', 'RECOGNIZING'].includes(task.stage)
  const scanned = task.operation.status === 'COMPLETED'
  const processing = task.stage === 'RECOGNIZING'
  const registered = childTaskCount(task)
  const pending = task.childrenCounts.pendingDiscovery || 0
  const stage = stageName(task.stage)
  const progress = progressText(task)
  const scanStage = stageName(task.operation.stage)
  const scanStatus = statusNames[task.operation.status] || task.operation.businessStatus || '未记录'
  const scanProgress = progressText({ ...task, stage: task.operation.stage, progress: task.operation.progress })
  const scanError = ['FAILED', 'INTERRUPTED'].includes(task.operation.status)
  const scanLabel = scanned ? '扫描完成' : task.operation.status === 'FAILED' ? '扫描失败' : task.operation.status === 'INTERRUPTED' ? '扫描已中断' : activeTask(task.operation.status) ? '扫描' + statusNames[task.operation.status] : '扫描状态未记录'
  const phases = [
    { label: scanLabel, description: scanProgress, icon: scanned ? Check : scanError ? CircleAlert : Info, state: scanned ? 'done' : scanError ? 'error' : 'future' },
    { label: '等待后续处理', description: processing ? '已进入后续处理' : '当前阶段', icon: processing ? Check : Clock, state: processing ? 'done' : 'current' },
    { label: '音轨处理', description: processing ? '后续任务正在处理' : registered ? '已登记后续任务' : '尚未创建子任务', icon: Headphones, state: processing ? 'current' : 'future' },
  ]
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{stage === statusNames[task.status] ? '任务进度' : stage}</h2>
        {scanPipeline && <span className="flex items-center gap-2 text-sm text-muted-foreground"><Headphones className="size-4 text-primary" aria-hidden="true" />{progress}</span>}
      </div>
      {scanPipeline ? (
        <>
          <ol className="grid gap-2 sm:grid-cols-3" aria-label="批次处理阶段">{phases.map(({ label, description, icon: Icon, state }) => (
            <li key={label} aria-current={state === 'current' ? 'step' : undefined} className="flex items-start gap-2 text-xs sm:text-sm">
              <span className={`grid size-7 shrink-0 place-items-center rounded-full ${state === 'current' ? 'bg-secondary text-primary' : state === 'error' ? 'text-destructive' : 'bg-muted text-muted-foreground'}`}><Icon className="size-4" aria-hidden="true" /></span>
              <div><strong className="block">{label}</strong><span className="text-muted-foreground">{description}</span></div>
            </li>
          ))}</ol>
          <div className="flex gap-2 rounded-md bg-muted/60 px-2.5 py-2 text-sm"><Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" /><div><strong>{pending ? pending + ' 首等待后续阶段判断或创建' : registered ? '后续任务已登记' : '尚未创建子任务'}</strong>{task.waitingReason && <p className="text-muted-foreground">{task.waitingReason}</p>}</div></div>
        </>
      ) : (
        <div className="grid gap-2 text-sm text-muted-foreground" aria-live="polite"><p>{progress}</p><ProgressBar task={task} showNumber />{task.waitingReason && <p>{task.waitingReason}</p>}</div>
      )}
      {frameProgress(task.execution) && <p className="text-sm text-muted-foreground">{frameProgress(task.execution)}</p>}
      {scan && <p className="text-sm text-muted-foreground">扫描自身：{[scanStatus, scanStage !== scanStatus && scanStage, scanProgress !== progress && scanProgress, task.operation.finishedAt && '完成于 ' + date(task.operation.finishedAt)].filter(Boolean).join(' · ')}</p>}
    </div>
  )
}
