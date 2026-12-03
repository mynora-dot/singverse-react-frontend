import { BadgeCheck, Pencil, Play } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { Link } from 'react-router'
import { MobileCellLabel, WorkbenchTable, type WorkbenchColumn } from '@/components/admin/workbench-table'
import { Button } from '@/components/ui/button'
import { SongCover } from '@/components/song-cover'
import { cn } from '@/lib/utils'
import { toPlayerSong } from './player/admin-player'
import { isAudioSong } from './player/playback-controller'
import { songArtists, songLanguageNames, songTagIds, songTitle, songVersionNames, type MediaSong, type SongTag } from './songs-api'
import { dimensionNames, type Dimension } from './modules/classification/types'

export const columns = [
  { id: 'location', name: '专辑 / 来源', width: 176 },
  { id: 'path', name: '文件位置', width: 204 },
  { id: 'classification', name: '分类标签', width: 226 },
  { id: 'status', name: '歌曲信息状态', width: 158 },
  { id: 'album', name: '专辑与发行信息', width: 150 },
  { id: 'file', name: '文件格式与大小', width: 134 },
  { id: 'parsed', name: '文件名识别结果', width: 165 },
  { id: 'timestamps', name: '扫描与修改时间', width: 165 },
] as const
export type Column = (typeof columns)[number]['id']
export const defaultColumns: Column[] = ['location']
const trackNumberWidth = 52
const minimumIdentityWidth = 240
const specsWidth = 118
const timeWidth = 125
const specialVersions: Record<string, string> = {
  ACCOMPANIMENT: '伴奏', LIVE: '现场版', COVER: '翻唱', DUET: '合唱', INSTRUMENTAL: '纯音乐', REMIX: 'Remix', KARAOKE: '卡拉 OK',
}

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

export function filenameRecognitionLabel(song: MediaSong) {
  if (song.result.parseStatus === 'SKIPPED') return '已跳过文件名识别'
  return song.result.needsReview ? '文件名信息没认全' : '已从文件名识别'
}

export function reviewLabel(song: MediaSong) {
  if (song.metadata?.stale) return '歌曲信息需重新核对'
  if (isSharedIdentity(song)) return '共享曲库信息待核对'
  if (song.result.parseStatus === 'SKIPPED' && ['title', 'artists'].every(field => song.metadata?.origins?.[field]?.kind === 'FILE')) return '歌名和歌手来自文件'
  if (isReviewed(song)) return '歌曲信息已核对'
  return filenameRecognitionLabel(song)
}

const extension = (song: MediaSong) => (song.result.extension || song.relativePath.split('.').pop() || '未知格式').toUpperCase()
const confirmedAlbum = (song: MediaSong) => metadata(song)?.fields?.includes('album') ? metadata(song)?.track.album : ''
const confirmedDate = (song: MediaSong) => metadata(song)?.fields?.includes('releaseDate') ? metadata(song)?.track.releaseDate : ''

function trackCollection(song: MediaSong, source: string) {
  const album = (metadata(song)?.fields?.includes('album') ? confirmedAlbum(song) : song.result.album)?.trim()
  return album && !['未知专辑', 'Unknown Album'].includes(album) ? album : source
}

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

function specialVersion(song: MediaSong) {
  const kind = metadata(song)?.variant?.kind?.toUpperCase() ?? ''
  return kind === 'ORIGINAL' ? '' : specialVersions[kind] || specialVersions[song.result.versionType?.toUpperCase() ?? '']
}

const MEDIA_EXT_RE = /\.(mkv|mp4|mov|avi|webm|ts|m2ts|flv|wmv|flac|mp3|wav|m4a|aac|ogg|opus|ape|dsf|dff|alac|wma)$/i

function cleanTitle(raw: string) {
  const stripped = raw.replace(MEDIA_EXT_RE, '').trim()
  return stripped || raw
}

function trackTitle(song: MediaSong) {
  return metadata(song)?.fields?.includes('title') || song.result.title?.trim() ? cleanTitle(songTitle(song)) : '歌名待补充'
}

