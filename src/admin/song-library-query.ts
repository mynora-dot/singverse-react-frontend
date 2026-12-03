const filterKeys = ['search', 'q', 'sourceId', 'status', 'tagIds', 'unclassified', 'sort', 'size', 'page']
const fileOnlyFilterKeys = ['q', 'status', 'tagIds', 'unclassified', 'sort'] as const

export function bookmarkValue(query: URLSearchParams, key: string) {
  const values = query.getAll(key)
  return values.length === 1 ? values[0] : undefined
}

export function hasFileOnlyFilters(query: URLSearchParams) {
  for (const key of fileOnlyFilterKeys) {
    const value = bookmarkValue(query, key)
    if (!value) continue
    if (key === 'status' && value === 'ALL') continue
    if (key === 'unclassified' && value !== 'true') continue
    if (key === 'sort' && value === 'SCANNED_DESC') continue
    return true
  }
  return false
}

export function songLibraryLens(query: URLSearchParams) {
  if (hasFileOnlyFilters(query)) return 'songs'
  if (bookmarkValue(query, 'returnBatch')) return 'songs'
  return 'formal'
}

export function songListFilters(query: URLSearchParams) {
  const filters = new URLSearchParams()
  for (const key of filterKeys) {
    const value = bookmarkValue(query, key)
    if (value !== undefined) filters.set(key, value)
  }
  filters.sort()
  return filters
}

export function pendingSongListFilters(location: { pathname: string; search: string } | undefined) {
  if (location?.pathname !== '/library/songs') return
  const query = new URLSearchParams(location.search)
  if (songLibraryLens(query) === 'songs' && !query.has('detailSongId') && !query.has('reviewSongId')) {
    return songListFilters(query)
  }
}
