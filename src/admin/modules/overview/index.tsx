import { ArrowRight, ArrowUpRight, Clock3, Cpu, Disc3, Download, Heart, LibraryBig, ListChecks, Mic, Monitor, Play, Plus, QrCode, Sparkles } from 'lucide-react'
import { QRCodeCanvas } from '@rc-component/qrcode'
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { AdminPage, StatusDot } from '@/components/admin'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'
import { SongCover } from '@/components/song-cover'
import { reachableOrigin } from '@/downloads/api'
import { useAdminAccount } from '../../admin-shell'
import { reviewInboxPath } from '../../navigation'
import { toPlayerSong, useAdminPlayer } from '../../player/admin-player'
import { isAudioSong } from '../../player/playback-controller'
import { usePlaySongById } from '../../player/use-play-song-by-id'
import { songArtists, songTitle } from '../../songs-api'
import { useVisiblePolling } from '../../use-visible-polling'
import { backgroundTasks, type TaskPage } from '../background-tasks/api'
import { progressText, statusNames } from '../background-tasks/presentation'
import { playbackHistory, type PopularSong } from '../playback-history/api'
import { LivingTelevisionStatus } from '../playback-history/living-status'
import { loadOverview, type AdminOverview } from './api'
import './overview.css'

const SongDetailRoute = lazy(async () => ({ default: (await import('../song-detail/song-detail-route')).SongDetailRoute }))
const fmt = (value: number) => value.toLocaleString('zh-CN')
type Resource<T> = { data?: T; error: string }

function useOverviewBlock<T>(load: (signal: AbortSignal) => Promise<T>, scope: string, interval: number) {
  const [state, setState] = useState<Resource<T>>({ error: '' })
  const [attempt, setAttempt] = useState(0)
  useVisiblePolling(async signal => {
    try {
      const data = await load(signal)
      if (!signal.aborted) setState({ data, error: '' })
    } catch (reason) {
      if (!signal.aborted) setState(previous => ({ ...previous, error: reason instanceof Error ? reason.message : '读取失败' }))
    }
  }, interval, scope + ':' + attempt)
  return { ...state, retry: () => setAttempt(value => value + 1) }
}

function Section({ title, to, action, children }: { title: string; to?: string; action?: string; children: ReactNode }) {
  return <section aria-label={title} className="sv-overview-section">
    <header className="sv-overview-heading"><h2>{title}</h2>{to && <Link to={to}>{action ?? '查看全部'}<ArrowRight aria-hidden="true" /></Link>}</header>
    {children}
  </section>
}

function Retry({ text, retry }: { text: string; retry: () => void }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-muted-foreground" role="status">
    <span className="wrap-anywhere">{text}</span><Button type="button" variant="ghost" size="sm" onClick={retry}>重试</Button>
  </div>
}

function TaskPreview({ taskRead, snapshot }: { taskRead: Resource<TaskPage> & { retry: () => void }; snapshot: AdminOverview['tasks'] }) {
  const result = taskRead.data ?? (snapshot ? { items: snapshot.items, totalElements: snapshot.activeTotal } : undefined)
  return <Section title="运行中任务" to="/system/tasks">
    {taskRead.error && <Retry text={taskRead.error} retry={taskRead.retry} />}
    {!result && !taskRead.error && <p className="text-sm text-muted-foreground" role="status">正在读取任务…</p>}
    {result?.totalElements === 0 && <p className="text-sm text-muted-foreground">暂无运行任务</p>}
    {result?.items.slice(0, 3).map(task => <Link key={task.id} className="sv-overview-line" to={'/system/tasks/' + encodeURIComponent(task.id)}>
      <Clock3 className="size-4 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0 grow"><strong className="block truncate">{task.name}</strong>
        <small>{statusNames[task.status] ?? task.status} · {progressText(task)}</small></div>
      {typeof task.progress?.percent === 'number' && <Progress value={task.progress.percent} max={100} aria-label={task.name + '进度'} />}
    </Link>)}
  </Section>
}

