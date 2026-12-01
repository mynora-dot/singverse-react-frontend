import { KeyRound, LogOut, PanelLeftClose, PanelLeftOpen, Settings } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Link, useLocation } from 'react-router'
import { ThemeToggle } from '@/components/site-header'
import { Button } from '@/components/ui/button'
import type { Account } from '@/lib/auth'
import { svTransition } from '@/lib/motion'
import { useAssistantSettings } from './modules/ai-settings/assistant-settings'
import { useLivingTelevisions } from './modules/playback-history/living-status'
import type { CachePage } from './modules/song-cache/api'
import { navigationGroups, overviewEntry, reviewInboxPath, settingsPath } from './navigation'
import { cacheUsageLabel, SidebarCache } from './sidebar-cache'

export type ReviewCount = { total: number; partial: boolean }
type Status = { text: string; tone: 'idle' | 'online' | 'ready' }
type Popup = 'cache' | 'account'
type Hint = { title: string; detail?: string; status?: string; top: number }

function reviewLabel(count?: ReviewCount) {
  if (!count || (!count.total && count.partial)) return '待复核数量待确认'
  if (!count.total) return '暂无待复核项'
  return (count.partial ? '至少 ' : '') + count.total + ' 项待复核'
}

export function ReviewCountBadge({ count }: { count?: ReviewCount }) {
  if (!count?.total) return null
  return <span className="sv-sidebar-review-count" aria-hidden="true">{count.total > 99 ? '99+' : count.total + (count.partial ? '+' : '')}</span>
}

export function NavigationLinks({ active, review, statuses, indicatorId, onChoose }: {
  active: string; review?: ReviewCount; statuses?: Record<string, Status>; indicatorId?: string; onChoose?: () => void
}) {
  return <>{navigationGroups.map(group => <section className="sv-admin-nav-group" key={group.id} aria-label={group.label}>
    <h2 className="sv-sidebar-group-title" aria-label={group.label}><span className="sv-sidebar-copy">{group.label}</span></h2>
    {group.children.map(({ path, label, icon: Icon }) => {
      const status = statuses?.[path]
      const organize = path === reviewInboxPath
      const isCurrent = active === path
      return <Link key={path} className="sv-admin-nav-link" to={path} onClick={onChoose} aria-label={label}
        aria-current={isCurrent ? 'page' : undefined} aria-description={organize ? reviewLabel(review) : status?.text}
        data-sidebar-tooltip={label} data-sidebar-status={organize ? 'review' : status ? path : undefined}
        data-sidebar-detail={isCurrent ? '当前页面' : undefined}>
        {indicatorId && isCurrent && <motion.span layoutId={indicatorId} className="sv-sidebar-active-pill"
          transition={svTransition.spring} aria-hidden="true" />}
        <Icon aria-hidden="true" />
        <span className="sv-admin-nav-label sv-sidebar-copy">{label}</span>
        {organize && <ReviewCountBadge count={review} />}
        {status && <span className={status.tone !== 'idle' ? 'sv-sidebar-status-dot sv-status-breathe sv-sidebar-copy' : 'sv-sidebar-status-dot sv-sidebar-copy'}
          data-tone={status.tone} aria-hidden="true" title={status.text} />}
      </Link>
    })}
  </section>)}</>
}

function SidebarNavigation({ active, review, statuses }: { active: string; review?: ReviewCount; statuses: Record<string, Status> }) {
  const indicatorId = useId()
  return <nav id="sv-admin-sidebar-navigation" className="sv-admin-nav" aria-label="主导航">
    <div className="sv-sidebar-nav-list">
      <NavigationLinks active={active} review={review} statuses={statuses} indicatorId={indicatorId} />
    </div>
  </nav>
}

function securityLabel(account: Account) {
  return account.defaultPassword ? '默认密码待修改' : account.mfaEnabled ? '二次验证已开启' : '二次验证未开启'
}

