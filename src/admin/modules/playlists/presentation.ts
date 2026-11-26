import type { Song } from './api'

const versionLabels: Record<string, string> = {
  ORIGINAL: '原唱', ACCOMPANIMENT: '伴奏', LIVE: '现场', COVER: '翻唱', UNKNOWN: '版本未知',
}

export function playlistSongVersion(song?: Song): string {
  if (!song) return ''
  const seconds = song.durationMs && song.durationMs > 0 ? Math.floor(song.durationMs / 1000) : 0
  return [song.album, song.releaseDate?.slice(0, 4),
    song.version && !['UNKNOWN', 'ORIGINAL'].includes(song.version) ? versionLabels[song.version] || song.version : '',
    seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : ''].filter(Boolean).join(' · ')
}

export function playlistSongSource(song?: Song): string {
  return [song?.sourceName, song?.relativePath].filter(Boolean).join(' · ')
}

export function problem(error: unknown) {
  return error instanceof Error ? error.message : '请求失败，请重试'
}

export const fieldClass = 'min-h-11 min-w-0 rounded-md border border-border bg-card px-3 text-sm'
