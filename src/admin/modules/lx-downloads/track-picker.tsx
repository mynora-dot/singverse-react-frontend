import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { duration, type Track } from './api'
import { displayTrack, recordingVersion, versionNames } from './presentation'
import { PlatformBadge, TrackArtwork, group, muted } from './ui'

const selectable = (track: Track) => !track.downloading && !track.inLibrary
export function TrackPicker({ tracks, selected, selectionTracks, disabled, onSelect, onDownload }: {
  tracks: Track[]; selected: string[]; selectionTracks?: Track[]; disabled?: boolean;
  onSelect: (ids: string[]) => void; onDownload: (tracks: Track[], opener: HTMLButtonElement) => void
}) {
  const checkbox = useRef<HTMLInputElement>(null)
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

  return <div className="min-w-0">
    <div className={group + ' border-b border-border py-3'}>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input ref={checkbox} type="checkbox" className="size-4 accent-primary" checked={all} disabled={disabled || !available.length} onChange={event => toggle(available, event.target.checked)} />{selectionTracks ? '选择当前显示歌曲' : '选择已读取歌曲'}</label>
      <span className={muted} aria-live="polite">已选 {selectedTracks.length} 首{hidden > 0 && `（${hidden} 首在筛选结果外）`}</span>
      <Button type="button" className="sm:ml-auto" disabled={disabled || !selectedTracks.length} onClick={event => onDownload(selectedTracks, event.currentTarget)}>下载所选</Button>
    </div>
    <ul aria-label="歌曲列表" className="divide-y divide-border">{tracks.map(track => {
      const shown = displayTrack(track)
      const version = recordingVersion(shown)
      return <li key={track.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 py-4 lg:grid-cols-[auto_minmax(12rem,2fr)_minmax(6rem,1fr)_auto_auto_auto] lg:items-center lg:gap-4">
        <label className="relative -mx-3.5 grid size-11 place-items-center"><input type="checkbox" className="size-4 accent-primary" aria-label={`选择 ${shown.title}`} checked={selectedSet.has(track.id)} disabled={disabled || !selectable(track)} onChange={event => toggle([track.id], event.target.checked)} /></label>
        <div className="flex min-w-0 items-center gap-2"><TrackArtwork url={track.coverUrl} /><div className="min-w-0 wrap-anywhere"><strong>{shown.title}</strong><p className={muted}>{shown.artists.join(' / ')}</p>{version !== 'other' && <small className="text-primary">{versionNames[version]}</small>}</div></div>
        <p className={muted + ' col-start-2 lg:col-auto'}>{shown.album || '专辑未知'}</p><p className={muted + ' col-start-2 tabular-nums lg:col-auto'}>{duration(track.durationMs)}</p>
        <div className="col-start-2 lg:col-auto"><PlatformBadge platform={track.platform} /></div>
        <div className="col-start-3 row-start-1 lg:col-auto lg:row-auto">{track.downloading ? <span role="status" className="text-sm text-primary">下载中</span> : track.inLibrary ? track.songId ? <Link to={`/library/songs?detailSongId=${encodeURIComponent(track.songId)}`} className="inline-flex min-h-11 items-center text-xs text-primary hover:underline">已在曲库 ↗</Link> : <span className={muted}>已在曲库</span> : <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={event => onDownload([track], event.currentTarget)}>下载</Button>}</div>
      </li>
    })}</ul>
  </div>
}
