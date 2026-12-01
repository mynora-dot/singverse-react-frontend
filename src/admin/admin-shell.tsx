import { ArrowUpRight, LoaderCircle, LogOut, Menu, Mic, Sparkles } from 'lucide-react'
import { motion } from 'motion/react'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, Outlet, useLocation, useNavigate, useNavigation, useOutletContext } from 'react-router'
import { ThemeToggle } from '@/components/site-header'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { authRequest, type Account } from '@/lib/auth'
import { disableAutomaticLogin } from '@/lib/login-preferences'
import { svRouteVariants } from '@/lib/motion'
import { AdminSidebar, NavigationLinks, ReviewCountBadge, type ReviewCount } from './admin-sidebar'
import { CenterNavigation, SettingsLayout } from './center-navigation'
import { GlobalSearch, type SearchScope } from './global-search'
import { loadAssistantSettings, updateAssistantSettings } from './modules/ai-settings/assistant-settings'
import { resetAssistant } from './modules/assistant/state'
import { backgroundTasks } from './modules/background-tasks/api'
import { clearPackageUploads, getPackageUploads, subscribePackageUploads } from './modules/background-tasks/package-uploads'
import { AcquireWorkspace } from './modules/lx-downloads/workspace'
import { media } from './modules/media-library/api'
import { LivingCenterBanner, LivingTelevisionProvider } from './modules/playback-history/living-status'
import { missingFeedback } from './modules/missing-feedback/api'
import { songCache, type CachePage } from './modules/song-cache/api'
import { collectionsTabs, livingTabs, mobileEntries, navigationContext, reviewInboxPath, settingsPath, settingsTabs, studioTabs, taskEntry } from './navigation'
import { AdminPlayerProvider } from './player/admin-player'
import { bookmarkValue, pendingSongListFilters, songLibraryLens, songListFilters } from './song-library-query'
import { useVisiblePolling } from './use-visible-polling'
import './admin-shell.css'

const AssistantWidget = lazy(async () => ({ default: (await import('./modules/assistant/widget')).AssistantWidget }))
const QuickConversation = lazy(async () => ({ default: (await import('./modules/assistant/widget')).WidgetConversation }))

interface AdminSession {
  account: Account
  setReviewCount: (count: ReviewCount) => void
  suspendSessionChecks: (suspended: boolean) => void
}

export function useAdminSession() {
  return useOutletContext<AdminSession>()
}

export function useAdminAccount() {
  return useAdminSession().account
}

function TaskCountBadge({ count }: { count: number }) {
  return count > 0 ? <span className="sv-admin-count" aria-label={count + ' 个进行中任务'}>{count > 99 ? '99+' : count}</span> : null
}

function MobileNavigation({ active, count, review, onAssistant, onLogout, signingOut }: {
  active: string; count: number; review?: ReviewCount; onAssistant: () => void; onLogout: () => void; signingOut: boolean
}) {
  const { key } = useLocation()
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [key])
  const close = () => setOpen(false)

  return <Sheet open={open} onOpenChange={setOpen}>
    <SheetTrigger asChild><Button type="button" variant="ghost" size="icon" className="sv-admin-mobile-menu" aria-label="打开导航菜单"><Menu aria-hidden="true" /></Button></SheetTrigger>
    <SheetContent size="sm" scrollBody={{ className: 'gap-3 px-3' }}
      header={<SheetHeader><SheetTitle>SingVerse</SheetTitle><SheetDescription className="sr-only">全部功能</SheetDescription></SheetHeader>}>
      <nav aria-label="全部功能" className="grid gap-3">
        <NavigationLinks active={active} review={review} onChoose={close} />
        <div className="sv-admin-nav-group" role="group" aria-label="系统功能">
          <h2>系统设置</h2>
          {settingsTabs.map(({ path, label, icon: Icon }) => <Link className="sv-admin-nav-link" key={path} to={path} onClick={close}>
            <Icon aria-hidden="true" />{label}
          </Link>)}
          <Link className="sv-admin-nav-link" to={taskEntry.path} onClick={close}><taskEntry.icon aria-hidden="true" />任务中心<TaskCountBadge count={count} /></Link>
        </div>
        <div className="sv-admin-nav-group">
          <button className="sv-admin-nav-link" type="button" onClick={() => { close(); onAssistant() }}><Sparkles aria-hidden="true" />快捷问答</button>
          <a className="sv-admin-nav-link" href="/party/" target="_blank" rel="noopener"><ArrowUpRight aria-hidden="true" />亲友点歌</a>
          <button className="sv-admin-nav-link" type="button" disabled={signingOut} onClick={() => { close(); onLogout() }}><LogOut aria-hidden="true" />退出登录</button>
        </div>
        <ThemeToggle variant="sheet" />
      </nav>
    </SheetContent>
  </Sheet>
}