function PartyQr() {
  const origin = window.location.origin
  const url = new URL('/party/', origin).href
  return <Dialog>
    <DialogTrigger asChild>
      <Button type="button" variant="outline" size="icon" className="sv-overview-qr-button" aria-label="手机扫码点歌" title="手机扫码点歌">
        <QrCode aria-hidden="true" />
      </Button>
    </DialogTrigger>
    <DialogContent className="sv-admin-compact-dialog max-w-[390px]" header={<DialogHeader>
      <DialogTitle>手机扫码点歌</DialogTitle>
      <DialogDescription>扫码打开亲友点歌页。亲友首次加入场次时，请扫描电视上显示的邀请二维码。</DialogDescription>
    </DialogHeader>}>
      <figure className="grid justify-items-center gap-3 text-center">
        <QRCodeCanvas value={url} size={192} level="M" marginSize={4} role="img" aria-label="亲友点歌页二维码" className="rounded-lg border border-border" />
        <figcaption className="min-w-0 wrap-anywhere text-sm text-primary">
          <a href={url} target="_blank" rel="noopener" className="rounded-sm underline-offset-4 hover:underline">{url}</a>
        </figcaption>
      </figure>
      {!reachableOrigin(origin) && <p className="text-center text-sm text-muted-foreground">
        当前使用本机地址。请通过手机可访问的 NAS 地址打开管理端后扫码。
      </p>}
    </DialogContent>
  </Dialog>
}

