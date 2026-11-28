import { useState } from 'react'
import { cn } from '@/lib/utils'
import type { MediaSong } from '@/admin/songs-api'

interface SongCoverProps {
  songId: string
  title?: string
  fallbackOnly?: boolean
  variant?: 'thumbnail' | 'original'
  refresh?: number
  coverVersion?: string
  metadata?: MediaSong['metadata']
  className?: string
}

export function SongCover({ songId, title = '未命名歌曲', fallbackOnly = false, variant = 'thumbnail', refresh, coverVersion, metadata, className }: SongCoverProps) {
  const [snapshot, setSnapshot] = useState({ metadata, refresh: 0 })
  if (snapshot.metadata !== metadata) setSnapshot({ metadata, refresh: snapshot.refresh + 1 })
  const cover = metadata && !metadata.stale && metadata.fields.includes('cover') ? metadata.track.coverUrl : null
  const query = new URLSearchParams()
  if (variant === 'thumbnail') query.set('variant', variant)
  if (cover) query.set('v', [cover, metadata?.fieldStates?.cover?.revision, metadata?.origins?.cover?.appliedAt].filter(Boolean).join('|'))
  else if (coverVersion) query.set('v', coverVersion)
  const revision = refresh ?? (snapshot.refresh || undefined)
  if (revision !== undefined) query.set('refresh', String(revision))
  const url = `/api/v1/metadata/songs/${encodeURIComponent(songId)}/cover${query.size ? '?' + query : ''}`
  const [failed, setFailed] = useState('')
  return (
    <span data-slot="song-cover" className={cn('block size-12 shrink-0 overflow-hidden rounded-lg bg-muted', className)}>
      {songId && !fallbackOnly && (metadata === undefined || !!cover) && failed !== url
        ? <img src={url} alt={`${title}的封面`} loading="lazy" decoding="async" width="48" height="48" className="size-full object-cover" onError={() => setFailed(url)} />
        : <span role="img" aria-label="暂无歌曲封面" className="grid size-full place-items-center overflow-hidden">
            <span className="grid aspect-square w-5/6 translate-x-[12%] translate-y-[8%] place-items-center rounded-full bg-[repeating-radial-gradient(circle_at_center,var(--border)_0px,var(--border)_1px,transparent_1px,transparent_4px)]">
              <span className="grid aspect-square w-2/5 place-items-center rounded-full border border-border bg-muted text-xs font-medium text-muted-foreground">{Array.from(title)[0] || '♪'}</span>
            </span>
          </span>}
    </span>
  )
}
