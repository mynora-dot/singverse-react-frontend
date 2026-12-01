import { ArrowUpRight, ChevronDown, FileStack, KeyRound, LoaderCircle, LogOut, Menu, Mic, PanelLeftClose, PanelLeftOpen, Settings, Sparkles } from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { Link, Outlet, useLocation, useNavigate, useNavigation, useOutletContext } from 'react-router'
import { ThemeToggle } from '@/components/site-header'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { authRequest, type Account } from '@/lib/auth'
import { disableAutomaticLogin } from '@/lib/login-preferences'
import { CenterNavigation, SettingsLayout } from './center-navigation'
import { GlobalSearch, type SearchScope } from './global-search'
import { updateAssistantSettings } from './modules/ai-settings/assistant-settings'
import { resetAssistant } from './modules/assistant/state'
import { backgroundTasks } from './modules/background-tasks/api'
import { clearPackageUploads, getPackageUploads, subscribePackageUploads } from './modules/background-tasks/package-uploads'
import { AcquireWorkspace } from './modules/lx-downloads/workspace'
import { media } from './modules/media-library/api'
import { LivingCenterBanner } from './modules/playback-history/living-status'
import { missingFeedback } from './modules/missing-feedback/api'
import { songCache, type CachePage } from './modules/song-cache/api'
import { collectionsTabs, livingTabs, mobileEntries, navigationContext, navigationGroups, overviewEntry, reviewInboxPath, settingsPath, settingsTabs, studioTabs, taskEntry } from './navigation'
import { AdminPlayerProvider } from './player/admin-player'
import { bookmarkValue, pendingSongListFilters, songLibraryLens, songListFilters } from './song-library-query'
import { useVisiblePolling } from './use-visible-polling'
import './admin-shell.css'

const AssistantWidget = lazy(async () => ({ default: (await import('./modules/assistant/widget')).AssistantWidget }))
const QuickConversation = lazy(async () => ({ default: (await import('./modules/assistant/widget')).WidgetConversation }))

type ReviewCount = { total: number; partial: boolean }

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

function AccountMenu({ account, onLogout, disabled }: { account: Account; onLogout: () => void; disabled: boolean }) {
  const location = useLocation()
  const menu = useRef<HTMLDetailsElement>(null)
  const trigger = useRef<HTMLElement>(null)
  const securityLink = useRef<HTMLAnchorElement>(null)
  const logoutButton = useRef<HTMLButtonElement>(null)
  const security = account.defaultPassword ? '仍在使用默认密码' : account.mfaEnabled ? '二次验证已开启' : '二次验证未开启'

  useEffect(() => { if (menu.current) menu.current.open = false }, [location.key])
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [])

  function keyboard(event: KeyboardEvent<HTMLDetailsElement>) {
    const entry = event.currentTarget
    const first = securityLink.current
    const last = disabled ? first : logoutButton.current
    if (event.target === trigger.current && ['ArrowDown', 'Enter', ' '].includes(event.key)) {
      event.preventDefault()
      entry.open = true
      first?.focus()
      return
    }
    if (!entry.open) return
    switch (event.key) {
      case 'Tab':
        // Continue native tab traversal from the trigger after hiding the focused menu item.
        entry.open = false
        trigger.current?.focus({ preventScroll: true })
        break
      case 'Escape':
        event.preventDefault()
        event.stopPropagation()
        entry.open = false
        trigger.current?.focus()
        break
      case 'Home':
      case 'PageUp':
        event.preventDefault()
        first?.focus()
        break
      case 'End':
      case 'PageDown':
        event.preventDefault()
        last?.focus()
        break
      case 'ArrowUp':
      case 'ArrowDown': {
        event.preventDefault()
        const next = event.target === first ? last : first
        next?.focus()
        break
      }
      case ' ':
        if (event.target === first) {
          event.preventDefault()
          first?.click()
        }
        break
    }
  }

  return (
    <details className="relative" ref={menu} onKeyDown={keyboard}>
      <summary ref={trigger} className="sv-admin-account-trigger marker:content-none" aria-label="账号菜单">
        <span className="sv-admin-avatar">
          {account.username.slice(0, 1).toUpperCase()}
          {account.defaultPassword && <span className="sv-admin-avatar-badge" aria-label="安全提醒" />}
        </span>
        <ChevronDown className="size-4" aria-hidden="true" />
      </summary>
      <div className="absolute right-0 z-40 bottom-full mb-2 grid w-[min(15rem,calc(100vw-2rem))] gap-1 rounded-lg border border-border bg-card p-2 shadow-lg">
        <div className="grid gap-1 px-2 py-2 text-sm">
          <strong className="wrap-anywhere">{account.username}</strong>
          <span className="text-xs text-muted-foreground">{security}</span>
        </div>
        <Button asChild variant="ghost" className="justify-start">
          <Link ref={securityLink} to="/system/parameters"><KeyRound aria-hidden="true" />账号与安全</Link>
        </Button>
        <Button ref={logoutButton} type="button" variant="ghost" className="justify-start" disabled={disabled} onClick={onLogout}><LogOut aria-hidden="true" />退出登录</Button>
      </div>
    </details>
  )
}

