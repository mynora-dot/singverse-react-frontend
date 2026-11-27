import { ArrowLeft, FileText, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DataPanel, DataToolbar } from '@/components/admin'
import { PageHeader } from '@/components/ui/page-header'
import type { BackgroundTask, ChildPage, ItemPage } from './api'
import { compactTaskName, countNames, date, failureGuidance, failureText, frameProgress, itemStatusNames, progressText, skipReasons, stageName, statistics, statusNames, typeNames, unsuccessful } from './presentation'
import { TaskProgressOverview, TaskStatus } from './progress'

const timingNames: Record<string, string> = { queue: '等待', download: '读取素材', probe: '探测', decode: '解码', inference: '推理', encode: '编码', total: '合计' }
const selectClass = 'min-h-11 max-w-full rounded-md border border-input bg-card px-3 text-sm'
const panelHeading = 'font-semibold'
const surface = 'grid min-w-0 gap-2.5 rounded-[0.625rem] border border-border bg-card px-3 py-2.5 sm:px-4'
const caption = 'block wrap-anywhere text-xs text-muted-foreground'
const entryRow = 'grid gap-1.5 px-3 py-2.5 hover:bg-muted/40 md:table-row'
const resultLabels = ['歌曲 / 条目', '状态', '说明'] as const
const childLabels = ['具体任务 / 歌曲', '状态', '当前阶段与进度', '说明'] as const

