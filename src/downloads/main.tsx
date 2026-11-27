import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { SiteHeader, initTheme } from '@/components/site-header'
import { Button } from '@/components/ui/button'
import { WorkbenchProvider } from '@/components/workbench/provider'
import '@/styles.css'
import { ClientDownloads } from './ClientDownloads'

function DownloadsApp() {
  useEffect(() => {
    const main = document.getElementById('main-content')
    if (!main) return
    let stopAligning: (() => void) | undefined

    const followHash = () => {
      stopAligning?.()
      const platform = window.location.hash.slice(1)
      if (platform !== 'mobile' && platform !== 'tv') return
      const target = document.getElementById(platform)
      if (!target) return

      const listeners = new AbortController()
      const alignCard = () => {
        if (!listeners.signal.aborted) target.scrollIntoView({ block: 'start' })
      }
      alignCard()
      // An earlier card can grow while the shared download link already points here.
      const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(alignCard) : undefined
      observer?.observe(main)
      stopAligning = () => {
        observer?.disconnect()
        listeners.abort()
        stopAligning = undefined
      }
      for (const event of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
        window.addEventListener(event, stopAligning, { capture: true, passive: true, signal: listeners.signal })
      }
    }
    window.addEventListener('hashchange', followHash)
    followHash()
    return () => {
      window.removeEventListener('hashchange', followHash)
      stopAligning?.()
    }
  }, [])

  return (
    <>
      <SiteHeader>
        <Button asChild variant="ghost"><a href="/">管理中心</a></Button>
      </SiteHeader>
      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[1080px] px-4 pt-10 pb-12 sm:px-6 sm:pt-14">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">客户端下载</h1>
        <p className="mt-3 mb-8 text-base leading-relaxed text-muted-foreground">将 SingVerse 安装到手机和电视，连接家中的 NAS 开始欢唱。</p>
        <ClientDownloads />
      </main>
    </>
  )
}

initTheme()
createRoot(document.getElementById('app')!).render(<StrictMode><WorkbenchProvider><DownloadsApp /></WorkbenchProvider></StrictMode>)
