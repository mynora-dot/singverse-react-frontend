import { Check, CircleAlert, Clock, FileSearch, FolderOpen, Headphones, Info } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import type { BackgroundTask } from './api'
import { activeTask, childTaskCount, date, frameProgress, isScan, progressStatus, progressText, stageName, statusNames, tone } from './presentation'

export function TaskStatus({ status }: { status: string }) {
  const variant = tone(status)
  const isRunning = activeTask(status)
  const badgeVariant = variant === 'primary' ? 'secondary' : variant === 'success' ? 'success' : variant === 'warning' ? 'warning' : variant === 'danger' ? 'destructive' : 'secondary'
  return <Badge variant={badgeVariant}>
    {isRunning && status !== 'QUEUED' && <span className="sv-status-breathe size-1.5 rounded-full bg-current" aria-hidden="true" />}
    {status === 'QUEUED' && <Clock className="size-3" aria-hidden="true" />}
    {statusNames[status] || status}
  </Badge>
}

export function ProgressBar({ task, showNumber = false }: { task: BackgroundTask; showNumber?: boolean }) {
  const percent = task.progress.percent
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return null
  const value = Math.max(0, Math.min(100, Math.floor(percent)))
  const status = progressStatus(task.status)
  const color = status === 'exception' ? 'bg-destructive' : status === 'warning' ? 'bg-warning' : status === 'success' ? 'bg-success' : 'bg-primary'
  return (
    <div className="flex items-center gap-2">
      <Progress aria-label="任务进度" className="grow" fillClassName={color} value={value} />
      {showNumber && <span className="text-xs tabular-nums text-muted-foreground">{value}%</span>}
    </div>
  )
}

const spanSeconds = (value?: number) => typeof value === 'number' && Number.isFinite(value) && value >= 0
  ? (value / 1000).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' 秒' : ''

export function TaskProgressOverview({ task, children = [] }: { task: BackgroundTask; children?: BackgroundTask[] }) {
  const scan = isScan(task)
  const scanned = task.operation.status === 'COMPLETED'
  const failed = ['FAILED', 'INTERRUPTED', 'CANCELLED'].includes(task.operation.status)
  const discovering = task.stage === 'WAITING_RECOGNITION'
  const analyzing = task.stage === 'RECOGNIZING'
  const finished = scanned && !activeTask(task.status)
  const registered = childTaskCount(task)
  const pending = task.childrenCounts.pendingDiscovery || 0
  const stage = stageName(task.stage)
  const progress = progressText(task)
  const originalProgress = scanned ? '扫描完成' : stageName(task.operation.stage)
  const startedAt = task.startedAt ? Date.parse(task.startedAt) : NaN
  const scanFinishedAt = task.operation.finishedAt ? Date.parse(task.operation.finishedAt) : NaN
  const scanTime = spanSeconds(scanFinishedAt - startedAt)
  const probe = children.find(child => child.type === 'AUDIO_JOB' && /探测/.test(child.name))
  const analyze = children.find(child => child.type === 'AUDIO_JOB' && /识别/.test(child.name))
  const probeTime = spanSeconds(probe?.execution.timingsMs?.probe ?? probe?.execution.timingsMs?.total)
  const analyzeTime = spanSeconds(analyze?.execution.timingsMs?.inference ?? analyze?.execution.timingsMs?.total)
  const phases = [
    { label: '扫描文件', detail: originalProgress, time: scanTime, icon: FolderOpen, state: scanned ? 'done' : failed ? 'error' : 'current' },
    { label: '媒体探测', detail: discovering ? '正在登记待探测媒体' : finished || analyzing ? '已进入后续处理' : '待扫描完成',
      time: probeTime, icon: FileSearch, state: finished || analyzing ? 'done' : discovering ? 'current' : 'future' },
    { label: '音轨分析', detail: analyzing ? '正在处理音轨任务' : finished ? (registered ? '查看分析结果' : '未产生音轨任务') : '待媒体探测',
      time: analyzeTime, icon: Headphones, state: finished && registered ? 'done' : analyzing ? 'current' : 'future' },
  ]
  return <div className="grid min-w-0 gap-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">{scan ? '扫描流水线' : stage === statusNames[task.status] ? '任务进度' : stage}</h2>
      {scan && <small className="text-muted-foreground">{progress}</small>}
    </div>
    {scan && <ol className="grid gap-2 sm:grid-cols-3" aria-label="扫描文件、媒体探测、音轨分析">
      {phases.map(({ label, detail, time, icon, state }) => {
        const Icon = state === 'done' ? Check : state === 'error' ? CircleAlert : icon
        return <li key={label} aria-current={state === 'current' ? 'step' : undefined}
          className="flex min-w-0 items-start gap-2.5 rounded-[var(--sv-radius-md)] border border-[var(--border-subtle)] bg-[color-mix(in_oklab,var(--card)_78%,transparent)] p-3 text-sm">
          <span className={`grid size-7 shrink-0 place-items-center rounded-full ${state === 'current' ? 'bg-secondary text-primary' : state === 'error' ? 'text-destructive' : state === 'done' ? 'text-success' : 'text-muted-foreground'}`}><Icon className="size-4" aria-hidden="true" /></span>
          <div className="min-w-0"><strong className="block">{label}</strong><small className="text-muted-foreground">{detail || '等待开始'}{time && ' · ' + time}</small></div>
        </li>
      })}
    </ol>}
    <div className="grid gap-2 text-sm text-muted-foreground" aria-live="polite">
      {!scan && <p>{progress}</p>}<ProgressBar task={task} showNumber />
      {(task.waitingReason || pending > 0) && <p className="flex items-start gap-2"><Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <span>{pending > 0 && pending + ' 首待判定后续阶段。'}{task.waitingReason}</span>
      </p>}
    </div>
    {frameProgress(task.execution) && <p className="text-sm text-muted-foreground">{frameProgress(task.execution)}</p>}
    {scan && scanned && task.operation.finishedAt && <p className="text-xs text-muted-foreground">扫描完成于 {date(task.operation.finishedAt)}</p>}
  </div>
}
