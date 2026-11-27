import { BadgeCheck, Info, Play, SquarePen } from 'lucide-react'
import { useEffect, useRef, type CSSProperties, type MouseEvent } from 'react'
import { Link } from 'react-router'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SongCover } from '@/components/song-cover'
import { cn } from '@/lib/utils'
import { songArtists, songLanguageNames, songTagIds, songTitle, songVersionNames, type MediaSong, type SongTag } from './songs-api'
import { dimensionNames, type Dimension } from './modules/classification/types'

export const columns = [
  { id: 'location', name: '歌曲来源', width: 174 },
  { id: 'classification', name: '分类标签', width: 226 },
  { id: 'status', name: '识别与资料状态', width: 158 },
  { id: 'album', name: '专辑与发行信息', width: 150 },
  { id: 'file', name: '文件格式与大小', width: 134 },
  { id: 'parsed', name: '文件名解析细节', width: 165 },
  { id: 'timestamps', name: '扫描与修改时间', width: 165 },
] as const
export type Column = (typeof columns)[number]['id']
export const defaultColumns: Column[] = ['location', 'classification', 'status']
const mobileSummaryColumns = new Set<Column>(defaultColumns)
const songColumnWidth = 268
const selectionColumnWidth = 48
const actionsColumnWidth = 152
const selectionCell = 'lg:sticky lg:left-0 lg:z-10'
const songCell = 'lg:sticky lg:left-[var(--song-selection-width)] lg:z-10 lg:border-r lg:border-border/80 lg:shadow-[2px_0_6px_-2px_rgb(0_0_0/0.06)]'
const actionsCell = 'lg:sticky lg:right-0 lg:z-10 lg:border-l'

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

