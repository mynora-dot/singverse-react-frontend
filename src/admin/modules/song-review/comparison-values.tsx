import { ChevronDown, Image, Images } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { providerIcons } from '../music-platforms/icons'
import { CoverComparisonPreview, CoverImage, CoverPreview, type CoverReviewPreview, type ExpandedCover } from './cover-picker'
import type { ImageSize } from './cover-quality'
import { lyricPreview, lyricsLabel, lyricText } from './lyrics'
import type { CoverSelection, LyricsState } from './single-types'
import { providerNames, type FormalLyrics } from './types'

export function ReviewValuePair({ current, draft, changed, wideDraft }: {
  current: ReactNode
  draft: ReactNode
  changed: boolean
  wideDraft?: boolean
}) {
  return <>
    <div className="sv-review-card-current min-w-0 wrap-anywhere" role="group" aria-label="当前值">{current}</div>
    <span className="sv-review-change-arrow text-center" aria-hidden="true">{changed ? '→' : ''}</span>
    <div className={cn('sv-review-card-draft min-w-0 wrap-anywhere', wideDraft && 'sv-review-card-draft-wide')} role="group" aria-label="草稿值">{draft}</div>
  </>
}

function CoverValue({ cover, size, label, caption, enlarged, previewId, onSize, onPreview }: {
  cover: CoverSelection | null
  size?: ImageSize
  label: string
  caption: string
  enlarged: boolean
  previewId: string
  onSize: (url: string, size: ImageSize) => void
  onPreview: (cover: ExpandedCover) => void
}) {
  return <div className="sv-review-cover-value grid min-w-0 items-center gap-2">
    <CoverImage src={cover?.url} label={label} empty="暂无封面" retryable className="size-14 rounded-lg"
      onSize={image => { if (cover) onSize(cover.url, image) }}
      preview={{ id: previewId, expanded: enlarged, onOpen: onPreview }} />
    <div className="sv-review-cover-caption grid min-w-0 gap-0.5 text-xs leading-4 text-muted-foreground">
      <span>{caption}</span>
      <span className="font-medium text-foreground tabular-nums">{size ? `${size.width} × ${size.height}` : '—'}</span>
    </div>
  </div>
}

export function CoverPickerButton({ id, open, disabled, onToggle }: {
  id: string
  open: boolean
  disabled: boolean
  onToggle: () => void
}) {
  return <Button id={id + '-cover-toggle'} type="button" size="sm" variant="outline" className="sv-review-cover-picker-button h-8 gap-1 px-2.5 text-xs"
    disabled={disabled} aria-expanded={open} aria-controls={open ? id + '-cover-picker' : undefined} onClick={onToggle}>
    <Image className="size-3.5" aria-hidden="true" />{open ? '收起封面选择' : '更换封面'}
  </Button>
}

export function CoverComparison({ id, current, draft, currentSize, draftSize, upgrade, changed, pickerOpen, preview, busy,
  onSize, onTogglePicker, onPreview, onClosePreview }: {
  id: string
  current: CoverSelection | null
  draft: CoverSelection | null
  currentSize?: ImageSize
  draftSize?: ImageSize
  upgrade: boolean
  changed: boolean
  pickerOpen: boolean
  preview: CoverReviewPreview | null
  busy: boolean
  onSize: (url: string, size: ImageSize) => void
  onTogglePicker: () => void
  onPreview: (cover: CoverReviewPreview) => void
  onClosePreview: () => void
}) {
  const previewId = id + '-cover-preview'
  const single = preview && 'src' in preview ? preview : null
  const comparing = !!preview && 'mode' in preview
  const canCompare = current && draft && current.url !== draft.url
  const origin = draft && draft.kind !== 'current' ? draft.provider ? providerNames[draft.provider] : draft.label : null
  return <>
    <ReviewValuePair changed={changed}
      current={<CoverValue cover={current} size={currentSize} label="当前有效封面" caption="原图"
        enlarged={single?.label === '当前有效封面'} previewId={previewId} onSize={onSize} onPreview={onPreview} />}
      draft={<CoverValue cover={draft} size={draftSize} label="草稿封面" caption={upgrade || draft?.quality === 'HIGH' ? '高清图' : '草稿'}
        enlarged={single?.label === '草稿封面'} previewId={previewId} onSize={onSize} onPreview={onPreview} />} />
    <div className="sv-review-card-aside grid min-w-0 gap-1.5">
      {origin && <span className="sv-review-cover-origin inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium">
        {draft?.provider && <img src={providerIcons[draft.provider]} width={12} height={12} alt="" />}{origin}
      </span>}
      <div className="sv-review-cover-actions flex min-w-0 flex-wrap gap-1.5">
        <CoverPickerButton id={id} open={pickerOpen} disabled={busy} onToggle={onTogglePicker} />
        {canCompare && <Button type="button" size="sm" variant="ghost" className="h-8 gap-1 px-2.5 text-xs"
          aria-expanded={comparing} aria-controls={comparing ? previewId : undefined}
          onClick={event => comparing ? onClosePreview() : onPreview({ mode: 'compare', opener: event.currentTarget })}>
          <Images className="size-3.5" aria-hidden="true" />对比大图
        </Button>}
      </div>
    </div>
  </>
}