function TaskCountBadge({ count }: { count: number }) {
  return count > 0 ? <span className="sv-admin-count" aria-label={count + ' 个进行中任务'}>{count > 99 ? '99+' : count}</span> : null
}

function CacheShortcut({ cache }: { cache?: CachePage }) {
  const gib = (value: number) => (value / 1024 ** 3).toLocaleString('zh-CN', { maximumFractionDigits: 1 })
  const total = cache?.settings.maxBytes
  const used = cache && cache.usageReady !== false ? cache.usageBytes : undefined
  return <Link className="sv-admin-cache" to="/library/cache" title="高速缓存池">
    <span className="sv-admin-cache-name"><FileStack aria-hidden="true" /><span className="sv-admin-cache-label">高速缓存池</span></span>
    {used !== undefined && total !== undefined && total > 0
      ? <><small>{gib(used)} / {gib(total)} GiB</small><Progress aria-label="缓存容量用量" max={total} value={Math.min(total, Math.max(0, used))} /></>
      : <ArrowUpRight aria-hidden="true" />}
  </Link>
}

function NavigationLinks({ active, count, onChoose }: { active: string; count: number; onChoose?: () => void }) {
  return <>{navigationGroups.map(group => <section className="sv-admin-nav-group" key={group.id} aria-label={group.label}>
    <h2>{group.label}</h2>
    {group.children.map(({ path, label, icon: Icon }) => <Link key={path} className="sv-admin-nav-link" to={path} onClick={onChoose} data-tooltip={label}
      aria-current={active === path ? 'page' : undefined}>
      <Icon aria-hidden="true" /><span className="sv-admin-nav-label">{label}</span>{path === reviewInboxPath && <TaskCountBadge count={count} />}
    </Link>)}
  </section>)}</>
}

function SidebarNavigation({ active, count, collapsed }: { active: string; count: number; collapsed: boolean }) {
  const [tooltip, setTooltip] = useState<{ label: string; top: number }>()
  const [showTooltip, setShowTooltip] = useState(false)

  useEffect(() => {
    setShowTooltip(false)
    const hide = () => setShowTooltip(false)
    if (collapsed) window.addEventListener('resize', hide)
    return () => window.removeEventListener('resize', hide)
  }, [collapsed])

  function reveal(target: EventTarget) {
    if (!collapsed || !(target instanceof Element)) return
    const link = target.closest<HTMLElement>('a[data-tooltip]')
    const label = link?.dataset.tooltip
    if (!link || !label) { setShowTooltip(false); return }
    const bounds = link.getBoundingClientRect()
    setTooltip({ label, top: bounds.top + bounds.height / 2 })
    setShowTooltip(true)
  }

  return <>
    <nav id="sv-admin-sidebar-navigation" className="sv-admin-nav" aria-label="主导航"
      onPointerOver={event => { if (event.pointerType !== 'touch') reveal(event.target) }}
      onPointerLeave={() => setShowTooltip(false)} onScroll={() => setShowTooltip(false)}
      onFocus={event => reveal(event.target)} onBlur={() => setShowTooltip(false)}
      onKeyDown={event => { if (event.key === 'Escape') setShowTooltip(false) }}>
      <NavigationLinks active={active} count={count} onChoose={() => setShowTooltip(false)} />
    </nav>
    {tooltip && <span className="sv-admin-tooltip" aria-hidden="true"
      data-open={collapsed && showTooltip || undefined} style={{ top: tooltip.top }}>{tooltip.label}</span>}
  </>
}

