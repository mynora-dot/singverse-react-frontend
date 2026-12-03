import { useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { providerIcons } from '../music-platforms/icons'
import { reviewPlatforms } from './api'
import { candidateVersion } from './candidate-selection'
import { CoverImage } from './cover-picker'
import { formatReviewDuration } from './review-values'
import { providerNames, type MetadataCandidate } from './types'

function navigateCandidates(event: KeyboardEvent<HTMLUListElement>) {
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
  const index = buttons.findIndex(button => button === document.activeElement)
  if (index < 0) return
  event.preventDefault()
  const last = buttons.length - 1
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
    : event.key === 'ArrowDown' ? Math.min(last, index + 1) : Math.max(0, index - 1)
  buttons[next]?.focus()
}

export function CandidateList({ candidates, total, selected, busy, pending, searchError, searched, hasPlatforms, onSelect, onSettings, onEdit }: {
  candidates: MetadataCandidate[]
  total: number
  selected?: string
  busy: boolean
  pending: boolean
  searchError: boolean
  searched: boolean
  hasPlatforms: boolean
  onSelect: (candidate: MetadataCandidate) => void
  onSettings: () => void
  onEdit: () => void
}) {
  const [failedCovers, setFailedCovers] = useState<Record<string, true>>({})
  const filtered = total !== candidates.length
  return <>
    <div className="sv-review-pane-heading h-11 min-w-0 shrink-0 items-center justify-between gap-2 px-5">
      <h3 className="truncate text-sm font-semibold">
        搜索结果{' '}
        <span className="text-xs font-normal text-muted-foreground tabular-nums" aria-live="polite">
          {searched && !pending && !searchError ? `(${candidates.length})` : ''}
        </span>
      </h3>
      {hasPlatforms && <Button type="button" size="sm" variant="ghost" className="px-1.5 text-xs"
        onClick={onSettings} disabled={busy}>平台设置</Button>}
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" role="region" aria-label="歌曲搜索结果" tabIndex={0}>
      {candidates.length ? <ul className="space-y-1 p-2.5" onKeyDown={navigateCandidates}>
        {candidates.map(candidate => {
          const { track } = candidate
          const subtitle = [track.artists?.join('、'), track.album].filter(Boolean).join(' · ')
          const title = track.title || '未知歌名'
          const duration = track.durationMs != null && track.durationMs > 0 && Number.isFinite(track.durationMs) ? formatReviewDuration(track.durationMs) : null
          const timing = [track.releaseDate, duration].filter(Boolean).join(' · ')
          const version = candidateVersion(candidate)
          const pct = Math.round(candidate.score * 100)
          const tier = pct >= 85 ? 'high' : pct >= 70 ? 'mid' : 'low'
          return <li key={candidate.id}>
            <button type="button" aria-pressed={selected === candidate.id} aria-description={subtitle || undefined} disabled={busy}
              onClick={() => onSelect(candidate)}
              className="sv-review-candidate flex w-full min-w-0 items-center gap-2.5 rounded-xl px-2.5 py-2 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
              <span aria-hidden="true" className="shrink-0">
                {track.coverUrl && !failedCovers[candidate.id] ? (
                  <CoverImage src={reviewPlatforms.candidateCover(candidate.id, 'ORIGINAL')}
                    label="" className="size-9 rounded-lg [&_small]:hidden"
                    onFailure={() => setFailedCovers(prev => (prev[candidate.id] ? prev : { ...prev, [candidate.id]: true }))} />
                ) : (
                  <span className="grid size-8 place-items-center rounded-lg bg-card/85 ring-1 ring-inset ring-(--border-subtle)">
                    <img src={providerIcons[track.provider]} width={16} height={16} alt="" />
                  </span>
                )}
              </span>
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="flex min-w-0 items-center justify-between gap-2">
                  <strong className="min-w-0 truncate text-[13.5px] font-semibold" title={title}>{title}{version && <> <span className="text-xs font-normal text-muted-foreground" aria-hidden="true">· </span>
                    <span className="text-xs font-normal text-muted-foreground">{version}</span></>}</strong>
                  <Badge variant="secondary" data-tier={tier} className="sv-review-candidate-score shrink-0 rounded-full px-1.5 py-0 text-[11px] tabular-nums" title="匹配度">{pct}%</Badge>
                </span>
                <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                  {track.coverUrl && !failedCovers[candidate.id] && <img src={providerIcons[track.provider]} width={12} height={12} className="shrink-0" alt="" />}
                  <span className="min-w-0 truncate">{providerNames[track.provider]}</span>
                  {timing && <span className="min-w-0 truncate tabular-nums">{`· ${timing}`}</span>}
                </span>
              </span>
            </button>
          </li>
        })}
      </ul> : !pending && !searchError && <div className="grid justify-items-start gap-2 p-3 text-sm text-muted-foreground sm:p-4">
        <p>{filtered ? '这个来源没有匹配的歌曲' : searched ? '没有找到匹配的歌曲' : '还没有搜索歌曲'}</p>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onEdit}>手动填写歌曲信息</Button>
      </div>}
    </div>
  </>
}
