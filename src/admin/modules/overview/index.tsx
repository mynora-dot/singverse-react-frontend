import { ArrowRight, ArrowUpRight, ClipboardCheck, Clock3, Cpu, Download, FolderOpen, Headphones, LibraryBig, MessageSquare, Mic, Plus, RefreshCw, WandSparkles } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { AdminPage, SearchToolbar } from '@/components/admin'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { SongCover } from '@/components/song-cover'
import type { Account } from '@/lib/auth'
import { useAdminAccount } from '../../admin-shell'
import { songArtists, songTitle } from '../../songs-api'
import { useVisiblePolling } from '../../use-visible-polling'
import { backgroundTasks, type TaskPage } from '../background-tasks/api'
import { progressText, statusNames } from '../background-tasks/presentation'
import { classification } from '../classification/api'
import { loadOverview, type AdminOverview } from './api'

const shortcuts = [
  { title: '添加来源', detail: '连接新的歌曲目录', to: '/library/media?add=LOCAL', icon: Plus },
  { title: '扫描来源', detail: '选择要扫描的目录', to: '/library/media', icon: FolderOpen },
  { title: '下载歌曲', detail: '搜索平台曲目', to: '/library/downloads', icon: Download },
  { title: '创建歌单', detail: '选歌并编排顺序', to: '/library/playlists?create=1', icon: LibraryBig },
  { title: '整理歌曲信息', detail: '匹配歌手与封面', to: '/library/songs/metadata', icon: WandSparkles },
  { title: '原唱与伴奏', detail: '分离和处理音轨', to: '/library/audio-processing', icon: Headphones },
]

const fmt = (value: number) => value.toLocaleString('zh-CN')
type Resource<T> = { state: 'loading' | 'ready' | 'error'; value?: T; error?: string }
type OverviewResource = Resource<AdminOverview> & { revision: number }
type Todo = { key: string; level?: 'danger' | 'warn'; title: string; detail?: string; action: string; to: string }
type TaskPreview = Pick<TaskPage, 'items' | 'totalElements'>

function readBlock<K extends keyof AdminOverview>(overview: AdminOverview | undefined, name: K): AdminOverview[K] | null {
  return overview && !Object.hasOwn(overview.errors, name) ? overview[name] ?? null : null
}

function todosFor(overview: AdminOverview | undefined, account: Account): Todo[] {
  const result: Todo[] = []
  const sources = readBlock(overview, 'sources')
  const library = readBlock(overview, 'library')
  const review = readBlock(overview, 'review')
  if (account.defaultPassword) result.push({ key: 'password', level: 'danger', title: '仍在使用默认密码', action: '修改密码', to: '/system/parameters' })
  if (sources?.total === 0) result.push({ key: 'no-source', title: '还没有添加来源', action: '添加来源', to: '/library/media?add=LOCAL' })
  if (sources && sources.failedTotal > 0) {
    const names = sources.failed.map(item => item.name).join('、')
    const single = sources.failedTotal === 1 ? sources.failed[0] : undefined
    result.push({ key: 'scan', level: 'warn', title: `${fmt(sources.failedTotal)} 个媒体库最近扫描失败`,
      detail: names && (sources.failedTotal > sources.failed.length ? names + '等' : names), action: '查看媒体库',
      to: single ? '/library/media?' + new URLSearchParams({ source: single.id }) : '/library/media' })
  }
  if (library && library.reviewSongs > 0) result.push({ key: 'review', title: `${fmt(library.reviewSongs)} 首文件名识别不完整`, action: '查看识别结果', to: '/library/songs?status=REVIEW' })
  const batch = review?.metadataBatch
  if (batch && batch.review > 0) result.push({ key: 'metadata', title: `${fmt(batch.review)} 首平台匹配待审核`, action: '去审核', to: `/library/songs/metadata?batch=${encodeURIComponent(batch.id)}&status=REVIEW` })
  const classification = review?.classification
  if (classification && classification.reviewItems > 0) {
    const to = classification.latestTaskId ? '/library/classification?' + new URLSearchParams({ task: classification.latestTaskId }) : '/library/classification'
    result.push({ key: 'classification', title: `${fmt(classification.reviewItems)} 首分类建议待确认`, action: '去确认', to })
  }
  if (review && review.missingFeedbackPending > 0) result.push({ key: 'missing', title: `${fmt(review.missingFeedbackPending)} 条缺歌心愿待处理`, action: '查看心愿', to: '/library/missing-feedback' })
  if (!account.mfaEnabled) result.push({ key: 'mfa', title: '未开启二次验证', action: '去开启', to: '/system/parameters' })
  return result
}

