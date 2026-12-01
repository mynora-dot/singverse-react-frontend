import { LoaderCircle, Plus } from 'lucide-react'
import { lazy, Suspense, useEffect, useId, useMemo, useState } from 'react'
import {
  Link, Navigate, Outlet, replace, useLoaderData, useLocation, useNavigate, useOutletContext, useParams,
  type LoaderFunctionArgs, type RouteObject,
} from 'react-router'
import { Button } from '@/components/ui/button'
import { SelectionIndicator } from '@/components/ui/selection-indicator'
import { ClientDownloads } from '@/downloads/ClientDownloads'
import { readAccount, sessionExpiredEvent, type Account } from '@/lib/auth'
import { readLoginPreferences, safeLoginRedirect } from '@/lib/login-preferences'
import { AdminShell } from './admin-shell'
import { bookmarkRoute, createAdminHashRouter } from './hash-history'
import { clearPackageUploads } from './modules/background-tasks/package-uploads'
import { HomeView } from './modules/home/home-view'
import { bookmarkValue, songLibraryLens, songListFilters } from './song-library-query'

const SongLibrary = lazy(async () => ({ default: (await import('./song-library')).SongLibrary }))
const FormalSongsView = lazy(async () => ({ default: (await import('./modules/formal-library')).FormalSongsView }))
const SongDetailRoute = lazy(async () => ({ default: (await import('./modules/song-detail/song-detail-route')).SongDetailRoute }))

interface BrowserNavigationEvent extends Event {
  hashChange: boolean
  navigationType: 'push' | 'replace' | 'reload' | 'traverse'
  destination: { url: string }
}

function loadingPage() {
  return <div role="status" aria-label="正在加载" className="flex min-h-40 items-center justify-center p-8 text-muted-foreground">
    <LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden="true" />
  </div>
}

function loginPath(location: { pathname: string; search: string; hash: string }) {
  return '/login?' + new URLSearchParams({ redirect: location.pathname + location.search + location.hash })
}

function Root() {
  const location = useLocation()
  const navigate = useNavigate()
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(''), 5000)
    return () => window.clearTimeout(timeout)
  }, [notice])
  useEffect(() => {
    const browserNavigation = (window as Window & { navigation?: EventTarget }).navigation
    function followBookmark(event: Event) {
      const { hashChange, navigationType, destination } = event as BrowserNavigationEvent
      if (!event.cancelable || event.defaultPrevented || !hashChange || navigationType === 'traverse' || navigationType === 'reload') return
      const route = bookmarkRoute(new URL(destination.url).hash)
      if (!route) return
      // Route new fragments before they create a browser entry without router state, so draft blockers can run.
      event.preventDefault()
      queueMicrotask(() => { void navigate(route, { replace: navigationType === 'replace' }) })
    }
    browserNavigation?.addEventListener('navigate', followBookmark)
    return () => browserNavigation?.removeEventListener('navigate', followBookmark)
  }, [navigate])
  useEffect(() => {
    function expire() {
      if (location.pathname === '/' || location.pathname === '/login') return
      clearPackageUploads()
      void navigate(loginPath(location), { replace: true, state: { reason: '登录已过期，请重新登录。' } })
    }
    window.addEventListener(sessionExpiredEvent, expire)
    return () => window.removeEventListener(sessionExpiredEvent, expire)
  }, [location, navigate])
  return <>
    <Suspense fallback={loadingPage()}><Outlet context={setNotice} /></Suspense>
    <div role="status" className={notice ? 'sv-glass-overlay sv-motion-route fixed top-4 left-1/2 z-50 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-full px-5 py-2.5 text-sm font-medium' : 'sr-only'}>
      {notice}
    </div>
  </>
}

async function publicLoader({ request }: LoaderFunctionArgs) {
  if (!readLoginPreferences().autoLogin) return null
  try {
    if (await readAccount(request.signal)) {
      const redirects = new URL(request.url).searchParams.getAll('redirect')
      return replace(safeLoginRedirect(redirects.length === 1 ? redirects[0] : undefined))
    }
  } catch {
    // The login form remains accessible after a failed session check.
  }
  return null
}

type ProtectedData = { account: Account | null; reason?: string }

async function protectedLoader({ request }: LoaderFunctionArgs): Promise<ProtectedData> {
  try { return { account: await readAccount(request.signal) } }
  catch (error) {
    return { account: null, reason: error instanceof Error ? error.message : '会话读取失败' }
  }
}

function ProtectedShell() {
  const { account, reason } = useLoaderData() as ProtectedData
  const location = useLocation()
  // Keep the redirect stable while the login route checks the remembered session.
  const loginState = useMemo(() => reason ? { reason } : undefined, [reason])
  return account ? <AdminShell account={account} /> : <Navigate to={loginPath(location)} replace state={loginState} />
}