export function CoverDetails({ id, current, draft, preview, picker, onClose }: {
  id: string
  current: CoverSelection | null
  draft: CoverSelection | null
  preview: CoverReviewPreview | null
  picker: ReactNode
  onClose: () => void
}) {
  const previewId = id + '-cover-preview'
  return <div className="grid min-w-0 gap-2">
    {preview && ('src' in preview
      ? <CoverPreview key={preview.label + preview.src} id={previewId} expanded={preview} onClose={onClose} />
      : current && draft && <CoverComparisonPreview id={previewId} current={current} draft={draft} onClose={onClose} />)}
    {picker}
  </div>
}

type LyricsSide = 'current' | 'draft'

function lyricsFormat(lyrics: FormalLyrics | null) {
  if (!lyrics) return '—'
  return lyrics.timing === 'lrc' || lyrics.timing === 'milliseconds' ? 'LRC 滚动歌词' : lyricsLabel(lyrics)
}

export function LyricsComparison({ id, candidateId, current, draft, status, error, changed, busy, onRetry }: {
  id: string
  candidateId?: string
  current: FormalLyrics | null
  draft: FormalLyrics | null
  status: LyricsState
  error: string
  changed: boolean
  busy: boolean
  onRetry: () => void
}) {
  const [visible, setVisible] = useState<LyricsSide[]>([])
  useEffect(() => { setVisible([]) }, [candidateId])
  const side = draft ? 'draft' : 'current'
  const excerpt = lyricText(draft ?? current).split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 2)
  const previews = [
    { side: 'current' as const, label: '当前入库歌词', lyrics: current },
    { side: 'draft' as const, label: '候选歌词', lyrics: draft },
  ].filter(item => item.lyrics && visible.includes(item.side))

  function toggle(side: LyricsSide) {
    setVisible(open => open.includes(side) ? open.filter(item => item !== side) : [...open, side])
  }

  return <>
    <ReviewValuePair changed={changed} current={<div className="flex flex-wrap items-center gap-x-1.5">
      <span className="text-muted-foreground">{lyricsFormat(current)}</span>
      {current && draft && <Button type="button" size="icon" variant="ghost" className="size-7 text-muted-foreground"
        aria-label={`${visible.includes('current') ? '收起' : '展开'}当前歌词预览`} aria-expanded={visible.includes('current')}
        aria-controls={visible.includes('current') ? id + '-current' : undefined} onClick={() => toggle('current')}>
        <ChevronDown className={cn('size-3.5', visible.includes('current') && 'rotate-180')} aria-hidden="true" />
      </Button>}
    </div>} draft={lyricsFormat(draft)} />
    <div className="sv-review-lyrics-quote sv-review-card-detail grid min-w-0 gap-1.5 text-xs text-muted-foreground">
      {!!excerpt.length && <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl bg-muted/45 px-3 py-2">
        <div className="sv-review-lyrics-excerpt grid min-w-0 flex-1 gap-0.5 leading-4">
          {excerpt.map((line, index) => <p key={index} className="truncate">{line}</p>)}
        </div>
        <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 gap-1 px-2 text-xs text-foreground"
          aria-expanded={visible.includes(side)} aria-controls={visible.includes(side) ? id + '-' + side : undefined} onClick={() => toggle(side)}>
          {visible.includes(side) ? '收起预览' : '完整预览'}<ChevronDown className={cn('size-3.5 transition-transform', visible.includes(side) && 'rotate-180')} aria-hidden="true" />
        </Button>
      </div>}
      {status === 'LOADING' && <div className="sv-skeleton sv-skeleton-line h-3 w-36" role="status" aria-label="正在读取候选歌词" />}
      {status === 'ERROR' && <div className="grid justify-items-start gap-1 text-destructive">
        <span>{error}</span><Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs" disabled={busy} onClick={onRetry}>重试歌词</Button>
      </div>}
      {status === 'MISSING' && <p>候选没有歌词</p>}
      {status === 'UNSUPPORTED' && <p>平台暂不支持此候选的歌词</p>}
    </div>
    {!!previews.length && <div className={cn('sv-review-card-detail grid min-w-0 gap-2', previews.length > 1 && 'sm:grid-cols-2')}>
      {previews.map(({ side, label, lyrics }) => lyrics && <div key={side} id={id + '-' + side} className="min-w-0">
        <p className="mb-1 text-xs font-semibold">{label}</p>
        <pre className="max-h-40 min-w-0 overflow-auto overscroll-contain rounded-md border border-border bg-card p-2 text-xs whitespace-pre-wrap wrap-anywhere"
          role="region" aria-label={label} tabIndex={0}>{lyricPreview(lyrics)}</pre>
      </div>)}
    </div>}
  </>
}
