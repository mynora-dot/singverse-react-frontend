import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { Button } from '@/components/ui/button'
import { CenterNavigation } from '../../center-navigation'
import { acquireTabs, pathMatches } from '../../navigation'
import { lx, message, type Status } from './api'
import { sourceDetails } from './presentation'
import { SourcesDialog } from './sources-dialog'
import { TargetMenu } from './target-menu'
import { DownloadError, restoreButtonFocus } from './ui'
import { AcquireWorkspaceContext, type AcquirePopup } from './workspace-context'
import './acquire.css'

export function AcquireWorkspace({ account, counts, children }: {
  account: string; counts?: Record<string, number>; children: ReactNode
}) {
  const location = useLocation()
  const online = pathMatches(location.pathname, acquireTabs[0].path)
  const root = useRef<HTMLDivElement>(null)
  const sourceOpener = useRef<HTMLButtonElement>(null)
  const tooltipId = useId()
  const [popup, setPopup] = useState<AcquirePopup | null>(null)
  const [headerActions, setHeaderActions] = useState<HTMLDivElement | null>(null)
  const [status, setStatus] = useState<Status>()
  const [statusError, setStatusError] = useState('')
  const [statusLoading, setStatusLoading] = useState(true)
  const [directoryError, setDirectoryError] = useState('')
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const statusRequest = useRef<AbortController>(null)

  const refreshStatus = useCallback(async (force = false) => {
    if (statusRequest.current && !force) return
    statusRequest.current?.abort()
    const request = new AbortController()
    statusRequest.current = request
    setStatusLoading(true)
    try {
      const status = await lx.status(request.signal)
      if (!request.signal.aborted) { setStatus(status); setStatusError('') }
    } catch (error) {
      if (!request.signal.aborted) setStatusError(message(error))
    } finally {
      if (statusRequest.current === request) statusRequest.current = null
      if (!request.signal.aborted) setStatusLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!online) { setSourcesOpen(false); return }
    void refreshStatus(true)
    return () => { statusRequest.current?.abort(); statusRequest.current = null }
  }, [online, refreshStatus])
  useLayoutEffect(() => { setPopup(null) }, [location.key])

  useEffect(() => {
    if (!popup) return
    function dismiss(event: Event) {
      const owner = event.target instanceof Element && event.target.closest(`[data-acquire-popup="${popup}"]`)
      if (owner && (root.current?.contains(owner) || owner.hasAttribute('data-acquire-layer'))) return
      setPopup(current => current === popup ? null : current)
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229) {
        setPopup(current => current === popup ? null : current)
      }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [popup])

  const source = status?.activeSource
  const detail = source && sourceDetails(source.name)
  const targetIssue = status?.target.id && !status.target.ready ? status.target.reason : ''
  return <AcquireWorkspaceContext.Provider value={{ account, status, refreshStatus, popup, setPopup, headerActions }}>
    <div ref={root} className="sv-acquire-workspace">
      <header className="sv-acquire-header">
        <CenterNavigation label="加歌与片源" tabs={acquireTabs} counts={counts} pills />
        {online ? <div role="group" aria-label="下载配置" className="sv-acquire-status">
          <TargetMenu onError={setDirectoryError} />
          <div className="sv-acquire-chip sv-acquire-source">
            <Button ref={sourceOpener} type="button" variant="ghost" size="sm" className="sv-acquire-source-info"
              aria-label={'管理音源：' + (detail?.name ?? '未启用')} aria-describedby={source ? tooltipId : undefined} aria-haspopup="dialog"
              onClick={() => { setPopup(null); setSourcesOpen(true) }}>
              <span className="sv-acquire-source-dot" data-ready={!!source || undefined} aria-hidden="true" />
              <span className="truncate">{detail?.name ?? (statusLoading ? '加载中' : '未启用')}</span>
              {detail?.edition && <span className="sv-acquire-edition">{detail.edition}</span>}
            </Button>
            <Button type="button" variant="ghost" size="icon" className="sv-acquire-refresh" aria-label="刷新音源" title="刷新音源"
              disabled={statusLoading} onClick={() => void refreshStatus(true)}>
              <RefreshCw className={statusLoading ? 'size-3.5 motion-safe:animate-spin' : 'size-3.5'} aria-hidden="true" />
            </Button>
            {source && <span id={tooltipId} role="tooltip" className="sv-acquire-source-tooltip">
              <span>{detail?.name}</span>
              {detail?.expiry && <span>{detail.expiry}</span>}
              {source.version && <span>版本 {source.version}</span>}
            </span>}
          </div>
        </div> : <div ref={setHeaderActions} className="sv-acquire-header-actions" />}
      </header>
      {online && <>
        <DownloadError error={statusError} retry={() => void refreshStatus(true)} />
        <DownloadError error={directoryError} />
        {targetIssue && <p role="alert" className="text-xs text-destructive wrap-anywhere">{targetIssue}</p>}
      </>}
      {children}
    </div>
    <SourcesDialog open={online && sourcesOpen} close={() => setSourcesOpen(false)} restoreFocus={event => restoreButtonFocus(event, sourceOpener.current)} onChanged={() => void refreshStatus(true)} />
  </AcquireWorkspaceContext.Provider>
}
