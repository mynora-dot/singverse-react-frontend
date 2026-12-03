import type { FormalDetail, FormalDocument } from './api'

export interface SongMediaSummary {
  versionCount: number
  primaryMediaId?: string
  mediaIds: string[]
  specs?: string
  duration?: string
  isVideo: boolean
}

const VIDEO_EXT_RE = /^(mkv|mp4|mov|avi|webm|ts|m2ts|flv|wmv)$/i

export function formatDurationMs(value: unknown): string {
  if (typeof value !== 'number' || value <= 0 || !Number.isFinite(value)) return ''
  const seconds = Math.floor(value / 1000)
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

function qualityFromStreams(streams: unknown): { quality: string; hasVideo: boolean } {
  if (!Array.isArray(streams)) return { quality: '', hasVideo: false }
  let maxHeight = 0
  let hasVideo = false
  for (const stream of streams) {
    if (!stream || typeof stream !== 'object') continue
    const record = stream as Record<string, unknown>
    const codecType = String(record.codecType ?? record.codec_type ?? record.type ?? '').toLowerCase()
    const height = typeof record.height === 'number' ? record.height : 0
    if (codecType === 'video' || height > 0) {
      hasVideo = true
      if (height > maxHeight) maxHeight = height
    }
  }
  const quality = maxHeight >= 2160 ? '4K' : maxHeight >= 1440 ? '2K' : maxHeight >= 1080 ? '1080P' : maxHeight >= 720 ? '720P' : ''
  return { quality, hasVideo }
}

export function extractMediaSummary(
  song: FormalDocument,
  songDetail: FormalDetail,
  firstVariantDetail?: FormalDetail,
): SongMediaSummary {
  const versionCount = songDetail.childrenPage?.totalElements ?? songDetail.children.length
  const presentLocations = (firstVariantDetail?.locations ?? []).filter(item => item.state === 'PRESENT')
  const primaryLocation = presentLocations[0] ?? firstVariantDetail?.locations?.[0]
  const mediaIds = [...new Set(presentLocations.map(item => item.media_id))]
  const mediaDocs = (firstVariantDetail?.children ?? []).filter(item => item.type === 'MEDIA')
  const primaryMedia = (primaryLocation && mediaDocs.find(item => item.id === primaryLocation.media_id)) ?? mediaDocs[0]

  const extMatch = primaryLocation?.relative_path?.split('.').pop()
  const extension = extMatch && extMatch.length <= 6 && !extMatch.includes('/') ? extMatch.toUpperCase() : ''

  const observation = primaryMedia?.fields.observation as { durationMs?: unknown; streams?: unknown } | undefined
  const { quality, hasVideo } = qualityFromStreams(observation?.streams)
  const isVideo = hasVideo || VIDEO_EXT_RE.test(extension)
  const specs = [extension, quality].filter(Boolean).join(' · ') || undefined

  const duration =
    formatDurationMs(primaryMedia?.fields.durationMs) ||
    formatDurationMs(observation?.durationMs) ||
    formatDurationMs(firstVariantDetail?.document.fields.timelineDurationMs) ||
    formatDurationMs(song.fields.referenceDurationMs) ||
    undefined

  return {
    versionCount,
    primaryMediaId: primaryLocation?.media_id ?? primaryMedia?.id,
    mediaIds: mediaIds.length ? mediaIds : (primaryMedia ? [primaryMedia.id] : []),
    specs,
    duration,
    isVideo,
  }
}
