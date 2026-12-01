import { ChevronUp, Database } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { authRequest } from '@/lib/auth'
import type { CachePage } from './modules/song-cache/api'
import { useCleanupJob } from './modules/song-cache/cleanup'
import { bytes, gib, jobStates, running } from './modules/song-cache/display'
import { useVisiblePolling } from './use-visible-polling'

type CacheBreakdown = { audioBytes?: number; videoBytes?: number; coverBytes?: number }
const categories = [ ['videoBytes', '视频缓存'], ['audioBytes', '音频缓存'], ['coverBytes', '歌曲封面缓存'] ] as const

function usedBytes(cache?: CachePage) {
  return cache?.usageReady === false ? undefined : cache?.usageBytes
}

export function cacheUsageLabel(cache?: CachePage) {
  const used = usedBytes(cache)
  const max = cache?.settings.maxBytes
  if (used === undefined || !max) return '用量待确认'
  const format = (value: number) => (value / gib).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
  return format(used) + ' / ' + format(max) + ' GiB'
}

export function SidebarCache({ cache, open, onToggle, onSettled }: {
  cache?: CachePage; open: boolean; onToggle: () => void; onSettled: () => void
}) {
  const id = useId()
  const [breakdown, setBreakdown] = useState<CacheBreakdown>()
  const [readFailed, setReadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const cleanup = useCleanupJob(null, () => {
    onSettled()
    setAttempt(value => value + 1)
  })
  const used = usedBytes(cache)
  const max = cache?.settings.maxBytes ?? 0
  const percent = used !== undefined && max > 0 ? Math.max(0, Math.min(100, 100 * used / max)) : 0
  const usage = cacheUsageLabel(cache)
  const cleaning = cleanup.busy || cleanup.restoring || running(cleanup.job)
  const canClean = !!cache && cache.statisticsReady !== false && used !== undefined && (used > 0 || cache.entryCount > 0)

  useVisiblePolling(async signal => {
    try {
      const next = await authRequest<CacheBreakdown>('/api/v1/admin/cache-breakdown', 'GET', undefined, 10000, signal)
      if (!signal.aborted) {
        setBreakdown(next)
        setReadFailed(false)
      }
    } catch {
      if (!signal.aborted) setReadFailed(true)
    }
  }, 60_000, open ? String(attempt) : undefined)

  function clear() {
    if (!canClean || cleaning) return
    setError('')
    void cleanup.start({ mode: 'CLEAR' }, failure => setError(failure instanceof Error ? failure.message : '缓存清理失败，请重试'))
  }

  return <div className="sv-sidebar-cache-wrap" data-sidebar-popup="cache">
    <button className="sv-admin-cache" type="button" data-sidebar-trigger="" data-sidebar-tooltip="高速缓存池" data-sidebar-status="cache"
      aria-label="高速缓存池" aria-description={usage} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle}>
      <span className="sv-sidebar-cache-summary sv-sidebar-copy">
        <span className="sv-sidebar-cache-title"><Database aria-hidden="true" /><span>高速缓存池</span><ChevronUp aria-hidden="true" className="sv-sidebar-cache-caret" /></span>
        <small>{usage}</small>
        <span className="sv-sidebar-cache-track" aria-hidden="true"><span style={{ inlineSize: percent + '%' }} /></span>
      </span>
      <svg viewBox="0 0 28 28" className="sv-sidebar-cache-ring" aria-hidden="true">
        <circle cx="14" cy="14" r="10" />
        {percent > 0 && <circle className="sv-sidebar-cache-ring-value" cx="14" cy="14" r="10" pathLength="100"
          strokeDasharray={percent + ' 100'} transform="rotate(-90 14 14)" />}
      </svg>
    </button>
    {open && <div className="sv-sidebar-popover" role="dialog" tabIndex={-1} id={id} aria-label="高速缓存池明细" data-sidebar-panel="">
      <div className="sv-sidebar-popover-heading"><strong>高速缓存池</strong><small>{usage}</small></div>
      <dl className="sv-sidebar-cache-breakdown">
        {categories.map(([key, label]) => <div key={key}><dt>{label}</dt>
          <dd>{!readFailed && breakdown?.[key] !== undefined ? bytes(breakdown[key]) : breakdown || readFailed ? '暂不可用' : '读取中…'}</dd>
        </div>)}
      </dl>
      {readFailed && <Button size="sm" variant="ghost" type="button" onClick={() => setAttempt(value => value + 1)}>重试读取明细</Button>}
      <p className="sv-sidebar-popover-note">已固定、近期播放和使用中的音视频缓存受保护。</p>
      <Button type="button" size="sm" variant="secondary" className="text-primary" disabled={!canClean || cleaning} onClick={clear}>
        {cleaning ? '正在清理…' : '一键清理音视频缓存'}
      </Button>
      {cleanup.job && <p className="sv-sidebar-popover-note" role="status">{jobStates[cleanup.job.state]}{!cleaning && ' · 释放 ' + bytes(cleanup.job.freedBytes)}</p>}
      {(error || cleanup.error) && <p className="sv-sidebar-popover-note text-destructive" role="alert">{error || cleanup.error}</p>}
      {cleanup.error && <Button size="sm" variant="ghost" type="button" onClick={() => void cleanup.poll()}>重试读取进度</Button>}
    </div>}
  </div>
}