function MobileNavigation({ active, count, onAssistant, onLogout, signingOut }: {
  active: string; count: number; onAssistant: () => void; onLogout: () => void; signingOut: boolean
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
        <NavigationLinks active={active} count={count} onChoose={close} />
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
  const collapseButton = useRef<HTMLButtonElement>(null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [serverTaskCount, setTaskCount] = useState(0)
  const [reviewCount, setReviewCount] = useState<ReviewCount>()
  const [cache, setCache] = useState<CachePage>()
  const [acquireCounts, setAcquireCounts] = useState<Record<string, number>>()
  const uploads = useSyncExternalStore(subscribePackageUploads, getPackageUploads)
  const taskCount = serverTaskCount + uploads.items.length
  const lastAccount = useRef(account.username)
  const [sessionChecksSuspended, suspendSessionChecks] = useState(false)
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
    function toggleSidebar(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.repeat ||
        !(event.metaKey || event.ctrlKey) || event.key !== '\\' || !collapseButton.current?.getClientRects().length) return
      if (document.querySelector('[data-slot="dialog-content"][data-state="open"], dialog:modal')) return
      event.preventDefault()
      if (document.activeElement?.closest('.sv-admin-brand')) collapseButton.current.focus({ preventScroll: true })
      setSidebarCollapsed(value => !value)
    }
    document.addEventListener('keydown', toggleSidebar)
    return () => document.removeEventListener('keydown', toggleSidebar)
  }, [])
  useEffect(() => {
    if (lastAccount.current !== account.username) clearPackageUploads()
    lastAccount.current = account.username
    setTaskCount(0)
    setReviewCount(undefined)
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
  }, 90_000, sessionChecksSuspended ? undefined : account.username)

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
  const acquiring = active === '/library/downloads'
  const mobileActive = active === '/library/artists' || active === '/library/playlists' ? '/library/songs' : active
  const outlet = <Suspense fallback={<p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />正在加载…</p>}>
    <Outlet context={{ account, setReviewCount, suspendSessionChecks } satisfies AdminSession} />
  </Suspense>
  const CollapseIcon = sidebarCollapsed ? PanelLeftOpen : PanelLeftClose
  const collapseLabel = sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'
  return <div className="sv-admin-shell" data-sidebar-collapsed={sidebarCollapsed || undefined}>
    <AdminPlayerProvider key={account.username}>
      <a className="sr-only z-50 rounded-md bg-card p-3 focus:not-sr-only focus:fixed focus:top-3 focus:left-3" href="#main-content"
        onClick={event => { event.preventDefault(); main.current?.focus() }}>跳转到主要内容</a>
      <aside className="sv-admin-side" data-collapsed={sidebarCollapsed || undefined}>
        <div className="sv-admin-brand-row">
          <Link to={overviewEntry.path} className="sv-admin-brand" aria-label="SingVerse 家庭音乐中心首页">
            <img src="/assets/brand/logo-mark.svg" width="26" height="26" alt="" /><span>SingVerse<span className="text-primary">.</span></span>
          </Link>
          <span className="sv-admin-online" aria-label="NAS 已连接"><i aria-hidden="true" />NAS</span>
          <button ref={collapseButton} className="sv-admin-collapse" type="button" aria-label={collapseLabel} title={collapseLabel}
            aria-keyshortcuts={'Meta+\\ Control+\\'} aria-expanded={!sidebarCollapsed} aria-controls="sv-admin-sidebar-navigation"
            onClick={() => setSidebarCollapsed(value => !value)}><CollapseIcon aria-hidden="true" /></button>
        </div>
        <SidebarNavigation active={active} count={taskCount} collapsed={sidebarCollapsed} />
        <div className="sv-admin-sidebar-footer">
          <CacheShortcut cache={cache} />
          <div className="sv-admin-tools">
            <button className="sv-admin-tool" type="button" aria-expanded={assistantOpen} title="助手" onClick={() => setAssistantOpen(true)}><Sparkles aria-hidden="true" /><span>助手</span></button>
            <Link className="sv-admin-tool" to={settingsPath} title="设置" aria-current={active === settingsPath ? 'page' : undefined}><Settings aria-hidden="true" /><span>设置</span></Link>
            <ThemeToggle />
            <AccountMenu account={account} disabled={signingOut} onLogout={() => void logout()} />
          </div>
        </div>
      </aside>
      <div className="sv-admin-workspace">
        <header className="sv-admin-topbar" data-scrolled={mainScrolled || undefined}>
          <MobileNavigation active={active} count={taskCount} onAssistant={() => setAssistantOpen(true)} signingOut={signingOut} onLogout={() => void logout()} />
          <h1 className="sr-only">{section.label}</h1>
          <GlobalSearch account={account.username} locationSearch={locationSearch} locationScope={locationScope} onSearch={submitSearch} />
          <a className="sv-admin-party-link" href="/party/" target="_blank" rel="noopener" aria-label="亲友点歌">
            <span>亲友点歌</span><ArrowUpRight className="sv-admin-party-arrow" aria-hidden="true" /><Mic className="sv-admin-party-mic" aria-hidden="true" />
          </a>
        </header>
        <main id="main-content" ref={main} tabIndex={-1} className="sv-admin-main" data-acquire={acquiring || undefined} onScroll={event => setMainScrolled(event.currentTarget.scrollTop > 0)}>
          {error && <Alert variant="destructive" className="mb-4"><AlertDescription>{error}</AlertDescription></Alert>}
          {active === '/library/playlists' && <CenterNavigation label="歌单与收藏" tabs={collectionsTabs} />}
          {active === reviewInboxPath && <CenterNavigation label="智能整理" tabs={studioTabs} counts={{ [taskEntry.path]: taskCount, [reviewInboxPath]: reviewCount?.total }} approximate={reviewCount?.partial ? reviewInboxPath : undefined} />}
          {active === '/library/playback-history' && <><CenterNavigation label="客厅 K 歌" tabs={livingTabs} /><LivingCenterBanner /></>}
          {acquiring ? <AcquireWorkspace key={account.username} account={account.username} counts={acquireCounts}>{outlet}</AcquireWorkspace>
            : active === settingsPath ? <SettingsLayout tabs={settingsTabs}>{outlet}</SettingsLayout> : outlet}
        </main>
      </div>
      <nav className="sv-admin-mobile-tabs" aria-label="移动端主导航">
        {mobileEntries.map(({ path, label, icon: Icon }) => <Link key={path} to={path} aria-current={mobileActive === path ? 'page' : undefined}>
          <span className="relative"><Icon aria-hidden="true" />{path === reviewInboxPath && <TaskCountBadge count={taskCount} />}</span>{label}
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
  </div>
}