export function OverviewView() {
  const account = useAdminAccount()
  const { play } = useAdminPlayer()
  const byId = usePlaySongById()
  const [query, setQuery] = useSearchParams()
  const detailId = query.get('detailSongId') ?? ''
  const overview = useOverviewBlock(loadOverview, account.username, 60_000)
  const tasks = useOverviewBlock(signal => backgroundTasks.list({ view: 'ACTIVE', type: '', status: '', q: '', page: 0, size: 3 }, signal), account.username, 10_000)
  const popular = useOverviewBlock(async signal => (await playbackHistory.popular({ period: '30d', size: 5 }, signal)).items, account.username, 60_000)
  const [opener, setOpener] = useState<HTMLAnchorElement>()
  useEffect(() => { if (!detailId) setOpener(undefined) }, [detailId])

  const data = overview.data
  const { library, sources, playback30d: playback, readiness, review, recentSongs, playlists } = data ?? {}
  const recent = recentSongs?.slice(0, 3)
  const failedSource = sources?.failedTotal === 1 ? sources.failed[0] : undefined
  const todos = [
    account.defaultPassword && { label: '仍在使用默认密码', to: '/system/parameters', tone: 'danger' },
    !!sources?.failedTotal && { label: fmt(sources.failedTotal) + ' 个来源扫描失败', to: failedSource ? '/library/media?' + new URLSearchParams({ source: failedSource.id }) : '/library/media', tone: 'warning' },
    !!library?.reviewSongs && { label: fmt(library.reviewSongs) + ' 首文件名待复核', to: '/library/songs?status=REVIEW' },
    !!review?.metadataBatch?.review && { label: fmt(review.metadataBatch.review) + ' 首资料待核对', to: '/library/songs/metadata?' + new URLSearchParams({ batch: review.metadataBatch.id, status: 'REVIEW' }) },
    !!review?.classification.reviewItems && { label: fmt(review.classification.reviewItems) + ' 条分类待确认', to: '/library/classification?' + new URLSearchParams({ task: review.classification.latestTaskId }) },
    !!review?.missingFeedbackPending && { label: fmt(review.missingFeedbackPending) + ' 条缺歌心愿', to: '/library/missing-feedback' },
  ].filter(item => item !== false)
  const popularItems: PopularSong[] = [...(popular.data ?? [])].sort((a, b) => b.playCount - a.playCount)

  function detailLink(id: string) {
    return '/overview?' + new URLSearchParams({ detailSongId: id })
  }

  return <AdminPage className="sv-overview" aria-label="家庭音乐概览">
    {overview.error && <Retry text={overview.error} retry={overview.retry} />}
    <div className="sv-overview-top">
      <Section title="最近入库" to="/library/songs?lens=songs" action="打开曲库">
        <div className="sv-overview-recent-body">
          {data && !recent && <Retry text="暂时无法读取最近入库" retry={overview.retry} />}
          {!data && !overview.error && <div className="sv-overview-recent-grid" role="status" aria-label="正在读取最近入库">
            {Array.from({ length: 3 }, (_, index) => <div className="sv-skeleton aspect-video rounded-[14px]" key={index} />)}
          </div>}
          {recent?.length === 0 && <div className="sv-overview-empty"><Disc3 aria-hidden="true" /><p>曲库暂无歌曲</p>
            <Button asChild variant="outline" size="sm"><Link to="/library/media?add=LOCAL"><Plus aria-hidden="true" />添加来源</Link></Button></div>}
          {!!recent?.length && <div className="sv-overview-recent-grid">
            {recent.map(song => {
              const current = toPlayerSong(song)
              const video = !isAudioSong(current)
              const title = songTitle(song)
              return <article key={song.id} className="sv-overview-recent-card">
                <button className="sv-overview-cover" data-audio={!video || undefined} type="button" aria-label={'立即点唱 ' + title} onClick={() => play(current)}>
                  <SongCover songId={song.id} title={title} metadata={song.metadata} ambient={!video} className={video ? 'size-full rounded-none' : 'h-full w-auto aspect-square rounded-none'} />
                  {(current.specs || video) && <span className={'sv-media-spec ' + (video ? 'is-video' : '')}>{current.specs || 'MV'}</span>}
                  <span className="sv-overview-play"><Play fill="currentColor" aria-hidden="true" />立即点唱</span>
                </button>
                <div className="sv-overview-caption">
                  <Link to={detailLink(song.id)} onClick={event => setOpener(event.currentTarget)} className="truncate rounded-sm text-sm font-semibold hover:text-primary" title={title}>{title}</Link>
                  <p className="truncate text-xs text-muted-foreground">{songArtists(song).join(' / ') || '未知歌手'}</p>
                </div>
              </article>
            })}
          </div>}
        </div>
      </Section>
      <Section title="客厅大屏与亲友点歌">
        <div className="sv-overview-living">
          <div className="sv-overview-living-status">
            <div className="sv-overview-living-icon"><Monitor size={20} aria-hidden="true" /></div>
            <LivingTelevisionStatus detailed />
            <PartyQr />
          </div>
          <div className="sv-overview-living-actions">
            <Button asChild size="sm">
              <a href="/party/" target="_blank" rel="noopener"><Mic aria-hidden="true" />打开亲友点歌<ArrowUpRight aria-hidden="true" /></a>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to="/library/playback-history">客厅状态<ArrowRight aria-hidden="true" /></Link>
            </Button>
          </div>
        </div>
      </Section>
    </div>
    <div className="sv-metric-strip" aria-label="曲库核心指标">
      <Link to="/library/songs?lens=formal"><span>正式歌曲 / 媒体版本</span><strong>{library ? fmt(library.formalSongs) : '—'} <small>{library ? fmt(library.formalVariants) + ' 个版本' : ''}</small></strong></Link>
      <Link to="/library/media"><span>媒体文件 / 来源</span><strong>{library ? fmt(library.totalSongs) : '—'} <small>{sources ? fmt(sources.total) + ' 个来源' : ''}</small></strong></Link>
      <Link to="/library/playback-history"><span>近 30 天点播</span><strong>{playback ? fmt(playback.totalPlays) : '—'} <small>{playback ? fmt(playback.effectivePlays) + ' 次有效' : ''}</small></strong></Link>
      <div><span>算力与 AI 就绪</span><div className="sv-overview-readiness">
        <Link to="/system/compute"><Cpu aria-hidden="true" /><StatusDot tone={readiness?.compute.configured ? 'success' : 'warning'}>{readiness?.compute.configured ? '算力就绪' : '算力设置'}</StatusDot></Link>
        <Link to="/system/ai"><Sparkles aria-hidden="true" /><StatusDot tone={readiness?.ai.configured ? 'success' : 'warning'}>{readiness?.ai.configured ? 'AI 就绪' : 'AI 设置'}</StatusDot></Link>
      </div></div>
    </div>
    {data && (!library || !sources || !readiness || !review || !playback) && <Retry text="部分概览数据暂时无法读取" retry={overview.retry} />}
    {!!todos.length && <nav className="sv-overview-todos" aria-label="待处理事项">
      {todos.map(todo => <Link key={todo.to} data-tone={todo.tone} to={todo.to}><i aria-hidden="true" />{todo.label}<ArrowRight aria-hidden="true" /></Link>)}
    </nav>}
    <nav className="sv-overview-shortcuts" aria-label="曲库快捷操作">
      <Link to="/library/media?add=LOCAL"><Plus aria-hidden="true" />添加来源</Link>
      <Link to="/library/downloads"><Download aria-hidden="true" />在线搜歌</Link>
      <Link to="/library/playlists?create=1"><LibraryBig aria-hidden="true" />创建歌单</Link>
      <Link to={reviewInboxPath}><ListChecks aria-hidden="true" />整理曲库</Link>
    </nav>
    <div className="sv-overview-bottom">
      <Section title="家庭常唱排行" to="/library/playback-history">
        {popular.error && <Retry text={popular.error} retry={popular.retry} />}
        {byId.error && <p role="alert" className="text-sm text-destructive">{byId.error}</p>}
        {!popular.data && !popular.error && <p className="text-sm text-muted-foreground" role="status">正在读取热唱排行…</p>}
        {popular.data?.length === 0 && <p className="sv-overview-rank-empty">近 30 天暂无点唱记录</p>}
        {!!popularItems.length && <ol className="sv-overview-ranking">{popularItems.map((song, index) => <li className="sv-overview-line" key={song.songId}>
          <span className="sv-overview-rank">{index + 1}</span><SongCover songId={song.songId} title={song.title} className="size-9 rounded-[9px]" />
          <Link className="min-w-0 grow hover:text-primary" to={detailLink(song.songId)} onClick={event => setOpener(event.currentTarget)}>
            <strong className="block truncate">{song.title}</strong><small className="block truncate">{song.artists.join(' / ')}</small>
          </Link>
          <small className="shrink-0 tabular-nums">{fmt(song.playCount)} 次</small>
          <Button type="button" size="icon" variant="ghost" aria-label={'播放 ' + song.title} disabled={byId.loadingId === song.songId}
            onClick={() => void byId.playById(song.songId)}><Play aria-hidden="true" /></Button>
        </li>)}</ol>}
      </Section>
      <div className="sv-overview-side">
        <Section title="共享歌单与红心" to="/library/playlists">
          {data && !playlists && <Retry text="暂时无法读取歌单" retry={overview.retry} />}
          {playlists?.slice(0, 3).map(list => <Link key={list.id} className="sv-overview-line" to={'/library/playlists?' + new URLSearchParams({ playlist: list.id })}>
            <LibraryBig className="size-4 shrink-0 text-primary" aria-hidden="true" /><strong className="grow truncate">{list.name}</strong><small>{fmt(list.count)} 首</small>
          </Link>)}
          <Link className="sv-overview-line" to="/library/favorites"><Heart className="size-4 shrink-0 text-primary" aria-hidden="true" /><strong className="grow">家庭红心收藏</strong><ArrowRight className="size-4" aria-hidden="true" /></Link>
        </Section>
        <TaskPreview taskRead={tasks} snapshot={data?.tasks ?? null} />
      </div>
    </div>
    {detailId && <Suspense fallback={<p role="status">正在打开歌曲详情…</p>}>
      <SongDetailRoute songId={detailId} listed={recent?.find(song => song.id === detailId)} opener={opener} initialTab={query.get('detailTab') ?? undefined} onApplied={overview.retry}
        onClose={() => setQuery(previous => { const next = new URLSearchParams(previous); next.delete('detailSongId'); next.delete('detailTab'); return next }, { replace: true })} />
    </Suspense>}
  </AdminPage>
}
