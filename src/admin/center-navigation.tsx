import { useEffect, useId, useRef, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { Link, useLocation } from 'react-router'
import type { LucideIcon } from 'lucide-react'
import { SelectionIndicator } from '@/components/ui/selection-indicator'
import { pathMatches } from './navigation'

type NavigationTab = { path: string; label: string; icon?: LucideIcon }

export function CenterNavigation({ label, tabs, counts, approximate, settings = false, pills = false }: {
  label: string; tabs: readonly NavigationTab[]; counts?: Readonly<Record<string, number | undefined>>; approximate?: string; settings?: boolean; pills?: boolean
}) {
  const location = useLocation()
  const indicator = useId()
  const query = new URLSearchParams(location.search)
  const active = useRef<HTMLAnchorElement>(null)
  const matching = tabs.map(tab => {
    const [pathname, params] = tab.path.split('?')
    if (!pathMatches(location.pathname, pathname)) return -1
    if (params && [...new URLSearchParams(params)].some(([key, value]) => query.get(key) !== value)) return -1
    return tab.path.length
  })
  const highest = Math.max(...matching)
  const badges = tabs.map(({ path }) => {
    const count = counts?.[path]
    if (count === undefined || count < 0 || (!pills && count === 0)) return ''
    return count > 99 ? '99+' : count + (approximate === path ? '+' : '')
  })
  const badgeLabels = badges.join('|')

  useEffect(() => {
    const link = active.current
    const parent = link?.parentElement
    if (!parent || !link || parent.scrollWidth <= parent.clientWidth) return
    const left = link.offsetLeft
    if (left < parent.scrollLeft) parent.scrollLeft = left
    const right = left + link.offsetWidth
    if (right > parent.scrollLeft + parent.clientWidth) parent.scrollLeft = right - parent.clientWidth
  }, [location.pathname, location.search, badgeLabels])

  return <motion.nav layoutScroll aria-label={label} className={settings ? 'sv-settings-nav' : 'sv-center-tabs'} data-pills={pills || undefined}>
    {tabs.map(({ path, label, icon: Icon }, index) => {
      const current = highest >= 0 && matching[index] === highest
      return <Link key={path} to={path} ref={current ? active : undefined} aria-current={current ? 'page' : undefined}>
        {current && !pills && <SelectionIndicator id={indicator} underline={!settings} />}
        {Icon && <Icon aria-hidden="true" />}<span>{label}</span>
        {badges[index] && <span className="sv-tab-count">{badges[index]}</span>}
      </Link>
    })}
  </motion.nav>
}

export function SettingsLayout({ tabs, children }: { tabs: readonly NavigationTab[]; children: ReactNode }) {
  return <div className="sv-settings-layout">
    <CenterNavigation label="设置分类" tabs={tabs} settings />
    <div className="sv-settings-content min-w-0">{children}</div>
  </div>
}
