import { Image, Maximize, Minimize, RotateCcw, RotateCw, Upload, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'
import { reviewPlatforms, singleReview } from './api'
import { coverValue, type ImageSize } from './cover-quality'
import { candidateCover } from './review-values'
import type { CoverQuality, CoverSelection } from './single-types'
import { providerNames, type MetadataCandidate, type MusicProvider } from './types'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'

function retrySource(url: string, retry: string) {
  return `${url}${url.includes('?') ? '&' : '?'}retry=${retry}`
}

export type ExpandedCover = { src: string; label: string; opener: HTMLButtonElement }
export type CoverReviewPreview = ExpandedCover | { mode: 'compare'; opener: HTMLButtonElement }

export function CoverImage({ src, label, onFailure, onSize, preview, retry = 0, retryable = false, empty = '平台未提供封面', className = 'size-12 rounded-md' }: {
  src?: string | null; label: string; onFailure?: () => void; retry?: number; retryable?: boolean; empty?: string; className?: string
  onSize?: (size: ImageSize) => void
  preview?: { id: string; expanded: boolean; onOpen: (cover: ExpandedCover) => void }
}) {
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState<{ url: string; failed: boolean }>()
  const url = src && (retry || attempt ? retrySource(src, `${retry}-${attempt}`) : src)
  const failed = status?.url === url && status?.failed
  const loading = !!url && status?.url !== url
  const description = !url ? empty : failed ? '封面加载失败' : '加载封面…'
  return <span className={className + ' relative grid shrink-0 place-items-center overflow-hidden bg-muted text-muted-foreground ring-1 ring-inset ring-border'} aria-busy={loading || undefined}>
    {url && !failed && <img key={url} src={url} className={'absolute inset-0 size-full object-cover' + (loading ? ' opacity-0' : '')} alt={label} loading="lazy"
      onLoad={event => {
        setStatus({ url, failed: false })
        onSize?.({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
      }} onError={() => { setStatus({ url, failed: true }); onFailure?.() }} />}
    {(!url || failed || loading) && <span role={failed ? 'status' : 'img'} aria-label={description} className="grid justify-items-center gap-0.5 p-0.5 text-center">
      <Image className="size-4" aria-hidden="true" /><small className="text-[10px] leading-tight" aria-hidden="true">{description}</small>
    </span>}
    {failed && retryable && <Button type="button" size="sm" variant="outline" className="absolute inset-0 h-full px-0 text-xs" onClick={() => setAttempt(value => value + 1)}>重试封面</Button>}
    {url && !loading && !failed && preview && <button type="button" aria-label={`放大${label}`} aria-expanded={preview.expanded}
      aria-controls={preview.expanded ? preview.id : undefined}
      className="sv-review-cover-trigger absolute inset-0 cursor-zoom-in rounded-[inherit] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      onClick={event => preview.onOpen({ src: url, label, opener: event.currentTarget })}>
      <span className="sv-review-cover-magnifier pointer-events-none absolute end-1 bottom-1 grid size-6 place-items-center rounded-full bg-card/90 text-foreground opacity-0 shadow-sm motion-safe:transition-opacity" aria-hidden="true">
        <ZoomIn className="size-3.5" />
      </span>
    </button>}
  </span>
}

export function CoverPreview({ id, expanded, onClose }: { id: string; expanded: ExpandedCover; onClose: () => void }) {
  const viewport = useRef<HTMLDivElement>(null)
  const pan = useRef<{ pointer: number; x: number; y: number; left: number; top: number }>(null)
  const [bounds, setBounds] = useState<ImageSize>({ width: 0, height: 0 })
  const [image, setImage] = useState<ImageSize>()
  const [zoom, setZoom] = useState(0)
  const [rotation, setRotation] = useState(0)
  const [actualSize, setActualSize] = useState(false)
  const [panning, setPanning] = useState(false)
  const zoomBy = useCallback((direction: number) => setZoom(value => Math.max(-9, Math.min(11, value + direction))), [])
  const sideways = rotation % 180 !== 0
  const original = image ?? { width: 240, height: 240 }
  const fit = Math.min(1, (bounds.width || 240) / (sideways ? original.height : original.width),
    (bounds.height || 240) / (sideways ? original.width : original.height))
  const scale = (actualSize ? 1 : fit) * Math.min(7, Math.max(0.2, 1.2 ** zoom))
  const width = original.width * scale, height = original.height * scale
  const canvasWidth = Math.max(bounds.width, sideways ? height : width)
  const canvasHeight = Math.max(bounds.height, sideways ? width : height)
  const canPan = Boolean(image && (canvasWidth > bounds.width || canvasHeight > bounds.height))

  useEffect(() => { viewport.current?.focus() }, [expanded])

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const measure = () => {
      const { width, height } = element.getBoundingClientRect()
      setBounds(current => current.width === width && current.height === height ? current : { width, height })
    }
    measure()
    if (!window.ResizeObserver) {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const element = viewport.current
    if (!element || !image) return
    function wheel(event: WheelEvent) {
      const delta = event.deltaY || event.deltaX
      if (!delta || event.ctrlKey) return
      event.preventDefault()
      zoomBy(delta < 0 ? 1 : -1)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [image, zoomBy])

  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2
    element.scrollTop = (element.scrollHeight - element.clientHeight) / 2
  }, [canvasHeight, canvasWidth, rotation])

  function toggleSize() {
    setActualSize(value => !value)
    setZoom(0)
    setRotation(0)
  }

  function startPan(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || event.button !== 0 || !canPan || !(event.target instanceof HTMLImageElement)) return
    const element = event.currentTarget
    event.preventDefault()
    pan.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop }
    element.setPointerCapture(event.pointerId)
    setPanning(true)
  }

  function movePan(event: ReactPointerEvent<HTMLDivElement>) {
    const start = pan.current
    if (start?.pointer !== event.pointerId) return
    event.currentTarget.scrollLeft = start.left + start.x - event.clientX
    event.currentTarget.scrollTop = start.top + start.y - event.clientY
  }

  function endPan(event: ReactPointerEvent<HTMLDivElement>) {
    if (pan.current?.pointer !== event.pointerId) return
    pan.current = null
    setPanning(false)
  }

  return <section id={id} className="grid min-w-0 gap-2 rounded-md border border-border bg-card p-2"
    role="region" aria-label={expanded.label} onKeyDown={event => {
      if (!image) return
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        zoomBy(event.key === 'ArrowUp' ? 1 : -1)
      } else if (event.key === ' ' && event.target === viewport.current) {
        event.preventDefault()
        toggleSize()
      }
    }}>
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">{expanded.label}</h4>
        <Button type="button" size="icon" variant="ghost" aria-label="关闭大图" onClick={onClose}><X aria-hidden="true" /></Button>
      </div>
      <div className="flex flex-wrap justify-center gap-2" role="group" aria-label="封面预览控制">
        <Button type="button" size="icon" variant="outline" aria-label="缩小封面" title="缩小封面" disabled={!image || zoom <= -9} onClick={() => zoomBy(-1)}><ZoomOut aria-hidden="true" /></Button>
        <Button type="button" size="icon" variant="outline" aria-label="放大封面" title="放大封面" disabled={!image || zoom >= 11} onClick={() => zoomBy(1)}><ZoomIn aria-hidden="true" /></Button>
        <Button type="button" variant="outline" disabled={!image} onClick={toggleSize}>{actualSize ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}{actualSize ? '适应窗口' : '显示原尺寸'}</Button>
        <Button type="button" size="icon" variant="outline" aria-label="向左旋转封面" title="向左旋转封面" disabled={!image} onClick={() => setRotation(value => (value - 90) % 360)}><RotateCcw aria-hidden="true" /></Button>
        <Button type="button" size="icon" variant="outline" aria-label="向右旋转封面" title="向右旋转封面" disabled={!image} onClick={() => setRotation(value => (value + 90) % 360)}><RotateCw aria-hidden="true" /></Button>
      </div>
      <div ref={viewport} tabIndex={0} role="region" aria-label="封面预览区域" onPointerDown={startPan} onPointerMove={movePan} onPointerUp={endPan}
        onPointerCancel={endPan} onLostPointerCapture={endPan} onDragStart={event => event.preventDefault()}
        className={cn('h-[min(35dvh,24rem)] min-h-32 min-w-0 w-full overflow-auto rounded-md bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring', panning && 'cursor-grabbing')}>
        <div className="relative overflow-hidden" style={{ width: canvasWidth, height: canvasHeight }}>
          <div className="absolute left-1/2 top-1/2" style={{ width, height, transform: `translate(-50%, -50%) rotate(${rotation}deg)` }}>
            <CoverImage src={expanded.src} label={expanded.label} className={cn('size-full rounded-md [&>img]:object-contain', canPan && !panning && '[&>img]:cursor-grab')}
              retryable onSize={setImage} onFailure={() => setImage(undefined)} />
          </div>
        </div>
      </div>
  </section>
}

