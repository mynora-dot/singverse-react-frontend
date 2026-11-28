import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router'
import { DataPanel, StatusDot } from '@/components/admin'
import { Button } from '@/components/ui/button'
import { duration, type Track } from './api'
import { displayTrack, recordingVersion, versionNames } from './presentation'
import { PlatformBadge, TrackArtwork, group, muted } from './ui'

const columns = 'lg:grid-cols-[2.5rem_minmax(0,2fr)_minmax(0,1fr)_5rem_7rem_6rem]'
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

  return <DataPanel pagination={footer} bulkActions={<div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
      {filters && <div className="min-w-0 basis-full lg:grow lg:basis-auto">{filters}</div>}
      <div className={group + ' min-w-0 flex-1 gap-x-2 lg:flex-none'}>
        <label className="flex min-h-8 items-center gap-1.5 text-xs sm:text-sm"><input ref={checkbox} type="checkbox" className="size-4 accent-primary" checked={all} disabled={disabled || !available.length} onChange={event => toggle(available, event.target.checked)} />{selectionTracks ? '选择当前显示歌曲' : '选择已读取歌曲'}</label>
        <span className="text-xs text-muted-foreground" aria-live="polite">已选 {selectedTracks.length} 首{hidden > 0 && `（${hidden} 首在筛选结果外）`}</span>
      </div>
      <Button type="button" size="sm" className="ml-auto h-8 [@media(pointer:coarse)]:h-11" disabled={disabled || !selectedTracks.length} onClick={event => onDownload(selectedTracks, event.currentTarget)}>下载已选 ({selectedTracks.length})</Button>
    </div>}>
    <div className={`hidden gap-2 border-b border-border bg-muted/70 px-3 py-1.5 text-xs font-medium text-muted-foreground lg:grid lg:gap-3 ${columns}`} aria-hidden="true">
      <span /><span>歌曲 / 歌手</span><span>专辑</span><span>时长</span><span>平台</span><span className="text-right">操作</span>
    </div>
    <ul aria-label="歌曲列表" className="divide-y divide-border">{tracks.map(track => {
      const shown = displayTrack(track)
      const version = recordingVersion(shown)
      const formats = capabilities?.[track.platform] ?? []
      const highest = formats.includes('flac24bit') ? 'Hi-Res' : formats.includes('flac') ? 'FLAC' : formats.includes('320k') ? '320 kbps' : ''
      return <li key={track.id} className={`grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-2 py-1.5 hover:bg-muted/40 lg:gap-3 lg:px-3 ${columns}`}>
        <label className="relative grid h-11 place-items-center"><input type="checkbox" className="size-4 accent-primary" aria-label={`选择 ${shown.title}`} checked={selectedSet.has(track.id) && selectable(track)} disabled={disabled || !selectable(track)} onChange={event => toggle([track.id], event.target.checked)} /></label>
        <div className="flex min-w-0 items-center gap-2"><TrackArtwork url={track.coverUrl} /><div className="min-w-0 wrap-anywhere"><strong className="text-[15px] sm:text-base">{shown.title}</strong><p className="text-xs text-muted-foreground">{shown.artists.join(' / ')}</p>{version !== 'other' && <small className="text-primary">{versionNames[version]}</small>}</div></div>
        <p className={muted + ' hidden lg:block'}>{shown.album || '专辑未知'}</p><p className={muted + ' hidden tabular-nums lg:block'}>{duration(track.durationMs)}</p>
        <div className="col-start-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 lg:col-auto">
          <PlatformBadge platform={track.platform} />{highest && <span className="sv-media-spec" title="此音源声明支持的规格">{highest}</span>}<span className="text-xs text-muted-foreground lg:hidden">{duration(track.durationMs)} · {shown.album || '专辑未知'}</span>
        </div>
        <div className="col-start-3 row-start-1 justify-self-end lg:col-auto lg:row-auto">
          {track.downloading ? <StatusDot role="status">下载中</StatusDot>
            : track.inLibrary ? track.songId ? <Link to={`/library/songs?detailSongId=${encodeURIComponent(track.songId)}`} className="inline-flex min-h-11 items-center text-xs text-primary hover:underline">已在曲库 ↗</Link> : <span className={muted}>已在曲库</span>
            : capabilities && !formats.length ? <span className="text-xs text-muted-foreground">音源未覆盖</span>
            : <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={event => onDownload([track], event.currentTarget)}>下载</Button>}
        </div>
      </li>
    })}</ul>
  </DataPanel>
}
