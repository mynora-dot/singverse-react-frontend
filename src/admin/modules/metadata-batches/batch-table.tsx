import { Headphones, Search } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { providerNames } from '../music-platforms/api'
import type { MetadataBatch, MetadataItem } from './api'
import { confidence, itemLabel } from './batch-display'

const muted = 'text-xs text-muted-foreground wrap-anywhere'
const applied = (item: MetadataItem) => ['AUTO_APPLIED', 'MANUAL_APPLIED'].includes(item.status)
function Cover({ item }: { item: MetadataItem }) {
  const [failed, setFailed] = useState(false)
  const src = `/api/v1/metadata/songs/${encodeURIComponent(item.songId)}/cover?v=${encodeURIComponent(item.updatedAt)}`
  return <span className="grid size-9 shrink-0 sm:size-10 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground">{item.coverAvailable && !failed
    ? <img src={src} alt="当前确认封面" width={44} height={44} loading="lazy" className="size-full object-cover" onError={() => setFailed(true)} />
    : <span role="img" aria-label={failed ? '封面加载失败' : '暂无封面'}><Headphones className="size-5" aria-hidden="true" /></span>}</span>
}
function Candidate({ item, batch }: { item: MetadataItem; batch: MetadataBatch }) {
  const candidate = item.candidates[0]
  const risk = confidence(item, batch.threshold)
  const note = item.status === 'PENDING' ? (batch.status === 'CANCELLED' ? '终止后不再处理' : '等待平台查询') : item.status === 'PROCESSING' ? '正在查询平台，请稍候' : item.status === 'SKIPPED_EXISTING' ? '保留已有确认结果' : item.status === 'FAILED' ? item.error || '匹配失败，请查看原因后重试' : '没有找到候选，可重新匹配或手工处理'
  return (
    <div className="grid gap-0.5">
      <span className={muted + ' lg:hidden'}>匹配候选</span>
      {candidate ? (
        <>
          <strong className={item.status === 'REVIEW' ? 'text-primary' : undefined}>{candidate.track.title}</strong>
          <small className={muted}>{candidate.track.artists.join('、') || '未知歌手'}{candidate.track.album && ' · ' + candidate.track.album}</small>
          <small className={muted}>{providerNames[candidate.track.provider]}{candidate.track.releaseDate && ' · ' + candidate.track.releaseDate}</small>
          {item.status === 'REVIEW' && (risk !== 'HIGH'
            ? <small className="text-xs text-destructive">{risk === 'NONE' ? '未找到可信匹配，低分候选仅供核对' : '未达到高相似度阈值，请核对版本和歌手'}</small>
            : item.candidates[1] && candidate.score - item.candidates[1].score < .08 && <small className={muted}>多个接近候选，请核对版本</small>)}
          {item.error?.includes('部分平台失败') && <small className="text-xs text-destructive">{item.error}</small>}
        </>
      ) : <small className={muted}>{note}</small>}
    </div>
  )
}

interface Operations {
  busy: boolean
  retryReason: string
  onReview: (item: MetadataItem, opener: HTMLButtonElement) => void
  onManual: (item: MetadataItem) => void
  onRetry: (itemId: string) => void
  onReason: (item: MetadataItem) => void
}
function Actions({ item, batch, operations }: { item: MetadataItem; batch: MetadataBatch; operations: Operations }) {
  const { busy, retryReason, onReview, onManual, onRetry, onReason } = operations
  const retry = (label: string) => <Button type="button" variant="ghost" size="sm" disabled={busy || !!retryReason} title={retryReason} onClick={() => onRetry(item.id)}>{label}</Button>
  const manual = (label: string) => <Button type="button" variant="ghost" size="sm" disabled={busy || !item.sourceId} onClick={() => onManual(item)}>{label}</Button>
  const reason = (label: string) => <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => onReason(item)}>{label}</Button>
  if (item.status === 'REVIEW') {
    const risk = confidence(item, batch.threshold)
    return <>{item.candidates.length ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={event => onReview(item, event.currentTarget)}>{risk === 'HIGH' ? '审核候选' : '核对候选'}</Button> : manual('手工处理')}{retry('重新匹配')}{!!item.candidates.length && risk === 'NONE' && manual('手工处理')}</>
  }
  if (item.status === 'FAILED') return <>{retry('重试')}{reason('查看原因')}</>
  if (applied(item) || item.status === 'SKIPPED_EXISTING') {
    return <>{reason(item.status === 'SKIPPED_EXISTING' ? '跳过原因' : '应用说明')}{item.status === 'MANUAL_APPLIED' && item.error?.includes('查询期间歌曲已确认') && retry('重新匹配')}{manual('单曲处理')}</>
  }
  return <span className={muted}>{item.status === 'PROCESSING' ? '请求进行中' : batch.status === 'CANCELLED' ? '已停止后续处理' : '等待调度'}</span>
}