function SidebarAccount({ account, open, onToggle, onLogout, disabled }: {
  account: Account; open: boolean; onToggle: () => void; onLogout: () => void; disabled: boolean
}) {
  const id = useId()
  const security = securityLabel(account)
  const securityTone = account.defaultPassword ? 'warning' : account.mfaEnabled ? 'secure' : 'neutral'
  function keyboard(event: ReactKeyboardEvent<HTMLDivElement>) {
    const { key } = event
    if (!open) {
      if (key === 'ArrowDown') { event.preventDefault(); onToggle() }
      return
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(key)) return
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-sidebar-panel] :is(a[href], button:not(:disabled))')]
    if (!items.length) return
    const current = items.findIndex(item => item === event.target)
    const index = key === 'Home' || key === 'PageUp' ? 0 : key === 'End' || key === 'PageDown' ? items.length - 1
      : key === 'ArrowDown' ? (current + 1) % items.length : current <= 0 ? items.length - 1 : current - 1
    event.preventDefault()
    items[index]?.focus({ preventScroll: true })
  }
  return <div className="sv-sidebar-account-wrap" data-sidebar-popup="account" onKeyDown={keyboard}>
    <button className="sv-admin-account-trigger" type="button" aria-label={'账号菜单 ' + account.username} aria-description={security}
      title={`${account.username} · ${security}`}
      aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined} data-sidebar-trigger=""
      data-sidebar-tooltip={account.username} data-sidebar-status="account" onClick={onToggle}>
      <span className="sv-admin-avatar" aria-hidden="true">{Array.from(account.username)[0]?.toUpperCase()}
        {securityTone !== 'neutral' && <span className={securityTone === 'warning' ? 'sv-admin-avatar-badge sv-status-breathe' : 'sv-admin-avatar-badge'} data-tone={securityTone} />}
      </span>
      <span className="sv-sidebar-account-meta sv-sidebar-copy"><strong>{account.username}</strong></span>
    </button>
    {open && <div className="sv-sidebar-popover sv-sidebar-account-menu" role="dialog" id={id} tabIndex={-1} aria-label="账号菜单" data-sidebar-panel="">
      <div className="sv-sidebar-popover-heading">
        <strong>{account.username}</strong>
        <small data-tone={securityTone}>{security}</small>
      </div>
      <Button asChild size="sm" variant="ghost" className="justify-start"><Link to="/system/parameters"><KeyRound aria-hidden="true" />账号与安全</Link></Button>
      <Button type="button" size="sm" variant="ghost" className="justify-start" disabled={disabled} onClick={onLogout}><LogOut aria-hidden="true" />退出登录</Button>
    </div>}
  </div>
}

