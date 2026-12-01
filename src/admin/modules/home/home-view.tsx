import { Download, Mic } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router'
import { ThemeToggle } from '@/components/site-header'
import { safeLoginRedirect } from '@/lib/login-preferences'
import { LoginForm } from '../../login-form'
import './home.css'

export function HomeView() {
  const location = useLocation()
  const navigate = useNavigate()
  const redirects = new URLSearchParams(location.search).getAll('redirect')
  const destination = safeLoginRedirect(redirects.length === 1 ? redirects[0] : undefined)
  const sessionError = (location.state as { reason?: string } | null)?.reason

  return <main className="sv-login">
    <div className="sv-login-theme"><ThemeToggle /></div>
    <section className="sv-login-card sv-glass-panel sv-motion-route" aria-label="SingVerse 家庭音乐中心">
      <header className="sv-login-brand">
        <img src="/assets/brand/logo-mark.svg" width="38" height="38" alt="" />
        <strong>SingVerse<span>.</span></strong>
      </header>
      <LoginForm key={location.key} initialError={sessionError} onAuthenticated={() => void navigate(destination, { replace: true })} />
      <nav aria-label="公共入口" className="sv-login-links">
        <a href="/party/"><Mic aria-hidden="true" />亲友点歌</a>
        <a href="/downloads/"><Download aria-hidden="true" />客户端下载</a>
      </nav>
    </section>
  </main>
}
