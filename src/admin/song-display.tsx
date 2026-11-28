import { BadgeCheck, Info, Play, SquarePen } from 'lucide-react'
import { Link } from 'react-router'
import { ActionsMenu } from '@/components/actions-menu'
import { MobileCellLabel, WorkbenchTable, type WorkbenchColumn } from '@/components/admin/workbench-table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SongCover } from '@/components/song-cover'
import { cn } from '@/lib/utils'
import { toPlayerSong } from './player/admin-player'
import { isAudioSong } from './player/playback-controller'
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
export const defaultColumns: Column[] = ['location', 'status']
const mobileSummaryColumns = new Set<Column>(defaultColumns)
const songColumnWidth = 224
const selectionColumnWidth = 48
const versionColumnWidth = 105
const actionsColumnWidth = 128

function metadata(song: MediaSong) {
  return song.metadata?.stale ? null : song.metadata
}

function isReviewed(song: MediaSong) {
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
const confirmedAlbum = (song: MediaSong) => metadata(song)?.fields?.includes('album') ? metadata(song)?.track.album : ''
const confirmedDate = (song: MediaSong) => metadata(song)?.fields?.includes('releaseDate') ? metadata(song)?.track.releaseDate : ''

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

function cardSubtitle(song: MediaSong) {
  const version = metadata(song)?.variant?.kind || song.result.versionType
  const versionLabel = version && !['ORIGINAL', 'UNKNOWN'].includes(version) ? songVersionNames[version] || version : ''
  return [versionLabel, confirmedAlbum(song)?.trim()].filter(Boolean).join(' · ')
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
  review: (song: MediaSong) => string
}

type DisplayProps = {
  items: MediaSong[]
  tags: Map<string, SongTag>
  selection: Set<string> | null
  loading: boolean
  actions: Actions
}

function SongMenu({ song, href, triggerClassName }: { song: MediaSong; href: string; triggerClassName?: string }) {
  const title = songTitle(song)
  const review = needsReview(song)
  return <ActionsMenu label={`更多操作 ${title}`} floating triggerClassName={cn('border-transparent bg-transparent', triggerClassName)}>
    <Button asChild variant="ghost" className="justify-start"><Link aria-label={`${review ? '复核' : '编辑'} ${title}`} to={href}>
      <SquarePen aria-hidden="true" />{review ? '复核歌曲' : '编辑歌曲'}
    </Link></Button>
  </ActionsMenu>
}

function SongActions({ song, actions, loading }: { song: MediaSong; actions: Actions; loading: boolean }) {
  const title = songTitle(song)
  return (
    <div className="flex items-center justify-end">
      <Button type="button" variant="ghost" size="icon"
        aria-label={`播放 ${title}`} title="播放" disabled={loading}
        onClick={event => actions.play(song, event.currentTarget)}>
        <Play className="size-4 fill-current text-primary" aria-hidden="true" />
      </Button>
      <Button type="button" variant="ghost" size="icon" className="hidden min-[480px]:inline-flex" aria-label="详情" title="详情"
        onClick={event => actions.detail(song, event.currentTarget)}><Info aria-hidden="true" /></Button>
      <SongMenu song={song} href={actions.review(song)} />
    </div>
  )
}

export function SongCards({ items, tags, selection, actions, loading, wide }: DisplayProps & { wide: boolean }) {
  const cards = items.map(song => ({
    song,
    label: songTagIds(song).map(id => tags.get(id)?.name).find(Boolean),
    review: needsReview(song) ? reviewLabel(song) : '',
  }))
  const showNotes = cards.some(card => card.label || card.review)

  return (
    <div className={cn('sv-song-grid', wide && 'sv-song-grid--wide')}>
      {cards.map(({ song, label, review }) => {
        const title = songTitle(song)
        const artists = songArtists(song).join('、') || '歌手待补充'
        const duration = trackDuration(song)
        const subtitle = cardSubtitle(song)
        const playerSong = toPlayerSong(song)
        const video = !isAudioSong(playerSong)
        return (
          <article key={song.id} data-selected={selection?.has(song.id) || undefined} className="sv-song-card grid min-w-0 content-start gap-2 rounded-xl">
            <div className="relative">
              <button type="button" className={cn('sv-song-card-cover relative block w-full overflow-hidden rounded-xl', wide && 'sv-song-frame', wide && !video && 'sv-song-frame--audio')}
                aria-label={`查看 ${title} 的详情`} onClick={event => actions.detail(song, event.currentTarget)}>
                <SongCover songId={song.id} title={title} variant="original" metadata={song.metadata ?? null}
                  className={cn('sv-song-card-artwork size-auto rounded-none', wide ? (video ? 'size-full' : 'aspect-square h-full w-auto') : 'aspect-square w-full')} />
              </button>
              {playerSong.specs && <span className={cn('sv-media-spec sv-song-grid-spec', video && 'is-video')}>{playerSong.specs}</span>}
              {duration && <span className="sv-song-card-duration pointer-events-none absolute end-2 bottom-2 rounded-full border border-white/15 bg-black/65 px-2 py-0.5 text-xs font-medium text-white tabular-nums backdrop-blur-md"
                title={duration.label}>{duration.value}</span>}
              <Button type="button" size="icon" className="sv-song-card-play absolute end-2 bottom-2 rounded-full shadow-md"
                aria-label={`播放 ${title}`} title="播放" disabled={loading} onClick={event => actions.play(song, event.currentTarget)}>
                <Play className="size-4 translate-x-px fill-current" aria-hidden="true" />
              </Button>
              {selection && <label className="sv-song-select absolute start-2 top-2 grid size-10 cursor-pointer place-items-center rounded-md bg-card shadow-sm">
                <input type="checkbox" className="size-4" aria-label={`选择 ${title}`} checked={selection.has(song.id)} onChange={event => actions.select(song.id, event.target.checked)} />
              </label>}
            </div>
            <div className="grid min-w-0 gap-1">
              <div className="flex min-w-0 items-start gap-1">
                <div className="min-w-0 flex-1">
                  <button type="button" className="block h-6 w-full truncate rounded-sm text-left text-sm leading-6 font-semibold hover:text-primary sm:text-base"
                    title={title} onClick={event => actions.detail(song, event.currentTarget)}>{title}</button>
                  <p className="flex h-5 items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="truncate" title={artists}>{artists}</span>
                    {isReviewed(song) && <BadgeCheck className="size-4 shrink-0 text-primary" role="img" aria-label={reviewLabel(song)} />}
                  </p>
                </div>
                <SongMenu song={song} href={actions.review(song)}
                  triggerClassName="-mt-1 size-8 border-0 text-muted-foreground aria-expanded:bg-accent aria-expanded:text-foreground [@media(pointer:coarse)]:-mt-2 [@media(pointer:coarse)]:size-11" />
              </div>
              <p className="h-5 truncate text-xs leading-5 text-muted-foreground" title={subtitle || undefined}>{subtitle}</p>
              {showNotes && <div className="flex h-5 min-w-0 items-center gap-1.5">
                {review && <span className="min-w-0 truncate text-xs text-primary" title={review}>{review}</span>}
                {label && <Badge variant="outline" className="min-w-0 max-w-full px-1.5 py-0" title={label}><span className="truncate">{label}</span></Badge>}
              </div>}
            </div>
          </article>
        )
      })}
    </div>
  )
}

function SongStatus({ song }: { song: MediaSong }) {
  const state = needsReview(song) ? 'review' : isReviewed(song) ? 'ready' : undefined
  return <span data-state={state} className="sv-song-status inline-flex max-w-full items-baseline gap-1.5 font-medium whitespace-nowrap">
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

export function SongTable({ items, tags, sources, selection, actions, loading, visible, compact }: DisplayProps & { sources: Record<string, string>; visible: Column[]; compact: boolean }) {
  const chosen = columns.filter(column => visible.includes(column.id))
  const selectionWidth = selection ? selectionColumnWidth : 0
  const minWidth = songColumnWidth + versionColumnWidth + actionsColumnWidth + selectionWidth + chosen.reduce((width, column) => width + column.width, 0)
  const showSource = visible.includes('location')
  const showStatus = visible.includes('status')
  const showTags = visible.includes('classification')
  const sourceName = (song: MediaSong) => sources[song.sourceId ?? ''] || song.sourceName
  const versionName = (song: MediaSong) => {
    const version = metadata(song)?.variant?.kind || song.result.versionType
    return version && (songVersionNames[version] || version) || '版本未标注'
  }
  const tableColumns: WorkbenchColumn<MediaSong>[] = [
    {
      key: 'song', title: '歌曲 / 歌手', width: songColumnWidth, fixed: 'left', className: 'sv-song-cell--identity',
      render: (_, song) => {
        const title = songTitle(song)
        const artists = songArtists(song).join('、') || '歌手待补充'
        const playerSong = toPlayerSong(song)
        const isVideo = !isAudioSong(playerSong)
        const lossless = !isVideo && /^(FLAC|WAV|APE)(?:\s|$)/i.test(playerSong.specs ?? '')
        const firstTag = showTags ? songTagIds(song).map(id => tags.get(id)).find(tag => tag?.active) : undefined
        return <div className="flex items-center gap-2 md:gap-3">
          <SongCover songId={song.id} title={title} metadata={song.metadata ?? null}
            className={cn('rounded-[9px]', compact ? 'size-8' : 'size-9 sm:size-10', selection && 'max-[359px]:hidden')} />
          <div className="grid min-w-0">
            <button type="button" aria-label={title} aria-description={[artists, playerSong.specs].filter(Boolean).join(' · ')}
              className="grid min-h-9 min-w-0 content-center rounded-sm text-left hover:text-primary [@media(pointer:coarse)]:min-h-11"
              onClick={event => actions.detail(song, event.currentTarget)}>
              <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                <span className="text-sm leading-tight font-semibold wrap-anywhere">{title}</span>
                {playerSong.specs && <span className={cn('sv-media-spec', isVideo && 'is-video', lossless && 'is-lossless')}>{playerSong.specs}</span>}
              </span>
              <span className="flex items-start gap-1 text-xs text-muted-foreground wrap-anywhere">
                {isReviewed(song) && <BadgeCheck className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}{artists}
              </span>
            </button>
            <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground md:hidden">
              <span>{versionName(song)}</span>
              {showSource && sourceName(song) && <span className="wrap-anywhere">{sourceName(song)}</span>}
              {firstTag && <span data-dimension={firstTag.dimension} className="sv-song-tag rounded-sm px-1 wrap-anywhere">{firstTag.name}</span>}
              {showStatus && <SongStatus song={song} />}
            </div>
          </div>
        </div>
      },
    },
    { key: 'version', title: '版本', width: versionColumnWidth, className: 'sv-song-cell--desktop-only', render: (_, song) => <span className="sv-media-spec">{versionName(song)}</span> },
    ...chosen.map(({ id, name, width }) => ({
      key: id, title: name, width, className: mobileSummaryColumns.has(id) ? 'sv-song-cell--desktop-only' : 'sv-song-cell--extra',
      render: (_: unknown, song: MediaSong) => <div className="text-muted-foreground">
        <MobileCellLabel>{name}</MobileCellLabel>{detailsCell(id, song, tags, sourceName(song))}
      </div>,
    })),
    { key: 'actions', title: '操作', width: actionsColumnWidth, fixed: 'right', align: 'right', className: 'sv-song-cell--actions',
      render: (_, song) => <SongActions song={song} actions={actions} loading={loading} /> },
  ]
  if (selection) tableColumns.unshift({
    key: 'selection', title: '选择', width: selectionWidth, fixed: 'left', align: 'center', className: 'sv-song-cell--select',
    render: (_, song) => <label className="flex size-11 cursor-pointer items-center justify-center md:h-8 md:w-full">
      <input type="checkbox" className="size-4" aria-label={`选择 ${songTitle(song)}`} checked={selection.has(song.id)}
        onChange={event => actions.select(song.id, event.target.checked)} />
    </label>,
  })

  return <WorkbenchTable label="歌曲明细" scrollLabel="歌曲明细表" minWidth={minWidth} stacked compact={compact} aria-busy={loading}
    className={cn('sv-song-table', selection && 'sv-song-table--selectable')} columns={tableColumns} dataSource={items} rowKey="id" tableLayout="fixed"
    rowClassName={song => selection?.has(song.id) ? 'sv-row-selected' : ''} />
}