export function CoverComparisonPreview({ id, current, draft, onClose }: {
  id: string
  current: CoverSelection
  draft: CoverSelection
  onClose: () => void
}) {
  const panel = useRef<HTMLElement>(null)
  useEffect(() => { panel.current?.focus() }, [])

  return <section ref={panel} id={id} aria-labelledby={id + '-title'} tabIndex={-1}
    className="grid min-w-0 gap-2.5 rounded-lg border border-border bg-card p-3">
    <div className="flex items-center justify-between gap-2">
      <h4 id={id + '-title'} className="text-sm font-semibold">封面对比</h4>
      <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="关闭大图" onClick={onClose}><X aria-hidden="true" /></Button>
    </div>
    <div className="grid min-w-0 grid-cols-2 gap-2.5">
      {[{ label: '当前封面', cover: current }, { label: '草稿封面', cover: draft }].map(({ label, cover }) => <figure key={label} className="grid min-w-0 gap-1.5">
        <CoverImage src={cover.url} label={label} retryable className="h-[min(34dvh,19rem)] min-h-24 w-full rounded-md [&>img]:object-contain" />
        <figcaption className="text-center text-xs text-muted-foreground">{label}</figcaption>
      </figure>)}
    </div>
  </section>
}

function withQuality(selection: CoverSelection, quality: CoverQuality): CoverSelection {
  if (selection.kind !== 'candidate' || !selection.provider) return selection
  const original = selection.originalValue ?? selection.value
  return {
    ...selection, value: coverValue(selection.provider, original, quality), originalValue: original, quality,
    url: reviewPlatforms.candidateCover(selection.id, quality),
    ...(selection.quality !== quality ? { width: null, height: null } : {}),
  }
}