function PageTitle({ title, children }: { title: string; children?: React.ReactNode }) {
  useEffect(() => { document.title = `${title} · SingVerse 家庭音乐中心` }, [title])
  const context = useOutletContext()
  return children ?? <Outlet context={context} />
}

function page(path: string, title: string, element: React.ReactNode): RouteObject {
  return { path, element: <PageTitle title={title} />, children: [{ index: true, element }] }
}

function LegacyRedirect({ path, overrides }: { path: string; overrides?: Record<string, string> }) {
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  for (const [key, value] of Object.entries(overrides ?? {})) params.set(key, value)
  return <Navigate replace to={{ pathname: path, search: params.toString(), hash: location.hash }} />
}

function SongsRoute() {
  const { search, hash } = useLocation()
  const navigate = useNavigate()
  const indicator = useId()
  const query = new URLSearchParams(search)
  const lens = songLibraryLens(query)
  if (lens === 'formal' && bookmarkValue(query, 'q')) {
    query.set('lens', 'songs')
    return <Navigate replace to={{ pathname: '/library/songs', search: query.toString(), hash }} />
  }
  if (lens === 'formal' && query.has('lens') && bookmarkValue(query, 'lens') !== 'formal') {
    query.set('lens', 'formal')
    return <Navigate replace to={{ pathname: '/library/songs', search: query.toString(), hash }} />
  }
  const review = bookmarkValue(query, 'reviewSongId')
  const detail = review || bookmarkValue(query, 'detailSongId')
  const lenses = <nav aria-label="曲库视角" className="sv-segmented sv-library-lenses">
    {(['formal', 'songs'] as const).map(nextLens => {
      const params = songListFilters(query)
      const view = bookmarkValue(query, 'view')
      if (view) params.set('view', view)
      if (lens !== nextLens) params.delete('page')
      if (nextLens === 'formal') params.delete('q')
      params.set('lens', nextLens)
      return <Link key={nextLens} to={{ pathname: '/library/songs', search: params.toString(), hash }} aria-current={lens === nextLens ? 'page' : undefined}>
        {lens === nextLens && <SelectionIndicator id={indicator} />}
        {nextLens === 'formal' ? '歌曲与版本聚合' : '按底层文件'}
      </Link>
    })}
  </nav>
  const addSource = <Button asChild size="sm" className="sv-song-add-source">
    <Link to="/library/media?add=LOCAL" aria-label="添加来源" title="添加来源"><Plus aria-hidden="true" /><span>添加来源</span></Link>
  </Button>
  return <>
    {lens === 'formal' ? <FormalSongsView searchParams={search.slice(1)} lenses={lenses} addSource={addSource} />
      : <SongLibrary searchParams={search.slice(1)} lenses={lenses} addSource={addSource} />}
    {lens === 'formal' && detail && <SongDetailRoute songId={detail} initialTab={review ? 'review' : bookmarkValue(query, 'detailTab')} onClose={() => {
      query.delete(review ? 'reviewSongId' : 'detailSongId')
      query.delete('detailTab')
      void navigate({ search: query.toString(), hash }, { replace: true })
    }} />}
  </>
}

function NotFound() {
  return <section className="grid justify-items-start gap-4"><h1 className="text-2xl font-semibold">页面不存在</h1><Button asChild><Link to="/overview">返回概览</Link></Button></section>
}

