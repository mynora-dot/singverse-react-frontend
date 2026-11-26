import { ArrowUpRight, ChevronDown, Clock3, KeyRound, LogOut, Menu, MessageSquare, Search, Settings } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Link, Outlet, useLocation, useNavigate, useOutletContext } from 'react-router'
import { ThemeToggle } from '@/components/site-header'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { authRequest, type Account } from '@/lib/auth'
import { disableAutomaticLogin } from '@/lib/login-preferences'
import { cn } from '@/lib/utils'
import { updateAssistantSettings } from './modules/ai-settings/assistant-settings'
import { resetAssistant } from './modules/assistant/state'
import { clearPackageUploads, getPackageUploads, subscribePackageUploads } from './modules/background-tasks/package-uploads'
import { navigationContext, navigationGroups, overviewEntry, taskEntry } from './navigation'
import { useVisiblePolling } from './use-visible-polling'

const primaryGroups = navigationGroups.filter(group => group.id !== 'settings')
const settings = navigationGroups.find(group => group.id === 'settings')!
const navItem = 'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-medium hover:bg-accent [&>svg]:size-4'
const toolItem = cn(navItem, 'whitespace-nowrap max-[761px]:justify-center max-[761px]:px-2')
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

function LinkTab({ path, current, children, onClick }: { path: string; current: boolean; children: ReactNode; onClick?: () => void }) {
  return <Link to={path} aria-current={current ? 'page' : undefined} className={cn(navItem, current && selected)} onClick={onClick}>{children}</Link>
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
      <summary ref={trigger} className="flex min-h-11 items-center gap-1 rounded-md px-1.5 marker:content-none hover:bg-accent" aria-label="账号菜单">
        <span className="relative grid size-8 place-items-center rounded-full bg-secondary font-semibold text-primary">
          {account.username.slice(0, 1).toUpperCase()}
          {account.defaultPassword && <span className="absolute -top-0.5 right-0 size-2.5 rounded-full bg-destructive" aria-label="安全提醒" />}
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
    return <LinkTab path={path} current={groupPath === path} onClick={() => setOpen(false)}>{icon}{label}</LinkTab>
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="min-[901px]:hidden" aria-label="打开导航菜单"><Menu aria-hidden="true" /></Button>
      </DialogTrigger>
      <DialogContent className="top-0 right-0 left-auto h-dvh max-h-dvh w-[min(24rem,100vw)] max-w-none translate-x-0 translate-y-0 content-start rounded-none border-0 border-l border-border"
        onOpenAutoFocus={event => {
          const first = links.current?.querySelector<HTMLAnchorElement>('a[aria-current="page"]') ?? links.current?.querySelector('a')
          if (!first) return
          event.preventDefault()
          first.focus()
        }}>
        <DialogHeader>
          <DialogTitle>全部功能</DialogTitle>
          <DialogDescription className="sr-only">选择管理页面</DialogDescription>
        </DialogHeader>
        <nav ref={links} aria-label="全部导航" className="grid gap-3">
          {items(overviewEntry.path, overviewEntry.label, <overviewEntry.icon aria-hidden="true" />)}
          {navigationGroups.map(group => (
            <section key={group.id} className="grid gap-1 border-t border-border pt-2" aria-labelledby={`nav-${group.id}`}>
              <h2 className="px-3 py-1 text-xs font-semibold text-muted-foreground" id={`nav-${group.id}`}>{group.label}</h2>
              {group.children.map(({ path, label, icon: Icon }) => <div key={path}>{items(path, label, <Icon aria-hidden="true" />)}</div>)}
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
      </DialogContent>
    </Dialog>
  )
}

export function AdminShell({ account }: { account: Account }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { group, activePath } = navigationContext(location.pathname)
  const main = useRef<HTMLElement>(null)
  const sections = useRef<HTMLElement>(null)
  const [serverTaskCount, setTaskCount] = useState(0)
  const uploads = useSyncExternalStore(subscribePackageUploads, getPackageUploads)
  const taskCount = serverTaskCount + uploads.items.length
  const lastAccount = useRef(account.username)
  const [sessionChecksSuspended, suspendSessionChecks] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [error, setError] = useState('')
  const searchValues = new URLSearchParams(location.search).getAll('search')
  const locationSearch = location.pathname === '/library/songs' && searchValues.length === 1 ? searchValues[0] ?? '' : ''
  const [search, setSearch] = useState(locationSearch)
  const taskLabel = taskCount ? `任务中心，${taskCount} 个进行中` : '任务中心'

  useEffect(() => setSearch(locationSearch), [location.key, locationSearch])
  useEffect(() => {
    const nav = sections.current
    const entry = nav?.querySelector('[aria-current="page"]')
    if (!nav || !entry) return
    const bounds = nav.getBoundingClientRect()
    const active = entry.getBoundingClientRect()
    if (active.left < bounds.left) nav.scrollLeft += active.left - bounds.left - 12
    if (active.right > bounds.right) nav.scrollLeft += active.right - bounds.right + 12
  }, [activePath])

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

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const params = new URLSearchParams({ lens: 'songs' })
    if (search.trim()) params.set('search', search.trim())
    void navigate({ pathname: '/library/songs', search: params.toString() })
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
    <div className="flex min-h-dvh flex-col">
      <a className="sr-only z-50 rounded-md bg-card p-3 focus:not-sr-only focus:fixed focus:top-3 focus:left-3" href="#main-content" onClick={event => {
        event.preventDefault()
        main.current?.focus()
      }}>跳转到主要内容</a>
      <header className="sv-panel sticky top-0 z-20 border-b border-border">
        <div className="mx-auto flex min-h-16 max-w-[1480px] items-center justify-between gap-2 px-3 sm:px-6 xl:min-h-[72px] max-[761px]:grid max-[761px]:grid-cols-[minmax(0,1fr)_auto] max-[761px]:grid-rows-[4rem_auto] max-[761px]:gap-y-0 max-[761px]:pb-3">
          <Link to={overviewEntry.path} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md font-bold tracking-tight sm:text-xl" aria-label="SingVerse 家庭音乐中心首页">
            <img src="/assets/brand/logo-mark.svg" width="34" height="34" alt="" className="size-8 rounded-lg" />
            <span>SingVerse<span className="text-primary">.</span></span>
          </Link>
          <nav className="hidden items-center gap-0.5 min-[901px]:flex" aria-label="主导航">
            <LinkTab path={overviewEntry.path} current={activePath === overviewEntry.path}>{overviewEntry.label}</LinkTab>
            {primaryGroups.map(item => <LinkTab key={item.id} path={item.path} current={group?.id === item.id}>{item.label}</LinkTab>)}
          </nav>
          {location.pathname !== overviewEntry.path && (
            <form role="search" className="relative hidden min-w-0 max-w-[200px] grow min-[1101px]:block xl:max-w-72" onSubmit={submitSearch}>
              <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden="true" />
              <input type="search" value={search} onChange={event => setSearch(event.target.value)} className="min-h-11 w-full rounded-lg border border-border bg-background pr-3 pl-9 text-sm"
                aria-label="在曲库中搜索歌曲或歌手" placeholder="在曲库中搜索歌曲或歌手" />
            </form>
          )}
          <div className="ml-auto flex min-w-0 items-center gap-0.5 max-[761px]:contents">
            <div className="flex items-center gap-0.5">
              <ThemeToggle />
              <AccountMenu account={account} disabled={signingOut} onLogout={() => void logout()} />
              <MobileNavigation groupPath={activePath} taskLabel={taskLabel} taskCount={taskCount} />
            </div>
            <nav className="flex items-center max-[761px]:col-span-2 max-[761px]:grid max-[761px]:grid-cols-3 max-[761px]:gap-2" aria-label="主要功能">
              <Link to={taskEntry.path} aria-label={taskLabel} aria-current={activePath === taskEntry.path ? 'page' : undefined} className={cn(toolItem, activePath === taskEntry.path && selected)}>
                <Clock3 aria-hidden="true" /><span>任务</span>
                <TaskCountBadge count={taskCount} />
              </Link>
              <Link to="/system/assistant" aria-label="管理助手" aria-current={activePath === '/system/assistant' ? 'page' : undefined} className={cn(toolItem, activePath === '/system/assistant' && selected)}><MessageSquare aria-hidden="true" /><span>助手</span></Link>
              <Link to={settings.path} aria-label="设置" aria-current={group?.id === settings.id ? 'page' : undefined} className={cn(toolItem, group?.id === settings.id && selected)}><Settings aria-hidden="true" /><span>设置</span></Link>
            </nav>
          </div>
        </div>
      </header>
      {group && (
        <div className="border-b border-border bg-card">
          <nav ref={sections} aria-label={`${group.label}分区`} className="mx-auto flex max-w-[1480px] gap-1 overflow-x-auto px-3 py-1 sm:px-6">
            {group.children.map(item => <LinkTab key={item.path} path={item.path} current={activePath === item.path}>{item.label}</LinkTab>)}
          </nav>
        </div>
      )}
      <main id="main-content" ref={main} tabIndex={-1} className="mx-auto w-full max-w-[1480px] grow px-4 py-6 outline-none sm:px-6 md:py-8">
        {error && <Alert variant="destructive" className="mb-4"><AlertDescription>{error}</AlertDescription></Alert>}
        <Outlet context={{ account, suspendSessionChecks } satisfies AdminSession} />
      </main>
      <footer className="mx-auto flex w-full max-w-[1480px] items-center justify-between gap-3 px-4 py-4 text-sm text-muted-foreground sm:px-6">
        <span>SingVerse</span>
        <a className="inline-flex min-h-11 items-center gap-2 hover:text-primary" href="/party/" target="_blank" rel="noopener">打开亲友点歌页 <ArrowUpRight className="size-4" aria-hidden="true" /></a>
      </footer>
      {location.pathname !== '/system/assistant' && <Suspense fallback={null}><AssistantWidget account={account.username} /></Suspense>}
    </div>
  )
}
