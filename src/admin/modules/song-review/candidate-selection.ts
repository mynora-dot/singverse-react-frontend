import type { MetadataCandidate, MusicProvider } from './types'

export function filterCandidates(candidates: MetadataCandidate[], available: MusicProvider[], shown: MusicProvider[]) {
  // Batch snapshots may contain saved candidates from a platform that has since been disabled.
  return candidates.filter(({ track }) => !available.includes(track.provider) || shown.includes(track.provider))
}
/** Preview the first ranked candidate when it meets the threshold. */
export function highSimilarityCandidate(candidates: MetadataCandidate[], threshold: number): MetadataCandidate | null {
  const [first] = candidates
  return first && first.score >= threshold ? first : null
}
function recordingVersion(value: string) {
  if (/\blive\b|现场|演唱会|concert/i.test(value)) return '现场'
  if (/伴奏|instrumental|karaoke/i.test(value)) return '伴奏'
  if (/remix|混音/i.test(value)) return '混音'
  return ''
}

export function candidateVersion({ track }: MetadataCandidate) {
  if (recordingVersion(track.title || '')) return ''
  return recordingVersion([track.album, ...(track.aliases ?? [])].filter(Boolean).join(' '))
}
