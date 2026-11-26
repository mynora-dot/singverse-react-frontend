import { ArrowRight, FileText, FolderOpen, Headphones, RefreshCw, Search, X } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { backgroundTasks, type BackgroundTask, type ChildPage, type ItemPage, type TaskFilter, type TaskPage } from './api'
import { getPackageUploads, removeUpload, subscribePackageUploads, uploadPackage, type PackageUpload } from './package-uploads'
import { activeTask, compactTaskName, date, failureText, frameProgress, isScan, progressText, stageName, statusNames, taskFailure, taskHighlights, typeNames, unsuccessful } from './presentation'
import { ProgressBar, TaskStatus } from './progress'
import { TaskBack, TaskDetailView, TaskPagination, type TaskDetail } from './task-detail'

const listPath = '/system/tasks'
const ranges = { ACTIVE: '未完成', HISTORY: '历史记录', ALL: '全部' }
const field = 'min-h-11 max-w-full rounded-md border border-input bg-card px-3 text-sm'

function queryValue(params: URLSearchParams, key: string) {
  const values = params.getAll(key)
  return values.length === 1 ? values[0] ?? '' : ''
}

const pageNumber = (params: URLSearchParams, key: string) => Math.max(0, Math.min(1000000, Number.parseInt(queryValue(params, key), 10) || 0))

function filters(search: string): TaskFilter {
  const params = new URLSearchParams(search)
  const view = queryValue(params, 'view')
  return {
    view: view === 'HISTORY' || view === 'ALL' ? view : 'ACTIVE',
    type: queryValue(params, 'type'), status: queryValue(params, 'status'), q: queryValue(params, 'q'), page: pageNumber(params, 'page'),
  }
}
function taskPath(id?: string) {
  return id ? listPath + '/' + encodeURIComponent(id) : listPath
}
function url(path: string, search: URLSearchParams) {
  return path + (search.size ? '?' + search.toString() : '')
}
async function readDetails(task: BackgroundTask, search: URLSearchParams, signal: AbortSignal): Promise<TaskDetail> {
  const { id } = task
  const status = queryValue(search, 'itemStatus')
  const type = queryValue(search, 'itemType')
  const page = pageNumber(search, 'itemPage')
  const native = task.detailMode === 'ITEMS'
  const data = native
    ? await backgroundTasks.items(id, page, status, signal)
    : await backgroundTasks.children(id, page, status, type, signal)
  const items = native ? data as ItemPage : undefined
  const children = native ? undefined : data as ChildPage
  let failedItems = items?.items ?? []
  let failedChildren = children?.items ?? []
  if (unsuccessful(task.status) && (!task.error.trim() || /^[A-Z_]+$/.test(task.error.trim())) && !taskFailure({ ...task, error: '', execution: {} }, failedItems, failedChildren)) {
    // The overview still explains the cause when the current filter or page hides the failed row.
    const failed = ['FAILED', 'INTERRUPTED', 'BLOCKED'].find(key => (data.counts[key] || 0) > 0) || 'FAILED'
    try {
      if (native) failedItems = (await backgroundTasks.items(id, 0, failed, signal)).items
      else failedChildren = (await backgroundTasks.children(id, 0, failed, '', signal)).items
    } catch {
      signal.throwIfAborted()
    }
  }
  return {
    task, items, children,
    failureReason: taskFailure(task, failedItems, failedChildren),
    failureSong: failedItems.find(item => unsuccessful(item.status))?.title || failedChildren.find(child => unsuccessful(child.status))?.subjectName || '',
  }
}

