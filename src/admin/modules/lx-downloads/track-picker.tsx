import { Check, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router'
import { DataPanel } from '@/components/admin'
import { Button } from '@/components/ui/button'
import { duration, type Track } from './api'
import { displayTrack, recordingVersion, versionNames } from './presentation'
import { PlatformBadge, TrackArtwork, group } from './ui'

export function TrackPicker({ capabilities, tracks, selected, selectionTracks, disabled, filters, footer, onSelect, onDownload }: {
  capabilities?: Record<string, string[]>
  tracks: Track[]; selected: string[]; selectionTracks?: Track[]; disabled?: boolean;
  filters?: ReactNode; footer?: ReactNode;
  onSelect: (ids: string[]) => void; onDownload: (tracks: Track[], opener: HTMLButtonElement) => void
}) {
  const checkbox = useRef<HTMLInputElement>(null)
  const selectable = (track: Track) => !track.downloading && !track.inLibrary && !!capabilities?.[track.platform]?.length
  const selectedSet = new Set(selected)
  const selectedTracks = (selectionTracks ?? tracks).filter(track => selectedSet.has(track.id) && selectable(track))
  const visible = new Set(tracks.map(track => track.id))
  const hidden = selectedTracks.filter(track => !visible.has(track.id)).length
  const available = tracks.filter(selectable).map(track => track.id)
  const all = !!available.length && available.every(id => selectedSet.has(id))
  const partial = !all && available.some(id => selectedSet.has(id))

  useEffect(() => { if (checkbox.current) checkbox.current.indeterminate = partial }, [partial])
  function toggle(ids: string[], checked: boolean) {
    for (const id of ids) {
      if (checked) selectedSet.add(id)
      else selectedSet.delete(id)
    }
    onSelect([...selectedSet])
  }

  return <DataPanel className="sv-lx-list" pagination={footer} bulkActions={<div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      {filters && <div className="min-w-0 basis-full lg:grow lg:basis-auto">{filters}</div>}
      <div className={group + ' min-w-0 flex-1 gap-x-2 lg:flex-none'}>
        <label className="flex min-h-8 items-center gap-1.5 text-xs sm:text-sm"><input ref={checkbox} type="checkbox" className="size-4 accent-primary" aria-label="全选当前列表" checked={all} disabled={disabled || !available.length} onChange={event => toggle(available, event.target.checked)} />全选</label>
        <span className="text-xs text-muted-foreground" aria-live="polite">已选 {selectedTracks.length}{hidden > 0 && ` · 隐藏 ${hidden}`}</span>
      </div>
      <Button type="button" size="sm" className="ml-auto h-8 [@media(pointer:coarse)]:h-11" disabled={disabled || !selectedTracks.length} onClick={event => onDownload(selectedTracks, event.currentTarget)}>下载已选 ({selectedTracks.length})</Button>
    </div>}>
    <ul aria-label="歌曲列表" className="divide-y divide-border">{tracks.map(track => {
      const shown = displayTrack(track)
      const version = recordingVersion(shown)
      const formats = capabilities?.[track.platform] ?? []
      const highest = formats.includes('flac24bit') || formats.includes('flac') ? 'FLAC' : formats.includes('320k') ? '320K' : ''
      const artists = shown.artists.join(' / ')
      const detail = [artists, shown.album, duration(track.durationMs)].filter(Boolean).join(' · ')
      const saved = <><Check className="size-3.5" aria-hidden="true" />已入库</>
      return <li key={track.id} className="sv-lx-track-row">
        <label className="grid min-h-9 place-items-center"><input type="checkbox" className="size-4 accent-primary" aria-label={`选择 ${shown.title}`} checked={selectedSet.has(track.id) && selectable(track)} disabled={disabled || !selectable(track)} onChange={event => toggle([track.id], event.target.checked)} /></label>
        <div className="flex min-w-0 items-center gap-2" title={detail}>
          <TrackArtwork url={track.coverUrl} />
          <div className="min-w-0"><strong className="block truncate text-sm sm:text-[15px]" title={shown.title}>{shown.title}</strong>
            <p className="truncate text-xs text-muted-foreground">{artists || '歌手未知'}{version !== 'other' && <span className="text-primary"> · {versionNames[version]}</span>}</p>
          </div>
        </div>
        <div className="sv-lx-track-tags">
          {highest && <span className="sv-lx-track-quality" title="音源支持的音质">{highest}</span>}
          <span className="sv-lx-track-platform"><PlatformBadge platform={track.platform} short /></span>
        </div>
        <div className="sv-lx-track-action">
          {track.downloading ? <span role="status" className="sv-lx-track-status" data-state="active"><LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />下载中</span>
            : track.inLibrary ? track.songId ? <Link to={`/library/songs?detailSongId=${encodeURIComponent(track.songId)}`} className="sv-lx-track-status hover:underline" data-state="saved">{saved}</Link>
              : <span className="sv-lx-track-status" data-state="saved">{saved}</span>
            : capabilities && !formats.length ? <span className="text-xs text-muted-foreground">暂不可下</span>
            : <Button type="button" size="sm" disabled={disabled} onClick={event => onDownload([track], event.currentTarget)}>下载</Button>}
        </div>
      </li>
    })}</ul>
  </DataPanel>
}
