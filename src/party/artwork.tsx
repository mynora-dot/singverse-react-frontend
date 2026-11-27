import { Disc3 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Song } from './api'

const supportedPath = /^\/api\/v1\/(tv|party)\/library\/(songs\/[^/?#]+\/cover|artists\/[^/?#]+\/images\/(portrait|background))(\?[^#]*)?$/
const supportedTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])

function gradientIndex(seed: string) {
  let hash = 0
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0
  }
  return Math.abs(hash) % 6
}

export function SongArtwork({ song, path, version, token, alt = '歌曲封面', fallback, playing }: {
  song?: Pick<Song, 'coverPath' | 'coverVersion' | 'revision'> & { id?: string; title?: string }
  path?: string
  version?: string
  token?: string
  alt?: string
  fallback?: string
  playing?: boolean
}) {
  const artworkPath = song?.coverPath ?? path
  const artworkVersion = song?.coverVersion || song?.revision || version
  const source = useMemo(() => {
    if (!artworkPath || !supportedPath.test(artworkPath)) return
    const url = new URL(artworkPath, window.location.origin)
    if (!supportedPath.test(url.pathname)) return
    if (artworkVersion) url.searchParams.set('v', artworkVersion)
    return url.pathname + url.search
  }, [artworkPath, artworkVersion])
  const [image, setImage] = useState<{ url: string; source: string; token: string }>()
  useEffect(() => {
    if (!source || !token) return
    const controller = new AbortController()
    let url: string | undefined
    void fetch(source, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'omit',
      cache: 'no-cache',
      redirect: 'error',
      signal: controller.signal,
    }).then(async response => {
      if (!response.ok) return
      const blob = await response.blob()
      if (controller.signal.aborted || blob.size > 2_000_000 || !supportedTypes.has(blob.type)) return
      url = URL.createObjectURL(blob)
      setImage({ url, source, token })
    }).catch(() => { /* Missing artwork uses the existing placeholder. */ })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [source, token])

  const seed = song?.id || song?.title || fallback || 'singverse'
  const gradClass = `lg-grad-${gradientIndex(seed)}`
  const initial = fallback ? [...fallback].slice(0, 2).join('') : song?.title ? [...song.title].slice(0, 1).join('') : ''

  const media = image && image.source === source && image.token === token
    ? <img src={image.url} className="cover" alt={alt} onError={() => setImage(current => current === image ? undefined : current)} />
    : <span className={`cover artwork-placeholder ${gradClass}`} aria-hidden="true">
        {initial ? <strong className="artist-initial">{initial}</strong> : <Disc3 aria-hidden="true" />}
      </span>

  if (!playing) return media

  return (
    <span className="cover-box">
      {media}
      <span className="eq-overlay" aria-hidden="true">
        <span className="eq-bar eq-1" />
        <span className="eq-bar eq-2" />
        <span className="eq-bar eq-3" />
      </span>
    </span>
  )
}
