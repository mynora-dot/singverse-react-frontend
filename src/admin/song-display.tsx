import { BadgeCheck, Play, SquarePen } from 'lucide-react'
import { useEffect, useRef, type CSSProperties, type MouseEvent } from 'react'
import { Link } from 'react-router'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SongCover } from '@/components/song-cover'
import { cn } from '@/lib/utils'
import { songArtists, songLanguageNames, songTagIds, songTitle, songVersionNames, type MediaSong, type SongTag } from './songs-api'
import { dimensionNames, type Dimension } from './modules/classification/types'

export const columns = [
  { id: 'album', name: '专辑与发行信息', width: 150 },
  { id: 'classification', name: '分类标签', width: 150 },
  { id: 'file', name: '文件格式与大小', width: 105 },
  { id: 'location', name: '歌曲来源', width: 180 },
  { id: 'status', name: '识别与资料状态', width: 135 },
  { id: 'parsed', name: '文件名解析细节', width: 165 },
  { id: 'timestamps', name: '扫描与修改时间', width: 165 },
] as const
export type Column = (typeof columns)[number]['id']
export const defaultColumns: Column[] = ['album', 'classification', 'status']
const songColumnWidth = 260
const selectionColumnWidth = 48
const actionsColumnWidth = 168
const selectionCell = 'min-[769px]:sticky min-[769px]:left-0 min-[769px]:z-10'
const songCell = 'min-[769px]:sticky min-[769px]:left-[var(--song-selection-width)] min-[769px]:z-10'
const actionsCell = 'min-[769px]:sticky min-[769px]:right-0 min-[769px]:z-10 min-[769px]:border-l'

function metadata(song: MediaSong) {
  return song.metadata?.stale ? null : song.metadata
}

export function isReviewed(song: MediaSong) {
  const value = metadata(song)
  return !!value && !isSharedIdentity(song) && !!value.fields?.includes('title') && !!value.fields?.includes('artists') &&
    !!value.track?.title?.trim() && !!value.track?.artists?.some(artist => artist.trim())
}

function isSharedIdentity(song: MediaSong) {
  const origins = metadata(song)?.origins
  return ['title', 'artists'].some(field => origins?.[field]?.kind === 'SHARED')
}

export function needsReview(song: MediaSong) {
  return !!song.metadata?.stale || isSharedIdentity(song) || !!song.result.needsReview && !isReviewed(song)
}

export function reviewLabel(song: MediaSong) {
  if (song.metadata?.stale) return '信息已过期 · 需重审'
  if (isSharedIdentity(song)) return '共享信息待核对'
  if (song.result.parseStatus === 'SKIPPED' && ['title', 'artists'].every(field => song.metadata?.origins?.[field]?.kind === 'FILE')) return '已从文件标签识别'
  if (isReviewed(song)) return '歌曲信息已复核'
  if (song.result.parseStatus === 'SKIPPED') return '已跳过文件名识别'
  return song.result.needsReview ? '文件名待复核' : '文件名完整'
}

const extension = (song: MediaSong) => (song.result.extension || song.relativePath.split('.').pop() || '未知格式').toUpperCase()
const fileName = (song: MediaSong) => song.relativePath.split(/[\\/]/).pop() || song.result.originalFilename || '文件名未提供'
const confirmedAlbum = (song: MediaSong) => metadata(song)?.fields?.includes('album') ? metadata(song)?.track.album : ''
const confirmedDate = (song: MediaSong) => metadata(song)?.fields?.includes('releaseDate') ? metadata(song)?.track.releaseDate : ''
const tagNames = (song: MediaSong, tags: Map<string, SongTag>) => songTagIds(song).map(id => tags.get(id)?.name ?? '标签信息未加载')