function durationText(value?: number | null) {
  if (typeof value !== 'number' || value <= 0 || !Number.isFinite(value)) return ''
  const seconds = Math.floor(value / 1000)
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

function referenceDuration(song: MediaSong) {
  const current = metadata(song)
  return current?.fields?.includes('durationMs') ? durationText(current.track.durationMs) : ''
}

function trackDuration(song: MediaSong) {
  const actual = durationText(metadata(song)?.media?.durationMs)
  if (actual) return { label: '文件实际时长', value: actual }
  const reference = referenceDuration(song)
  return reference ? { label: '参考时长', value: reference } : null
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

function SongEdit({ song, href, className, showLabel = false }: { song: MediaSong; href: string; className?: string; showLabel?: boolean }) {
  const title = showLabel ? trackTitle(song) : songTitle(song)
  const review = needsReview(song)
  const action = review ? '核对' : '编辑'
  return <Button asChild variant="ghost" size={showLabel ? 'sm' : 'icon'} className={cn('text-muted-foreground hover:text-primary', className)}>
    <Link aria-label={`${action} ${title} 的歌曲信息`} title={`${action}歌曲信息`} to={href}>
      <Pencil aria-hidden="true" />{showLabel && <span className="sv-track-action-label">{action}</span>}
    </Link>
  </Button>
}

export function TrackIdentity({ title, artists, artwork, version, collection, exception, onOpen }: {
  title: string; artists: string; artwork: ReactNode; version?: string; collection?: string; exception?: ReactNode
  onOpen: (button: HTMLButtonElement) => void
}) {
  return <div className="sv-track-identity">
    {artwork}
    <div className="sv-track-caption">
      <button type="button" className="sv-track-title" aria-label={title} aria-description={artists}
        onClick={event => onOpen(event.currentTarget)}>
        <span className="sv-track-title-line">
          <span className="truncate" title={title}>{title}</span>
          {version && <span className="sv-track-version">{version}</span>}
        </span>
        <span className="sv-track-byline">
          <span className="truncate" title={artists}>{artists}</span>
          {collection && <span className="sv-track-mobile-collection truncate" title={collection}>· {collection}</span>}
        </span>
      </button>
      {exception}
    </div>
  </div>
}

export function SongCards({ items, tags, selection, actions, loading, wide }: DisplayProps & { wide: boolean }) {
  const cards = items.map(song => ({
    song,
    label: songTagIds(song).map(id => tags.get(id)?.name).find(Boolean),
    review: needsReview(song) ? reviewLabel(song) : '',
  }))
  return (
    <div className={cn('sv-song-grid', wide && 'sv-song-grid--wide')}>
      {cards.map(({ song, label, review }, index) => {
        const rawTitle = songTitle(song)
        const title = cleanTitle(rawTitle)
        const artists = songArtists(song).join('、') || '歌手待补充'
        const duration = trackDuration(song)
        const subtitle = [review, cardSubtitle(song), label].filter(Boolean).join(' · ')
        const playerSong = toPlayerSong(song)
        const video = !isAudioSong(playerSong)
        return (
          <article key={song.id} data-selected={selection?.has(song.id) || undefined}
            className="sv-song-card sv-motion-stagger grid min-w-0 grid-rows-[auto_1fr] overflow-hidden"
            style={{ '--stagger-index': Math.min(index, 10) } as CSSProperties}>
            <div className="sv-song-card-media relative">
              <button type="button" className={cn('sv-song-card-cover relative block w-full overflow-hidden', wide ? 'sv-song-frame' : 'aspect-square', wide && !video && 'sv-song-frame--audio')}
                aria-label={`查看 ${title} 的详情`} onClick={event => actions.detail(song, event.currentTarget)}>
                <SongCover songId={song.id} title={title} artist={artists} variant="original" metadata={song.metadata ?? null} ambient={wide && !video} trimLetterbox={video}
                  className={cn('sv-song-card-artwork rounded-none ring-0', wide && !video ? 'aspect-square h-full w-auto' : 'aspect-square size-full')} />
              </button>
              {playerSong.specs && <span className={cn('sv-media-spec sv-song-grid-spec', video && 'is-video')}>{playerSong.specs}</span>}
              {duration && <span className="sv-song-card-duration pointer-events-none absolute end-2 bottom-2 rounded-full border border-white/15 bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white tabular-nums backdrop-blur-md"
                title={duration.label}>{duration.value}</span>}
              <Button type="button" size="icon" className="sv-song-card-play absolute end-2 bottom-2 rounded-full shadow-md"
                aria-label={`播放 ${title}`} title="播放" disabled={loading} onClick={event => actions.play(song, event.currentTarget)}>
                <Play className="size-4 translate-x-px fill-current" aria-hidden="true" />
              </Button>
              {selection && <label className="sv-song-select absolute start-2 top-2 grid size-10 cursor-pointer place-items-center rounded-[var(--sv-radius-sm)] bg-card/90 shadow-sm backdrop-blur-md">
                <input type="checkbox" className="size-4" aria-label={`选择 ${title}`} checked={selection.has(song.id)} onChange={event => actions.select(song.id, event.target.checked)} />
              </label>}
            </div>
            <div className="sv-song-card-body grid min-w-0 grid-cols-[minmax(0,1fr)_auto] content-center items-center gap-x-1 gap-y-0.5 px-3 py-2.5">
              <button type="button" className="block min-w-0 truncate rounded-sm text-left text-sm font-semibold hover:text-primary [@media(pointer:coarse)]:min-h-11"
                title={rawTitle} onClick={event => actions.detail(song, event.currentTarget)}>{title}</button>
              <SongEdit song={song} href={actions.review(song)} className="sv-song-card-edit -me-1 size-7 [@media(pointer:coarse)]:size-11" />
              <p className="col-span-full flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                <span className="min-w-0 max-w-full truncate" title={artists}>{artists}</span>
                {isReviewed(song) && <BadgeCheck className="size-3.5 shrink-0 text-primary" role="img" aria-label={reviewLabel(song)} />}
                {subtitle && <span className={cn('min-w-0 truncate', review && 'text-primary')} title={subtitle}>· {subtitle}</span>}
              </p>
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

function detailsCell(column: Column, song: MediaSong, tags: Map<string, SongTag>, source: string, showFilePath: boolean) {
  const origins = Object.values(song.metadata?.origins ?? {})
  switch (column) {
    case 'location': {
      const summary = trackCollection(song, source) || '来源未提供'
      return <div title={song.relativePath || summary}>
        <div className="truncate">{summary}</div>
        {showFilePath && song.relativePath && <small className="sv-track-path">{song.relativePath}</small>}
      </div>
    }
    case 'path': return <div title={song.relativePath || undefined}>
      <span className="truncate">{source || '来源未提供'}</span>
      {song.relativePath && <small className="sv-track-path">{song.relativePath}</small>}
    </div>
    case 'album': {
      const reference = referenceDuration(song)
      return <>{confirmedAlbum(song) || '专辑未补充'}
        {confirmedDate(song) && <small className="block">{confirmedDate(song)}</small>}
        {reference && <small className="block">参考时长 {reference}</small>}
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
        {showFilePath && song.relativePath && <small className="sv-track-path" title={song.relativePath}>{song.relativePath}</small>}
      </>
    }
    case 'status': return <><SongStatus song={song} /><small className="block">{song.metadata?.stale ? '需重新检查文件' : origins.some(origin => origin.kind === 'FILE') ? '有信息来自文件' : origins.some(origin => origin.kind === 'SHARED') ? '含共享曲库信息' : song.metadata?.fields.length ? `已确认 ${song.metadata.fields.length} 项信息` : '歌曲信息还未确认'}</small></>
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

export function SongTable({ items, tags, sources, selection, actions, loading, visible, compact, offset, pathSearch }: DisplayProps & {
  sources: Record<string, string>; visible: Column[]; compact: boolean; offset: number; pathSearch: boolean
}) {
  const pathInSummary = pathSearch && visible.includes('location') && !visible.includes('path') && !visible.includes('file')
  const pathInFileDetails = visible.includes('file') && !visible.includes('path')
  const needsPathColumn = pathSearch && !pathInSummary && !pathInFileDetails
  const chosen = columns.filter(column => visible.includes(column.id) || (column.id === 'path' && needsPathColumn))
  const minWidth = trackNumberWidth + minimumIdentityWidth + specsWidth + timeWidth + chosen.reduce((width, column) => width + column.width, 0)
  const showMobileCollection = visible.includes('location') && !pathInSummary
  const sourceName = (song: MediaSong) => sources[song.sourceId ?? ''] || song.sourceName
  const tableColumns: WorkbenchColumn<MediaSong>[] = [
    {
      key: 'number', title: selection ? <span className="sr-only">选择</span> : <span title="曲目序号">#</span>,
      width: trackNumberWidth, fixed: 'left', align: 'center', className: 'sv-track-cell--lead',
      render: (_, song, index) => {
        const title = trackTitle(song)
        return selection ? <label className="sv-track-select">
          <input type="checkbox" className="size-4 accent-primary" aria-label={`选择 ${title}`} checked={selection.has(song.id)}
            onChange={event => actions.select(song.id, event.target.checked)} />
        </label> : <button type="button" className="sv-track-number" aria-label={`播放 ${title}`} title="播放" disabled={loading}
          onClick={event => actions.play(song, event.currentTarget)}>
          <span aria-hidden="true">{String(offset + index + 1).padStart(2, '0')}</span>
          <Play className="size-3.5 fill-current" aria-hidden="true" />
        </button>
      },
    },
    {
      key: 'song', title: '歌曲 / 歌手', fixed: 'left', className: 'sv-track-cell--identity',
      render: (_, song) => {
        const title = trackTitle(song)
        const artists = songArtists(song).join('、') || '歌手待补充'
        return <TrackIdentity title={title} artists={artists} version={specialVersion(song)}
          collection={showMobileCollection ? trackCollection(song, sourceName(song)) : undefined}
          onOpen={button => actions.detail(song, button)}
          artwork={<button type="button" className="sv-track-cover-button" aria-label={`通过封面播放 ${title}`} title="播放"
            disabled={loading} tabIndex={selection ? 0 : -1} onClick={event => actions.play(song, event.currentTarget)}>
            <SongCover songId={song.id} title={title} artist={artists} metadata={song.metadata ?? null} className="sv-track-artwork" />
            <span className="sv-track-cover-play"><Play className="size-3.5 fill-current" aria-hidden="true" /></span>
          </button>}
          exception={needsReview(song) && <Link className="sv-track-alert" to={actions.review(song)}
            aria-label={`${title} 的歌曲信息待核对`} title={reviewLabel(song)}>待核对</Link>} />
      },
    },
    ...chosen.map(({ id, name, width }) => ({
      key: id, title: name, width, className: id === 'location' && !pathInSummary ? 'sv-table-desktop-cell' : 'sv-track-cell--extra',
      render: (_: unknown, song: MediaSong) => <div className="sv-track-column">
        <MobileCellLabel>{name}</MobileCellLabel>{detailsCell(id, song, tags, sourceName(song), id === 'location' ? pathInSummary : pathInFileDetails)}
      </div>,
    })),
    { key: 'specs', title: '音视频信息', width: specsWidth, className: 'sv-table-desktop-cell',
      render: (_, song) => {
        const specs = toPlayerSong(song).specs
        return specs && <span className="sv-track-spec" title={specs}>{specs}</span>
      } },
    { key: 'duration', title: <span className="sv-track-time-heading">时长</span>, width: timeWidth, fixed: 'right', align: 'right', className: 'sv-track-cell--tail',
      render: (_, song) => {
        const duration = trackDuration(song)
        const specs = toPlayerSong(song).specs
        return <div className="sv-track-tail">
          <div className="sv-track-timing">
            <span className="sv-track-time" title={duration?.label} aria-label={duration ? undefined : '时长未知'}>{duration?.value ?? '—'}</span>
            {specs && <span className="sv-track-mobile-spec" title={specs}>{specs}</span>}
          </div>
          <SongEdit song={song} href={actions.review(song)} showLabel className="sv-track-reveal sv-track-edit" />
        </div>
      } },
  ]

  return <WorkbenchTable label="歌曲文件列表" scrollLabel="歌曲文件表" minWidth={minWidth} stacked compact={compact} aria-busy={loading}
    className="sv-track-table sv-song-table" columns={tableColumns} dataSource={items} rowKey="id" tableLayout="fixed"
    rowClassName={song => selection?.has(song.id) ? 'sv-row-selected' : ''} />
}