export function InlineCoverPicker({ id, songId, fingerprint, keyword, candidates, providers, current, selection, disabled, onUploadBusy, onSelect }: {
  id: string
  songId: string
  fingerprint: string
  keyword: string
  candidates: MetadataCandidate[]
  providers: MusicProvider[]
  current: CoverSelection | null
  selection: CoverSelection | null
  disabled: boolean
  onUploadBusy: (busy: boolean) => void
  onSelect: (selection: CoverSelection) => void
}) {
  const [query, setQuery] = useState<string>()
  const [moreChoices, setMoreChoices] = useState<CoverSelection[]>([])
  const [quality, setQuality] = useState<CoverQuality>(selection?.quality ?? 'ORIGINAL')
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')
  const [busy, setBusy] = useState<'search' | 'upload' | null>(null)
  const [progress, setProgress] = useState(0)
  const [completed, setCompleted] = useState(0)
  const [retry, setRetry] = useState(0)
  const [failedChoices, setFailedChoices] = useState(false)
  const operation = useRef<AbortController>(null)
  const imageFile = useRef<HTMLInputElement>(null)
  const searchTerm = query ?? keyword
  const initialChoices = candidates.map(candidateCover).filter((cover): cover is CoverSelection => !!cover)
  const choices = [...new Map([...initialChoices, ...moreChoices.filter(cover => cover.provider && providers.includes(cover.provider))]
    .map(cover => [cover.id, cover])).values()]
  const choosing = !disabled && busy !== 'upload'

  useEffect(() => () => { operation.current?.abort(); onUploadBusy(false) }, [onUploadBusy])

  function pickQuality(next: CoverQuality) {
    if (next === quality) return
    setQuality(next)
    setFailedChoices(false)
    if (selection?.kind === 'candidate') onSelect(withQuality(selection, next))
  }

  async function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled || operation.current || !searchTerm.trim() || !providers.length) return
    const picked = [...new Set(providers)]
    const controller = new AbortController()
    operation.current = controller
    const { signal } = controller
    setError('')
    setWarning('')
    setMoreChoices([])
    setBusy('search')
    setCompleted(0)
    const results = new Map<MusicProvider, Awaited<ReturnType<typeof singleReview.covers>>>()
    await Promise.all(picked.map(async platform => {
      try {
        const result = await singleReview.covers(songId, searchTerm.trim(), [platform], signal)
        if (!signal.aborted) results.set(platform, result)
      } catch (reason) {
        if (!signal.aborted) results.set(platform, { items: [], errors: [
          { provider: platform, message: reason instanceof Error ? reason.message : '封面搜索失败' },
        ] })
      }
      if (signal.aborted) return
      const known = picked.flatMap(item => results.has(item) ? [results.get(item)!] : [])
      setMoreChoices(known.flatMap(result => result.items.map(item => ({
        kind: 'candidate', id: item.candidateId, value: item.coverUrl, originalValue: item.coverUrl, provider: item.provider,
        url: reviewPlatforms.candidateCover(item.candidateId, 'ORIGINAL'), width: item.width, height: item.height,
        label: `${providerNames[item.provider]} · ${item.album || item.title}`,
      }))))
      setWarning(known.flatMap(result => result.errors).map(item => `${providerNames[item.provider]}：${item.message}`).join('；'))
      setCompleted(results.size)
    }))
    if (operation.current === controller) operation.current = null
    if (!signal.aborted) setBusy(null)
  }

  async function upload(file: File) {
    if (disabled || operation.current) return
    setError('')
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 32 * 1024 * 1024) {
      setError('请选择 32 MiB 以内的 JPEG 或 PNG')
      return
    }
    const controller = new AbortController()
    operation.current = controller
    const { signal } = controller
    setBusy('upload')
    onUploadBusy(true)
    setProgress(0)
    try {
      const asset = await singleReview.upload(songId, fingerprint, file, value => { if (!signal.aborted) setProgress(value) }, signal)
      if (!signal.aborted) {
        onSelect({ kind: 'asset', id: asset.id, value: `asset:${asset.id}`, url: singleReview.assetUrl(asset.id),
          label: '本地上传', width: asset.width, height: asset.height })
      }
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : '上传失败')
    } finally {
      if (operation.current === controller) operation.current = null
      if (!signal.aborted) {
        setBusy(null)
        onUploadBusy(false)
      }
    }
  }

  return <section id={id} aria-label="候选封面" className="grid min-w-0 gap-2 rounded-md border border-border bg-card p-2.5 sm:p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-1" role="group" aria-label="平台封面画质">
        {(['ORIGINAL', 'HIGH'] as const).map(option => <Button key={option} type="button" size="sm"
          variant={quality === option ? 'secondary' : 'ghost'} aria-pressed={quality === option} disabled={!choosing} onClick={() => pickQuality(option)}>
          {option === 'ORIGINAL' ? '原图' : '高清'}
        </Button>)}
      </div>
      {current && selection?.value !== current.value && <Button type="button" size="sm" variant="ghost"
        disabled={!choosing} onClick={() => onSelect(current)}>保留当前封面</Button>}
    </div>
    {!!providers.length && <WorkbenchForm className="flex min-w-0 flex-wrap items-center gap-2" onSubmit={event => void find(event)}>
      <TextInput type="search" className="min-h-9 min-w-0 flex-1 text-base sm:text-sm"
        aria-label="封面搜索关键词" value={searchTerm} maxLength={200} disabled={!choosing} onChange={event => setQuery(event.target.value)} />
      <Button type="submit" variant="outline" size="sm" disabled={disabled || !!busy || !searchTerm.trim()}>搜索更多封面</Button>
    </WorkbenchForm>}
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    {warning && <p className="text-xs text-muted-foreground wrap-anywhere" role="status">{warning}</p>}
    {busy === 'search' && <p role="status" className="text-xs text-muted-foreground">已查询 {completed} 个平台</p>}
    {!busy && !choices.length && <p className="text-sm text-muted-foreground">暂无封面候选</p>}
    {!!choices.length && <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,6rem),1fr))] gap-2">
      {choices.map(choice => {
        const image = withQuality(choice, quality)
        return <button key={choice.id} type="button" disabled={!choosing}
          aria-pressed={selection?.kind === 'candidate' && selection.id === choice.id && selection.quality === quality}
          className="grid min-w-0 content-start gap-1 rounded-md border border-border p-1.5 text-start text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-secondary"
          onClick={() => onSelect(image)}>
          <CoverImage retry={retry} src={image.url} label="" className="aspect-square w-full rounded-sm" onFailure={() => setFailedChoices(true)} />
          <span className="wrap-anywhere">{choice.label}</span>
        </button>
      })}
    </div>}
    {failedChoices && <Button type="button" size="sm" variant="ghost" className="justify-self-start"
      onClick={() => { setFailedChoices(false); setRetry(value => value + 1) }}>重试加载候选封面</Button>}
    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
      <input ref={imageFile} type="file" accept="image/jpeg,image/png" aria-label="上传本地封面文件" className="sr-only" tabIndex={-1}
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void upload(file) }} />
      <Button type="button" variant="outline" size="sm" disabled={disabled || !!busy} onClick={() => imageFile.current?.click()}>
        <Upload aria-hidden="true" />上传本地图片
      </Button>
      <span className="text-xs text-muted-foreground">JPEG / PNG，32 MiB 以内</span>
      {busy === 'upload' && <div className="grid w-full gap-1" role="status">
        <Progress className="w-full" max={100} value={progress} aria-label="上传封面进度" />
        <span className="text-xs">{progress === 100 ? '正在校验图片…' : '正在上传…'}</span>
      </div>}
    </div>
  </section>
}
