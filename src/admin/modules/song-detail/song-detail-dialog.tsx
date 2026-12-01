import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { AlertCircle, ArrowRight, Calendar, ChevronDown, Disc3, FileAudio, Film, Globe, HardDrive, Headphones, LockKeyhole, Pencil, Play, Plus, RotateCw, ZoomIn, ZoomOut } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { SelectionIndicator } from '@/components/ui/selection-indicator'
import { SongCover } from '@/components/song-cover'
import { mediaVerification } from '../background-tasks/share-imports'
import { rolesSummary, type RolesSummary } from '../audio-processing/presentation'
import { dimensionNames, type Dimension } from '../classification/types'
import { songArtists, songLanguageNames, songTitle, songVersionNames, type MediaSong, type SongTag } from '../../songs-api'
import { needsReview, reviewLabel } from '../../song-display'
import { detailsApi, embeddedState, readLyrics, type EmbeddedDetail, type Lyrics } from './api'
import { SongLyrics } from './song-lyrics'
import '../../song-library.css'
import './song-detail.css'

const FormalVersions = lazy(async () => ({ default: (await import('../formal-library')).FormalSongsView }))
const SongReviewDialog = lazy(async () => ({ default: (await import('../song-review')).SongReviewDialog }))
const panels = [
  { id: 'overview', label: '概览' },
  { id: 'versions', label: '版本与文件' },
  { id: 'review', label: '匹配资料' },
  { id: 'audio', label: '原唱与伴奏' },
] as const
type Panel = (typeof panels)[number]['id']


function durationLabel(seconds: number) {
  return (Number.isFinite(seconds) && seconds > 0) ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : ''
}

