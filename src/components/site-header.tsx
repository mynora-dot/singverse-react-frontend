import { Check, Download, Moon, Sun } from 'lucide-react'
import { useSyncExternalStore, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

const themeKey = 'singverse.react.theme'
const previousThemeKey = 'singverse.admin.theme'
const themeChange = 'singverse-react:theme-change'
type Theme = 'light' | 'dark'

function readStoredTheme(key: string) {
  try { return localStorage.getItem(key) }
  catch { return null }
}

function normalizeTheme(value: string | null): Theme | undefined {
  if (value === 'dark' || value === 'midnight' || value === 'graphite') return 'dark'
  if (value === 'light' || value === 'indigo' || value === 'pine' || value === 'vermilion' || value === 'celadon') return 'light'
}

export function initTheme() {
  const stored = readStoredTheme(themeKey)
  const current = normalizeTheme(stored)
  const legacy = current ? null : readStoredTheme(previousThemeKey)
  const theme = current ?? normalizeTheme(legacy) ?? 'light'
  document.documentElement.dataset.theme = theme
  const original = stored ?? legacy
  if (original !== null && original !== theme) {
    try { localStorage.setItem(themeKey, theme) }
    catch { /* Use the normalized value for the current page. */ }
  }
}

function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

function onThemeChange(listener: () => void) {
  window.addEventListener(themeChange, listener)
  return () => window.removeEventListener(themeChange, listener)
}

export function ThemeToggle({ variant = 'bar' }: { variant?: 'bar' | 'sheet' | 'sidebar' }) {
  const theme = useSyncExternalStore(onThemeChange, currentTheme)
  const dark = theme === 'dark'
  const label = dark ? '切换浅色外观' : '切换深色外观'
  function setTheme(next: Theme) {
    document.documentElement.dataset.theme = next
    try { localStorage.setItem(themeKey, next) }
    catch { /* Apply the theme for the current page even if storage is disabled. */ }
    window.dispatchEvent(new Event(themeChange))
  }
  if (variant === 'sheet') return (
    <section className="grid gap-2 border-t border-border pt-2" aria-label="外观主题">
      <h2 className="px-3 py-1 text-xs font-semibold text-muted-foreground">外观主题</h2>
      <div role="group" aria-label="选择外观主题" className="grid grid-cols-2 gap-2">
        {([{ id: 'light', name: '浅色', Icon: Sun }, { id: 'dark', name: '深色', Icon: Moon }] as const).map(({ id, name, Icon }) => (
          <Button key={id} type="button" variant={theme === id ? 'secondary' : 'outline'} aria-pressed={theme === id} className="min-h-11 justify-start"
            onClick={() => setTheme(id)}>
            <Icon aria-hidden="true" />{name}{theme === id && <Check className="ml-auto" aria-hidden="true" />}
          </Button>
        ))}
      </div>
    </section>
  )
  return (
    <Button type="button" variant="ghost" size="icon" className="theme-switcher" aria-label={label} title={variant === 'sidebar' ? undefined : label}
      data-sidebar-tooltip={variant === 'sidebar' ? '外观主题' : undefined} data-sidebar-detail={variant === 'sidebar' ? (dark ? '当前为深色' : '当前为浅色') : undefined}
      onClick={() => setTheme(dark ? 'light' : 'dark')}>
      {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </Button>
  )
}

export function SiteHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="sv-panel border-b border-border">
      <div className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 sm:px-6">
        <a className="inline-flex min-h-11 items-center gap-2.5 rounded-md text-lg font-bold tracking-tight" href="/">
          <img src="/assets/brand/logo-mark.png" alt="" width="32" height="32" className="rounded-lg" />
          SingVerse
        </a>
        <nav aria-label="站点入口" className="flex flex-wrap items-center gap-1 sm:gap-2">
          {children ?? (
            <Button asChild variant="ghost">
              <a href="/downloads/"><Download aria-hidden="true" />客户端下载</a>
            </Button>
          )}
          <ThemeToggle />
        </nav>
      </div>
    </header>
  )
}