export interface TaskDetail {
  task: BackgroundTask
  items?: ItemPage
  children?: ChildPage
  failureReason: string
  failureSong?: string
}
interface Filters {
  status: string
  type: string
  page: number
  canPage: boolean
  onChange: (patch: Record<string, string | undefined>) => void
}
function DetailsFilter({ heading, options, value, label, onChange }: { heading: string; label: string; options: Record<string, string>; value: string; onChange: (value: string) => void }) {
  return (
    <select className={selectClass} aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
      <option value="">{heading}</option>
      {value && !(value in options) && <option value={value}>{statusNames[value] || value}</option>}
      {Object.entries(options).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select>
  )
}

export function TaskPagination({ page, total, onChange }: { page: number; total: number; onChange: (page: number) => void }) {
  const lastPage = Math.ceil(total / 20)
  if (lastPage <= 1) return null

  const currentPage = page + 1
  const jump = 5
  const start = Math.max(2, Math.min(currentPage - 2, lastPage - jump))
  const middle = Array.from({ length: Math.min(jump, lastPage - start) }, (_, index) => start + index)
  const visible = [1, ...middle, lastPage]

  return (
    <nav className="flex flex-wrap items-center justify-end gap-2 text-sm text-muted-foreground" aria-label="任务分页">
      <Button type="button" variant="outline" size="sm" disabled={page === 0} onClick={() => onChange(page - 1)}>上一页</Button>
      <span className="inline-flex flex-wrap items-center gap-0.5 tabular-nums">
        {visible.map((number, index) => {
          const hasGap = index > 0 && number - visible[index - 1]! > 1
          const jumpsBack = index === 1
          return <span key={number} className="inline-flex items-center gap-0.5">
            {hasGap && <Button type="button" size="sm" variant="ghost" className="min-w-8 px-2" aria-label={jumpsBack ? '向前跳 5 页' : '向后跳 5 页'}
              onClick={() => onChange(jumpsBack ? Math.max(0, page - jump) : Math.min(lastPage - 1, page + jump))}>…</Button>}
            <Button type="button" size="sm" variant={currentPage === number ? 'secondary' : 'ghost'} className="min-w-8 px-2"
              aria-label={`第 ${number} 页`} aria-current={currentPage === number ? 'page' : undefined}
              onClick={() => { if (currentPage !== number) onChange(number - 1) }}>{number}</Button>
          </span>
        })}
      </span>
      <Button type="button" variant="outline" size="sm" disabled={currentPage >= lastPage} onClick={() => onChange(page + 1)}>下一页</Button>
    </nav>
  )
}

function EntryTable({ labels, children }: { labels: readonly string[]; children: ReactNode }) {
  const columnWidths = labels.length === 3
    ? ['md:w-[32%]', 'md:w-32 md:whitespace-nowrap', 'md:w-auto']
    : ['md:w-[30%]', 'md:w-28 md:whitespace-nowrap', 'md:w-[24%]', 'md:w-auto']
  return <table role="table" className="block w-full text-left text-sm md:table md:table-fixed">
    <thead role="rowgroup" className="sr-only bg-muted/70 text-xs text-muted-foreground md:not-sr-only md:table-header-group">
      <tr role="row">{labels.map((label, index) => <th key={label} scope="col" className={`px-3 py-2.5 font-medium ${columnWidths[index] ?? ''}`}>{label}</th>)}</tr>
    </thead>
    <tbody role="rowgroup" className="block divide-y divide-border md:table-row-group">{children}</tbody>
  </table>
}

function EntryCell({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return <td role="cell" className={`block min-w-0 wrap-anywhere md:table-cell md:px-3 md:py-2 md:align-top ${className}`}>
    <span aria-hidden="true" className="mb-1 block text-xs text-muted-foreground md:hidden">{label}</span>
    {children}
  </td>
}

function TaskEntries({ detail, filters, toChild, current, loading }: {
  detail: TaskDetail; filters: Filters; toChild: (id: string) => string; current: boolean; loading: boolean
}) {
  const { task, items, children } = detail
  const { status, type, page, canPage, onChange } = filters
  const native = task.detailMode === 'ITEMS'
  const options = Object.fromEntries(Object.entries((native ? items : children)?.counts ?? {}).map(([key, count]) => [key, `${(native ? itemStatusNames : statusNames)[key] || key}（${count}）`]))
  const total = (native ? items : children)?.totalElements ?? 0
  return (
    <section className="grid min-w-0 gap-2 xl:col-span-2" aria-label={native ? '结果明细' : '任务明细'}>
      <DataToolbar actions={<>
            {!native && <DetailsFilter heading="全部类型" label="明细类型" options={typeNames} value={type} onChange={itemType => onChange({ itemType: itemType || undefined, itemPage: undefined })} />}
            <DetailsFilter heading={native ? '全部结果' : '全部状态'} label="明细状态" options={options} value={status} onChange={itemStatus => onChange({ itemStatus: itemStatus || undefined, itemPage: undefined })} />
      </>}><h2 className={panelHeading}>任务明细</h2></DataToolbar>
      <DataPanel aria-busy={loading} loading={!current && loading} loadingLabel="正在读取任务明细…"
        pagination={canPage && total > 20 && <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
          <span>共 {total.toLocaleString()} 条</span>
          <TaskPagination page={page} total={total} onChange={itemPage => onChange({ itemPage: itemPage ? String(itemPage) : undefined })} />
        </div>}>
        {current && (native ? (
          items?.items.length ? <EntryTable labels={resultLabels}>
            {items.items.map(item => (
              <tr key={item.id} role="row" className={entryRow}>
                <EntryCell label={resultLabels[0]}>{item.title || item.songId || item.id}</EntryCell>
                <EntryCell label={resultLabels[1]}>{['PROBING', 'PROCESSING'].includes(item.status) && item.execution?.jobState === 'QUEUED' ? '排队中' : itemStatusNames[item.status] || item.status}</EntryCell>
                <EntryCell label={resultLabels[2]} className="break-all">
                  {failureText(item.message || '') || (item.execution?.stage ? stageName(item.execution.stage) : '—')}
                  {frameProgress(item.execution) && <small className={caption}>{frameProgress(item.execution)}</small>}
                </EntryCell>
              </tr>
            ))}
          </EntryTable> : items && <p className="py-8 text-center text-sm text-muted-foreground">暂无符合条件的明细</p>
        ) : (
          children?.items.length ? <EntryTable labels={childLabels}>
            {children.items.map(child => (
              <tr key={child.id} role="row" className={entryRow}>
                <EntryCell label={childLabels[0]}>
                  {child.id === task.id ? child.name : <Link className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline md:min-h-0" to={toChild(child.id)}>{child.name}</Link>}
                  <small className={caption}>{child.subjectName}</small><small className={caption}>{child.businessId}</small>
                </EntryCell>
                <EntryCell label={childLabels[1]}><TaskStatus status={child.status} />{child.execution?.resultState === 'UNKNOWN' && <small className={caption}>识别不确定</small>}</EntryCell>
                <EntryCell label={childLabels[2]}>{stageName(child.stage)}<small className={caption}>{progressText(child)}</small>{frameProgress(child.execution) && <small className={caption}>{frameProgress(child.execution)}</small>}</EntryCell>
                <EntryCell label={childLabels[3]} className="break-all">{failureText(child.error || child.execution?.reason || '') || '—'}</EntryCell>
              </tr>
            ))}
          </EntryTable> : <p className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground"><FileText className="size-4" aria-hidden="true" />{status || type ? '暂无符合条件的任务' : '尚无子任务记录'}</p>
        ))}
      </DataPanel>
    </section>
  )
}

export function TaskBack({ to, batch }: { to: string; batch: boolean }) {
  return <Button asChild variant="ghost" size="sm" className="justify-self-start px-0"><Link to={to}><ArrowLeft aria-hidden="true" />{batch ? '返回批次' : '返回任务列表'}</Link></Button>
}

export function TaskDetailView({ detail, filters, toChild, refresh, loading, entriesCurrent }: {
  detail: TaskDetail; filters: Filters; toChild: (id: string) => string; refresh: () => void; loading: boolean; entriesCurrent: boolean
}) {
  const { task, failureReason, failureSong } = detail
  const stats = statistics(task)
  const skipped = task.statistics.skippedByReason as Record<string, number> | undefined
  const failed = unsuccessful(task.status)
  const downloadSearchReady = task.type === 'LX_DOWNLOAD' && failureSong !== undefined
  const execution = task.execution
  const timings = Object.entries(execution?.timingsMs ?? {})
  const fields = [
    ['任务编号', task.id], ['业务编号', task.businessId || '未记录'], ['任务类型', typeNames[task.type] || task.type],
    ['处理范围', task.subjectName || '全部或选定范围'], ['创建时间', date(task.createdAt)], ['开始时间', date(task.startedAt)],
    ['结束时间', date(task.finishedAt)], ['最近变化', date(task.updatedAt)],
  ]

  return (
    <>
      <PageHeader title={<span className="wrap-anywhere">{compactTaskName(task)}</span>} badge={<TaskStatus status={task.status} />}
        description={<>{task.subjectName || '全部或选定范围'} · 创建于 {date(task.createdAt)}</>}
        actions={<>
          {task.relatedAvailable && <Button asChild variant="outline" size="sm"><Link to={task.relatedPath}>前往相关页面</Link></Button>}
          <Button type="button" variant="ghost" size="sm" disabled={loading} onClick={refresh}><RefreshCw aria-hidden="true" />刷新</Button>
        </>} />
      <div className={task.isBatch ? 'grid min-w-0 gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : 'grid min-w-0 gap-3'}>
        <section className={surface} aria-label="任务概览">
            {task.batchKind === 'LEGACY' && <p className="text-sm text-muted-foreground">未记录原始批次：这些历史任务按来源和类型归档，未推断扫描归属。</p>}
            {!task.relatedAvailable && <p className="text-sm text-muted-foreground">关联对象或原业务任务已移除或过期，任务记录仍保留。</p>}
            {(failureReason || failed) && <Alert variant={['FAILED', 'INTERRUPTED'].includes(task.status) ? 'destructive' : 'default'}>
              <AlertTitle>{failureReason || '本次处理未全部完成'}</AlertTitle>
              <AlertDescription>
                {failed && <p>{failureGuidance(task, failureReason)}</p>}
                {failed && (downloadSearchReady || task.relatedAvailable) && <div className="mt-2 flex flex-wrap gap-2">
                  {downloadSearchReady && <Button asChild variant="outline" size="sm"><Link to={'/library/downloads?' + new URLSearchParams({ tab: 'search', ...(failureSong ? { q: failureSong } : {}) })}>重新搜索歌曲</Link></Button>}
                  {task.relatedAvailable && <Button asChild variant="outline" size="sm"><Link to={task.relatedPath}>{task.type === 'LX_DOWNLOAD' ? '查看下载记录' : '前往处理'}</Link></Button>}
                </div>}
              </AlertDescription>
            </Alert>}
            <TaskProgressOverview task={task} />
            <details className="border-t border-border pt-1">
              <summary className="py-2 text-sm font-semibold">编号、处理范围与时间</summary>
              <dl className="grid gap-3 py-2 sm:grid-cols-2">{fields.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm wrap-anywhere">{value}</dd></div>)}</dl>
            </details>
            {task.timeIncomplete && <p className="text-sm text-muted-foreground">这条历史任务的部分时间未记录，无法还原准确耗时。</p>}
        </section>
        <TaskEntries detail={detail} filters={filters} toChild={toChild} current={entriesCurrent} loading={loading} />
        {task.isBatch && <aside className={surface + ' content-start xl:col-start-2 xl:row-start-1'} aria-label="子任务统计"><h2 className={panelHeading}>子任务统计</h2><dl className="grid grid-cols-3 gap-2">{Object.entries(countNames).map(([key, label]) => <div key={key}><dt className="text-sm text-muted-foreground">{label}</dt><dd className={`text-lg font-semibold tabular-nums ${key === 'failed' && task.childrenCounts[key] ? 'text-destructive' : ''}`}>{task.childrenCounts[key] || 0}</dd></div>)}</dl></aside>}
        {!!stats.length && <section className={surface + (task.isBatch && !(execution?.backend || execution?.fallbackReason || execution?.reason || !!timings.length) ? ' xl:col-span-2' : '')} aria-label="处理结果">
          <h2 className={panelHeading}>处理结果</h2>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">{stats.map(({ key, label, value }) => <div key={key}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}</dl>
          {!!task.statistics.review && <p className="text-sm text-muted-foreground">待审核的结果尚需人工确认，处理完成不代表已全部保存。</p>}
          {!!task.statistics.spaceInsufficient && <p className="text-sm text-destructive">仍有空间缺口，请查看保护条件和失败原因。</p>}
          {task.statistics.targetReached === false && <p className="text-sm text-muted-foreground">本次清理未达到目标。</p>}
          {skipped && <ul className="list-disc pl-5 text-sm">{Object.entries(skipped).map(([key, count]) => <li key={key}>{skipReasons[key] || key}：{count}</li>)}</ul>}
          {!!task.statistics.errorDetailsLimited && <p className="text-sm text-muted-foreground">失败明细保留业务任务提供的前 20 项，失败总数见上方统计。</p>}
        </section>}
        {(execution?.backend || execution?.fallbackReason || execution?.reason || !!timings.length) && <section className={surface + ' text-sm wrap-anywhere'} aria-label="执行信息">
          <h2 className={panelHeading}>执行信息</h2>
          {execution.backend && <p>处理设备：{execution.backend}{execution.modelVersion && ' · 模型 ' + execution.modelVersion}</p>}
          {execution.fallbackReason && <p>{execution.fallbackReason}</p>}
          {execution.reason && <p>{execution.reason}</p>}
          {timings.map(([key, ms]) => <p key={key}>{timingNames[key] || key}：{(ms / 1000).toFixed(2)} 秒</p>)}
        </section>}
      </div>
    </>
  )
}
