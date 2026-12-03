import { Layers, Pencil, Play } from 'lucide-react'
import type { CSSProperties } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { formalArtists, formalTitle, type FormalDocument } from './api'
import { Artwork } from './shared'
import type { SongMediaSummary } from './song-media-summary'

interface FormalSongCardsProps {
  items: FormalDocument[]
  summaries: Record<string, SongMediaSummary>
  differenceCounts: Record<string, number>
  selection: Set<string> | null
  loading: boolean
  wide: boolean
  onOpen: (item: FormalDocument) => void
  onPlay: (item: FormalDocument) => void
  onEdit: (item: FormalDocument) => void
  onManageVersions: (item: FormalDocument) => void
  onInspectDiff: (item: FormalDocument) => void
  onSelect: (id: string, checked: boolean) => void
}

export function FormalSongCards({
  items,
  summaries,
  differenceCounts,
  selection,
  loading,
  wide,
  onOpen,
  onPlay,
  onEdit,
  onManageVersions,
  onInspectDiff,
  onSelect,
}: FormalSongCardsProps) {
  return (
    <div className={cn('sv-song-grid', wide && 'sv-song-grid--wide')}>
      {items.map((item, index) => {
        const title = formalTitle(item)
        const artists = formalArtists(item)
        const album = typeof item.fields.album === 'string' ? item.fields.album.trim() : ''
        const summary = summaries[item.id]
        const diffs = differenceCounts[item.id] ?? 0
        const isVideo = summary?.isVideo ?? false
        const versionCount = summary?.versionCount
        return (
          <article
            key={item.id}
            data-selected={selection?.has(item.id) || undefined}
            className="sv-song-card sv-motion-stagger grid min-w-0 grid-rows-[auto_1fr] overflow-hidden"
            style={{ '--stagger-index': Math.min(index, 10) } as CSSProperties}
          >
            <div className="sv-song-card-media relative">
              <button
                type="button"
                className={cn(
                  'sv-song-card-cover relative block w-full overflow-hidden',
                  wide ? 'sv-song-frame' : 'aspect-square',
                  wide && !isVideo && 'sv-song-frame--audio',
                )}
                aria-label={`查看 ${title} 的详情`}
                onClick={() => onOpen(item)}
              >
                <Artwork
                  cover={item.fields.cover}
                  className={cn(
                    'sv-song-card-artwork rounded-none ring-0',
                    wide && !isVideo ? 'aspect-square h-full w-auto' : 'aspect-square size-full',
                  )}
                />
              </button>
              {summary?.specs && (
                <span className={cn('sv-media-spec sv-song-grid-spec', isVideo && 'is-video')}>
                  {summary.specs}
                </span>
              )}
              {summary?.duration && (
                <span className="sv-song-card-duration pointer-events-none absolute end-2 bottom-2 rounded-full border border-white/15 bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white tabular-nums backdrop-blur-md">
                  {summary.duration}
                </span>
              )}
              <Button
                type="button"
                size="icon"
                className="sv-song-card-play absolute end-2 bottom-2 rounded-full shadow-md"
                aria-label={`播放 ${title}`}
                title="播放"
                disabled={loading}
                onClick={() => onPlay(item)}
              >
                <Play className="size-4 translate-x-px fill-current" aria-hidden="true" />
              </Button>
              {selection && (
                <label className="sv-song-select absolute start-2 top-2 grid size-10 cursor-pointer place-items-center rounded-[var(--sv-radius-sm)] bg-card/90 shadow-sm backdrop-blur-md">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    aria-label={`选择 ${title}`}
                    checked={selection.has(item.id)}
                    onChange={event => onSelect(item.id, event.target.checked)}
                  />
                </label>
              )}
            </div>
            <div className="sv-song-card-body grid min-w-0 grid-cols-[minmax(0,1fr)_auto] content-center items-center gap-x-1 gap-y-0.5 px-3 py-2.5">
              <button
                type="button"
                className="block min-w-0 truncate rounded-sm text-left text-sm font-semibold hover:text-primary [@media(pointer:coarse)]:min-h-11"
                title={title}
                onClick={() => onOpen(item)}
              >
                {title}
              </button>
              <div className="-me-1 flex items-center gap-0.5">
                {versionCount !== undefined && versionCount > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-1.5 text-xs text-muted-foreground hover:text-primary"
                    title={`${versionCount} 个版本，点击管理`}
                    onClick={() => onManageVersions(item)}
                  >
                    <Layers className="size-3.5" aria-hidden="true" />
                    <span className="tabular-nums">{versionCount}</span>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="sv-song-card-edit size-7 text-muted-foreground hover:text-primary [@media(pointer:coarse)]:size-11"
                  aria-label={`编辑 ${title} 的歌曲信息`}
                  title="编辑歌曲信息"
                  onClick={() => onEdit(item)}
                >
                  <Pencil aria-hidden="true" />
                </Button>
              </div>
              <p className="col-span-full flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                <span className="min-w-0 truncate" title={artists}>{artists}</span>
                {diffs > 0 && (
                  <button
                    type="button"
                    className="sv-track-alert shrink-0"
                    onClick={() => onInspectDiff(item)}
                  >
                    {diffs} 项待核对
                  </button>
                )}
                {!diffs && album && (
                  <span className="min-w-0 truncate" title={album}>· {album}</span>
                )}
              </p>
            </div>
          </article>
        )
      })}
    </div>
  )
}