function SongTitle({ song, onClick }: { song: MediaSong; onClick: (event: MouseEvent<HTMLButtonElement>) => void }) {
  const title = songTitle(song)
  return (
    <div className="grid min-w-0 gap-1">
      <button type="button" className="min-w-0 rounded-sm text-left font-semibold wrap-anywhere hover:text-primary" onClick={onClick}>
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
  const editLabel = `${needsReview(song) ? '复核' : '编辑'} ${title}`
  if (detail) return <div className="flex items-center justify-end">
    <Button type="button" variant="ghost" size="icon" aria-label={`播放 ${title}`} title="播放" disabled={loading}
      onClick={event => actions.play(song, event.currentTarget)}>
      <span className="grid size-8 place-items-center rounded-full bg-secondary text-primary"><Play className="size-3.5 fill-current" aria-hidden="true" /></span>
    </Button>
    <Button asChild variant="ghost" size="icon"><Link aria-label={editLabel} title={editLabel} to={actions.review(song)}><SquarePen aria-hidden="true" /></Link></Button>
    <Button type="button" variant="ghost" size="icon" className="hidden min-[480px]:inline-flex" aria-label="详情" title="详情"
      onClick={event => actions.detail(song, event.currentTarget)}><Info aria-hidden="true" /></Button>
  </div>
  return (
    <div className="flex flex-wrap gap-1">
      <Button type="button" variant="outline" size="sm" aria-label={`播放 ${title}`} disabled={loading} onClick={event => actions.play(song, event.currentTarget)}>
        <Play aria-hidden="true" /><span className="hidden sm:inline">播放</span>
      </Button>
      <Button asChild variant="ghost" size="sm"><Link aria-label={editLabel} to={actions.review(song)}>
        <SquarePen aria-hidden="true" /><span className="hidden sm:inline">{needsReview(song) ? '复核' : '编辑'}</span>
      </Link></Button>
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

function SongStatus({ song }: { song: MediaSong }) {
  const state = needsReview(song) ? 'review' : isReviewed(song) ? 'ready' : undefined
  return <span data-state={state} className="sv-song-status inline-flex items-baseline gap-1.5 font-medium">
    <span className="size-1.5 shrink-0 self-center rounded-full bg-current" aria-hidden="true" />{reviewLabel(song)}
  </span>
}

function detailsCell(column: Column, song: MediaSong, tags: Map<string, SongTag>, source: string) {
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
          return { id: `${dimension}:${id}`, dimension, name, title, active: tag?.active }
        }))
      return values.length ? <div className="flex flex-wrap gap-1">
        {values.slice(0, 4).map(tag => <span key={tag.id} data-dimension={tag.active ? tag.dimension : undefined}
          className="sv-song-tag max-w-full rounded-sm border px-1.5 py-0.5 text-xs font-medium wrap-anywhere" title={tag.title}>{tag.name}</span>)}
        {values.length > 4 && <span className="text-xs" title={values.map(tag => tag.title).join('；')}>+{values.length - 4}</span>}
      </div> : '尚未分类'
    }
    case 'file': {
      const duration = trackDuration(song)
      return <>{extension(song)}<small className="block">{fileSize(song.fileSize)}</small>
        {duration && <small className="block">{duration.label} {duration.value}</small>}
      </>
    }
    case 'location': return <>{source || '来源未提供'}
      {song.relativePath && <small className="block truncate" title={song.relativePath}>{song.relativePath}</small>}
    </>
    case 'status': return <><SongStatus song={song} /><small className="block">{song.metadata?.stale ? '媒体需核验' : origins.some(origin => origin.kind === 'FILE') ? '包含文件标签资料' : origins.some(origin => origin.kind === 'SHARED') ? '来自共享索引' : song.metadata?.fields.length ? `已确认 ${song.metadata.fields.length} 项信息` : '歌曲资料未确认'}</small></>
    case 'parsed': return song.result.parseStatus === 'SKIPPED' ? '已跳过文件名识别' : <>
      <span>{[song.result.language && (songLanguageNames[song.result.language] || song.result.language), song.result.versionType && (songVersionNames[song.result.versionType] || song.result.versionType)].filter(Boolean).join(' · ')}</span>
      <small className="block">{song.result.qualityTags?.join(' · ') || '无清晰度标签'}</small>
      {song.result.songCode && <small className="block">编号 {song.result.songCode}</small>}
      <small className="block">由文件名提取</small>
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
  const showSource = visible.includes('location')
  const showStatus = visible.includes('status')
  const showTags = visible.includes('classification')
  useEffect(() => {
    if (pageToggle.current) pageToggle.current.indeterminate = selectedCount > 0 && !allSelected
  }, [allSelected, selectedCount, selection])
  return (
    <div className="min-w-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring lg:isolate lg:overflow-x-auto" role="region" aria-label="歌曲明细表" tabIndex={0}>
      <table role="table" className="block w-full text-left text-sm lg:table lg:min-w-[var(--song-table-min-width)] lg:table-fixed lg:border-separate lg:border-spacing-0"
        style={{ '--song-table-min-width': `${minWidth}px`, '--song-selection-width': `${selectionWidth}px` } as CSSProperties}>
        <caption className="sr-only">歌曲明细</caption>
        <colgroup className="hidden lg:table-column-group">
          {selection && <col style={{ width: selectionColumnWidth }} />}
          <col style={{ width: songColumnWidth }} />
          {chosen.map(column => <col key={column.id} style={{ width: column.width }} />)}
          <col style={{ width: actionsColumnWidth }} />
        </colgroup>
        <thead role="rowgroup" className={cn('bg-muted text-xs font-medium text-muted-foreground lg:table-header-group lg:[&_th]:border-b lg:[&_th]:border-border', selection ? 'block border-b border-border lg:border-0' : 'sr-only lg:not-sr-only')}>
          <tr role="row" className="block lg:table-row">
          {selection && <th role="columnheader" scope="col" className={cn('block bg-muted lg:table-cell', selectionCell)}>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 px-3 lg:min-h-8 lg:justify-center lg:px-0">
              <input ref={pageToggle} type="checkbox" className="size-4" aria-label="选择本页全部歌曲"
                checked={allSelected} disabled={loading} onChange={event => actions.selectPage(event.target.checked)} />
              <span aria-hidden="true" className="font-medium lg:hidden">选择本页全部歌曲</span>
            </label>
          </th>}
          <th role="columnheader" scope="col" className={cn('hidden bg-muted px-4 py-2.5 lg:table-cell', songCell)}>歌曲 / 歌手</th>
          {chosen.map(column => <th key={column.id} role="columnheader" scope="col" className="hidden px-4 py-2.5 lg:table-cell">{column.name}</th>)}
          <th role="columnheader" scope="col" className={cn('hidden bg-muted px-4 py-2.5 text-right lg:table-cell', actionsCell)}>操作</th>
        </tr></thead>
        <tbody role="rowgroup" className="block divide-y divide-border lg:table-row-group lg:divide-y-0 lg:[&_td]:border-b lg:[&_td]:border-border lg:[&_tr:last-child_td]:border-b-0">
          {items.map(song => {
            const title = songTitle(song)
            const artists = songArtists(song).join('、') || '歌手待补充'
            const source = sources[song.sourceId ?? ''] || song.sourceName
            const firstTag = showTags ? songTagIds(song).map(id => tags.get(id)).find(tag => tag?.active) : undefined
            const background = selection?.has(song.id) ? 'bg-secondary' : 'bg-card'
            return (
              <tr key={song.id} role="row" className={cn('relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 gap-y-2 px-2.5 py-2 lg:table-row', background)}>
                {selection && <td role="cell" className={cn(background, 'absolute top-2 left-0.5 lg:top-auto', selectionCell)}>
                  <label className="flex size-11 cursor-pointer items-center justify-center lg:h-8 lg:w-full">
                    <input type="checkbox" className="size-4 accent-primary" aria-label={`选择 ${title}`} checked={selection.has(song.id)}
                      onChange={event => actions.select(song.id, event.target.checked)} />
                  </label>
                </td>}
                <td role="cell" className={cn('col-start-1 row-start-1 min-w-0 lg:px-4', selection && 'pl-9', compact ? 'lg:py-0.5' : 'lg:py-2', background, songCell)}>
                  <div className="flex items-center gap-2 lg:gap-3">
                    <SongCover songId={song.id} title={title} metadata={song.metadata ?? null}
                      className={cn('rounded-md', compact ? 'size-8' : 'size-9 sm:size-10', selection && 'max-[359px]:hidden')} />
                    <div className="grid min-w-0">
                      <button type="button" aria-label={title} aria-description={artists} className="grid min-h-11 min-w-0 content-center rounded-sm text-left hover:text-primary"
                        onClick={event => actions.detail(song, event.currentTarget)}>
                        <span className="text-base leading-tight font-semibold wrap-anywhere">{title}</span>
                        <span className="flex items-start gap-1 text-xs text-muted-foreground wrap-anywhere">
                          {isReviewed(song) && <BadgeCheck className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}{artists}
                        </span>
                      </button>
                      {(showSource && source || showStatus || firstTag) && <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground lg:hidden">
                        {showSource && source && <span className="wrap-anywhere">{source}</span>}
                        {firstTag && <span data-dimension={firstTag.dimension} className="sv-song-tag rounded-sm px-1 wrap-anywhere">{firstTag.name}</span>}
                        {showStatus && <SongStatus song={song} />}
                      </div>}
                    </div>
                  </div>
                </td>
                {chosen.map(column => <td key={column.id} role="cell"
                  className={cn('col-span-full min-w-0 text-sm text-muted-foreground wrap-anywhere lg:px-4', mobileSummaryColumns.has(column.id) && 'hidden lg:table-cell')}>
                  <span aria-hidden="true" className="block text-xs font-medium text-foreground lg:hidden">{column.name}</span>
                  {detailsCell(column.id, song, tags, source)}
                </td>)}
                <td role="cell" className={cn('col-start-2 row-start-1 self-start lg:px-2 lg:py-1', background, actionsCell)}><SongActions song={song} actions={actions} loading={loading} detail /></td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
