import { ArrowRight, Download, FolderOpen, Headphones, LibraryBig, Mic, Settings, WandSparkles, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { ThemeToggle } from '@/components/site-header'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { safeLoginRedirect } from '@/lib/login-preferences'
import { LoginForm } from '../../login-form'
import './home.css'

const entries = [
  { title: '歌曲', description: '搜索曲目，管理歌曲文件', path: '/library/songs', icon: Headphones, tone: 'blue' },
  { title: '歌曲来源', description: '连接本地目录和 WebDAV 曲库', path: '/library/media', icon: FolderOpen, tone: 'amber' },
  { title: '歌单', description: '创建歌单，编排歌曲顺序', path: '/library/playlists', icon: LibraryBig, tone: 'green' },
  { title: '歌曲信息', description: '整理歌名、歌手与专辑封面', path: '/library/songs/metadata', icon: WandSparkles, tone: 'purple' },
  { title: '设置', description: '配置音乐平台和歌曲信息来源', path: '/system/music-platforms', icon: Settings, tone: 'slate' },
]

export function HomeView() {
  const location = useLocation()
  const navigate = useNavigate()
  const fromRoute = location.pathname === '/login'
  const [login, setLogin] = useState<{ destination?: string } | null>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const primary = useRef<HTMLButtonElement>(null)
  const main = useRef<HTMLElement>(null)
  const redirects = new URLSearchParams(location.search).getAll('redirect')
  const destination = (fromRoute ? undefined : login?.destination) ?? (redirects.length === 1 ? redirects[0] : undefined)
  const latestDestination = useRef(destination)
  const sessionError = (location.state as { reason?: string } | null)?.reason

  useLayoutEffect(() => { latestDestination.current = destination }, [destination])
  useLayoutEffect(() => {
    if (fromRoute) {
      setLogin(null)
      opener.current = null
    }
  }, [fromRoute])

  function close() {
    setLogin(null)
    if (fromRoute) void navigate('/', { replace: true })
  }

  function jumpToMain() {
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    main.current?.scrollIntoView({ behavior, block: 'start' })
    main.current?.focus({ preventScroll: true })
  }

  return (
    <div className="sv-home">
      <a className="sv-home-skip" href="#home-main" onClick={event => { event.preventDefault(); jumpToMain() }}>跳到主要内容</a>
      <header className="sv-home-header">
        <div className="sv-home-bar sv-home-wrap">
          <a className="sv-home-brand" href="#/" aria-label="SingVerse 首页" onClick={event => { event.preventDefault(); jumpToMain() }}>
            <img src="/assets/brand/logo-mark.svg" width="36" height="36" alt="" />
            <span className="sv-home-wordmark">SingVerse<span>.</span></span>
          </a>
          <nav className="sv-home-nav" aria-label="公共入口">
            <a href="/party/"><Mic aria-hidden="true" />亲友点歌</a>
            <a href="/downloads/"><Download aria-hidden="true" />下载客户端</a>
            <ThemeToggle />
          </nav>
        </div>
      </header>
      <main id="home-main" ref={main} className="sv-home-main sv-home-wrap" tabIndex={-1}>
        <div className="sv-home-hero">
          <div className="sv-home-heading">
            <h1>管理中心</h1>
            <p>整理家庭曲库，查看播放记录。</p>
            <Button ref={primary} className="sv-home-primary" type="button" onClick={event => { opener.current = event.currentTarget; setLogin({}) }}>
              管理员登录 <ArrowRight aria-hidden="true" />
            </Button>
          </div>
        </div>
        <h2 id="home-shortcuts" className="sv-home-section-title">快捷入口</h2>
        <nav className="sv-home-entries" aria-labelledby="home-shortcuts">
          {entries.map(({ title, description, path, icon: Icon, tone }) => (
            <button key={path} type="button" data-tone={tone} aria-label={`登录后打开${title}`} aria-description={description}
              onClick={event => { opener.current = event.currentTarget; setLogin({ destination: path }) }}>
              <span className="sv-home-entry-icon"><Icon aria-hidden="true" /></span>
              <ArrowRight className="sv-home-entry-arrow" aria-hidden="true" />
              <span className="sv-home-entry-copy"><strong>{title}</strong><span>{description}</span></span>
            </button>
          ))}
        </nav>
      </main>
      <Dialog open={fromRoute || login !== null} onOpenChange={open => { if (!open) close() }}>
        <DialogContent className="max-w-md" showCloseButton={false} aria-describedby={undefined} onCloseAutoFocus={event => {
          event.preventDefault()
          ;(opener.current ?? primary.current)?.focus({ preventScroll: true })
        }}>
          <DialogHeader>
            <DialogTitle asChild className="sr-only"><span>登录管理中心</span></DialogTitle>
            <div className="flex items-center gap-2 text-lg font-semibold" aria-hidden="true">
              <img src="/assets/brand/logo-mark.svg" width="33" height="33" alt="" />
              <span>SingVerse<span className="text-primary">.</span></span>
            </div>
          </DialogHeader>
          <LoginForm initialError={sessionError} onDismiss={close} onAuthenticated={() => {
            setLogin(null)
            void navigate(safeLoginRedirect(latestDestination.current), { replace: true })
          }} />
          <Button type="button" variant="ghost" size="icon" className="absolute top-2 right-2" aria-label="关闭登录窗口" onClick={close}>
            <X aria-hidden="true" />
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  )
}