export function AdminShell({ account }: { account: Account }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { location: nextLocation } = useNavigation()
  const section = navigationContext(location.pathname)
  const main = useRef<HTMLElement>(null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [serverTaskCount, setTaskCount] = useState(0)
  const [reviewCount, setReviewCount] = useState<ReviewCount>()
  const [serverReviewCount, setServerReviewCount] = useState<ReviewCount>()
  const [cache, setCache] = useState<CachePage>()
  const [cacheAttempt, setCacheAttempt] = useState(0)
  const [acquireCounts, setAcquireCounts] = useState<Record<string, number>>()
  const uploads = useSyncExternalStore(subscribePackageUploads, getPackageUploads)
  const taskCount = serverTaskCount + uploads.items.length
  const lastAccount = useRef(account.username)
  const [sessionChecksSuspended, suspendSessionChecks] = useState(false)
  const sessionScope = sessionChecksSuspended ? undefined : account.username
  const [signingOut, setSigningOut] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [mainScrolled, setMainScrolled] = useState(false)
  const [error, setError] = useState('')
  const songQuery = location.pathname === '/library/songs' ? new URLSearchParams(location.search) : null
  const browsingSongs = songQuery !== null && songLibraryLens(songQuery) === 'songs'
  const listFilters = songQuery && songListFilters(songQuery)
  const filters = browsingSongs ? pendingSongListFilters(nextLocation) ?? listFilters : listFilters
  const identitySearch = songQuery ? bookmarkValue(songQuery, 'search') ?? '' : ''
  const pathSearch = listFilters?.get('q') ?? ''
  const locationSearch = identitySearch || pathSearch
  const locationScope: SearchScope = !identitySearch && pathSearch ? 'path' : 'identity'
  const mainQuery = new URLSearchParams(location.search)
  mainQuery.delete('detailSongId')
  mainQuery.delete('detailTab')
  if (location.pathname === '/library/downloads') mainQuery.delete('batch')
  const scrollKey = songQuery ? songLibraryLens(songQuery) + ':' + listFilters : mainQuery.toString()

  useLayoutEffect(() => { main.current?.scrollTo(0, 0) }, [location.pathname, scrollKey, location.hash])
  useEffect(() => {
    if (lastAccount.current !== account.username) clearPackageUploads()
    lastAccount.current = account.username
    setTaskCount(0)
    setReviewCount(undefined)
    setServerReviewCount(undefined)
    setCache(undefined)
    setAcquireCounts(undefined)
  }, [account.username])
  useEffect(() => () => {
    resetAssistant()
    updateAssistantSettings(null)
  }, [account.username])
  useVisiblePolling(async signal => {
    const page = await backgroundTasks.list({ view: 'ACTIVE', page: 0, size: 1, status: '', type: '', q: '' }, signal)
    if (!signal.aborted) setTaskCount(page.totalElements ?? 0)
  }, 30_000, sessionChecksSuspended ? undefined : account.username + ':' + (uploads.receipt?.job.id ?? ''))
  useVisiblePolling(async signal => {
    const page = await songCache.list(0, 1, signal)
    if (!signal.aborted) setCache(page)
  }, 90_000, sessionScope === undefined ? undefined : sessionScope + ':' + cacheAttempt)
  useVisiblePolling(async signal => {
    const count = await authRequest<ReviewCount>('/api/v1/admin/review-count', 'GET', undefined, 10000, signal)
    if (!signal.aborted) setServerReviewCount(count)
  }, 60_000, sessionScope === undefined ? undefined : [sessionScope, reviewCount?.total, reviewCount?.partial].join(':'))
  useVisiblePolling(loadAssistantSettings, 60_000, sessionScope)

  useVisiblePolling(async signal => {
    const [open, sources] = await Promise.allSettled([
      Promise.all(['PENDING', 'PROCESSING'].map(status => missingFeedback.list('', status, 0, signal, 1))),
      media.list(0, 1, undefined, signal),
    ])
    if (!signal.aborted) setAcquireCounts(previous => ({ ...previous,
      ...(open.status === 'fulfilled' && { '/library/missing-feedback': open.value.reduce((sum, page) => sum + page.totalElements, 0) }),
      ...(sources.status === 'fulfilled' && { '/library/media': sources.value.totalElements }),
    }))
  }, 30_000, !sessionChecksSuspended && section.path === '/library/downloads' ? account.username + ':' + location.pathname : undefined)

  function submitSearch(search: string, scope: SearchScope) {
    const params = new URLSearchParams(filters ?? undefined)
    const byPath = scope === 'path'
    params.delete('page')
    params.delete('search')
    params.delete('q')
    if (songQuery?.has('view')) params.set('view', songQuery.get('view')!)
    if (search.trim()) params.set(byPath ? 'q' : 'search', search.trim())
    params.set('lens', byPath || browsingSongs ? 'songs' : 'formal')
    void navigate({ pathname: '/library/songs', search: params.toString(), hash: songQuery ? location.hash : '' }, { replace: !!songQuery })
  }

  async function logout() {
    if (signingOut) return
    setSigningOut(true)
    setError('')
    try {
      await authRequest('/api/v1/auth/logout', 'POST')
      disableAutomaticLogin()
      clearPackageUploads()
      await navigate('/login', { replace: true })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '退出失败，请重试')
    } finally {
      setSigningOut(false)
    }
  }

  const active = section.path
  const sidebarReview = location.pathname + location.search === reviewInboxPath && reviewCount && !reviewCount.partial
    ? reviewCount : serverReviewCount ?? reviewCount
  const acquiring = active === '/library/downloads'
  const mobileActive = active === '/library/artists' || active === '/library/playlists' ? '/library/songs' : active
  const outlet = <Suspense fallback={<div role="status" aria-label="正在加载" className="flex items-center justify-center py-12 text-muted-foreground"><LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden="true" /></div>}>
    <motion.div key={location.pathname} className="sv-route-stage min-w-0" variants={svRouteVariants} initial="initial" animate="animate">
      <Outlet context={{ account, setReviewCount, suspendSessionChecks } satisfies AdminSession} />
    </motion.div>
  </Suspense>
  return <div className="sv-admin-shell" data-sidebar-collapsed={sidebarCollapsed || undefined}>
    <LivingTelevisionProvider key={account.username} scope={sessionScope}>
    <AdminPlayerProvider key={account.username}>
      <a className="sr-only z-50 rounded-md bg-card p-3 focus:not-sr-only focus:fixed focus:top-3 focus:left-3" href="#main-content"
        onClick={event => { event.preventDefault(); main.current?.focus() }}>跳转到主要内容</a>
      <AdminSidebar account={account} active={active} collapsed={sidebarCollapsed} review={sidebarReview} cache={cache}
        onCollapse={() => setSidebarCollapsed(value => !value)} onCacheSettled={() => setCacheAttempt(value => value + 1)}
        signingOut={signingOut} onLogout={() => void logout()} />
      <div className="sv-admin-workspace">
        <header className="sv-admin-topbar" data-scrolled={mainScrolled || undefined}>
          <MobileNavigation active={active} count={taskCount} review={sidebarReview} onAssistant={() => setAssistantOpen(true)} signingOut={signingOut} onLogout={() => void logout()} />
          <h1 className="sr-only">{section.label}</h1>
          <GlobalSearch account={account.username} locationSearch={locationSearch} locationScope={locationScope} onSearch={submitSearch} />
          <a className="sv-admin-party-link" href="/party/" target="_blank" rel="noopener" aria-label="亲友点歌">
            <span>亲友点歌</span><ArrowUpRight className="sv-admin-party-arrow" aria-hidden="true" /><Mic className="sv-admin-party-mic" aria-hidden="true" />
          </a>
        </header>
        <main id="main-content" ref={main} tabIndex={-1} className="sv-admin-main" data-acquire={acquiring || undefined} onScroll={event => setMainScrolled(event.currentTarget.scrollTop > 0)}>
          {error && <Alert variant="destructive" className="mb-4"><AlertDescription>{error}</AlertDescription></Alert>}
          {active === '/library/playlists' && <CenterNavigation label="歌单与收藏" tabs={collectionsTabs} />}
          {active === reviewInboxPath && <CenterNavigation label="智能整理" tabs={studioTabs} counts={{ [taskEntry.path]: taskCount, [reviewInboxPath]: sidebarReview?.total }} approximate={sidebarReview?.partial ? reviewInboxPath : undefined} />}
          {active === '/library/playback-history' && <><CenterNavigation label="客厅 K 歌" tabs={livingTabs} /><LivingCenterBanner /></>}
          {acquiring ? <AcquireWorkspace key={account.username} account={account.username} counts={acquireCounts}>{outlet}</AcquireWorkspace>
            : active === settingsPath ? <SettingsLayout tabs={settingsTabs}>{outlet}</SettingsLayout> : outlet}
        </main>
      </div>
      <nav className="sv-admin-mobile-tabs" aria-label="移动端主导航">
        {mobileEntries.map(({ path, label, icon: Icon }) => <Link key={path} to={path} aria-current={mobileActive === path ? 'page' : undefined}>
          <span className="relative"><Icon aria-hidden="true" />{path === reviewInboxPath && <ReviewCountBadge count={sidebarReview} />}</span>{label}
        </Link>)}
      </nav>
      <Sheet open={assistantOpen} onOpenChange={setAssistantOpen}>
        <SheetContent size="md" scrollBody={{ className: 'flex flex-col gap-0 p-0' }}
          header={<SheetHeader><SheetTitle>快捷问答</SheetTitle><SheetDescription className="sr-only">SingVerse AI 助手</SheetDescription></SheetHeader>}>
          <Suspense fallback={<p role="status" className="p-4">正在载入助手…</p>}><QuickConversation onClose={() => setAssistantOpen(false)} /></Suspense>
        </SheetContent>
      </Sheet>
      {location.pathname !== '/system/assistant' && <Suspense fallback={null}><AssistantWidget account={account.username} /></Suspense>}
    </AdminPlayerProvider>
    </LivingTelevisionProvider>
  </div>
}