export function AdminSidebar({ account, active, collapsed, onCollapse, review, cache, onCacheSettled, signingOut, onLogout }: {
  account: Account; active: string; collapsed: boolean; onCollapse: () => void; review?: ReviewCount; cache?: CachePage;
  onCacheSettled: () => void; signingOut: boolean; onLogout: () => void
}) {
  const { key } = useLocation()
  const { devices, failed } = useLivingTelevisions()
  const assistant = useAssistantSettings()
  const sidebar = useRef<HTMLElement>(null)
  const collapse = useRef<HTMLButtonElement>(null)
  const [popover, setPopover] = useState<Popup | null>(null)
  const [hint, setHint] = useState<Hint | null>(null)
  const toggleCollapse = useEffectEvent(onCollapse)
  const status: Record<string, Status> = {
    '/library/playback-history': {
      text: failed ? '电视状态暂不可用' : !devices ? '正在读取客厅状态' : !devices.length ? '待机 · 暂无开场电视'
        : devices.length === 1 ? devices[0].deviceName + ' 在线' : devices.length + ' 台电视在线',
      tone: !failed && devices?.length ? 'online' : 'idle',
    },
    '/system/assistant': {
      text: !assistant ? '助手状态待确认' : !assistant.enabled ? '助手待机' : assistant.modelServiceId ? '助手已就绪' : '等待配置助手模型',
      tone: assistant?.enabled && assistant.modelServiceId ? 'ready' : 'idle',
    },
  }
  const details: Record<string, string> = { review: reviewLabel(review), cache: cacheUsageLabel(cache), account: securityLabel(account) }
  const hintDetail = hint?.status ? details[hint.status] ?? status[hint.status]?.text : hint?.detail
  const CollapseIcon = collapsed ? PanelLeftOpen : PanelLeftClose
  const collapseLabel = collapsed ? '展开侧边栏' : '收起侧边栏'

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || event.repeat ||
        !(event.metaKey || event.ctrlKey) || !['b', '\\'].includes(event.key.toLowerCase()) || !collapse.current?.getClientRects().length) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return
      if (document.querySelector('[data-slot="dialog-content"][data-state="open"], dialog:modal')) return
      event.preventDefault()
      if (document.activeElement?.closest('.sv-admin-brand, [data-sidebar-panel]')) collapse.current.focus({ preventScroll: true })
      toggleCollapse()
    }
    document.addEventListener('keydown', keydown)
    return () => document.removeEventListener('keydown', keydown)
  }, [])

  useEffect(() => { setHint(null); setPopover(null) }, [collapsed, key])
  useLayoutEffect(() => {
    if (popover) sidebar.current?.querySelector<HTMLElement>('[data-sidebar-panel]')?.focus({ preventScroll: true })
  }, [popover])

  useEffect(() => {
    if (!popover && !hint) return
    const wrapper = popover ? sidebar.current?.querySelector('[data-sidebar-popup="' + popover + '"]') : null
    function dismiss(event: Event) {
      if (!(event.target instanceof Node)) return
      if (wrapper && !wrapper.contains(event.target)) setPopover(null)
      if (event.type === 'pointerdown' && !sidebar.current?.contains(event.target)) setHint(null)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      setHint(null)
      if (!wrapper) return
      event.preventDefault()
      wrapper.querySelector<HTMLButtonElement>('[data-sidebar-trigger]')?.focus({ preventScroll: true })
      setPopover(null)
    }
    function hideHint() { setHint(null) }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', hideHint)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', hideHint)
    }
  }, [popover, hint])

  function reveal(target: EventTarget) {
    if (!collapsed || popover || !(target instanceof Element)) return
    if (target.closest('.sv-admin-tooltip')) return
    const trigger = target.closest<HTMLElement>('[data-sidebar-tooltip]')
    const title = trigger?.dataset.sidebarTooltip
    const frame = sidebar.current?.getBoundingClientRect()
    if (!trigger || !title || !frame) { setHint(null); return }
    const box = trigger.getBoundingClientRect()
    setHint({ title, detail: trigger.dataset.sidebarDetail, status: trigger.dataset.sidebarStatus, top: box.top - frame.top + box.height / 2 })
  }

  function togglePopover(next: Popup) {
    setHint(null)
    setPopover(value => value === next ? null : next)
  }

  return <aside ref={sidebar} className="sv-admin-side" data-collapsed={collapsed || undefined}
    onPointerOver={event => { if (event.pointerType !== 'touch') reveal(event.target) }} onPointerLeave={() => setHint(null)}
    onFocus={event => { if (event.target.matches(':focus-visible')) reveal(event.target) }} onBlur={() => setHint(null)}
    onPointerDown={() => setHint(null)} onScrollCapture={() => setHint(null)}>
    <div className="sv-admin-brand-row">
      <button ref={collapse} className="sv-admin-collapse" type="button" aria-label={collapseLabel}
        title={collapsed ? undefined : collapseLabel + ' (⌘B / Ctrl+B)'} data-sidebar-tooltip={collapseLabel} data-sidebar-detail="⌘B / Ctrl+B"
        aria-keyshortcuts="Meta+B Control+B" aria-expanded={!collapsed} aria-controls="sv-admin-sidebar-navigation" onClick={onCollapse}><CollapseIcon aria-hidden="true" /></button>
      <Link to={overviewEntry.path} className="sv-admin-brand sv-sidebar-copy" aria-label="SingVerse 家庭音乐中心首页" tabIndex={collapsed ? -1 : undefined}>
        <img src="/assets/brand/logo-mark.svg" width="22" height="22" alt="" /><span>SingVerse<span className="text-primary">.</span></span>
      </Link>
      <span className="sv-admin-online sv-sidebar-copy" title="NAS 已连接" aria-label="NAS 已连接">
        <i className="sv-status-breathe" aria-hidden="true" />
      </span>
    </div>
    <SidebarNavigation active={active} review={review} statuses={status} />
    <div className="sv-admin-sidebar-footer">
      <SidebarCache cache={cache} open={popover === 'cache'} onToggle={() => togglePopover('cache')} onSettled={onCacheSettled} />
      <div className="sv-admin-tools">
        <SidebarAccount account={account} open={popover === 'account'} disabled={signingOut} onLogout={onLogout} onToggle={() => togglePopover('account')} />
        <Link className="sv-admin-tool" to={settingsPath} aria-label="系统设置" data-sidebar-tooltip="系统设置" data-sidebar-detail={active === settingsPath ? '当前页面' : undefined}
          title={collapsed ? undefined : '系统设置'} aria-current={active === settingsPath ? 'page' : undefined}><Settings aria-hidden="true" /></Link>
        <ThemeToggle variant={collapsed ? 'sidebar' : 'bar'} />
      </div>
    </div>
    {collapsed && hint && !popover && <div className="sv-admin-tooltip" role="tooltip" style={{ top: hint.top }}>
      <strong>{hint.title}</strong>{hintDetail && <small>{hintDetail}</small>}
    </div>}
  </aside>
}