export function BatchSongTable({ batch, operations, emptyTitle, reset, resetDisabled }: {
  batch: MetadataBatch; operations: Operations; emptyTitle: string; reset: () => void; resetDisabled: boolean
}) {
  if (!batch.items.length) return <div className="grid justify-items-center gap-3 px-4 py-8 text-center" role="status"><Search className="size-6 text-muted-foreground" aria-hidden="true" /><h2 className="font-semibold">{emptyTitle}</h2><Button type="button" variant="outline" disabled={resetDisabled} onClick={reset}>查看全部歌曲</Button></div>
  return <table className="w-full border-collapse text-left text-sm" role="table" aria-label="歌曲资料与匹配候选">
    <thead className="sr-only bg-muted/70 text-xs text-muted-foreground lg:not-sr-only" role="rowgroup"><tr role="row">{['#', '原始入库信息', '匹配候选 / 处理说明', '状态', '相似度', '操作'].map(label => <th scope="col" key={label} className="px-3 py-1 font-medium">{label}</th>)}</tr></thead>
    <tbody role="rowgroup" className="divide-y divide-border">{batch.items.map((item, index) => (
      <tr key={item.id} data-song-id={item.songId} role="row" className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 px-3 py-2 wrap-anywhere hover:bg-muted/40 lg:table-row">
        <td role="cell" className="sr-only text-muted-foreground tabular-nums lg:not-sr-only lg:px-3 lg:py-2">{batch.page * batch.size + index + 1}</td>
        <td role="cell" className="lg:px-3 lg:py-2"><div className="flex min-w-0 items-center gap-2"><Cover key={`${item.songId}:${Boolean(item.coverAvailable)}:${item.updatedAt}`} item={item} /><div className="min-w-0 wrap-anywhere"><strong className="text-[15px] sm:text-base">{item.title || '未识别歌名'}</strong><small className={muted + ' block'}>{item.artists.join('、') || '未知歌手'}</small></div></div></td>
        <td role="cell" className="col-span-2 border-l-2 border-border px-2 py-1 lg:border-0 lg:px-3 lg:py-2"><Candidate item={item} batch={batch} /></td>
        <td role="cell" className="col-start-2 row-start-1 self-start lg:px-3 lg:py-2"><Badge variant={applied(item) ? 'success' : item.status === 'FAILED' ? 'destructive' : item.status === 'REVIEW' ? 'warning' : 'secondary'}>{itemLabel(item, batch.threshold, batch.status === 'CANCELLED')}</Badge></td>
        <td role="cell" className="self-center text-muted-foreground tabular-nums lg:px-3 lg:py-2"><span className="lg:hidden">相似度 </span>{item.candidates[0] ? Math.round(item.candidates[0].score * 100) + '%' : '—'}</td>
        <td role="cell" className="col-span-2 lg:px-3 lg:py-2"><div className="flex flex-wrap gap-1"><Actions item={item} batch={batch} operations={operations} /></div></td>
      </tr>
    ))}</tbody>
  </table>
}
