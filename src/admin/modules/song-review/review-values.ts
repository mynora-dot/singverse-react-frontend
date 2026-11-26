import { coverValue } from './cover-quality'
import { hasLyrics, lyricText, sameLyrics } from './lyrics'
import { reviewPlatforms } from './api'
import { providerNames, type MetadataCandidate } from './types'
import type { CoverSelection, ReviewField, Values } from './single-types'

export const present = (value: unknown) => value !== null && value !== undefined && value !== '' && (!Array.isArray(value) || value.length > 0)
export const equal = (before: unknown, after: unknown) => JSON.stringify(before ?? null) === JSON.stringify(after ?? null)
export function fieldPresent(values: Values, field: ReviewField) {
  return field === 'lyrics' ? hasLyrics(values.lyrics) : present(values[field])
}
export function fieldEqual(before: Values, draft: Values, field: ReviewField) {
  return field === 'lyrics' ? sameLyrics(before.lyrics, draft.lyrics) : equal(before[field], draft[field])
}

export function candidateValues({ track }: MetadataCandidate): Values {
  return {
    title: track.title, artists: [...track.artists], album: track.album, releaseDate: track.releaseDate,
    aliases: [...track.aliases], durationMs: track.durationMs, cover: track.coverUrl ? coverValue(track.provider, track.coverUrl, 'ORIGINAL') : null,
  }
}

export function candidateCover(candidate: MetadataCandidate): CoverSelection | null {
  const { id, track } = candidate
  if (!track.coverUrl) return null
  return {
    kind: 'candidate', id, value: coverValue(track.provider, track.coverUrl, 'ORIGINAL'), originalValue: track.coverUrl, provider: track.provider,
    quality: 'ORIGINAL', url: reviewPlatforms.candidateCover(id, 'ORIGINAL'), label: providerNames[track.provider],
  }
}

export function display(values: Values, field: ReviewField) {
  if (field === 'lyrics') return lyricText(values.lyrics) || '—'
  const value = values[field]
  if (!present(value)) return '—'
  if (field === 'cover') return '已有封面'
  if (field === 'durationMs' && typeof value === 'number') {
    const seconds = Math.floor(value / 1000)
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  }
  return Array.isArray(value) ? value.join('、') : String(value)
}
