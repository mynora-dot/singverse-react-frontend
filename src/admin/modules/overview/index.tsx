import { ArrowRight, ArrowUpRight, Clock3, Disc3, Download, Heart, LibraryBig, ListChecks, Mic, Monitor, Play, Plus, QrCode } from 'lucide-react'
import { QRCodeCanvas } from '@rc-component/qrcode'
import { lazy, Suspense, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { AdminPage } from '@/components/admin'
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
import { useLivingTelevisions } from '../playback-history/living-status'
import { loadOverview, type AdminOverview } from './api'
import './overview.css'

const SongDetailRoute = lazy(async () => ({ default: (await import('../song-detail/song-detail-route')).SongDetailRoute }))
const fmt = (value: number) => value.toLocaleString('zh-CN')
const MEDIA_EXT_RE = /\.(mkv|mp4|mov|avi|webm|ts|m2ts|flv|wmv|flac|mp3|wav|m4a|aac|ogg|opus|ape|dsf|dff|alac|wma)$/i

type Resource<T> = { data?: T; error: string }

function cleanDisplayTitle(raw: string) {
  const stripped = raw.replace(MEDIA_EXT_RE, '').trim()
  return stripped || raw
}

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

function Section({ title, to, action, index = 0, className, children }: {
  title: string; to?: string; action?: string; index?: number; className?: string; children: ReactNode
}) {
  return <section aria-label={title} className={`sv-overview-section sv-motion-stagger ${className ?? ''}`}
    style={{ '--stagger-index': index } as CSSProperties}>
    <header className="sv-overview-heading">
      <h2>{title}</h2>
      {to && <Link to={to}>{action ?? '查看全部'}<ArrowRight aria-hidden="true" /></Link>}
    </header>
    {children}
  </section>
}

function Retry({ text, retry }: { text: string; retry: () => void }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground" role="status">
    <span className="wrap-anywhere">{text}</span><Button type="button" variant="ghost" size="sm" onClick={retry}>重试</Button>
  </div>
}

function ActiveTasksBar({ taskRead, snapshot }: { taskRead: Resource<TaskPage> & { retry: () => void }; snapshot: AdminOverview['tasks'] }) {
  const result = taskRead.data ?? (snapshot ? { items: snapshot.items, totalElements: snapshot.activeTotal } : undefined)
  const items = result?.items ?? []
  if (!items.length) return null
  const primary = items[0]
  const total = result?.totalElements ?? items.length
  return <div className="sv-overview-task-bar sv-motion-route" role="status" aria-label="运行中任务">
    <Link className="sv-overview-task-link" to={'/system/tasks/' + encodeURIComponent(primary.id)}>
      <span className="sv-overview-task-dot sv-status-breathe" aria-hidden="true" />
      <Clock3 className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
      <strong className="truncate">{primary.name}</strong>
      <span className="sv-overview-task-meta">{statusNames[primary.status] ?? primary.status} · {progressText(primary)}</span>
      {typeof primary.progress?.percent === 'number' && <Progress value={primary.progress.percent} max={100} aria-label={primary.name + '进度'} className="sv-overview-task-progress" />}
    </Link>
    {total > 1 && <Link to="/system/tasks" className="sv-overview-task-more">+{total - 1}<ArrowRight aria-hidden="true" /></Link>}
  </div>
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
    <DialogContent className="max-w-[360px]" header={<DialogHeader>
      <DialogTitle>手机扫码点歌</DialogTitle>
      <DialogDescription className="sr-only">亲友点歌页二维码</DialogDescription>
    </DialogHeader>}>
      <figure className="grid justify-items-center gap-3 text-center">
        <div className="rounded-2xl bg-white p-3 shadow-xs">
          <QRCodeCanvas value={url} size={188} level="M" marginSize={0} role="img" aria-label="亲友点歌页二维码" />
        </div>
        <figcaption className="min-w-0 wrap-anywhere text-xs text-primary">
          <a href={url} target="_blank" rel="noopener" className="rounded-sm underline-offset-4 hover:underline">{url}</a>
        </figcaption>
      </figure>
      {!reachableOrigin(origin) && <p className="text-center text-xs text-muted-foreground">
        当前为本机地址，请改用局域网 NAS 地址扫码
      </p>}
    </DialogContent>
  </Dialog>
}

function LivingSceneCard() {
  const { devices, failed, retry } = useLivingTelevisions()
  const accepting = devices?.filter(device => device.acceptingRequests).length ?? 0
  const tone = failed || (devices?.length && !accepting) ? 'warning' : accepting ? 'online' : 'idle'
  const statusText = failed
    ? '状态暂不可用'
    : !devices
      ? '连接检测中'
      : devices.length === 0
        ? '电视待机'
        : devices.length === 1
          ? devices[0].deviceName
          : `${devices.length} 台电视在线`
  const subBadge = !failed && devices && devices.length > 0
    ? (accepting > 0 ? '可点歌' : '已暂停')
    : null

  return <Section title="客厅大屏" index={1} className="sv-overview-living-section">
    <div className="sv-overview-living">
      <div className="sv-overview-living-stage" data-tone={tone}>
        <div className="sv-overview-living-icon">
          <Monitor size={19} aria-hidden="true" />
        </div>
        <div className="sv-overview-living-copy" role="status" aria-label={!devices && !failed ? '正在读取客厅大屏状态' : undefined}>
          {!devices && !failed ? (
            <div className="grid gap-1.5 py-0.5" aria-hidden="true">
              <div className="sv-skeleton sv-skeleton-line h-3.5 w-24" />
              <div className="sv-skeleton sv-skeleton-line h-2.5 w-14 opacity-70" />
            </div>
          ) : (
            <>
              <div className="sv-overview-living-title">
                <i className={tone !== 'idle' ? 'sv-status-breathe' : undefined} aria-hidden="true" />
                <strong className="truncate" title={statusText}>{statusText}</strong>
              </div>
              {subBadge && <span className="sv-overview-living-chip">{subBadge}</span>}
              {failed && <button type="button" className="sv-overview-living-retry" onClick={retry}>重试</button>}
            </>
          )}
        </div>
        <PartyQr />
      </div>
      <div className="sv-overview-living-actions">
        <Button asChild size="sm">
          <a href="/party/" target="_blank" rel="noopener"><Mic aria-hidden="true" />亲友点歌<ArrowUpRight aria-hidden="true" /></a>
        </Button>
        <Button asChild size="sm" variant="outline">
          <Link to="/library/playback-history">客厅状态<ArrowRight aria-hidden="true" /></Link>
        </Button>
      </div>
    </div>
  </Section>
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
  const { library, sources, review, recentSongs, playlists } = data ?? {}
  const recent = recentSongs?.slice(0, 3)
  const failedSource = sources?.failedTotal === 1 ? sources.failed[0] : undefined
  const reviewTotal = (library?.reviewSongs ?? 0) + (review?.metadataBatch?.review ?? 0) + (review?.classification.reviewItems ?? 0)

  const microAlerts = [
    account.defaultPassword && { label: '默认密码', to: '/system/parameters', tone: 'danger' as const },
    !!sources?.failedTotal && { label: `来源异常 ${fmt(sources.failedTotal)}`, to: failedSource ? '/library/media?' + new URLSearchParams({ source: failedSource.id }) : '/library/media', tone: 'warning' as const },
    reviewTotal > 0 && { label: `待整理 ${fmt(reviewTotal)}`, to: reviewInboxPath, tone: 'neutral' as const },
    !!review?.missingFeedbackPending && { label: `心愿 ${fmt(review.missingFeedbackPending)}`, to: '/library/missing-feedback', tone: 'neutral' as const },
  ].filter((item): item is { label: string; to: string; tone: 'danger' | 'warning' | 'neutral' } => Boolean(item))

  const popularItems: PopularSong[] = [...(popular.data ?? [])].sort((a, b) => b.playCount - a.playCount)
  const showRanking = popularItems.length > 0 || !!popular.error

  function detailLink(id: string) {
    return '/overview?' + new URLSearchParams({ detailSongId: id })
  }

  return <AdminPage className="sv-overview" aria-label="家庭音乐概览">
    <header className="sv-overview-topbar">
      <div className="sv-overview-title-cluster">
        <h1 className="sv-text-title-lg">首页</h1>
        {!!microAlerts.length && <nav className="sv-overview-micro-alerts" aria-label="状态提醒">
          {microAlerts.map(item => <Link key={item.to} to={item.to} className="sv-overview-micro-pill" data-tone={item.tone}>
            <i className={item.tone !== 'neutral' ? 'sv-status-breathe' : undefined} aria-hidden="true" />
            <span>{item.label}</span>
          </Link>)}
        </nav>}
      </div>
      <nav className="sv-overview-quick-actions" aria-label="曲库快捷操作">
        <Link to="/library/media?add=LOCAL"><Plus aria-hidden="true" /><span>添加来源</span></Link>
        <Link to="/library/downloads"><Download aria-hidden="true" /><span>在线搜歌</span></Link>
        <Link to="/library/playlists?create=1"><LibraryBig aria-hidden="true" /><span>创建歌单</span></Link>
        <Link to={reviewInboxPath}><ListChecks aria-hidden="true" /><span>整理曲库</span></Link>
      </nav>
    </header>

    <ActiveTasksBar taskRead={tasks} snapshot={data?.tasks ?? null} />
    {overview.error && <Retry text={overview.error} retry={overview.retry} />}

    <div className="sv-overview-top">
      <Section title="最近入库" to="/library/songs?lens=songs" action="全部歌曲" index={0}>
        <div className="sv-overview-recent-body">
          {data && !recent && <Retry text="读取失败" retry={overview.retry} />}
          {!data && !overview.error && <div className="sv-overview-recent-grid" role="status" aria-label="正在读取最近入库">
            {Array.from({ length: 3 }, (_, index) => (
              <div className="sv-overview-recent-card" key={index} aria-hidden="true">
                <div className="sv-skeleton sv-skeleton-cover aspect-video w-full rounded-[14px]" />
                <div className="sv-overview-caption gap-1.5 pt-1">
                  <div className="sv-skeleton sv-skeleton-line h-3.5 w-3/4" />
                  <div className="sv-skeleton sv-skeleton-line h-2.5 w-1/2 opacity-70" />
                </div>
              </div>
            ))}
          </div>}
          {recent?.length === 0 && <div className="sv-overview-empty">
            <Disc3 aria-hidden="true" />
            <Button asChild variant="outline" size="sm"><Link to="/library/media?add=LOCAL"><Plus aria-hidden="true" />添加来源</Link></Button>
          </div>}
          {!!recent?.length && <div className="sv-overview-recent-grid">
            {recent.map((song, idx) => {
              const current = toPlayerSong(song)
              const video = !isAudioSong(current)
              const rawTitle = songTitle(song)
              const title = cleanDisplayTitle(rawTitle)
              const artist = songArtists(song).join(' / ')
              return <article key={song.id} className="sv-overview-recent-card sv-motion-stagger" style={{ '--stagger-index': idx + 1 } as CSSProperties}>
                <button className="sv-overview-cover" data-audio={!video || undefined} type="button" aria-label={'立即点唱 ' + title} onClick={() => play(current)}>
                  <SongCover songId={song.id} title={title} artist={artist} metadata={song.metadata} ambient={!video}
                    className={video ? 'size-full rounded-none ring-0' : 'h-full w-auto aspect-square rounded-none ring-0'} />
                  {(current.specs || video) && <span className={'sv-media-spec ' + (video ? 'is-video' : '')}>{current.specs || 'MV'}</span>}
                  <span className="sv-overview-play"><Play fill="currentColor" aria-hidden="true" />点唱</span>
                </button>
                <div className="sv-overview-caption">
                  <Link to={detailLink(song.id)} onClick={event => setOpener(event.currentTarget)} className="truncate rounded-sm text-sm font-semibold hover:text-primary" title={rawTitle}>{title}</Link>
                  {artist && <p className="truncate text-xs text-muted-foreground">{artist}</p>}
                </div>
              </article>
            })}
          </div>}
        </div>
      </Section>

      <LivingSceneCard />
    </div>

    <div className={showRanking ? 'sv-overview-bottom' : 'sv-overview-bottom is-single'}>
      {showRanking && <Section title="家庭常唱排行" to="/library/playback-history" index={2}>
        {popular.error && <Retry text={popular.error} retry={popular.retry} />}
        {byId.error && <p role="alert" className="text-xs text-destructive">{byId.error}</p>}
        {!!popularItems.length && <ol className="sv-overview-ranking">{popularItems.map((song, index) => <li className="sv-overview-line sv-motion-stagger"
          style={{ '--stagger-index': index } as CSSProperties} key={song.songId}>
          <span className="sv-overview-rank">{index + 1}</span>
          <SongCover songId={song.songId} title={cleanDisplayTitle(song.title)} artist={song.artists.join(' / ')} className="size-10 rounded-[10px]" />
          <Link className="min-w-0 grow hover:text-primary" to={detailLink(song.songId)} onClick={event => setOpener(event.currentTarget)}>
            <strong className="block truncate">{cleanDisplayTitle(song.title)}</strong>
            {!!song.artists.length && <small className="block truncate">{song.artists.join(' / ')}</small>}
          </Link>
          <small className="shrink-0 tabular-nums">{fmt(song.playCount)} 次</small>
          <Button type="button" size="icon" variant="ghost" aria-label={'播放 ' + song.title} disabled={byId.loadingId === song.songId}
            onClick={() => void byId.playById(song.songId)}><Play aria-hidden="true" /></Button>
        </li>)}</ol>}
      </Section>}

      <section aria-label="歌单与红心" className="sv-overview-collections-block sv-motion-stagger" style={{ '--stagger-index': showRanking ? 3 : 2 } as CSSProperties}>
        <header className="sv-overview-heading">
          <h2>歌单与红心</h2>
          <Link to="/library/playlists">查看全部<ArrowRight aria-hidden="true" /></Link>
        </header>
        {data && !playlists && <Retry text="读取失败" retry={overview.retry} />}
        <div className={showRanking ? 'sv-overview-collections is-column' : 'sv-overview-collections'}>
          <Link className="sv-overview-collection-card is-favorites sv-motion-card" to="/library/favorites">
            <span className="sv-overview-collection-icon"><Heart aria-hidden="true" /></span>
            <span className="sv-overview-collection-copy">
              <strong>家庭红心收藏</strong>
            </span>
            <ArrowRight className="sv-overview-collection-arrow" aria-hidden="true" />
          </Link>
          {!data && !overview.error && Array.from({ length: 3 }, (_, index) => (
            <div key={`pl-sk-${index}`} className="sv-overview-collection-card pointer-events-none" aria-hidden="true">
              <span className="sv-skeleton sv-skeleton-cover size-9 rounded-[10px]" />
              <span className="sv-overview-collection-copy gap-1.5">
                <span className="sv-skeleton sv-skeleton-line block h-3 w-20" />
                <span className="sv-skeleton sv-skeleton-line block h-2.5 w-10 opacity-70" />
              </span>
            </div>
          ))}
          {playlists?.slice(0, showRanking ? 3 : 5).map(list => <Link key={list.id} className="sv-overview-collection-card sv-motion-card"
            to={'/library/playlists?' + new URLSearchParams({ playlist: list.id })}>
            <span className="sv-overview-collection-icon"><LibraryBig aria-hidden="true" /></span>
            <span className="sv-overview-collection-copy">
              <strong className="truncate">{list.name}</strong>
              <small>{fmt(list.count)} 首</small>
            </span>
            <ArrowRight className="sv-overview-collection-arrow" aria-hidden="true" />
          </Link>)}
        </div>
      </section>
    </div>

    {detailId && <Suspense fallback={null}>
      <SongDetailRoute songId={detailId} listed={recent?.find(song => song.id === detailId)} opener={opener} initialTab={query.get('detailTab') ?? undefined} onApplied={overview.retry}
        onClose={() => setQuery(previous => { const next = new URLSearchParams(previous); next.delete('detailSongId'); next.delete('detailTab'); return next }, { replace: true })} />
    </Suspense>}
  </AdminPage>
}
