import type { CacheEntry, CleanupJob } from './api'

export const gib = 1024 ** 3
export const pageSize = 20
export const policies = { HYBRID: '混合评分', MANUAL: '手动清理' }
export const policyValue = (value: string) => value === 'MANUAL' ? 'MANUAL' : 'HYBRID'
export const policyLabel = (value: string) => policies[value as keyof typeof policies] ?? (['LRU', 'LFU', 'TTL'].includes(value) ? '混合评分（旧策略已迁移）' : '未知策略，请重新读取设置')
export const lifecycles: Record<string, string> = { HOT: '热门', WARM: '常用', COLD: '冷门', EVICT: '待回收' }
export const reasons: Record<string, string> = { PLAYING: '正在播放', DOWNLOADING: '正在下载', PINNED: '已固定', RECENT_PLAY: '近 24 小时播放保护', PREFETCH: '正在预取', DELETING: '正在删除', BUILDING: '正在接收', CHANGED: '缓存状态已变化', STATISTICS_NOT_READY: '播放评分统计尚未就绪', MANUAL: '当前采用手动策略', STATISTICS_OR_MANUAL: '统计未就绪或当前采用手动策略' }
export const jobStates: Record<string, string> = { QUEUED: '等待清理', RUNNING: '正在清理', CANCELLING: '正在取消', SUCCEEDED: '清理完成', PARTIAL: '部分清理完成', BLOCKED: '受保护数据阻止继续清理', FAILED: '清理失败', CANCELLED: '清理已取消', INTERRUPTED: '清理被服务重启中断' }
export const running = (job?: CleanupJob) => !!job && ['QUEUED', 'RUNNING', 'CANCELLING'].includes(job.state)
export const jobFailure = (value: CleanupJob['errors'][number]) => typeof value === 'string' ? value : value.message || value.code || '缓存清理失败'
export function deletionBlocked(entry: CacheEntry) {
  return entry.leased || entry.pinned || entry.state === 'DELETING' || (entry.protectionReasons ?? []).some(reason => ['PLAYING', 'DOWNLOADING', 'PINNED', 'PREFETCH', 'BUILDING', 'DELETING'].includes(reason))
}
export function bytes(value: number) {
  if (!Number.isFinite(value)) return '未知'
  if (value === 0) return '0 B'
  if (value >= gib) return `${(value / gib).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} GiB`
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} MiB`
  return `${(value / 1024).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} KiB`
}
export function date(value?: string | null) { const time = value ? new Date(value) : null; return !time || Number.isNaN(time.getTime()) ? '尚无实际播放' : time.toLocaleString('zh-CN', { hour12: false }) }
export function score(value?: number) { return Number.isFinite(value) ? value!.toFixed(3) : '—' }
export function shortDate(value?: string) {
  const time = value ? new Date(value) : null
  if (!time || Number.isNaN(time.getTime())) return '暂无访问记录'
  const today = new Date()
  const day = time.toDateString() === today.toDateString() ? '今天' : time.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric', ...(time.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) })
  return `${day} ${time.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}`
}
function originalProgress(entry: CacheEntry) {
  const cached = entry.cachedBytes ?? entry.bytes
  const total = entry.sourceBytes ?? entry.target.sourceBytes ?? 0
  return { cached, total, complete: entry.complete ?? (total > 0 && cached >= total) }
}
export function completeness(entry: CacheEntry) {
  if (entry.target.mode !== 'ORIGINAL') return ''
  const { cached, total, complete } = originalProgress(entry)
  if (complete) return '已完整缓存'
  return `部分已缓存${total > 0 && cached < total ? ` ${Math.max(0, Math.floor(cached / total * 100))}%` : ''}`
}
export function shortFormat(entry: CacheEntry) {
  if (entry.target.mode === 'REMUX') return '重封装'
  if (entry.target.mode === 'AUDIO_TRANSCODE' || entry.mediaType === 'AUDIO') return 'AAC'
  return `${(entry.target.codec || 'h264').toUpperCase()} · ≤ ${entry.target.width || '—'} × ${entry.target.height || '—'}`
}
export function format(entry: CacheEntry) {
  const mode = entry.target.mode
  if (mode === 'ORIGINAL') {
    const { cached, total, complete } = originalProgress(entry)
    return complete ? 'WebDAV 原片 / 已完整缓存' : total > 0 ? `WebDAV 原片 / 已缓存 ${bytes(cached)} / ${bytes(total)}` : 'WebDAV 原片 / 按需缓存'
  }
  const output = mode === 'REMUX' ? '重封装，保留源编码' : mode === 'AUDIO_TRANSCODE' ? entry.mediaType === 'VIDEO' ? '音频转 AAC，保留视频编码' : 'AAC 音频' : entry.mediaType === 'VIDEO' ? `${(entry.target.codec || 'h264').toUpperCase()} / 画质上限 ${entry.target.width || '—'} × ${entry.target.height || '—'}` : 'AAC 音频'
  return `${output}${entry.target.start ? ` / 从 ${entry.target.start} 秒起` : ''}`
}
