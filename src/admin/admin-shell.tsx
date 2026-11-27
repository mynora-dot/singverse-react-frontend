import { ArrowUpRight, ChevronDown, Clock3, FileText, KeyRound, LogOut, Menu, MessageSquare, Plus, Search, Settings } from 'lucide-react'
import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Link, Outlet, useLocation, useNavigate, useNavigation, useOutletContext } from 'react-router'
import { ThemeToggle } from '@/components/site-header'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { authRequest, type Account } from '@/lib/auth'
import { disableAutomaticLogin } from '@/lib/login-preferences'
import { cn } from '@/lib/utils'
import { updateAssistantSettings } from './modules/ai-settings/assistant-settings'
import { resetAssistant } from './modules/assistant/state'
import { clearPackageUploads, getPackageUploads, subscribePackageUploads } from './modules/background-tasks/package-uploads'
import { navigationContext, navigationGroups, overviewEntry, taskEntry } from './navigation'
import { bookmarkValue, pendingSongListFilters, songLibraryLens, songListFilters } from './song-library-query'
import { songPageIndex } from './songs-api'
import { useVisiblePolling } from './use-visible-polling'
import { TextInput } from '@/components/workbench/fields'
import './admin-shell.css'

const primaryGroups = navigationGroups.filter(group => group.id !== 'settings')
const settings = navigationGroups.find(group => group.id === 'settings')!
const navItem = 'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-medium hover:bg-accent [&>svg]:size-4'
const selected = 'bg-secondary text-primary'
const AssistantWidget = lazy(async () => ({ default: (await import('./modules/assistant/widget')).AssistantWidget }))

interface AdminSession {
  account: Account
  suspendSessionChecks: (suspended: boolean) => void
}

export function useAdminSession() {
  return useOutletContext<AdminSession>()
}

export function useAdminAccount() {
  return useAdminSession().account
}

function LinkTab({ path, current, children, className, onClick }: { path: string; current: boolean; children: ReactNode; className?: string; onClick?: () => void }) {
  return <Link to={path} aria-current={current ? 'page' : undefined} className={className ?? cn(navItem, current && selected)} onClick={onClick}>{children}</Link>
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
      <div className="absolute right-0 z-30 mt-2 grid w-[min(15rem,calc(100vw-2rem))] gap-1 rounded-lg border border-border bg-card p-2 shadow-lg">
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
  if (count <= 0) return null
  return <span aria-hidden="true" className="shrink-0 rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">{count > 99 ? '99+' : count}</span>
}

function MobileNavigation({ groupPath, taskLabel, taskCount }: { groupPath: string; taskLabel: string; taskCount: number }) {
  const [open, setOpen] = useState(false)
  const location = useLocation()
  const links = useRef<HTMLElement>(null)
  useEffect(() => setOpen(false), [location.key])

  function items(path: string, label: string, icon: ReactNode) {
    return <LinkTab key={path} path={path} current={groupPath === path} onClick={() => setOpen(false)}>{icon}{label}</LinkTab>
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="sv-admin-mobile-menu size-9 rounded-lg min-[901px]:hidden" aria-label="打开导航菜单"><Menu aria-hidden="true" /></Button>
      </SheetTrigger>
      <SheetContent size="sm" scrollBody={{ className: 'px-3 py-2' }}
        header={<SheetHeader>
          <SheetTitle>全部功能</SheetTitle>
          <SheetDescription className="sr-only">选择管理页面</SheetDescription>
        </SheetHeader>}
        onOpenAutoFocus={event => {
          const first = links.current?.querySelector<HTMLAnchorElement>('a[aria-current="page"]') ?? links.current?.querySelector('a')
          if (!first) return
          event.preventDefault()
          first.focus()
        }}>
        <nav ref={links} aria-label="全部导航" className="grid min-w-0 content-start gap-2">
          {items(overviewEntry.path, overviewEntry.label, <overviewEntry.icon aria-hidden="true" />)}
          {navigationGroups.map(group => (
            <section key={group.id} className="grid gap-1 border-t border-border pt-2" aria-labelledby={`nav-${group.id}`}>
              <h2 className="px-3 py-1 text-xs font-semibold text-muted-foreground" id={`nav-${group.id}`}>{group.label}</h2>
              {group.children.map(({ path, label, icon: Icon }) => items(path, label, <Icon aria-hidden="true" />))}
            </section>
          ))}
          {items('/system/assistant', '管理助手', <MessageSquare aria-hidden="true" />)}
          <Link to={taskEntry.path} aria-label={taskLabel} aria-current={groupPath === taskEntry.path ? 'page' : undefined}
            className={cn(navItem, groupPath === taskEntry.path && selected)} onClick={() => setOpen(false)}>
            <Clock3 aria-hidden="true" /><span>{taskEntry.label}</span><TaskCountBadge count={taskCount} />
          </Link>
          <ThemeToggle variant="sheet" />
          <a className={navItem} href="/party/" target="_blank" rel="noopener">亲友点歌页 <ArrowUpRight aria-hidden="true" /></a>
        </nav>
      </SheetContent>
    </Sheet>
  )
}