function Panel({ title, children, link, regionLabel, busy }: {
  title: string
  children: ReactNode
  link?: { to: string; text: string }
  regionLabel?: string
  busy?: boolean
}) {
  const titleId = useId()
  return (
    <Card className="min-w-0 gap-2.5 rounded-[0.625rem] py-3 shadow-none" role="region" aria-labelledby={regionLabel ? undefined : titleId} aria-label={regionLabel} aria-busy={busy}>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4">
        <CardTitle id={titleId} className="text-base">{title}</CardTitle>
        {link && <Button asChild variant="ghost" size="sm"><Link to={link.to}>{link.text}<ArrowRight aria-hidden="true" /></Link></Button>}
      </CardHeader>
      <CardContent className="min-w-0 px-3 sm:px-4">{children}</CardContent>
    </Card>
  )
}

export function OverviewView() {
  const account = useAdminAccount()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [overview, setOverview] = useState<OverviewResource>({ state: 'loading', revision: 0 })
  const [tasks, setTasks] = useState<Resource<TaskPreview>>({ state: 'loading' })
  const [overviewRequest, setOverviewRequest] = useState(0)
  const [tasksRequest, setTasksRequest] = useState(0)
  const [openingReview, setOpeningReview] = useState(false)
  const [reviewError, setReviewError] = useState('')
  const reviewRequest = useRef<AbortController>(null)
  const refreshOverview = () => setOverviewRequest(value => value + 1)
  const refreshTasks = () => setTasksRequest(value => value + 1)
  function refresh() {
    refreshOverview()
    refreshTasks()
  }

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setOverview(previous => ({ ...previous, state: 'loading', error: undefined }))
    void loadOverview(signal).then(result => {
      if (!signal.aborted) setOverview({ state: 'ready', value: result, revision: overviewRequest })
    }, reason => {
      if (!signal.aborted) setOverview(previous => ({ ...previous, state: 'error', error: reason instanceof Error ? reason.message : '读取失败' }))
    })
    return () => controller.abort()
  }, [overviewRequest])
  useEffect(() => () => reviewRequest.current?.abort(), [])

  useVisiblePolling(async signal => {
    setTasks(previous => ({ state: 'loading', value: previous.value }))
    try {
      const response = await backgroundTasks.list({ view: 'ACTIVE', type: '', status: '', q: '', page: 0, size: 3 }, signal)
      if (!signal.aborted) setTasks({ state: 'ready', value: response })
    } catch (reason) {
      if (!signal.aborted) setTasks(previous => ({ state: 'error', value: previous.value, error: reason instanceof Error ? reason.message : '读取失败' }))
    }
  }, 10_000, `${account.username}:${tasksRequest}`)

  const data = overview.value
  const loading = overview.state === 'loading'
  const library = readBlock(data, 'library')
  const sources = readBlock(data, 'sources')
  const recent = readBlock(data, 'recentSongs')?.slice(0, 6)
  const playlists = readBlock(data, 'playlists')
  const readiness = readBlock(data, 'readiness')
  const playback = readBlock(data, 'playback30d')
  const taskSnapshot = readBlock(data, 'tasks')
  // The aggregate can finish later while carrying an older task view.
  const visibleTasks = tasks.value ?? (taskSnapshot ? { items: taskSnapshot.items, totalElements: taskSnapshot.activeTotal } : undefined)
  const todos = todosFor(data, account)
  const severityRank: Record<NonNullable<Todo['level']> | 'normal', number> = { danger: 0, warn: 1, normal: 2 }
  const orderedTodos = [...todos].sort((a, b) => severityRank[a.level ?? 'normal'] - severityRank[b.level ?? 'normal'])
  const failedSections = loading ? 0 : [library, sources, readBlock(data, 'review')].filter(item => !item).length

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const params = new URLSearchParams({ lens: 'songs' })
    if (search.trim()) params.set('search', search.trim())
    void navigate({ pathname: '/library/songs', search: params.toString() })
  }

  async function openClassificationReview() {
    if (reviewRequest.current) return
    const request = new AbortController()
    reviewRequest.current = request
    setOpeningReview(true)
    setReviewError('')
    try {
      // The overview counts review items in the latest 100 classification tasks.
      for (let page = 0; page < 5; page++) {
        const records = await classification.tasks(page, request.signal)
        if (request.signal.aborted) return
        const task = records.find(record => (record.counts.REVIEW ?? 0) > 0)
        if (task) {
          void navigate('/library/classification?' + new URLSearchParams({ task: task.id }))
          return
        }
        if (records.length < 20) break
      }
      setReviewError('当前已没有待确认的分类建议')
      refreshOverview()
    } catch (reason) {
      if (!request.signal.aborted) setReviewError(reason instanceof Error ? reason.message : '暂时无法查找待确认的分类任务')
    } finally {
      reviewRequest.current = null
      if (!request.signal.aborted) setOpeningReview(false)
    }
  }

  function todoAction(todo: Todo, primary: boolean) {
    const variant = primary ? 'outline' : 'ghost'
    const size = primary ? 'default' : 'sm'
    if (todo.key !== 'classification') return <Button asChild variant={variant} size={size}><Link to={todo.to}>{todo.action}{!primary && <ArrowRight aria-hidden="true" />}</Link></Button>
    return <div className="grid gap-1">
      <Button asChild variant={variant} size={size}>
        <Link to={todo.to} aria-busy={openingReview} onClick={event => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          void openClassificationReview()
        }}>
          {openingReview ? '正在查找待确认任务…' : todo.action}{!primary && <ArrowRight aria-hidden="true" />}
        </Link>
      </Button>
      {reviewError && <div className="flex flex-wrap items-center gap-2 text-sm wrap-anywhere">
        <p role="alert" className="text-destructive">{reviewError}</p>
        <Button asChild size="sm" variant="ghost"><Link to={todo.to}>直接打开歌曲分类</Link></Button>
      </div>}
    </div>
  }

  return (
    <AdminPage className="gap-3 sm:gap-5">
      {overview.state === 'error' && (
        <Alert>
          <AlertTitle>{data ? '曲库概览更新失败，正在显示上次读取的结果' : '曲库概览暂时无法读取'}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2">{overview.error}<Button type="button" variant="ghost" size="sm" onClick={refreshOverview}>重新读取</Button></AlertDescription>
        </Alert>
      )}
      <div className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
        <Card className="min-w-0 gap-2.5 rounded-[0.625rem] py-3 shadow-none" role="region" aria-labelledby="overview-title">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl" id="overview-title">曲库概览</h1>
            <Button variant="ghost" size="sm" type="button" disabled={loading} aria-label="刷新曲库概览" onClick={refresh}>
              <RefreshCw aria-hidden="true" className={loading ? 'motion-safe:animate-spin' : ''} />刷新
            </Button>
          </CardHeader>
          <CardContent className="min-w-0 px-3 sm:px-4">
            <SearchToolbar searchLabel="搜索家庭曲库" label="搜索家庭曲库中的歌曲或歌手" placeholder="歌名、歌手"
              value={search} onChange={setSearch} maxLength={500} submitLabel="搜索曲库" onSubmit={submitSearch} />
            <div className="mt-2 flex flex-wrap items-center gap-x-2.5 text-sm text-muted-foreground" aria-busy={loading}>
              {library ? <><strong className="text-foreground">{fmt(library.formalSongs)} 首歌曲</strong><span>快速检索家庭曲库</span></> :
                <span role={loading ? 'status' : undefined}>{loading ? '正在读取曲库…' : '歌曲数量读取失败'}</span>}
              {sources && <Button asChild variant="ghost" size="sm" className="ml-auto"><Link to="/library/media">{fmt(sources.total)} 个媒体来源<ArrowRight aria-hidden="true" /></Link></Button>}
            </div>
          </CardContent>
        </Card>
        <section className="flex min-w-0 flex-wrap items-center justify-between gap-2.5 rounded-[0.625rem] border border-primary/20 bg-gradient-to-br from-secondary/75 via-card to-card p-3 md:grid md:content-center md:justify-items-start md:p-4" aria-labelledby="overview-family-title">
          <div className="grid gap-0.5">
            <h2 className="flex items-center gap-2 font-semibold sm:text-lg" id="overview-family-title"><Mic className="size-4 text-primary" aria-hidden="true" />客厅点歌</h2>
            <p className="text-xs text-muted-foreground">电视大屏与手机扫码点播入口</p>
          </div>
          <Button asChild variant="outline" size="sm"><a href="/party/" target="_blank" rel="noopener">打开亲友点歌<ArrowUpRight aria-hidden="true" /></a></Button>
        </section>
      </div>
      <div className="grid grid-cols-2 overflow-hidden rounded-[0.625rem] border border-border bg-card sm:grid-cols-4" aria-label="曲库核心指标">
        <div className="grid min-w-0 gap-0.5 border-border px-3 py-2.5 even:border-l [&:nth-child(n+3)]:border-t sm:border-t-0 sm:[&:nth-child(n+3)]:border-t-0 sm:[&:nth-child(n+2)]:border-l">
          <span className="text-xs text-muted-foreground">正式歌曲</span>
          <strong className="text-xl font-semibold tabular-nums sm:text-2xl">{library ? fmt(library.formalSongs) : loading ? '…' : '—'}</strong>
          <span className="text-xs text-muted-foreground">{library ? `${fmt(library.formalVariants)} 个媒体版本` : '曲库统计'}</span>
        </div>
        <div className="grid min-w-0 gap-0.5 border-border px-3 py-2.5 even:border-l [&:nth-child(n+3)]:border-t sm:border-t-0 sm:[&:nth-child(n+3)]:border-t-0 sm:[&:nth-child(n+2)]:border-l">
          <span className="text-xs text-muted-foreground">媒体文件</span>
          <strong className="text-xl font-semibold tabular-nums sm:text-2xl">{library ? fmt(library.totalSongs) : loading ? '…' : '—'}</strong>
          <span className="text-xs text-muted-foreground">{sources ? `${fmt(sources.total)} 个媒体来源` : '媒体来源'}</span>
        </div>
        <div className="grid min-w-0 gap-0.5 border-border px-3 py-2.5 even:border-l [&:nth-child(n+3)]:border-t sm:border-t-0 sm:[&:nth-child(n+3)]:border-t-0 sm:[&:nth-child(n+2)]:border-l">
          <span className="text-xs text-muted-foreground">待处理事项</span>
          <strong className="text-xl font-semibold tabular-nums sm:text-2xl">{loading && !data ? '…' : fmt(orderedTodos.length)}</strong>
          <span className="text-xs text-muted-foreground">{orderedTodos.length ? '建议优先核对' : '当前无待办'}</span>
        </div>
        <div className="grid min-w-0 gap-0.5 border-border px-3 py-2.5 even:border-l [&:nth-child(n+3)]:border-t sm:border-t-0 sm:[&:nth-child(n+3)]:border-t-0 sm:[&:nth-child(n+2)]:border-l">
          <span className="text-xs text-muted-foreground">近 30 天点播</span>
          <strong className="text-xl font-semibold tabular-nums sm:text-2xl">{playback ? fmt(playback.totalPlays) : loading ? '…' : '—'}</strong>
          <span className="text-xs text-muted-foreground">客厅与管理端播放</span>
        </div>
      </div>
      <nav aria-labelledby="overview-shortcuts" className="grid gap-2">
        <h2 className="font-semibold" id="overview-shortcuts">常用功能</h2>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          {shortcuts.map(({ title, detail, to, icon: Icon }) => (
            <Link key={to} to={to} className="flex min-w-0 items-center gap-1.5 rounded-[0.625rem] border border-border bg-card px-2 py-2 hover:border-primary sm:gap-2 sm:px-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-md bg-secondary text-primary sm:size-8"><Icon className="size-4 sm:size-5" aria-hidden="true" /></span>
              <span className="grid min-w-0 gap-1"><strong className="text-sm wrap-anywhere">{title}</strong><small className="text-[11px] text-muted-foreground wrap-anywhere sm:text-xs">{detail}</small></span>
            </Link>
          ))}
        </div>
      </nav>

      <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,20rem)]">
        <div className="grid min-w-0 content-start gap-3">
          {(orderedTodos.length > 0 || loading || failedSections > 0) && (
            <Panel title="待办事项">
              {loading && !orderedTodos.length && <p role="status" className="text-sm text-muted-foreground">正在读取曲库待办…</p>}
              {!loading && !orderedTodos.length && failedSections > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 px-3 py-2">
                  <div className="flex items-center gap-2.5">
                    <ClipboardCheck className="size-5 text-primary" aria-hidden="true" />
                    <h3 className="font-semibold">待办状态暂时无法读取</h3>
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={refresh}>重新读取</Button>
                </div>
              )}
              {orderedTodos.length > 0 && (
                <ul className="divide-y divide-border">{orderedTodos.map((todo, index) => (
                  <li key={todo.key} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <span className={`size-2 shrink-0 rounded-full ${todo.level === 'danger' ? 'bg-destructive' : todo.level === 'warn' ? 'bg-warning' : 'bg-primary'}`} aria-hidden="true" />
                    <div className="min-w-0 grow"><strong className="text-sm">{todo.title}</strong>{todo.detail && <p className="text-sm text-muted-foreground wrap-anywhere">{todo.detail}</p>}</div>
                    {todoAction(todo, index === 0)}
                  </li>
                ))}</ul>
              )}
              {failedSections > 0 && <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">有 {failedSections} 项状态读取失败，待办可能不完整。<Button type="button" variant="ghost" size="sm" onClick={refresh}>重新读取</Button></div>}
            </Panel>
          )}
          <Panel title="最近入库" link={{ to: '/library/songs?lens=songs', text: '打开曲库' }} busy={loading}>
            {recent === undefined && loading && <div className="grid grid-cols-3 gap-3 sm:grid-cols-6" role="status" aria-label="正在读取最近入库">
              {Array.from({ length: 6 }, (_, index) => <div key={index} className="aspect-square rounded-lg bg-muted motion-safe:animate-pulse" />)}
            </div>}
            {!loading && recent === undefined && <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><p>最近入库暂时无法读取</p><Button type="button" variant="ghost" onClick={refreshOverview}>重新读取</Button></div>}
            {recent?.length === 0 && <div className="flex flex-wrap items-center gap-2 text-muted-foreground"><p>暂无歌曲</p><Button asChild><Link to="/library/media?add=LOCAL">连接歌曲来源</Link></Button></div>}
            {!!recent?.length && <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
              {recent.map(song => {
                const title = songTitle(song)
                return <Link key={song.id} to={`/library/songs?${new URLSearchParams({ lens: 'songs', detailSongId: song.id })}`}
                  className="grid min-w-0 gap-1 rounded-lg hover:text-primary" aria-label={`查看歌曲：${title}`}>
                  <SongCover key={overview.revision} songId={song.id} title={title} metadata={song.metadata ?? null} refresh={overview.revision} className="mb-1 aspect-square size-auto w-full rounded-lg" />
                  <strong className="truncate text-sm" title={title}>{title}</strong>
                  <span className="truncate text-xs text-muted-foreground">{songArtists(song).join('、') || '歌手待补充'}</span>
                </Link>
              })}
            </div>}
          </Panel>
          {!!playlists?.length && <Panel title="共享歌单" link={{ to: '/library/playlists', text: '全部歌单' }}>
            <div className="grid gap-2 md:grid-cols-2">{playlists.map(list => (
              <Link to="/library/playlists" key={list.id} className="flex min-w-0 items-center gap-2 rounded-md px-2 py-2 hover:bg-muted/40">
                <LibraryBig className="size-5 shrink-0 text-primary" aria-hidden="true" />
                <div className="min-w-0 grow"><strong className="block text-sm wrap-anywhere">{list.name}</strong><small className="text-muted-foreground">{fmt(list.count)} 首歌曲</small></div>
                <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
              </Link>
            ))}</div>
          </Panel>}
        </div>
        <aside className="grid min-w-0 content-start gap-3" aria-label="任务与服务状态">
          <Panel title="运行任务" link={{ to: '/system/tasks', text: '全部任务' }}>
            <div aria-label="进行中的后台任务" aria-busy={tasks.state === 'loading'} className="grid gap-2">
              {tasks.state === 'loading' && !visibleTasks && <p role="status" className="text-sm text-muted-foreground">正在读取任务…</p>}
              {tasks.state === 'error' && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{visibleTasks?.totalElements ? '任务列表更新失败，正在显示最近结果' : '暂时无法读取任务'}<Button type="button" variant="ghost" size="sm" onClick={refreshTasks}>重试</Button></div>}
              {tasks.state !== 'error' && visibleTasks?.totalElements === 0 && <p className="text-sm text-muted-foreground">暂无运行任务</p>}
              {!!visibleTasks?.totalElements && <p className="text-sm text-muted-foreground">{fmt(visibleTasks.totalElements)} 项进行中</p>}
              {visibleTasks?.items.slice(0, 3).map(task => (
                <Link key={task.id} to={`/system/tasks/${encodeURIComponent(task.id)}`} className="flex min-w-0 items-center gap-2 rounded-md px-2 py-2 hover:bg-muted/40">
                  <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                  <span className="grid min-w-0 grow gap-1"><strong className="text-sm wrap-anywhere">{task.name}</strong>
                    <small className="text-xs text-muted-foreground">{statusNames[task.status] ?? task.status}，{progressText(task)}</small></span>
                  <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                </Link>
              ))}
            </div>
          </Panel>
          <Panel title="服务状态" regionLabel="计算与 AI 就绪状态">
            <div className="grid gap-2">
              {readiness ? (
                <>
                  <Button asChild variant="ghost" size="sm" className="justify-between"><Link to="/system/compute"><span className="flex items-center gap-2"><Cpu className="size-4" aria-hidden="true" />{readiness.compute.configured ? `计算节点 ${readiness.compute.mode || '已配置'}` : '计算节点未配置，去设置'}</span><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${readiness.compute.configured ? 'bg-success' : 'bg-warning'}`} /></Link></Button>
                  <Button asChild variant="ghost" size="sm" className="justify-between"><Link to="/system/ai"><span className="flex items-center gap-2"><MessageSquare className="size-4" aria-hidden="true" />{readiness.ai.configured ? `AI 已启用 ${readiness.ai.enabledFeatures.length} 项能力` : 'AI 未配置，去设置'}</span><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${readiness.ai.configured ? 'bg-success' : 'bg-warning'}`} /></Link></Button>
                </>
              ) : <p className="text-sm text-muted-foreground" role={loading ? 'status' : undefined}>{loading ? '正在读取服务状态…' : '节点与 AI 状态读取失败'}</p>}
              {playback && <Button asChild variant="ghost" className="justify-start"><Link to="/library/playback-history"><Clock3 aria-hidden="true" />近 30 天 {fmt(playback.totalPlays)} 次播放</Link></Button>}
            </div>
          </Panel>
        </aside>
      </div>
    </AdminPage>
  )
}
