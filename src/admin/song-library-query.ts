const filterKeys = ['search', 'q', 'sourceId', 'status', 'tagIds', 'unclassified', 'sort', 'size', 'page']

export function bookmarkValue(query: URLSearchParams, key: string) {
  const values = query.getAll(key)
  return values.length === 1 ? values[0] : undefined
}

export function songLibraryLens(query: URLSearchParams) {
  const lens = bookmarkValue(query, 'lens')
  if (lens === 'songs' || lens === 'formal') return lens

  const hasFileFilters = ['q', 'status', 'tagIds', 'unclassified', 'size', 'sort', 'view', 'detailSongId', 'reviewSongId'].some(key => query.has(key))
  const hasCatalogFilters = ['search', 'sourceId', 'page'].some(key => query.has(key))
  return !hasFileFilters && hasCatalogFilters ? 'formal' : 'songs'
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
  if (bookmarkValue(query, 'lens') === 'songs' && !query.has('detailSongId') && !query.has('reviewSongId')) {
    return songListFilters(query)
  }
}
