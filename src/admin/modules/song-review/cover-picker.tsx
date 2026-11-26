import { Image, Maximize, Minimize, RotateCcw, RotateCw, Upload, ZoomIn, ZoomOut } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { fieldClass } from '../../password-recovery'
import { reviewPlatforms, singleReview } from './api'
import { coverValue } from './cover-quality'
import { candidateCover } from './review-values'
import type { CoverQuality, CoverSelection } from './single-types'
import { providerNames, type MetadataCandidate, type MusicProvider } from './types'

function retrySource(url: string, retry: string) {
  return `${url}${url.includes('?') ? '&' : '?'}retry=${retry}`
}

type ImageSize = { width: number; height: number }

export function CoverImage({ src, label, onFailure, onSize, retry = 0, retryable = false, empty = '平台未提供封面', className = 'size-12 rounded-md' }: {
  src?: string | null; label: string; onFailure?: () => void; retry?: number; retryable?: boolean; empty?: string; className?: string
  onSize?: (size: ImageSize) => void
}) {
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState<{ url: string; failed: boolean }>()
  const url = src && (retry || attempt ? retrySource(src, `${retry}-${attempt}`) : src)
  const failed = status?.url === url && status?.failed
  const loading = !!url && status?.url !== url
  const description = !url ? empty : failed ? '封面加载失败' : '加载封面…'
  return <span className={className + ' relative grid shrink-0 place-items-center overflow-hidden bg-muted text-muted-foreground'} aria-busy={loading || undefined}>
    {url && !failed && <img key={url} src={url} className={'absolute inset-0 size-full object-cover' + (loading ? ' opacity-0' : '')} alt={label} loading="lazy"
      onLoad={event => {
        setStatus({ url, failed: false })
        onSize?.({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
      }} onError={() => { setStatus({ url, failed: true }); onFailure?.() }} />}
    {(!url || failed || loading) && <span role={failed ? 'status' : 'img'} aria-label={description} className="grid justify-items-center gap-0.5 p-0.5 text-center">
      <Image className="size-4" aria-hidden="true" /><small className="text-[10px] leading-tight" aria-hidden="true">{description}</small>
    </span>}
    {failed && retryable && <Button type="button" size="sm" variant="outline" className="absolute inset-0 h-full px-0 text-xs" onClick={() => setAttempt(value => value + 1)}>重试封面</Button>}
  </span>
}

type ExpandedCover = { src: string; label: string; opener: HTMLButtonElement }

function CoverPreview({ expanded, onClose }: { expanded: ExpandedCover; onClose: () => void }) {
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

  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="max-w-4xl" onEscapeKeyDown={event => {
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }} onCloseAutoFocus={event => {
      if (!expanded.opener.isConnected) return
      event.preventDefault()
      expanded.opener.focus({ preventScroll: true })
    }} onKeyDown={event => {
      if (!image) return
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        zoomBy(event.key === 'ArrowUp' ? 1 : -1)
      } else if (event.key === ' ' && event.target === viewport.current) {
        event.preventDefault()
        toggleSize()
      }
    }}>
      <DialogHeader><DialogTitle>{expanded.label}</DialogTitle><DialogDescription className="sr-only">查看放大的歌曲封面</DialogDescription></DialogHeader>
      <div className="flex flex-wrap justify-center gap-2" role="group" aria-label="封面预览控制">
        <Button type="button" size="icon" variant="outline" aria-label="缩小封面" title="缩小封面" disabled={!image || zoom <= -9} onClick={() => zoomBy(-1)}><ZoomOut aria-hidden="true" /></Button>
        <Button type="button" size="icon" variant="outline" aria-label="放大封面" title="放大封面" disabled={!image || zoom >= 11} onClick={() => zoomBy(1)}><ZoomIn aria-hidden="true" /></Button>
        <Button type="button" variant="outline" disabled={!image} onClick={toggleSize}>{actualSize ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}{actualSize ? '适应窗口' : '显示原尺寸'}</Button>
        <Button type="button" size="icon" variant="outline" aria-label="向左旋转封面" title="向左旋转封面" disabled={!image} onClick={() => setRotation(value => (value - 90) % 360)}><RotateCcw aria-hidden="true" /></Button>
        <Button type="button" size="icon" variant="outline" aria-label="向右旋转封面" title="向右旋转封面" disabled={!image} onClick={() => setRotation(value => (value + 90) % 360)}><RotateCw aria-hidden="true" /></Button>
      </div>
      <div ref={viewport} tabIndex={0} role="region" aria-label="封面预览区域" onPointerDown={startPan} onPointerMove={movePan} onPointerUp={endPan}
        onPointerCancel={endPan} onLostPointerCapture={endPan} onDragStart={event => event.preventDefault()}
        className={cn('h-[min(50dvh,32rem)] min-h-32 min-w-0 w-full overflow-auto rounded-md bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring', panning && 'cursor-grabbing')}>
        <div className="relative overflow-hidden" style={{ width: canvasWidth, height: canvasHeight }}>
          <div className="absolute left-1/2 top-1/2" style={{ width, height, transform: `translate(-50%, -50%) rotate(${rotation}deg)` }}>
            <CoverImage src={expanded.src} label={expanded.label} className={cn('size-full rounded-md [&>img]:object-contain', canPan && !panning && '[&>img]:cursor-grab')}
              retryable onSize={setImage} onFailure={() => setImage(undefined)} />
          </div>
        </div>
      </div>
    </DialogContent>
  </Dialog>
}

const platforms = Object.keys(providerNames) as MusicProvider[]

function withQuality(selection: CoverSelection, quality: CoverQuality): CoverSelection {
  if (selection.kind !== 'candidate' || !selection.provider) return selection
  const original = selection.originalValue ?? selection.value
  return {
    ...selection, value: coverValue(selection.provider, original, quality), originalValue: original, quality,
    url: reviewPlatforms.candidateCover(selection.id, quality),
  }
}

export function CoverPicker({ songId, fingerprint, keyword, candidates, available, preferred, current, selection, onClose, onSelect }: {
  songId: string; fingerprint: string; keyword: string; candidates: MetadataCandidate[]; available: MusicProvider[];
  preferred: MusicProvider[]; current: CoverSelection | null; selection: CoverSelection | null
  onClose: () => void; onSelect: (selection: CoverSelection) => void
}) {
  const [query, setQuery] = useState(keyword)
  const [providers, setProviders] = useState(preferred)
  const [choices, setChoices] = useState(() => candidates.flatMap(item => {
    const cover = candidateCover(item)
    return cover ? [cover] : []
  }))
  const [selected, setSelected] = useState(selection)
  const [quality, setQuality] = useState<CoverQuality>(selection?.quality ?? 'ORIGINAL')
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')
  const [busy, setBusy] = useState<'search' | 'upload' | null>(null)
  const [progress, setProgress] = useState(0)
  const [uploaded, setUploaded] = useState(selection?.kind === 'asset' ? selection : null)
  const [completed, setCompleted] = useState(0)
  const [retry, setRetry] = useState(0)
  const [preview, setPreview] = useState<{ url: string; failed: boolean; size?: { width: number; height: number } }>()
  const [failedChoices, setFailedChoices] = useState(false)
  const [expanded, setExpanded] = useState<ExpandedCover | null>(null)
  const operation = useRef<AbortController>(null)
  const imageFile = useRef<HTMLInputElement>(null)
  const selectedImage = selected ? withQuality(selected, quality) : null
  const previewUrl = selectedImage ? retrySource(selectedImage.url, String(retry)) : ''
  const settledPreview = preview?.url === previewUrl ? preview : undefined
  const failed = settledPreview?.failed
  const size = settledPreview?.size
  const providerCount = providers.filter(provider => available.includes(provider)).length

  useEffect(() => () => operation.current?.abort(), [])

  function applyQuality(value: CoverQuality) {
    if (value === quality) return
    setQuality(value)
    setFailedChoices(false)
  }

  async function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (operation.current || !query.trim() || !providerCount) return
    setError('')
    setWarning('')
    setChoices([])
    setFailedChoices(false)
    setBusy('search')
    setCompleted(0)
    const controller = new AbortController()
    operation.current = controller
    const { signal } = controller
    const picked = [...new Set(providers.filter(provider => available.includes(provider)))]
    const results = new Map<MusicProvider, Awaited<ReturnType<typeof singleReview.covers>>>()
    await Promise.all(picked.map(async platform => {
      try {
        const result = await singleReview.covers(songId, query.trim(), [platform], signal)
        if (!signal.aborted) results.set(platform, result)
      } catch (reason) {
        if (!signal.aborted) results.set(platform, { items: [], errors: [{ provider: platform, message: reason instanceof Error ? reason.message : '封面搜索失败' }] })
      }
      if (signal.aborted) return
      const known = picked.flatMap(item => results.has(item) ? [results.get(item)!] : [])
      const unique = new Map(known.flatMap(result => result.items).map(item => [item.candidateId, item]))
      setChoices([...unique.values()].map(item => ({
        kind: 'candidate', id: item.candidateId, value: item.coverUrl, originalValue: item.coverUrl, provider: item.provider,
        url: reviewPlatforms.candidateCover(item.candidateId, quality), width: item.width, height: item.height,
        label: `${providerNames[item.provider]} · ${item.album || item.title}`,
      })))
      setWarning(known.flatMap(result => result.errors).map(item => `${providerNames[item.provider]}：${item.message}`).join('；'))
      setCompleted(results.size)
    }))
    if (operation.current === controller) operation.current = null
    if (!signal.aborted) setBusy(null)
  }

  async function upload(file: File) {
    if (operation.current) return
    setError('')
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 32 * 1024 * 1024) {
      setError('请选择 32 MiB 以内的 JPEG 或 PNG')
      return
    }
    const controller = new AbortController()
    operation.current = controller
    const { signal } = controller
    setBusy('upload')
    setProgress(0)
    try {
      const asset = await singleReview.upload(songId, fingerprint, file, value => { if (!signal.aborted) setProgress(value) }, signal)
      if (!signal.aborted) {
        const uploaded: CoverSelection = { kind: 'asset', id: asset.id, value: `asset:${asset.id}`, url: singleReview.assetUrl(asset.id), label: '本地上传 · 尚未应用', width: asset.width, height: asset.height }
        setUploaded(uploaded)
        setSelected(uploaded)
      }
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : '上传失败')
    } finally {
      if (operation.current === controller) operation.current = null
      if (!signal.aborted) setBusy(null)
    }
  }

  return (
    <Dialog open onOpenChange={value => { if (!value) onClose() }}>
      <DialogContent className="max-w-3xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden" onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => {
        if (expanded) { event.preventDefault(); event.stopImmediatePropagation(); setExpanded(null) }
      }}>
        <DialogHeader><DialogTitle>选择歌曲封面</DialogTitle><DialogDescription>从平台候选中选取，或上传本地 JPEG / PNG。</DialogDescription></DialogHeader>
        <div className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain p-1">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="平台封面画质">
            {(['ORIGINAL', 'HIGH'] as const).map(option => <Button key={option} type="button" variant={quality === option ? 'secondary' : 'outline'} aria-pressed={quality === option} onClick={() => applyQuality(option)}>{option === 'ORIGINAL' ? '原图' : '高清'}</Button>)}
          </div>
          {(current || selectedImage) && <div className="flex flex-wrap gap-4 rounded-md bg-muted p-3">
            {current && <div className="grid justify-items-start gap-2"><span className="text-sm font-semibold">当前有效封面</span>
              <button type="button" className="rounded-md" aria-label="放大当前有效封面" onClick={event => setExpanded({ src: current.url, label: '当前有效封面', opener: event.currentTarget })}>
                <CoverImage src={current.url} label="当前有效封面" className="size-24 rounded-md" empty="暂无封面" />
              </button>
              <Button type="button" size="sm" variant="outline" onClick={() => setSelected(current)}>保留当前封面</Button></div>}
            {selectedImage && <div className="grid justify-items-start gap-2"><span className="text-sm font-semibold">本次选择</span>
              {failed ? <span role="status">封面加载失败</span> : <button type="button" className="rounded-md" aria-label="放大本次选择的封面"
                onClick={event => setExpanded({ src: previewUrl, label: '本次选择的封面', opener: event.currentTarget })}>
                <img key={previewUrl} alt="本次选择的封面" className="size-28 rounded-md bg-card object-contain" src={previewUrl}
                  onError={() => setPreview({ url: previewUrl, failed: true })} onLoad={event => setPreview({
                    url: previewUrl, failed: false, size: { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight },
                  })} />
              </button>}
              <small className="text-muted-foreground">{selectedImage.label}{selectedImage.kind === 'candidate' && (quality === 'HIGH' ? ' · 高清' : ' · 原图')}{size && ` · ${size.width} × ${size.height} 像素`}</small>
              {failed && <Button type="button" variant="outline" size="sm" onClick={() => setRetry(value => value + 1)}>重试封面</Button>}
            </div>}
          </div>}
          <form className="grid gap-2" onSubmit={event => void find(event)}>
            <fieldset className="flex flex-wrap gap-x-3">
              <legend className="text-sm font-medium">查询平台</legend>
              {platforms.map(platform => <label key={platform} className="flex min-h-10 items-center gap-1.5 text-sm"><input type="checkbox" checked={providers.includes(platform)} disabled={!!busy || !available.includes(platform)}
                onChange={event => setProviders(event.target.checked ? [...providers, platform] : providers.filter(item => item !== platform))} />{providerNames[platform]}{!available.includes(platform) && <small>（未启用）</small>}</label>)}
            </fieldset>
            <div className="flex flex-wrap gap-2"><input type="search" className={fieldClass + ' min-w-36 grow basis-48'} aria-label="封面搜索关键词" value={query}
              maxLength={200} disabled={busy === 'upload'} onChange={event => setQuery(event.target.value)} />
              <Button type="submit" disabled={!!busy || !providerCount || !query.trim()}>搜索更多封面</Button></div>
          </form>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          {warning && <Alert><AlertDescription>{warning}</AlertDescription></Alert>}
          {busy === 'search' && <p role="status" className="text-sm">已完成 {completed} / {providerCount} 个平台</p>}
          {!busy && !choices.length && <p className="text-sm text-muted-foreground">暂无封面候选</p>}
          {failedChoices && <Button type="button" size="sm" variant="ghost" onClick={() => { setFailedChoices(false); setRetry(value => value + 1) }}>部分图片加载失败，重试封面</Button>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {choices.map(choice => <button key={choice.id} type="button" aria-pressed={selected?.kind === 'candidate' && selected.id === choice.id}
              className="grid gap-2 rounded-md border border-border p-2 text-left text-sm aria-pressed:border-primary aria-pressed:bg-secondary"
              onClick={() => setSelected(choice)}>
              <CoverImage retry={retry} src={withQuality(choice, quality).url} label="候选封面" className="aspect-square w-full rounded-md" onFailure={() => setFailedChoices(true)} />
              <span className="wrap-anywhere">{choice.label}</span>
            </button>)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input ref={imageFile} type="file" accept="image/jpeg,image/png" aria-label="上传本地封面文件" className="sr-only" tabIndex={-1}
              onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void upload(file) }} />
            <Button type="button" variant="outline" disabled={!!busy} onClick={() => imageFile.current?.click()}><Upload aria-hidden="true" />{uploaded ? '更换本地图片' : '上传本地图片'}</Button>
            {uploaded && <span className="text-xs text-muted-foreground">已上传，尚未应用 · {uploaded.width} × {uploaded.height}</span>}
            <span className="text-xs text-muted-foreground">JPEG / PNG，32 MiB 以内</span>
            {busy === 'upload' && <div className="grid w-full gap-1" role="status"><progress className="w-full" max={100} value={progress} aria-label="上传封面进度" />
              <span className="text-sm">{progress === 100 ? '文件已传输，服务器正在校验图片…' : '正在上传文件…'}</span></div>}
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="outline" onClick={onClose}>取消选择</Button>
          <Button type="button" disabled={!selectedImage || failed || busy === 'upload'} onClick={() => { if (selectedImage) onSelect({ ...selectedImage, ...size }) }}>使用此封面</Button>
        </div>
        {expanded && <CoverPreview expanded={expanded} onClose={() => setExpanded(null)} />}
      </DialogContent>
    </Dialog>
  )
}
