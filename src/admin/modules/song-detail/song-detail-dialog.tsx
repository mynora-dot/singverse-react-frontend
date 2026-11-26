import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { AlertCircle, FileAudio, Play } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SongCover } from '@/components/song-cover'
import { mediaVerification } from '../background-tasks/share-imports'
import { rolesSummary, type RolesSummary } from '../audio-processing/presentation'
import { dimensionNames, type Dimension } from '../classification/types'
import { songArtists, songLanguageNames, songTitle, songVersionNames, type MediaSong, type SongTag } from '../../songs-api'
import { needsReview, reviewLabel } from '../../song-display'
import { lyricText } from '../song-review/lyrics'
import { detailsApi, embeddedState, readLyrics, type EmbeddedDetail, type Lyrics } from './api'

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

export function SongDetailDialog({ song, tags, reviewHref, opener, onClose, onPlay, onClassify }: {
  song: MediaSong; tags: SongTag[]; reviewHref: string; opener?: HTMLButtonElement; onClose: () => void; onPlay: (button: HTMLButtonElement) => void; onClassify: () => void
}) {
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
  const text = actualLyrics ? lyricText({ ...actualLyrics, timing: actualLyrics.timing ?? 'none' }) : ''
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

  return (
    <Dialog open onOpenChange={open => {
      if (!open) {
        dismissed.current = true
        onClose()
      }
    }}>
      <DialogContent className="left-auto right-0 top-0 h-dvh max-h-dvh w-[min(680px,100vw)] max-w-none translate-none grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-none border-0 border-l border-border p-0 sm:p-0"
        onCloseAutoFocus={event => {
          if (!dismissed.current || !opener?.isConnected) return
          event.preventDefault()
          opener.focus({ preventScroll: true })
        }}
        onEscapeKeyDown={event => {
          if (!confirmDeep) return
          event.preventDefault()
          setConfirmDeep(false)
        }}>
        <DialogHeader className="border-b border-border py-4 pr-12 pl-5 sm:pl-6">
          <DialogTitle>歌曲详情</DialogTitle>
          <DialogDescription className="sr-only">查看歌曲身份、音轨、歌词、分类及文件信息。</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 min-w-0 content-start gap-4 overflow-y-auto overscroll-contain p-5 sm:p-6">
          {song.mediaVerification && <p role="status" className="text-sm text-muted-foreground">{mediaVerification(song.mediaVerification)}</p>}
          <section aria-label="歌曲概览" className="grid min-w-0 grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
            {embeddedArtwork && !embeddedCoverFailed ? <img src={embeddedArtwork} alt={`${title}的封面`} className="aspect-square w-full rounded-lg object-cover" onError={() => setEmbeddedCoverFailed(true)} /> :
              <SongCover songId={song.id} title={title} variant="original" metadata={song.metadata ?? null} className="aspect-square size-auto w-full rounded-lg" />}
            <div className="grid min-w-0 gap-2">
              <h2 className="text-xl font-semibold wrap-anywhere">{title}</h2>
              <p className="text-sm text-muted-foreground wrap-anywhere">{songArtists(song).join('、') || '未知歌手'}</p>
              {album && !['未知专辑', 'Unknown Album'].includes(album) && <p className="text-sm wrap-anywhere">{album}</p>}
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="outline">{format}</Badge>
                {duration && <Badge variant="outline" title="媒体实际时长"><span className="sr-only">媒体实际时长 </span>{duration}</Badge>}
                {reference && <Badge variant="outline" title="曲目参考时长，不作为播放时间轴">
                  <span>曲目参考 {reference}</span><span className="sr-only">，不作为播放时间轴</span>
                </Badge>}
                {song.sourceName && <Badge variant="outline" title={`媒体库：${song.sourceName}`}>{song.sourceName}</Badge>}
                {needsReview(song) && <Badge variant="outline">待核对</Badge>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={event => onPlay(event.currentTarget)}><Play aria-hidden="true" />播放</Button>
                <Button asChild variant="outline"><Link to={reviewHref}>{needsReview(song) ? '核对信息' : '编辑信息'}</Link></Button>
              </div>
            </div>
          </section>
          {metadata?.stale && <Alert><AlertCircle aria-hidden="true" /><AlertDescription>媒体属性需要重新核验，已保存的歌曲资料会保留。</AlertDescription></Alert>}
          {!!displayedIdentityFacts.length && <dl className="flex flex-wrap gap-x-5 gap-y-2 text-sm">{displayedIdentityFacts.map(([label, value]) =>
            <div className="flex gap-2" key={label}><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>)}</dl>}
          <section className="grid gap-2 rounded-lg border border-border p-3" aria-label="原唱与伴奏">
            <div className="flex flex-wrap items-center justify-between"><h3 className="font-semibold">原唱与伴奏</h3><Button asChild variant="ghost" size="sm"><Link to={'/library/audio-processing?' + new URLSearchParams({ song: song.id })}>{audio?.tone === 'warning' && audio.tag ? '去处理' : '管理音轨'}</Link></Button></div>
            <div className="flex flex-wrap items-center gap-2 text-sm">{audio?.tag && <Badge variant="secondary">{audio.tag}</Badge>}<span>{audio?.title ?? '正在读取音轨信息'}</span></div>
            {audio?.hint && <p className="text-sm text-muted-foreground">{audio.hint}</p>}
          </section>
          <section className="grid gap-2 rounded-lg border border-border p-3" aria-label="歌曲歌词">
            <div className="flex items-baseline gap-2"><h3 className="font-semibold">歌词</h3>{text && ['milliseconds', 'lrc', 'mpeg-frames'].includes(actualLyrics?.timing ?? '') && <span className="text-xs text-muted-foreground">同步歌词</span>}</div>
            {text ? <p className="max-h-48 overflow-auto rounded-md bg-muted p-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere" tabIndex={0} aria-label="歌词内容">{text}</p> :
              <p className="text-sm text-muted-foreground">{lyrics?.warning ? '本机歌词资源暂时无法读取' : '暂无可显示的歌词'}</p>}
          </section>
          <section className="grid gap-2 rounded-lg border border-border p-3" aria-label="歌曲分类">
            <div className="flex items-center justify-between"><h3 className="font-semibold">分类标签</h3><Button type="button" variant="ghost" size="sm" onClick={onClassify}>编辑标签</Button></div>
            {classifications.length ? <div className="flex flex-wrap gap-2">{classifications.map(({ id, dimension, locked, tag }) => <Badge key={`${dimension}:${id}`} variant={tag?.active ? 'secondary' : 'outline'}
              title={`${dimensionNames[dimension as Dimension] ?? dimension}${locked ? ' · 已锁定' : ''}`}>{tag?.name ?? '标签信息未加载'}</Badge>)}</div> : <p className="text-sm text-muted-foreground">还没有分类标签</p>}
          </section>
          <details className="rounded-lg border border-border px-3">
            <summary className="py-3 font-semibold">文件与技术信息</summary>
            <div className="grid gap-3 pb-3 text-sm">
              <p className="flex items-start gap-2 text-muted-foreground wrap-anywhere"><FileAudio className="size-4 shrink-0" aria-hidden="true" /><span>{song.relativePath}</span></p>
              <dl className="grid gap-2 sm:grid-cols-2">{facts.map(([label, value]) => <div key={label} className="grid grid-cols-[5rem_minmax(0,1fr)] gap-1"><dt className="text-muted-foreground">{label}</dt><dd className="wrap-anywhere">{value}</dd></div>)}</dl>
              {embeddedRead.error && <div role="alert" className="flex items-center gap-2 text-destructive">{embeddedRead.error}<Button type="button" variant="ghost" size="sm" disabled={extracting} onClick={() => void readEmbedded()}>重试</Button></div>}
              {embedded && embedded.state !== 'NOT_WEBDAV' && (
                <section aria-label="文件内歌曲信息" className="grid gap-2 border-t border-border pt-3">
                  {embedded.result?.evidence === 'FILENAME' && <p>信息来自分享者的文件名解析，尚未读取媒体内嵌标签。</p>}
                  <p>{embeddedState(embedded.state)}{embedded.changed ? ' · 文件可能已变化，仍使用已提取缓存' : ''}{embedded.missing_scans ? ' · 文件待确认删除' : ''}</p>
                  {embedded.bytes_read !== undefined && <p>累计读取 {(embedded.bytes_read / 1048576).toFixed(1)} MiB · {embedded.request_count ?? 0} 次请求</p>}
                  {technical && <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-2">
                    <dt>文件格式</dt><dd>{technical.container || '未取得'}</dd>
                    <dt>时长</dt><dd>{durationLabel(Number(technical.duration)) || '未取得'}</dd>
                    {technical.streams?.map((stream, index) => <div className="contents" key={index}>
                      <dt>{stream.codec_type === 'audio' ? '音轨' : stream.codec_type === 'video' ? '画面' : '媒体流'} {index + 1}</dt>
                      <dd>{[stream.codec_name ?? '未知编码', stream.width && `${stream.width} × ${stream.height}`, stream.channels && `${stream.channels} 声道`, stream.sample_rate && `${stream.sample_rate} Hz`].filter(Boolean).join(' · ')}</dd>
                    </div>)}
                  </dl>}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" disabled={extracting} onClick={() => void extract(false)}>重新读取文件信息</Button>
                    <Button ref={deepReadButton} type="button" variant="outline" disabled={extracting || embedded.state === 'RUNNING'} onClick={() => setConfirmDeep(true)}>深入读取文件信息</Button>
                    <Button type="button" variant="outline" disabled={extracting} onClick={() => void readEmbedded()}>刷新状态</Button>
                  </div>
                </section>
              )}
            </div>
          </details>
        </div>
        <Dialog open={confirmDeep} onOpenChange={setConfirmDeep}>
          <DialogContent onCloseAutoFocus={event => {
            const trigger = deepReadButton.current
            if (trigger && !trigger.disabled) {
              event.preventDefault()
              trigger.focus({ preventScroll: true })
            }
          }}>
            <DialogHeader>
              <DialogTitle>深入读取文件信息</DialogTitle>
              <DialogDescription>将为这首歌扩大读取范围，最多读取 128 MiB，以查找普通读取未取得的歌名、歌手、封面等信息。提取结果会更新曲库资料。</DialogDescription>
            </DialogHeader>
            <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setConfirmDeep(false)}>取消</Button>
              <Button type="button" onClick={() => { setConfirmDeep(false); void extract(true) }}>加入提取队列</Button></div>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  )
}
