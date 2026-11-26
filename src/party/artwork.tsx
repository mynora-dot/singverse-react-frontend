import { Disc3 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Song } from './api'

const supportedPath = /^\/api\/v1\/(tv|party)\/library\/(songs\/[^/?#]+\/cover|artists\/[^/?#]+\/images\/(portrait|background))(\?[^#]*)?$/
const supportedTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])

export function SongArtwork({ song, path, version, token, alt = '歌曲封面', fallback }: {
  song?: Pick<Song, 'coverPath' | 'coverVersion' | 'revision'>
  path?: string
  version?: string
  token?: string
  alt?: string
  fallback?: string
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
  if (image && image.source === source && image.token === token) {
    return <img src={image.url} className="cover" alt={alt} onError={() => setImage(current => current === image ? undefined : current)} />
  }
  return <span className="cover artwork-placeholder" aria-hidden="true">
    {fallback ? <strong className="artist-initial">{[...fallback].slice(0, 2).join('')}</strong> : <Disc3 aria-hidden="true" />}
  </span>
}
