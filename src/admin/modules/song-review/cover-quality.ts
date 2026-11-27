import type { MusicProvider } from './types'
import type { CoverQuality } from './single-types'

export type ImageSize = { width: number; height: number }

export function isCoverUpgrade(current?: ImageSize, candidate?: ImageSize): boolean {
  return !!current && !!candidate && current.width > 0 && current.height > 0
    && candidate.width >= current.width * 1.25 && candidate.height >= current.height * 1.25
}

export function readCoverSize(url: string, signal: AbortSignal): Promise<ImageSize | undefined> {
  return new Promise(resolve => {
    if (signal.aborted) { resolve(undefined); return }
    const image = new Image()
    const finish = (size?: ImageSize) => {
      image.onload = image.onerror = null
      signal.removeEventListener('abort', abort)
      resolve(size)
    }
    const abort = () => {
      finish()
      image.removeAttribute('src')
    }
    signal.addEventListener('abort', abort, { once: true })
    image.onload = () => finish({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => finish()
    image.src = url
  })
}

// This URL is used for draft comparison only. Go derives the saved URL again
// from the owned candidate and quality enum, never from a frontend URL.
export function coverValue(provider: MusicProvider, raw: string, quality: CoverQuality): string {
  try {
    const url = new URL(raw.replace(/^http:/, 'https:'))
    const high = quality === 'HIGH'
    if (provider === 'NETEASE') {
      url.searchParams.delete('param')
      if (high) url.searchParams.set('param', '2048y2048')
    } else if (provider === 'KUGOU') {
      url.pathname = url.pathname.replace(/(\/(?:stdmusic|albumcover)\/)(?:\d+|\{size\}|%7Bsize%7D)(\/)/i, (_match, prefix: string, suffix: string) => `${prefix}${high ? '2048' : '0'}${suffix}`)
      // softhead/0 is a tiny default avatar, rather than the original image.
      url.pathname = url.pathname.replace(/(\/uploadpic\/(?:pass\/)?softhead\/)(?:\d+|\{size\}|%7Bsize%7D)(\/)/i, (_match, prefix: string, suffix: string) => `${prefix}2048${suffix}`)
    } else if (provider === 'KUWO') {
      url.pathname = url.pathname.replace(/(\/star\/albumcover\/)\d+(\/)/, (_match, prefix: string, suffix: string) => `${prefix}${high ? '2048' : '0'}${suffix}`)
    } else if (provider === 'QQ') {
      url.pathname = url.pathname.replace(/T002(?:R\d+x\d+)?M000/, high ? 'T002R1500x1500M000' : 'T002M000')
    } else if (provider === 'QISHUI') {
      url.pathname = url.pathname.replace(/-(?:image\.image|resize:\d+:\d+\.(?:png|jpg))$/, high ? '-resize:2048:2048.png' : '-image.image')
    }
    return url.toString()
  } catch { return raw }
}