interface ReadState {
  path: string
  loading: boolean
  error: string
  query?: string
  list?: TaskPage
  detail?: TaskDetail
  detailObservedAt?: string
}
function LocalUploads({ items }: { items: readonly PackageUpload[] }) {
  return (
    <section aria-label="当前标签页的资料包上传" className="divide-y divide-border rounded-xl border border-border bg-card">
      {items.map(item => (
        <article key={item.source.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0 wrap-anywhere"><h2 className="font-semibold">{item.source.name} · {item.file.name}</h2><p role="status" className="text-sm text-muted-foreground">{item.controller ? '正在上传，完成前请保留此标签页' : item.error}</p></div>
          {item.controller ? <Button type="button" variant="outline" onClick={() => item.controller?.abort()}>取消上传</Button> : (
            <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={() => void uploadPackage(item.source, item.file, item.mode)}>重试上传</Button><Button type="button" variant="ghost" onClick={() => removeUpload(item.source.id)}>移除记录</Button></div>
          )}
        </article>
      ))}
    </section>
  )
}

function TaskListSelect({ value, label, empty, options, change }: { value: string; label: string; empty: string; options: Record<string, string>; change: (value: string) => void }) {
  return <select className={field} aria-label={label} value={value} onChange={event => change(event.target.value)}><option value="">{empty}</option>{value && !(value in options) && <option value={value}>{value}</option>}{Object.entries(options).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select>
}

function TaskRows({ list, detailPath }: { list: TaskPage; detailPath: (id: string) => string }) {
  return (
    <Card className="sv-panel gap-0 overflow-hidden py-0">
      <table className="w-full text-left text-sm" role="table" aria-label="任务批次">
        <thead className="sr-only bg-muted text-xs text-muted-foreground lg:not-sr-only" role="rowgroup"><tr role="row"><th scope="col" className="px-4 py-3">批次与处理范围</th><th scope="col" className="px-3 py-3">状态</th><th scope="col" className="px-3 py-3">阶段与处理结果</th><th scope="col" className="px-3 py-3">创建时间</th><th scope="col" className="px-3 py-3"><span className="sr-only">操作</span></th></tr></thead>
        <tbody className="divide-y divide-border" role="rowgroup">{list.items.map(task => {
          const Icon = isScan(task) ? FolderOpen : task.type.startsWith('AUDIO') ? Headphones : FileText
          const type = typeNames[task.type] || task.type
          const progress = progressText(task)
          const frames = frameProgress(task.execution)
          return (
            <tr key={task.id} role="row" className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-4 py-4 lg:table-row">
              <td role="cell" className="lg:p-4"><div className="flex min-w-0 gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-lg bg-secondary text-primary"><Icon className="size-5" aria-hidden="true" /></span><div className="min-w-0 wrap-anywhere"><Link className="font-semibold text-primary hover:underline" to={detailPath(task.id)} title={task.name}>{compactTaskName(task)}</Link><span className="block text-muted-foreground">{task.subjectName || '全部或选定范围'}</span>{!task.name.includes(type) && <span className="block text-xs text-muted-foreground">{type}</span>}</div></div></td>
              <td role="cell" className="justify-self-end lg:p-3"><TaskStatus status={task.status} /></td>
              <td role="cell" className="col-span-2 space-y-1 lg:p-3"><strong>{stageName(task.stage)}</strong><ProgressBar task={task} /><div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                {isScan(task) && task.operation?.status === 'COMPLETED' && <span>扫描完成</span>}
                {progress !== '查看处理结果' && <span>{progress}</span>}
                {taskHighlights(task).map(entry => <span key={entry.key} className={entry.key === 'failed' ? 'text-destructive' : undefined}>{entry.value} 项{entry.label}</span>)}
                {unsuccessful(task.status) && <span>{failureText(task.error || task.execution?.reason || '') || '任务未全部完成，打开详情查看具体原因'}</span>}
              </div>{frames && <small className="text-muted-foreground">{frames}</small>}</td>
              <td role="cell" className="self-center text-muted-foreground lg:p-3"><time dateTime={task.createdAt || undefined}>{date(task.createdAt)}</time></td>
              <td role="cell" className="justify-self-end lg:p-3"><Button asChild variant="ghost" size="sm"><Link aria-label={`查看${task.name}的详情`} to={detailPath(task.id)}>详情<ArrowRight aria-hidden="true" /></Link></Button></td>
            </tr>
          )
        })}</tbody>
      </table>
    </Card>
  )
}

export function BackgroundTasksView({ id }: { id?: string } = {}) {
  const { pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const pathnameKey = taskPath(id)
  const filter = filters(search)
  const [keyword, setKeyword] = useState(filter.q)
  const keywordInput = useRef<HTMLInputElement>(null)
  const lastLocation = useRef(pathname + search + hash)
  const [refreshKey, setRefreshKey] = useState(0)
  const [readState, setReadState] = useState<ReadState>({ path: pathnameKey, loading: true, error: '' })
  const { items: uploads, receipt } = useSyncExternalStore(subscribePackageUploads, getPackageUploads, getPackageUploads)
  const observedUpload = id ? undefined : receipt
  const state = readState.path === pathnameKey ? readState : { path: pathnameKey, loading: true, error: '' }
  const { error, detail } = state
  const matchesQuery = state.query === search
  const list = matchesQuery ? state.list : undefined
  const previousListFilter = state.list && state.query !== undefined ? filters(state.query) : undefined
  const sameListFilters = previousListFilter?.view === filter.view && previousListFilter.type === filter.type &&
    previousListFilter.status === filter.status && previousListFilter.q === filter.q
  const listTotal = sameListFilters ? state.list?.totalElements : undefined
  const loading = state.loading || (!matchesQuery && !error)
  const observed = matchesQuery ? state.detailObservedAt ?? list?.observedAt : undefined
  const params = new URLSearchParams(search)
  const parent = queryValue(params, 'fromBatch') || (!detail?.task.isBatch && detail?.task.batches[0]?.id) || ''
  const currentPage = pageNumber(params, 'itemPage')
  const itemStatus = queryValue(params, 'itemStatus')
  const itemType = queryValue(params, 'itemType')
  const previousQuery = state.query === undefined ? undefined : new URLSearchParams(state.query)
  const canPageEntries = !!previousQuery && itemStatus === queryValue(previousQuery, 'itemStatus') &&
    (detail?.task.detailMode === 'ITEMS' || itemType === queryValue(previousQuery, 'itemType'))

  useEffect(() => { setKeyword(filters(search).q) }, [pathname, search, hash])
  useEffect(() => {
    let active = true
    let controller: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined

    function update(patch: Partial<ReadState> | ((current: ReadState) => Partial<ReadState>)) {
      setReadState(previous => {
        const current = previous.path === pathnameKey ? previous : { path: pathnameKey, loading: true, error: '' }
        return { ...current, ...(typeof patch === 'function' ? patch(current) : patch) }
      })
    }
    async function refresh() {
      clearTimeout(timer)
      controller?.abort()
      if (document.visibilityState === 'hidden') return
      const request = new AbortController()
      controller = request
      const valid = () => active && !request.signal.aborted && document.visibilityState !== 'hidden'
      update({ loading: true })
      const params = new URLSearchParams(search)
      const filter = filters(search)
      let delay: number | undefined
      try {
        if (id) {
          const task = await backgroundTasks.detail(id, request.signal)
          if (!valid()) return
          update(current => {
            const previous = current.detail
            if (!previous || previous.task.detailMode !== task.detailMode) {
              return { query: undefined, detail: { task, failureReason: taskFailure(task) } }
            }
            const sameFailure = previous.task.status === task.status && previous.task.error === task.error && previous.task.execution?.reason === task.execution?.reason
            const failure = sameFailure ? previous : { failureReason: taskFailure(task), failureSong: undefined }
            return { detail: { ...previous, task, failureReason: failure.failureReason, failureSong: failure.failureSong } }
          })
          const detail = await readDetails(task, params, request.signal)
          if (!valid()) return
          const last = Math.max(0, Math.ceil((detail.items?.totalElements ?? detail.children?.totalElements ?? 0) / 20) - 1)
          if (pageNumber(params, 'itemPage') > last) {
            if (last) params.set('itemPage', String(last))
            else params.delete('itemPage')
            void navigate(url(pathname, params) + hash, { replace: true })
            return
          }
          update({ detail, detailObservedAt: detail.task.observedAt, query: search, loading: false, error: '' })
          if (activeTask(detail.task.status)) delay = 2000
        } else {
          const list = await backgroundTasks.list(filter, request.signal)
          if (!valid()) return
          const last = Math.max(0, Math.ceil(list.totalElements / 20) - 1)
          if (filter.page > last) {
            if (last) params.set('page', String(last))
            else params.delete('page')
            void navigate(url(pathname, params) + hash, { replace: true })
            return
          }
          update({ list, query: search, loading: false, error: '' })
          if (filter.view !== 'HISTORY') delay = 2000
        }
      } catch (failure) {
        if (!valid()) return
        update({ loading: false, error: failure instanceof Error ? failure.message : '读取后台任务失败' })
        delay = 5000
      } finally {
        if (delay && valid()) timer = setTimeout(() => { void refresh() }, delay)
      }
    }
    function visibility() {
      controller?.abort()
      clearTimeout(timer)
      if (document.visibilityState === 'hidden') update({ loading: false })
      else void refresh()
    }

    const location = pathname + search + hash
    if (lastLocation.current !== location) {
      lastLocation.current = location
      update({ error: '' })
    }
    document.addEventListener('visibilitychange', visibility)
    void refresh()
    return () => {
      active = false
      controller?.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [id, pathnameKey, pathname, search, hash, navigate, refreshKey, observedUpload])

  const refresh = () => setRefreshKey(value => value + 1)
  function change(query: Record<string, string | undefined>, refreshSame = false) {
    const next = new URLSearchParams(search)
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) next.delete(key)
      else next.set(key, value)
    }
    if (next.toString() !== params.toString()) void navigate(url(pathname, next) + hash, { replace: true })
    else if (refreshSame) refresh()
  }
  function childPath(childId: string) {
    const next = new URLSearchParams(params)
    if (id) next.set('fromBatch', id)
    for (const [from, key] of [['itemPage', 'batchPage'], ['itemStatus', 'batchStatus'], ['itemType', 'batchType']]) {
      const value = queryValue(next, from)
      if (value) next.set(key, value)
      else next.delete(key)
      next.delete(from)
    }
    return url(taskPath(childId), next)
  }
  function backPath() {
    const next = new URLSearchParams(params)
    for (const [from, key] of [['batchPage', 'itemPage'], ['batchStatus', 'itemStatus'], ['batchType', 'itemType']]) {
      const value = parent ? queryValue(next, from) : ''
      if (value) next.set(key, value)
      else next.delete(key)
      next.delete(from)
    }
    next.delete('fromBatch')
    return url(taskPath(parent || undefined), next)
  }
  const localUploads = id || filter.view === 'HISTORY' || filter.page || (filter.type && filter.type !== 'SHARE_IMPORT') ? [] : uploads.filter(upload => {
    const state = upload.controller ? 'RUNNING' : upload.error === '上传已取消' ? 'CANCELLED' : 'FAILED'
    return (!filter.status || filter.status === state) && (upload.source.name + upload.file.name).toLowerCase().includes(filter.q.toLowerCase())
  })
  const usingFilters = filter.q || filter.type || filter.status
  const priorRows = list || (matchesQuery && (detail?.items || detail?.children))
  function clearFilters() {
    setKeyword('')
    change({ q: undefined, type: undefined, status: undefined, page: undefined })
  }
  function clearKeyword() {
    setKeyword('')
    change({ q: undefined, page: undefined }, true)
    keywordInput.current?.focus()
  }

  return (
    <section className="grid gap-4">
      {id ? <TaskBack to={backPath()} batch={!!parent} /> : <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-3xl font-semibold">后台任务</h1><Button type="button" variant="outline" disabled={loading} onClick={refresh}><RefreshCw aria-hidden="true" />刷新</Button></header>}
      {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle><AlertDescription>{priorRows && <p>仍显示上次成功读取的结果。</p>}<Button type="button" size="sm" variant="outline" onClick={refresh}>{id && !detail ? '重新读取任务' : '重试'}</Button></AlertDescription></Alert>}
      {!id ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap gap-1" role="group" aria-label="任务记录范围">{Object.entries(ranges).map(([view, label]) => <Button key={view} type="button" variant={filter.view === view ? 'secondary' : 'ghost'} aria-pressed={filter.view === view} onClick={() => change({ view, page: undefined, status: undefined })}>{label}</Button>)}</div><span className="text-sm text-muted-foreground">历史保留 30 天</span></div>
          <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); change({ q: keyword.trim() || undefined, page: undefined }, true) }}>
            <div className="relative min-w-0 basis-52 grow">
              <input ref={keywordInput} type="search" maxLength={200} aria-label="搜索任务名称或编号" placeholder="搜索任务名称、歌曲或编号" className={field + ' w-full pr-12 [&::-webkit-search-cancel-button]:appearance-none'} value={keyword} onChange={event => setKeyword(event.target.value)} />
              {keyword && <Button type="button" variant="ghost" size="icon" className="absolute right-0 top-0 h-11" aria-label="清除搜索关键词" onClick={clearKeyword}><X aria-hidden="true" /></Button>}
            </div>
            <TaskListSelect value={filter.type} label="任务类型" empty="全部类型" options={typeNames} change={type => change({ type: type || undefined, page: undefined })} />
            <TaskListSelect value={filter.status} label="任务状态" empty="全部状态" options={statusNames} change={status => change({ status: status || undefined, page: undefined })} />
            <Button type="submit"><Search aria-hidden="true" />搜索</Button>
          </form>
          {!!localUploads.length && <LocalUploads items={localUploads} />}
          {loading && !list && <p className="py-8 text-center text-sm text-muted-foreground" role="status">正在读取后台任务…</p>}
          {!!list?.items.length && <TaskRows list={list} detailPath={value => url(taskPath(value), params)} />}
          {!loading && !error && !list?.items.length && !localUploads.length && <Card className="items-center px-4 py-8 text-center text-sm text-muted-foreground"><p>{usingFilters ? '没有符合筛选条件的任务' : filter.view === 'ACTIVE' ? '当前没有未完成的任务' : '暂无任务历史'}</p>{usingFilters && <Button type="button" variant="outline" onClick={clearFilters}>清除筛选</Button>}</Card>}
          {listTotal !== undefined && <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>共 {listTotal.toLocaleString()} 个批次</span><TaskPagination page={filter.page} total={listTotal} onChange={page => change({ page: page ? String(page) : undefined })} /></div>}
        </>
      ) : detail ? (
        <TaskDetailView detail={detail} filters={{ status: itemStatus, type: itemType, page: currentPage, canPage: canPageEntries, onChange: change }} toChild={childPath} refresh={refresh} loading={loading} entriesCurrent={matchesQuery} />
      ) : loading && <p className="py-8 text-center text-sm text-muted-foreground" role="status">正在读取任务详情…</p>}
      {observed && <p className="text-xs text-muted-foreground">最近读取：{date(observed)}{error && ' · 读取失败，等待重试'}</p>}
    </section>
  )
}