export function AdminShell({ account }: { account: Account }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { location: nextLocation } = useNavigation()
  const { group, activePath } = navigationContext(location.pathname)
  const main = useRef<HTMLElement>(null)
  const [serverTaskCount, setTaskCount] = useState(0)
  const uploads = useSyncExternalStore(subscribePackageUploads, getPackageUploads)
  const taskCount = serverTaskCount + uploads.items.length
  const lastAccount = useRef(account.username)
  const [sessionChecksSuspended, suspendSessionChecks] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [error, setError] = useState('')
  const songQuery = location.pathname === '/library/songs' ? new URLSearchParams(location.search) : null
  const browsingSongs = songQuery !== null && songLibraryLens(songQuery) === 'songs'
  const listFilters = browsingSongs ? songListFilters(songQuery) : null
  const filters = browsingSongs ? pendingSongListFilters(nextLocation) ?? listFilters : null
  const identitySearch = songQuery ? bookmarkValue(songQuery, 'search') ?? '' : ''
  const pathSearch = listFilters?.get('q') ?? ''
  const locationSearch = identitySearch || pathSearch
  const locationScope = !identitySearch && pathSearch ? 'path' : 'identity'
  const [search, setSearch] = useState(locationSearch)
  const [searchScope, setSearchScope] = useState<'identity' | 'path'>(locationScope)
  const [searchOpen, setSearchOpen] = useState(false)
  const searchByPath = browsingSongs && searchScope === 'path'
  const searchLabel = searchByPath ? '搜索文件路径' : '在曲库中搜索歌曲或歌手'
  const searchPlaceholder = searchByPath ? '文件名或路径' : browsingSongs ? '搜索歌曲或歌手' : searchLabel
  const searchId = useId()
  const searchInput = useRef<HTMLInputElement>(null)
  const searchToggle = useRef<HTMLButtonElement>(null)
  const taskLabel = taskCount ? `任务中心，${taskCount} 个进行中` : '任务中心'

  useEffect(() => {
    setSearch(locationSearch)
    setSearchScope(locationScope)
    setSearchOpen(false)
  }, [location.key, locationSearch, locationScope])
  useLayoutEffect(() => {
    if (searchOpen) searchInput.current?.focus({ preventScroll: true })
  }, [searchOpen])
  useEffect(() => {
    if (lastAccount.current !== account.username) clearPackageUploads()
    lastAccount.current = account.username
    setTaskCount(0)
  }, [account.username])
  useEffect(() => () => {
    resetAssistant()
    updateAssistantSettings(null)
  }, [account.username])
  useVisiblePolling(async signal => {
    const page = await authRequest<{ totalElements?: number }>('/api/v1/background-tasks?view=ACTIVE&page=0&size=1', 'GET', undefined, 10000, signal)
    if (!signal.aborted) setTaskCount(page.totalElements ?? 0)
  }, 30_000, sessionChecksSuspended ? undefined : `${account.username}:${uploads.receipt?.job.id ?? ''}`)

  const formal = new URLSearchParams({ lens: 'formal' })
  const sourceId = filters?.get('sourceId')
  const bookmarkedPage = songPageIndex(listFilters?.get('page') ?? null)
  const keyword = search.trim()
  if (browsingSongs && !searchByPath && keyword) formal.set('search', keyword)
  if (sourceId) formal.set('sourceId', sourceId)
  if (bookmarkedPage > 0) formal.set('page', String(bookmarkedPage + 1))

  function closeSearch() {
    setSearchOpen(false)
    searchToggle.current?.focus({ preventScroll: true })
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const params = new URLSearchParams(filters ?? undefined)
    params.delete('page')
    params.delete('search')
    params.delete('q')
    if (keyword) params.set(searchByPath ? 'q' : 'search', keyword)
    params.set('lens', 'songs')
    if (searchOpen) closeSearch()
    void navigate({ pathname: '/library/songs', search: params.toString(), hash: browsingSongs ? location.hash : '' }, { replace: browsingSongs })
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

  return (
    <div className={cn('flex min-h-dvh flex-col', activePath === '/library/artists' && 'sv-admin-shell--artists')}>
      <a className="sr-only z-50 rounded-md bg-card p-3 focus:not-sr-only focus:fixed focus:top-3 focus:left-3" href="#main-content" onClick={event => {
        event.preventDefault()
        main.current?.focus()
      }}>跳转到主要内容</a>
      <header className="sv-admin-header sticky top-0 z-20 bg-card [@media(max-height:500px)]:relative">
        <div className="sv-admin-header-main sv-admin-container">
          <Link to={overviewEntry.path} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md font-bold tracking-tight sm:text-xl" aria-label="SingVerse 家庭音乐中心首页">
            <img src="/assets/brand/logo-mark.svg" width="34" height="34" alt="" className="size-8 rounded-lg" />
            <span>SingVerse<span className="text-primary">.</span></span>
          </Link>
          <nav className="hidden shrink-0 items-center gap-0.5 min-[901px]:flex" aria-label="主导航">
            <LinkTab path={overviewEntry.path} current={activePath === overviewEntry.path} className="sv-admin-primary-link">{overviewEntry.label}</LinkTab>
            {primaryGroups.map(item => <LinkTab key={item.id} path={item.path} current={group?.id === item.id} className="sv-admin-primary-link">{item.label}</LinkTab>)}
          </nav>
          {location.pathname !== overviewEntry.path && (
            <div className={cn('sv-admin-search', browsingSongs && 'sv-admin-search--library')}
              onKeyDown={event => {
                if (!searchOpen || event.key !== 'Escape') return
                event.preventDefault()
                event.stopPropagation()
                closeSearch()
              }}
              onBlur={event => {
                if (searchOpen && !event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false)
              }}>
              {browsingSongs && <Button ref={searchToggle} type="button" variant="ghost" size="icon" className="sv-admin-search-toggle"
                aria-label="打开曲库搜索" title="曲库搜索" aria-expanded={searchOpen} aria-controls={searchId}
                onClick={() => setSearchOpen(open => !open)}><Search aria-hidden="true" /></Button>}
              <form id={searchId} role="search" aria-label="曲库搜索" className="sv-admin-search-form" data-open={searchOpen || undefined} onSubmit={submitSearch}>
                <div className="relative min-w-0 flex-1">
                  {browsingSongs
                    ? <Button type="submit" variant="ghost" size="icon" className="sv-admin-search-submit" aria-label="搜索曲库" title="搜索曲库"><Search aria-hidden="true" /></Button>
                    : <Search className="pointer-events-none absolute top-1/2 left-3 z-1 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />}
                  <TextInput ref={searchInput} type="search" variant="borderless" value={search} onChange={event => setSearch(event.target.value)}
                    className="sv-admin-global-search" maxLength={browsingSongs ? 200 : undefined}
                    aria-label={searchLabel} placeholder={searchPlaceholder} />
                </div>
                {browsingSongs && <select className="sv-admin-search-scope" aria-label="歌曲搜索范围" value={searchScope}
                  onChange={event => setSearchScope(event.target.value === 'path' ? 'path' : 'identity')}>
                  <option value="identity">全部</option>
                  <option value="path">路径</option>
                </select>}
              </form>
            </div>
          )}
          <MobileNavigation groupPath={activePath} taskLabel={taskLabel} taskCount={taskCount} />
          <div className="sv-admin-utilities">
            <nav className="sv-admin-tools" aria-label="主要功能">
              <Link to={taskEntry.path} aria-label={taskLabel} aria-current={activePath === taskEntry.path ? 'page' : undefined} className="sv-admin-tool">
                <Clock3 aria-hidden="true" /><span>任务</span>
                <TaskCountBadge count={taskCount} />
              </Link>
              <Link to="/system/assistant" aria-label="管理助手" aria-current={activePath === '/system/assistant' ? 'page' : undefined} className="sv-admin-tool"><MessageSquare aria-hidden="true" /><span>助手</span></Link>
              <Link to={settings.path} aria-label="设置" aria-current={group?.id === settings.id ? 'page' : undefined} className="sv-admin-tool"><Settings aria-hidden="true" /><span>设置</span></Link>
            </nav>
            <div className="sv-admin-personal">
              <ThemeToggle />
              <AccountMenu account={account} disabled={signingOut} onLogout={() => void logout()} />
            </div>
          </div>
        </div>
      </header>
      {group && (
        <div className="sv-admin-subnav bg-card">
          <div className="sv-admin-container flex min-w-0 items-center gap-2">
            <nav aria-label={`${group.label}分区`} className={cn('flex min-w-0 flex-1 gap-2 sm:gap-4',
              browsingSongs && 'max-[479px]:gap-1', group.children.length > 4 && 'max-sm:grid max-sm:grid-cols-5 max-sm:gap-0')}>
              {group.children.map(item => <LinkTab key={item.path} path={item.path} current={activePath === item.path}
                className={cn('sv-admin-subnav-link', group.children.length > 4 && 'sv-admin-subnav-link--compact')}>{item.label}</LinkTab>)}
            </nav>
            {browsingSongs && <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <Button asChild variant="outline" size="sm" className="max-[479px]:min-w-9 max-[479px]:px-0 [@media(pointer:coarse)]:min-w-11">
                <Link replace to={`/library/songs?${formal}`} aria-label="资料管理" title="资料管理">
                  <FileText className="min-[480px]:hidden" aria-hidden="true" /><span className="hidden min-[480px]:inline">资料管理</span>
                </Link>
              </Button>
              <Button asChild size="sm" className="max-[379px]:min-w-9 max-[379px]:px-0 [@media(pointer:coarse)]:min-w-11">
                <Link to="/library/media" aria-label="添加来源" title="添加来源">
                  <Plus aria-hidden="true" /><span className="hidden min-[380px]:inline">添加来源</span>
                </Link>
              </Button>
            </div>}
          </div>
        </div>
      )}
      <main id="main-content" ref={main} tabIndex={-1} className="sv-admin-main sv-admin-container min-w-0 grow py-3 outline-none sm:py-4">
        {error && <Alert variant="destructive" className="mx-auto mb-4 max-w-7xl"><AlertDescription>{error}</AlertDescription></Alert>}
        <Outlet context={{ account, suspendSessionChecks } satisfies AdminSession} />
      </main>
      <footer className="sv-admin-container flex min-w-0 items-center justify-between gap-3 pt-3 pb-20 text-sm text-muted-foreground sm:pb-16">
        <span>SingVerse</span>
        <a className="inline-flex min-h-11 items-center gap-2 hover:text-primary" href="/party/" target="_blank" rel="noopener">打开亲友点歌页 <ArrowUpRight className="size-4" aria-hidden="true" /></a>
      </footer>
      {location.pathname !== '/system/assistant' && <Suspense fallback={null}><AssistantWidget account={account.username} /></Suspense>}
    </div>
  )
}