function fileSize(bytes: MediaSong['fileSize']) {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '大小未提供'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

function displayTime(value?: string | null) {
  if (!value) return '未提供'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

function versionSummary(song: MediaSong) {
  const version = metadata(song)?.variant?.kind || song.result.versionType
  return [confirmedAlbum(song), confirmedDate(song)?.slice(0, 4), version && !['ORIGINAL', 'UNKNOWN'].includes(version) && (songVersionNames[version] || version), extension(song)].filter(Boolean).join(' · ')
}

function durationText(value?: number | null) {
  if (typeof value !== 'number' || value <= 0 || !Number.isFinite(value)) return ''
  const seconds = Math.floor(value / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function referenceDuration(song: MediaSong) {
  const current = metadata(song)
  return current?.fields?.includes('durationMs') ? durationText(current.track.durationMs) : ''
}

function trackDuration(song: MediaSong) {
  const actual = durationText(metadata(song)?.media?.durationMs)
  if (actual) return { label: '文件实际时长', value: actual }
  const reference = referenceDuration(song)
  return reference ? { label: '资料参考时长', value: reference } : null
}

type Actions = {
  detail: (song: MediaSong, button: HTMLButtonElement) => void
  play: (song: MediaSong, button: HTMLButtonElement) => void
  select: (id: string, selected: boolean) => void
  selectPage: (selected: boolean) => void
  review: (song: MediaSong) => string
}

type DisplayProps = {
  items: MediaSong[]
  tags: Map<string, SongTag>
  sources: Record<string, string>
  selection: Set<string> | null
  loading: boolean
  actions: Actions
}

function SongTitle({ song, onClick, className }: { song: MediaSong; onClick: (event: MouseEvent<HTMLButtonElement>) => void; className?: string }) {
  const title = songTitle(song)
  return (
    <div className="grid min-w-0 gap-1">
      <button type="button" className={cn('min-w-0 rounded-sm text-left font-semibold wrap-anywhere hover:text-primary', className)} onClick={onClick}>
        {title}
      </button>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground wrap-anywhere">
        {isReviewed(song) && <BadgeCheck className="size-4 shrink-0 text-primary" role="img" aria-label={reviewLabel(song)} />}
        {songArtists(song).join('、') || '歌手待补充'}
      </p>
    </div>
  )
}

function SongActions({ song, actions, loading, detail = false }: { song: MediaSong; actions: Actions; loading: boolean; detail?: boolean }) {
  const title = songTitle(song)
  return (
    <div className="flex flex-wrap gap-1">
      <Button type="button" variant="outline" size="sm" aria-label={`播放 ${title}`} disabled={loading} onClick={event => actions.play(song, event.currentTarget)}>
        <Play aria-hidden="true" /><span className="hidden sm:inline">播放</span>
      </Button>
      <Button asChild variant="ghost" size="sm"><Link aria-label={`${needsReview(song) ? '复核' : '编辑'} ${title}`} to={actions.review(song)}>
        <SquarePen aria-hidden="true" /><span className="hidden sm:inline">{needsReview(song) ? '复核' : '编辑'}</span>
      </Link></Button>
      {detail && <Button type="button" variant="ghost" size="sm" onClick={event => actions.detail(song, event.currentTarget)}>详情</Button>}
    </div>
  )
}

export function SongCards({ items, tags, sources, selection, actions, loading }: DisplayProps) {
  return (
    <div className="grid grid-cols-2 gap-3 px-3 py-4 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
      {items.map(song => {
        const title = songTitle(song)
        const source = sources[song.sourceId ?? ''] || song.sourceName
        const label = tagNames(song, tags)[0]
        const duration = trackDuration(song)
        const version = versionSummary(song)
        return (
          <article key={song.id} className={cn('grid min-w-0 content-start gap-2 rounded-lg border border-transparent p-1.5 sm:p-2', selection?.has(song.id) && 'border-primary bg-secondary')}>
            <div className="relative">
              <button type="button" className="block w-full rounded-lg" aria-label={`查看 ${title} 的详情`} onClick={event => actions.detail(song, event.currentTarget)}>
                <SongCover songId={song.id} title={title} variant="original" metadata={song.metadata ?? null} className="aspect-square size-auto w-full rounded-lg" />
              </button>
              {duration && <span className="pointer-events-none absolute right-2 bottom-2 rounded bg-black/75 px-1.5 py-0.5 text-xs text-white" title={duration.label}>{duration.value}</span>}
              {selection && <label className="absolute top-2 left-2 grid size-11 cursor-pointer place-items-center rounded-md bg-card shadow-sm">
                <input type="checkbox" className="size-4" aria-label={`选择 ${title}`} checked={selection.has(song.id)} onChange={event => actions.select(song.id, event.target.checked)} />
              </label>}
            </div>
            <SongTitle song={song} onClick={event => actions.detail(song, event.currentTarget)} />
            <p className="truncate text-xs text-muted-foreground" title={version}>{version}</p>
            <p className="truncate text-xs text-muted-foreground" title={song.relativePath}>{fileName(song)}</p>
            {song.result.needsReview && isReviewed(song) && <p className="text-xs text-muted-foreground">原文件名识别不完整 · 资料已确认</p>}
            {needsReview(song) && <p className="text-xs text-primary">{reviewLabel(song)}</p>}
            {reviewLabel(song) === '已从文件标签识别' && <p className="text-xs text-muted-foreground">已从文件标签识别</p>}
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              {label && <Badge variant="outline" className="max-w-full wrap-anywhere">{label}</Badge>}
              <span className="truncate text-xs text-muted-foreground" title={source}>{source}</span>
            </div>
            <SongActions song={song} actions={actions} loading={loading} />
          </article>
        )
      })}
    </div>
  )
}

function detailsCell(column: Column, song: MediaSong, tags: Map<string, SongTag>, sources: Record<string, string>) {
  const origins = Object.values(song.metadata?.origins ?? {})
  switch (column) {
    case 'album': {
      const reference = referenceDuration(song)
      return <>{confirmedAlbum(song) || '专辑未补充'}
        {confirmedDate(song) && <small className="block">{confirmedDate(song)}</small>}
        {reference && <small className="block">资料参考时长 {reference}</small>}
      </>
    }
    case 'classification': {
      const values = Object.entries(song.classification?.dimensions ?? {}).flatMap(([dimension, value]) =>
        (value?.tagIds ?? []).map(id => {
          const tag = tags.get(id)
          const name = tag?.name ?? '标签信息未加载'
          const title = `${dimensionNames[dimension as Dimension] ?? dimension} · ${name}${value?.locked ? ' · 已锁定' : ''}${tag?.active ? '' : ' · 未启用或未加载'}`
          return { id: `${dimension}:${id}`, name, title, active: tag?.active }
        }))
      return values.length ? <div className="flex flex-wrap gap-1">
        {values.slice(0, 3).map(tag => <Badge key={tag.id} variant={tag.active ? 'secondary' : 'outline'} title={tag.title}>{tag.name}</Badge>)}
        {values.length > 3 && <span title={values.map(tag => tag.title).join('；')}>+{values.length - 3}</span>}
      </div> : '尚未分类'
    }
    case 'file': return <>{extension(song)}<small className="block">{fileSize(song.fileSize)}</small></>
    case 'location': return [sources[song.sourceId ?? ''] || song.sourceName, song.relativePath].filter(Boolean).join(' · ')
    case 'status': return <>{reviewLabel(song)}<small className="block">{song.metadata?.stale ? '媒体需核验' : origins.some(origin => origin.kind === 'FILE') ? '包含文件标签资料' : origins.some(origin => origin.kind === 'SHARED') ? '来自共享索引' : song.metadata?.fields.length ? `已确认 ${song.metadata.fields.length} 项信息` : '歌曲资料未确认'}</small></>
    case 'parsed': return song.result.parseStatus === 'SKIPPED' ? '已跳过文件名识别' : <>
      <span>{[song.result.language && (songLanguageNames[song.result.language] || song.result.language), song.result.versionType && (songVersionNames[song.result.versionType] || song.result.versionType)].filter(Boolean).join(' · ')}</span>
      <small className="block">{song.result.qualityTags?.join(' · ') || '无清晰度标签'}</small><small className="block">由文件名提取</small>
    </>
    case 'timestamps': return <>{displayTime(song.scannedAt)}
      <small className="block">修改 {displayTime(song.modifiedAt)}</small></>
  }
}

export function SongTable({ items, tags, sources, selection, actions, loading, visible, compact }: DisplayProps & { visible: Column[]; compact: boolean }) {
  const chosen = columns.filter(column => visible.includes(column.id))
  const selectionWidth = selection ? selectionColumnWidth : 0
  const minWidth = songColumnWidth + actionsColumnWidth + selectionWidth + chosen.reduce((width, column) => width + column.width, 0)
  const pageToggle = useRef<HTMLInputElement>(null)
  const selectedCount = items.filter(song => selection?.has(song.id)).length
  const allSelected = !!items.length && selectedCount === items.length
  useEffect(() => {
    if (pageToggle.current) pageToggle.current.indeterminate = selectedCount > 0 && !allSelected
  }, [allSelected, selectedCount, selection])
  return (
    <div className="isolate overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" role="region" aria-label="歌曲明细表，可横向滚动" tabIndex={0}>
      <table className="w-full table-fixed border-separate border-spacing-0 text-left text-sm"
        style={{ minWidth, '--song-selection-width': `${selectionWidth}px` } as CSSProperties}>
        <caption className="sr-only">歌曲明细</caption>
        <colgroup>
          {selection && <col style={{ width: selectionColumnWidth }} />}
          <col style={{ width: songColumnWidth }} />
          {chosen.map(column => <col key={column.id} style={{ width: column.width }} />)}
          <col style={{ width: actionsColumnWidth }} />
        </colgroup>
        <thead className="[&_th]:border-b [&_th]:border-border"><tr className="bg-muted">
          {selection && <th scope="col" className={cn('bg-muted', selectionCell)}>
            <label className="flex min-h-11 cursor-pointer items-center justify-center min-[769px]:min-h-8">
              <input ref={pageToggle} type="checkbox" className="size-4" aria-label="选择本页全部歌曲"
                checked={allSelected} disabled={loading} onChange={event => actions.selectPage(event.target.checked)} />
            </label>
          </th>}
          <th scope="col" className={cn('bg-muted px-4 py-3', songCell)}>歌曲</th>
          {chosen.map(column => <th key={column.id} scope="col" className="px-4 py-3">{column.name}</th>)}
          <th scope="col" className={cn('bg-muted px-3 py-3', actionsCell)}>操作</th>
        </tr></thead>
        <tbody className="[&_td]:border-b [&_td]:border-border [&_tr:last-child_td]:border-b-0">
          {items.map(song => {
            const duration = trackDuration(song)
            const version = versionSummary(song)
            const background = selection?.has(song.id) ? 'bg-secondary' : 'bg-card'
            return (
              <tr key={song.id} className={background}>
                {selection && <td className={cn(background, selectionCell)}>
                  <label className="flex min-h-11 cursor-pointer items-center justify-center min-[769px]:min-h-8">
                    <input type="checkbox" className="size-4" aria-label={`选择 ${songTitle(song)}`} checked={selection.has(song.id)}
                      onChange={event => actions.select(song.id, event.target.checked)} />
                  </label>
                </td>}
                <td className={cn('px-4', compact ? 'py-1.5' : 'py-3', background, songCell)}>
                  <div className="flex items-center gap-3">
                    <SongCover songId={song.id} title={songTitle(song)} metadata={song.metadata ?? null} className={compact ? 'size-8' : 'size-10'} />
                    <div className="grid min-w-0 gap-0.5">
                      <SongTitle song={song} className="max-[769px]:min-h-11" onClick={event => actions.detail(song, event.currentTarget)} />
                      {song.result.songCode && <small className="text-muted-foreground">编号 {song.result.songCode}</small>}
                      <small className="text-muted-foreground wrap-anywhere" title={version}>{version}{duration && ` · ${duration.label} ${duration.value}`}</small>
                      <small className="truncate text-muted-foreground" title={song.relativePath}>{fileName(song)}</small>
                    </div>
                  </div>
                </td>
                {chosen.map(column => <td key={column.id} className="px-4 text-sm text-muted-foreground wrap-anywhere">{detailsCell(column.id, song, tags, sources)}</td>)}
                <td className={cn('px-2 py-1', background, actionsCell)}><SongActions song={song} actions={actions} loading={loading} detail /></td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
