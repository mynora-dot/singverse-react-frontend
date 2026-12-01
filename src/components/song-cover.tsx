import { Music2 } from 'lucide-react'
import { useState, type CSSProperties } from 'react'
import { cn } from '@/lib/utils'
import type { MediaSong } from '@/admin/songs-api'

interface SongCoverProps {
  songId: string
  title?: string
  artist?: string
  fallbackOnly?: boolean
  variant?: 'thumbnail' | 'original'
  refresh?: number
  coverVersion?: string
  metadata?: MediaSong['metadata']
  className?: string
  ambient?: boolean
  trimLetterbox?: boolean
}

const COVER_PALETTE_COUNT = 8

function hashSeed(input: string): number {
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function coverMonogram(title: string): string {
  const cleaned = title.trim().replace(/^[\s"'`([【《]+/, '')
  const first = Array.from(cleaned)[0]
  if (!first || first === '未') return ''
  return first.toUpperCase()
}

function letterboxCrop(image: HTMLImageElement): CSSProperties | undefined {
  const { naturalWidth, naturalHeight } = image
  if (!naturalWidth || !naturalHeight) return
  const frame = image.parentElement
  const aspect = frame?.clientWidth && frame.clientHeight ? frame.clientWidth / frame.clientHeight : 1
  const width = 48
  const height = 96
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return
  context.drawImage(image, 0, 0, width, height)
  let pixels: Uint8ClampedArray
  try { pixels = context.getImageData(0, 0, width, height).data }
  catch { return }

  function darkRow(y: number) {
    for (let x = 2; x < width - 2; x++) {
      const i = 4 * (y * width + x)
      if (pixels[i + 3] < 240 || Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 24) return false
    }
    return true
  }
  const limit = Math.floor(height * .4)
  let top = 0
  let bottom = 0
  while (top < limit && darkRow(top)) top++
  while (bottom < limit && darkRow(height - 1 - bottom)) bottom++
  // Reframe only opaque, nearly symmetric bars on both sides of the image.
  if (!top || !bottom || top === limit || bottom === limit || Math.abs(top - bottom) > 4) return

  const scale = Math.max(aspect / naturalWidth, height / (naturalHeight * (height - top - bottom)))
  const drawnWidth = naturalWidth * scale / aspect
  const drawnHeight = naturalHeight * scale
  return {
    position: 'absolute',
    maxWidth: 'none',
    width: `${drawnWidth * 100}%`,
    height: `${drawnHeight * 100}%`,
    top: `${(1 - drawnHeight + (bottom - top) * drawnHeight / height) * 50}%`,
    left: `${(1 - drawnWidth) * 50}%`,
  }
}

export function SongCover({ songId, title = '未命名歌曲', artist, fallbackOnly = false, variant = 'thumbnail', refresh, coverVersion, metadata, className, ambient, trimLetterbox }: SongCoverProps) {
  const [snapshot, setSnapshot] = useState({ metadata, refresh: 0 })
  if (snapshot.metadata !== metadata) setSnapshot({ metadata, refresh: snapshot.refresh + 1 })
  const cover = metadata && !metadata.stale && metadata.fields.includes('cover') ? metadata.track.coverUrl : null
  const query = new URLSearchParams()
  if (variant === 'thumbnail') query.set('variant', variant)
  if (cover) query.set('v', [cover, metadata?.fieldStates?.cover?.revision, metadata?.origins?.cover?.appliedAt].filter(Boolean).join('|'))
  else if (coverVersion) query.set('v', coverVersion)
  const revision = refresh ?? (snapshot.refresh || undefined)
  if (revision !== undefined) query.set('refresh', String(revision))
  const url = `/api/v1/metadata/songs/${encodeURIComponent(songId)}/cover${query.size ? '?' + query : ''}`
  const [failed, setFailed] = useState('')
  const [crop, setCrop] = useState<{ url: string; style?: CSSProperties }>()
  const showImage = songId && !fallbackOnly && (metadata === undefined || !!cover) && failed !== url

  const seedSource = [artist?.trim() || metadata?.track?.artists?.join('/'), title.trim(), songId].filter(Boolean).join('|')
  const paletteIndex = hashSeed(seedSource || 'singverse') % COVER_PALETTE_COUNT
  const monogram = coverMonogram(title)

  return (
    <>
      {ambient && showImage && <img src={url} alt="" aria-hidden="true" loading="lazy" decoding="async"
        className="pointer-events-none absolute inset-0 size-full scale-125 object-cover opacity-45 blur-xl" data-slot="song-cover-backdrop" />}
      <span data-slot="song-cover" className={cn(
        'relative block size-12 shrink-0 overflow-hidden rounded-[10px] bg-muted ring-1 ring-inset ring-[var(--border-subtle)]',
        className,
      )}>
        {showImage
          ? <img key={url + (trimLetterbox ? ':square-video' : '')} src={url} alt={`${title}的封面`} loading="lazy" decoding="async" width="48" height="48"
            className="size-full object-cover" style={trimLetterbox && crop?.url === url ? crop.style : undefined} onError={() => setFailed(url)}
            onLoad={trimLetterbox ? event => setCrop({ url, style: letterboxCrop(event.currentTarget) }) : undefined} />
          : <span role="img" aria-label="暂无歌曲封面"
              data-palette={paletteIndex}
              className="sv-cover-fallback relative grid size-full select-none place-items-center overflow-hidden">
              {monogram ? <>
                <span className="relative text-[1.45em] leading-none font-semibold tracking-[-0.04em] opacity-38">{monogram}</span>
                <Music2 className="pointer-events-none absolute right-[9%] bottom-[9%] size-[18%] stroke-[1.6] opacity-20" aria-hidden="true" />
              </> : <Music2 className="relative size-[36%] stroke-[1.6] opacity-45" aria-hidden="true" />}
            </span>}
      </span>
    </>
  )
}