const OverviewView = lazy(async () => ({ default: (await import('./modules/overview')).OverviewView }))
const ParametersView = lazy(async () => ({ default: (await import('./modules/system-parameters')).ParametersView }))
const FavoritesView = lazy(async () => ({ default: (await import('./modules/favorites')).FavoritesView }))
const PlaybackHistoryView = lazy(async () => ({ default: (await import('./modules/playback-history')).PlaybackHistoryView }))
const MissingFeedbackView = lazy(async () => ({ default: (await import('./modules/missing-feedback')).MissingFeedbackView }))
const BackgroundTasksView = lazy(async () => ({ default: (await import('./modules/background-tasks')).BackgroundTasksView }))
const PlaylistsView = lazy(async () => ({ default: (await import('./modules/playlists')).PlaylistsView }))
const MusicPlatformsView = lazy(async () => ({ default: (await import('./modules/music-platforms')).MusicPlatformsView }))
const ClassificationView = lazy(async () => ({ default: (await import('./modules/classification')).ClassificationView }))
const LxDownloadsView = lazy(async () => ({ default: (await import('./modules/lx-downloads')).LxDownloadsView }))
const MediaLibraryView = lazy(async () => ({ default: (await import('./modules/media-library')).MediaLibraryView }))
const ReviewInbox = lazy(async () => ({ default: (await import('./modules/review-inbox/view')).ReviewInbox }))
const MetadataBatchesView = lazy(async () => ({ default: (await import('./modules/metadata-batches')).MetadataBatchesView }))
const FilenameProfilesView = lazy(async () => ({ default: (await import('./modules/filename-parser')).FilenameProfilesView }))
const FilenameParserView = lazy(async () => ({ default: (await import('./modules/filename-parser')).FilenameParserView }))
const AiSettingsView = lazy(async () => ({ default: (await import('./modules/ai-settings')).AiSettingsView }))
const SongCacheView = lazy(async () => ({ default: (await import('./modules/song-cache')).SongCacheView }))
const ArtistsView = lazy(async () => ({ default: (await import('./modules/artists')).ArtistsView }))
const AssistantWorkbench = lazy(async () => ({ default: (await import('./modules/assistant')).AssistantWorkbench }))
const ComputeSettingsView = lazy(async () => ({ default: (await import('./modules/compute-settings')).ComputeSettingsView }))
const AudioProcessingView = lazy(async () => ({ default: (await import('./modules/audio-processing')).AudioProcessingView }))

function MetadataRoute() {
  const { search } = useLocation()
  const params = new URLSearchParams(search)
  return params.get('tab') === 'inbox' && !params.has('songIds') && !params.has('batch') ? <ReviewInbox /> : <MetadataBatchesView />
}

function TasksRoute() {
  const { id } = useParams()
  return <BackgroundTasksView id={id} />
}

function PlaylistsRoute() {
  const { search } = useLocation()
  return <PlaylistsView searchParams={search.slice(1)} />
}

export const router = createAdminHashRouter([{
  element: <Root />,
  hydrateFallbackElement: loadingPage(),
  children: [
    { loader: publicLoader, shouldRevalidate: () => true, children: [
      page('/', '管理中心', <HomeView />),
      page('/login', '登录', <HomeView />),
    ] },
    { path: '/system', element: <LegacyRedirect path="/overview" /> },
    { path: '/system/ai', element: <LegacyRedirect path="/system/ai/models" /> },
    { path: '/library/review', element: <LegacyRedirect path="/library/songs/metadata" overrides={{ status: 'REVIEW' }} /> },
    { path: '/library/songs/files', element: <LegacyRedirect path="/library/songs" overrides={{ lens: 'songs' }} /> },
    { path: '/library/filename-parser', element: <LegacyRedirect path="/library/media/recognition/rules" /> },
    { path: '/library/filename-parser-profiles', element: <LegacyRedirect path="/library/media/recognition" /> },
    { loader: protectedLoader, shouldRevalidate: () => true, element: <ProtectedShell />, children: [
      page('/overview', '概览', <OverviewView />),
      page('/system/assistant', '管理助手', <AssistantWorkbench />),
      page('/system/parameters', '账号与安全', <ParametersView />),
      page('/system/music-platforms', '音乐平台', <MusicPlatformsView />),
      page('/system/compute', '计算服务', <ComputeSettingsView />),
      page('/library/favorites', '收藏管理', <FavoritesView />),
      page('/library/artists', '歌手库', <ArtistsView />),
      page('/library/playlists', '歌单管理', <PlaylistsRoute />),
      page('/library/classification', '歌曲分类', <ClassificationView />),
      page('/library/audio-processing', '原唱与伴奏', <AudioProcessingView />),
      page('/library/downloads', '歌曲下载', <LxDownloadsView />),
      page('/library/cache', '存储与缓存', <SongCacheView />),
      page('/library/media', '歌曲来源', <MediaLibraryView />),
      page('/library/media/recognition', '文件名识别', <FilenameProfilesView />),
      page('/library/media/recognition/rules', '文件名识别 · 自定义规则', <FilenameParserView />),
      ...['models', 'search', 'features', 'features/assistant'].map(section => page(`/system/ai/${section}`, 'AI 设置', <AiSettingsView key={section} />)),
      page('/library/songs/metadata', '智能整理', <MetadataRoute />),
      page('/system/tasks', '后台任务', <TasksRoute />),
      page('/system/tasks/:id', '任务详情', <TasksRoute />),
      page('/library/playback-history', '播放记录', <PlaybackHistoryView />),
      page('/library/missing-feedback', '缺歌反馈', <MissingFeedbackView />),
      page('/system/client-downloads', '客户端下载', <ClientDownloads />),
      page('/library/songs', '歌曲', <SongsRoute />),
      { path: '*', element: <PageTitle title="页面不存在"><NotFound /></PageTitle> },
    ] },
  ],
}])