function sizeLabel(bytes?: number | null) {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '大小未提供'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

function timeLabel(value?: string | null) {
  if (!value) return '未提供'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short', hour12: false })
}

export function SongDetailDialog({ song, tags, opener, initialTab, onClose, onPlay, onClassify, onApplied }: {
  song: MediaSong; tags: SongTag[]; opener?: HTMLElement; initialTab?: string; onClose: () => void
  onPlay: () => void; onClassify: () => void; onApplied: (song: MediaSong) => void
}) {
  const [tab, setTab] = useState<Panel>(panels.find(panel => panel.id === initialTab)?.id ?? 'overview')
  const [artworkOpen, setArtworkOpen] = useState(false)
  const artworkTrigger = useRef<HTMLButtonElement>(null)
  const reviewLeave = useRef<(() => Promise<boolean>) | null>(null)
  const region = useId()
  const [embeddedRead, setEmbeddedRead] = useState<{ detail?: EmbeddedDetail; readFailed?: boolean; error?: string }>({})
  const [lyricsRecord, setLyrics] = useState<{ song: MediaSong; value: { lyrics?: Lyrics | null; warning?: boolean } }>()
  const [audio, setAudio] = useState<RolesSummary>()
  const [extracting, setExtracting] = useState(false)
  const [embeddedCoverFailed, setEmbeddedCoverFailed] = useState(false)
  const [confirmDeep, setConfirmDeep] = useState(false)
  const embeddedRequest = useRef<AbortController>(null)
  const extraction = useRef<AbortController>(null)
  const deepReadButton = useRef<HTMLButtonElement>(null)
  const dismissed = useRef(false)
  const title = songTitle(song)
  const metadata = song.metadata
  const current = metadata && !metadata.stale ? metadata : undefined
  const confirmedCover = !!current?.fields?.includes('cover')
  const embedded = embeddedRead.detail
  const currentEmbedded = embeddedRead.readFailed ? undefined : embedded
  const embeddedArtwork = !confirmedCover && currentEmbedded?.result?.cover ? detailsApi.embeddedCover(song.id) : ''
  const album = current?.fields?.includes('album') ? current.track.album : undefined
  const releaseDate = current?.fields?.includes('releaseDate') ? current.track.releaseDate : undefined
  const duration = durationLabel(metadata?.media?.durationMs ? metadata.media.durationMs / 1000 : Number(currentEmbedded?.result?.technical?.duration))
  const reference = current?.fields?.includes('durationMs') ? durationLabel((current.track.durationMs ?? 0) / 1000) : ''
  const format = (song.result.extension || song.relativePath.split('.').pop() || '未知格式').toUpperCase()
  const variant = metadata?.variant
  const lyrics = lyricsRecord?.song === song ? lyricsRecord.value : undefined
  const actualLyrics = variant && Object.hasOwn(variant, 'lyrics') ? variant.lyrics
    : variant && Object.hasOwn(variant, 'lyricsAsset') ? lyrics?.lyrics
      : lyrics?.lyrics ?? currentEmbedded?.result?.lyrics
  const qualifier = song.result.parseStatus === 'SKIPPED' ? '已跳过文件名识别' : song.result.needsReview ? '文件名待复核' : '文件名完整'
  const stateLabels: Record<string, string> = { FILE: '文件内嵌标签', SHARED: '共享曲库', PLATFORM: '平台信息', MANUAL: '人工整理', UPLOAD: '上传图片' }
  const origin = metadata?.stale ? '已有信息待重新核对' : [...new Set(Object.values(current?.origins ?? {}).map(value => stateLabels[value.kind ?? ''] ?? '已保存信息'))].join('、') || (song.result.parseStatus === 'SKIPPED' ? '文件内嵌标签' : '文件名解析')
  const classifications = Object.entries(song.classification?.dimensions ?? {}).flatMap(([dimension, detail]) =>
    (detail?.tagIds ?? []).map(id => ({ id, dimension, locked: detail?.locked, tag: tags.find(item => item.id === id) })))
  const technical = embedded?.result?.technical

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void readLyrics(song, signal).then(value => { if (!signal.aborted) setLyrics({ song, value }) }, () => {
      if (!signal.aborted) setLyrics({ song, value: { warning: true } })
    })
    void detailsApi.audio(song.id, signal).then(result => { if (!signal.aborted) setAudio(rolesSummary(result)) }, () => {
      if (!signal.aborted) setAudio({ tag: '', title: '暂时无法读取音轨信息', hint: '', tone: 'warning' })
    })
    return () => controller.abort()
  }, [song])

  const readEmbedded = useCallback(async () => {
    embeddedRequest.current?.abort()
    const controller = new AbortController()
    embeddedRequest.current = controller
    const { signal } = controller
    try {
      const result = await detailsApi.embedded(song.id, signal)
      if (!signal.aborted) setEmbeddedRead({ detail: result })
    } catch (reason) {
      if (!signal.aborted) {
        const error = reason instanceof Error ? reason.message : '读取文件内歌曲信息失败'
        setEmbeddedRead(previous => ({ ...previous, readFailed: true, error }))
      }
    } finally {
      if (embeddedRequest.current === controller) embeddedRequest.current = null
    }
  }, [song.id])

  useEffect(() => {
    void readEmbedded()
    return () => {
      embeddedRequest.current?.abort()
      extraction.current?.abort()
    }
  }, [readEmbedded])

  useEffect(() => { setEmbeddedCoverFailed(false) }, [embeddedArtwork])

  async function extract(deep: boolean) {
    if (extraction.current) return
    const controller = new AbortController()
    extraction.current = controller
    setExtracting(true)
    try {
      await detailsApi.refreshEmbedded([song.id], deep, controller.signal)
      if (!controller.signal.aborted) await readEmbedded()
    } catch (reason) {
      if (!controller.signal.aborted) {
        const error = reason instanceof Error ? reason.message : '刷新失败'
        setEmbeddedRead(previous => ({ ...previous, error }))
      }
    } finally {
      if (extraction.current === controller) extraction.current = null
      if (!controller.signal.aborted) setExtracting(false)
    }
  }

  const facts = [
    ['文件大小', sizeLabel(song.fileSize)], ['信息来源', origin],
    ['修改时间', timeLabel(song.modifiedAt)], ['扫描时间', timeLabel(song.scannedAt)],
    ['整理状态', reviewLabel(song)], ['原始解析', qualifier],
  ]
  const identityFacts: [string, string | null | undefined][] = [
    ['发行日期', releaseDate], ['语种', song.result.language === 'UNKNOWN' ? undefined : songLanguageNames[song.result.language ?? '']],
    ['版本', song.result.versionType === 'UNKNOWN' ? undefined : songVersionNames[song.result.versionType ?? '']],
  ]
  const displayedIdentityFacts = identityFacts.filter(([, value]) => !!value)

  async function changeTab(next: Panel) {
    if (tab === next || reviewLeave.current && !await reviewLeave.current()) return
    setTab(next)
  }

  async function closeDetail() {
    if (reviewLeave.current && !await reviewLeave.current()) return
    dismissed.current = true
    onClose()
  }

  function tabKeys(event: KeyboardEvent<HTMLDivElement>) {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
    if (!keys.includes(event.key)) return
    event.preventDefault()
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }

  const videoStream = technical?.streams?.find(stream => stream.codec_type === 'video')
  const audioStreams = technical?.streams?.filter(stream => stream.codec_type === 'audio') ?? []
  const videoTitle = videoStream
    ? [videoStream.codec_name?.toUpperCase(), videoStream.height ? `${videoStream.height}p` : null].filter(Boolean).join(' · ')
    : format
  const videoSub = videoStream?.width && videoStream.height ? `${videoStream.width} × ${videoStream.height}` : (duration || '纯音频')
  const audioTitle = audioStreams.length > 0 ? `${audioStreams.length} 条音轨` : (audio?.tag || '音轨待读')
  const audioSub = audioStreams[0]
    ? [audioStreams[0].codec_name?.toUpperCase(), audioStreams[0].channels ? `${audioStreams[0].channels}ch` : null, audioStreams[0].sample_rate ? `${Math.round(Number(audioStreams[0].sample_rate) / 1000)}kHz` : null].filter(Boolean).join(' · ')
    : (song.sourceName || '媒体流')

  return (
    <Sheet open onOpenChange={open => { if (!open) void closeDetail() }}>
      <SheetContent className="sv-song-workbench max-w-[880px]" scrollBody={{ className: tab === 'review' ? 'px-4 py-2 sm:px-5 flex flex-col' : 'px-4 py-4 sm:px-6' }}
        header={<>
          <SheetHeader className="pr-8">
            <SheetDescription className="sr-only">单曲工作台</SheetDescription>
            <section aria-label="歌曲概览" className="sv-detail-hero">
              <button ref={artworkTrigger} type="button" className="sv-detail-hero-cover cursor-zoom-in" aria-label="放大歌曲封面" onClick={() => setArtworkOpen(true)}>
                {embeddedArtwork && !embeddedCoverFailed ? <img src={embeddedArtwork} alt="" className="size-full object-cover" onError={() => setEmbeddedCoverFailed(true)} /> :
                  <SongCover songId={song.id} title={title} artist={songArtists(song).join(' / ')} metadata={song.metadata} ambient className="size-full rounded-none ring-0" />}
                <ZoomIn className="pointer-events-none absolute right-1.5 bottom-1.5 size-4 rounded-full bg-black/55 p-0.5 text-white backdrop-blur-sm" aria-hidden="true" />
              </button>
              <div className="grid min-w-0 gap-1">
                <SheetTitle className="truncate text-lg font-semibold tracking-tight sm:text-xl">{title}</SheetTitle>
                <p className="truncate text-sm text-muted-foreground">{songArtists(song).join('、') || '未知歌手'}{album && !['未知专辑', 'Unknown Album'].includes(album) ? ` · ${album}` : ''}</p>
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <Badge variant="secondary">{format}</Badge>
                  {duration && <Badge variant="secondary" title="媒体实际时长">{duration}</Badge>}
                  {song.sourceName && <Badge variant="secondary" title={`媒体库：${song.sourceName}`}>{song.sourceName}</Badge>}
                  {needsReview(song) && <Badge variant="warning">待核对</Badge>}
                </div>
              </div>
              <div className="sv-detail-hero-actions">
                {tab !== 'review' && (
                  <Button type="button" size="sm" variant="outline" onClick={() => void changeTab('review')}>
                    <Pencil className="size-3.5" aria-hidden="true" />{needsReview(song) ? '核对' : '编辑'}
                  </Button>
                )}
                <Button type="button" size="sm" onClick={onPlay}><Play className="size-3.5" aria-hidden="true" />播放</Button>
              </div>
            </section>
          </SheetHeader>
          <div role="tablist" aria-label="单曲工作台" className="sv-song-workbench-tabs" onKeyDown={tabKeys}>
            {panels.map(panel => <button key={panel.id} type="button" id={region + '-tab-' + panel.id} role="tab"
              tabIndex={panel.id === tab ? 0 : -1} aria-selected={panel.id === tab} aria-controls={region + '-panel-' + panel.id}
              onClick={() => void changeTab(panel.id)}>
              {panel.id === tab && <SelectionIndicator id={region + '-tabs'} underline />}{panel.label}
            </button>)}
          </div>
        </>}
        onCloseAutoFocus={event => {
          if (!dismissed.current || !opener?.isConnected) return
          event.preventDefault()
          requestAnimationFrame(() => opener.focus({ preventScroll: true }))
        }}
        onEscapeKeyDown={event => {
          if (!confirmDeep) return
          event.preventDefault()
          setConfirmDeep(false)
        }}>
        <div role="tabpanel" id={region + '-panel-' + tab} aria-labelledby={region + '-tab-' + tab}
          className={tab === 'review' ? 'flex min-h-0 flex-1 flex-col' : 'grid min-w-0 gap-4'}>
          {tab === 'overview' && <>
            {song.mediaVerification && <p role="status" className="text-xs text-muted-foreground">{mediaVerification(song.mediaVerification)}</p>}
            {metadata?.stale && <Alert><AlertCircle aria-hidden="true" /><AlertDescription>媒体属性需重新核验</AlertDescription></Alert>}

            <div className="sv-detail-spec-grid" aria-label="媒体规格">
              <div className="sv-detail-spec-tile">
                <span className="sv-detail-spec-icon">{videoStream ? <Film aria-hidden="true" /> : <Disc3 aria-hidden="true" />}</span>
                <div className="min-w-0">
                  <strong className="block truncate text-sm font-semibold tabular-nums">{videoTitle}</strong>
                  <small className="block truncate text-xs text-muted-foreground tabular-nums">{videoSub}</small>
                </div>
              </div>
              <button type="button" className="sv-detail-spec-tile cursor-pointer text-left transition-colors hover:bg-card" onClick={() => void changeTab('audio')}>
                <span className="sv-detail-spec-icon"><Headphones aria-hidden="true" /></span>
                <div className="min-w-0">
                  <strong className="block truncate text-sm font-semibold tabular-nums">{audioTitle}</strong>
                  <small className="block truncate text-xs text-muted-foreground tabular-nums">{audioSub}</small>
                </div>
              </button>
              <div className="sv-detail-spec-tile">
                <span className="sv-detail-spec-icon"><HardDrive aria-hidden="true" /></span>
                <div className="min-w-0">
                  <strong className="block truncate text-sm font-semibold tabular-nums">{sizeLabel(song.fileSize)}</strong>
                  <small className="block truncate text-xs text-muted-foreground">{format}{reference ? ` · 参考 ${reference}` : ''}</small>
                </div>
              </div>
            </div>

            <section aria-label="歌曲标签与档案" className="flex min-w-0 flex-wrap items-center gap-2 rounded-2xl border border-(--border-subtle) bg-card/80 px-4 py-3 shadow-(--shadow-xs)">
              {releaseDate && <span className="inline-flex items-center gap-1.5 rounded-full bg-muted/60 px-2.5 py-1 text-xs font-medium tabular-nums text-foreground">
                <Calendar className="size-3 text-muted-foreground" aria-hidden="true" />{releaseDate}
              </span>}
              {song.result.language && song.result.language !== 'UNKNOWN' && songLanguageNames[song.result.language] && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-muted/60 px-2.5 py-1 text-xs font-medium text-foreground">
                  <Globe className="size-3 text-muted-foreground" aria-hidden="true" />{songLanguageNames[song.result.language]}
                </span>
              )}
              {displayedIdentityFacts.filter(([label]) => label === '版本').map(([, value]) => (
                <Badge key="version" variant="secondary">{value}</Badge>
              ))}
              {classifications.map(({ id, dimension, locked, tag }) => (
                <Badge key={`${dimension}:${id}`} variant="secondary" data-dimension={tag?.active ? dimension : undefined} className="sv-song-tag"
                  title={`${dimensionNames[dimension as Dimension] ?? dimension}${locked ? ' · 已锁定' : ''}`}>
                  {locked && <LockKeyhole className="size-3" aria-label="已锁定" />}{tag?.name ?? '标签'}
                </Badge>
              ))}
              <Button type="button" variant="ghost" size="sm" className="ml-auto h-7 rounded-full px-2.5 text-xs text-primary" onClick={onClassify}>
                <Plus className="size-3.5" aria-hidden="true" />{classifications.length ? '编辑标签' : '添加标签'}
              </Button>
            </section>

            <SongLyrics songId={song.id} lyrics={actualLyrics} warning={lyrics?.warning} onMatch={() => void changeTab('review')} />

            <details className="sv-detail-tech-disclosure">
              <summary>
                <span className="flex min-w-0 items-center gap-2">
                  <FileAudio className="size-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">技术详情与文件探测</span>
                </span>
                <ChevronDown className="size-4 shrink-0 transition-transform" aria-hidden="true" />
              </summary>
              <div className="grid gap-3 border-t border-(--border-subtle) px-4 py-3.5 text-xs">
                <p className="font-mono text-muted-foreground wrap-anywhere">{song.relativePath}</p>
                <dl className="grid gap-2 sm:grid-cols-2">{facts.map(([label, value]) => <div key={label} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-1"><dt className="text-muted-foreground">{label}</dt><dd className="wrap-anywhere">{value}</dd></div>)}</dl>
                {embeddedRead.error && <div role="alert" className="flex items-center gap-2 text-destructive">{embeddedRead.error}<Button type="button" variant="ghost" size="sm" disabled={extracting} onClick={() => void readEmbedded()}>重试</Button></div>}
                {embedded && embedded.state !== 'NOT_WEBDAV' && (
                  <div className="grid gap-2.5 border-t border-(--border-subtle) pt-3">
                    <p className="text-muted-foreground">{embeddedState(embedded.state)}{embedded.bytes_read !== undefined ? ` · 已读 ${(embedded.bytes_read / 1048576).toFixed(1)} MiB (${embedded.request_count ?? 0} 次)` : ''}</p>
                    {technical?.streams?.length ? (
                      <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-1.5">
                        {technical.streams.map((stream, index) => <div className="contents" key={index}>
                          <dt className="text-muted-foreground">{stream.codec_type === 'audio' ? '音轨' : stream.codec_type === 'video' ? '画面' : '流'} {index + 1}</dt>
                          <dd className="tabular-nums">{[stream.codec_name ?? '未知', stream.width && `${stream.width}×${stream.height}`, stream.channels && `${stream.channels}ch`, stream.sample_rate && `${stream.sample_rate}Hz`].filter(Boolean).join(' · ')}</dd>
                        </div>)}
                      </dl>
                    ) : null}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button type="button" size="sm" variant="outline" disabled={extracting} onClick={() => void extract(false)}>重新读取</Button>
                      <Button ref={deepReadButton} type="button" size="sm" variant="outline" disabled={extracting || embedded.state === 'RUNNING'} onClick={() => setConfirmDeep(true)}>深入读取 128 MiB</Button>
                      <Button type="button" size="sm" variant="ghost" disabled={extracting} onClick={() => void readEmbedded()}>刷新状态</Button>
                    </div>
                  </div>
                )}
              </div>
            </details>
          </>}
          {tab === 'versions' && <Suspense fallback={<div role="status" aria-label="正在加载版本工作台" className="grid gap-3 py-2">{Array.from({ length: 3 }, (_, i) => <div key={i} className="sv-skeleton h-16 rounded-2xl" />)}</div>}><FormalVersions mediaId={song.id} /></Suspense>}
          {tab === 'review' && <Suspense fallback={<div role="status" aria-label="正在加载资料对比" className="grid flex-1 grid-cols-1 gap-4 py-2 md:grid-cols-[280px_minmax(0,1fr)]"><div className="grid content-start gap-2">{Array.from({ length: 5 }, (_, i) => <div key={i} className="sv-skeleton h-12 rounded-xl" />)}</div><div className="grid content-start gap-3">{Array.from({ length: 4 }, (_, i) => <div key={i} className="sv-skeleton h-14 rounded-xl" />)}</div></div>}>
            <SongReviewDialog songId={song.id} presentation="inline" leaveRef={reviewLeave} onClose={() => setTab('overview')} onApplied={onApplied} />
          </Suspense>}
          {tab === 'audio' && (
            <section className="grid min-w-0 gap-3 rounded-2xl border border-(--border-subtle) bg-card/86 p-4 shadow-(--shadow-sm)" aria-label="原唱与伴奏">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="sv-detail-spec-icon"><Headphones aria-hidden="true" /></span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold">{audio?.title ?? '音轨状态'}</h3>
                      {audio?.tag && <Badge variant={audio.tone === 'warning' ? 'warning' : 'secondary'}>{audio.tag}</Badge>}
                    </div>
                  </div>
                </div>
                <Button asChild size="sm">
                  <Link to={'/library/audio-processing?' + new URLSearchParams({ song: song.id })}>
                    {audio?.tone === 'warning' && audio.tag ? '标记原伴奏' : '管理音轨'}<ArrowRight className="size-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
              {audioStreams.length > 0 && (
                <div className="grid gap-2 border-t border-(--border-subtle) pt-3">
                  {audioStreams.map((stream, index) => (
                    <div key={index} className="flex items-center justify-between gap-3 rounded-xl bg-muted/45 px-3.5 py-2.5 text-sm">
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-7 place-items-center rounded-lg bg-card text-xs font-semibold tabular-nums text-primary shadow-(--shadow-xs)">{index + 1}</span>
                        <span className="font-medium">音轨 {index + 1}</span>
                      </div>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {[stream.codec_name?.toUpperCase(), stream.channels ? `${stream.channels} 声道` : null, stream.sample_rate ? `${Math.round(Number(stream.sample_rate) / 1000)} kHz` : null].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
        {artworkOpen && <ArtworkPreview title={title} opener={artworkTrigger.current} onClose={() => setArtworkOpen(false)}>
          {embeddedArtwork && !embeddedCoverFailed ? <img className="max-h-[62dvh] max-w-full object-contain" src={embeddedArtwork} alt={title + '的封面'} /> :
            <SongCover songId={song.id} title={title} metadata={song.metadata} variant="original" className="h-auto w-[min(62dvh,100%)] rounded-none [&_img]:aspect-square [&_img]:object-contain" />}
        </ArtworkPreview>}
        <Dialog open={confirmDeep} onOpenChange={setConfirmDeep}>
          <DialogContent onCloseAutoFocus={event => {
            const trigger = deepReadButton.current
            if (trigger && !trigger.disabled) {
              event.preventDefault()
              trigger.focus({ preventScroll: true })
            }
          }}
            header={<DialogHeader>
              <DialogTitle>深入读取文件信息</DialogTitle>
              <DialogDescription>将为这首歌扩大读取范围，最多读取 128 MiB，以查找普通读取未取得的歌名、歌手、封面等信息。提取结果会更新曲库资料。</DialogDescription>
            </DialogHeader>}
            footer={<>
              <Button type="button" variant="outline" onClick={() => setConfirmDeep(false)}>取消</Button>
              <Button type="button" onClick={() => { setConfirmDeep(false); void extract(true) }}>加入提取队列</Button>
            </>}>
          </DialogContent>
        </Dialog>
      </SheetContent>
    </Sheet>
  )
}

function ArtworkPreview({ title, opener, children, onClose }: { title: string; opener: HTMLButtonElement | null; children: ReactNode; onClose: () => void }) {
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="max-w-[720px]" scrollBody={{ className: 'p-2 sm:p-3' }}
      onCloseAutoFocus={event => { if (opener?.isConnected) { event.preventDefault(); opener.focus({ preventScroll: true }) } }}
      header={<DialogHeader><DialogTitle>{title} · 封面</DialogTitle><DialogDescription className="sr-only">封面原图预览</DialogDescription></DialogHeader>}
      footer={<>
        <Button type="button" variant="outline" size="icon" aria-label="缩小" disabled={zoom <= 1} onClick={() => setZoom(value => value - .25)}><ZoomOut aria-hidden="true" /></Button>
        <Button type="button" variant="outline" size="icon" aria-label="放大" disabled={zoom >= 3} onClick={() => setZoom(value => value + .25)}><ZoomIn aria-hidden="true" /></Button>
        <Button type="button" variant="outline" size="icon" aria-label="旋转 90 度" onClick={() => setRotation(value => value + 90)}><RotateCw aria-hidden="true" /></Button>
      </>}>
      <div className="max-h-[66dvh] overflow-auto rounded-lg bg-muted" tabIndex={0} aria-label="封面预览">
        <div className="grid min-h-36 place-items-center p-4">
          <div className="grid w-full place-items-center" style={{ transform: 'scale(' + zoom + ') rotate(' + rotation + 'deg)' }}>{children}</div>
        </div>
      </div>
    </DialogContent>
  </Dialog>
}
