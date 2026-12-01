import { useEffect, useRef, useState } from 'react'
import { lx, message, platforms, type Preview, type SearchResult, type Status, type Track } from './api'
import type { VersionFilter } from './presentation'

const mergeTracks = (old: Track[], extra: Track[]) => [...new Map([...old, ...extra].map(track => [track.id, track])).values()]
const searchPlatforms = Object.keys(platforms)
type SearchMode = 'new' | 'more' | 'retry'
const applyStates = (tracks: Track[], states: Map<string, Track>) => tracks.map(track => {
  const next = states.get(track.id)
  return next ? { ...track, inLibrary: next.inLibrary, downloading: next.downloading, songId: next.songId } : track
})

function useAbortOnUnmount() {
  const controller = useRef<AbortController>(null)
  useEffect(() => () => { controller.current?.abort(); controller.current = null }, [])
  return controller
}

export function downloadConfiguration(status?: Status) {
  const source = status?.activeSource
  const capabilities = Object.entries(source?.capabilities ?? {})
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([code, formats]) => [code, [...formats].sort()])
  return JSON.stringify([source?.id, source?.version, source?.environment, capabilities, status?.target.id, status?.target.path, status?.ready])
}

export function useDownloadCatalog(status: Status | undefined) {
  const key = downloadConfiguration(status)
  const [platform, setPlatform] = useState('all')
  const [searchTracks, setSearchTracks] = useState<Track[]>([])
  const [searchResult, setSearchResult] = useState<SearchResult>()
  const [searchedQuery, setSearchedQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [progress, setProgress] = useState({ completed: 0, total: 0 })
  const [resultFilter, setResultFilter] = useState('')
  const [version, setVersion] = useState<VersionFilter>('all')
  const [sort, setSort] = useState('relevance')
  const [searchSelected, setSearchSelected] = useState<string[]>([])
  const [previewTracks, setPreviewTracks] = useState<Track[]>([])
  const [preview, setPreview] = useState<Preview>()
  const [previewing, setPreviewing] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const [previewSelected, setPreviewSelected] = useState<string[]>([])
  const supported = searchPlatforms.filter(code => status?.activeSource?.capabilities[code]?.length)
  const searchAbort = useAbortOnUnmount()
  const previewAbort = useAbortOnUnmount()
  const statesAbort = useAbortOnUnmount()
  const nextPages = useRef(new Map<string, number>())
  const previewedUrl = useRef('')
  const requestedQuery = useRef('')
  const previousKey = useRef(key)
  const ready = !!status?.ready

  useEffect(() => {
    if (previousKey.current === key) return
    previousKey.current = key
    for (const pending of [previewAbort, statesAbort]) {
      pending.current?.abort()
      pending.current = null
    }
    setPreviewing(false)
  }, [key, previewAbort, statesAbort])

  function resetSearch(keyword = '') {
    searchAbort.current?.abort()
    searchAbort.current = null
    requestedQuery.current = keyword
    nextPages.current.clear()
    setSearching(false)
    setSearchedQuery(keyword)
    setResultFilter('')
    setVersion('all')
    setSearchTracks([])
    setSearchSelected([])
    setSearchResult(undefined)
  }

  async function search(query: string, mode: SearchMode = 'new', selectedPlatform = platform) {
    const previous = mode === 'new' ? undefined : searchResult
    const keyword = mode === 'new' ? query.trim() : requestedQuery.current
    if (!keyword || (mode !== 'new' && searchAbort.current)) return
    if (mode === 'new') {
      resetSearch(keyword)
      nextPages.current = new Map((selectedPlatform === 'all' ? searchPlatforms : [selectedPlatform]).map(code => [code, 1]))
    }
    const failures = new Map(previous?.errors.map(error => [error.platform, error]))
    const retrying = mode === 'retry'
    const codes = [...nextPages.current]
      .filter(([code, page]) => page > 0 && failures.has(code) === retrying)
      .map(([code]) => code)
    if (!codes.length) return
    const base = mode === 'new' ? [] : searchTracks
    const responses = new Map<string, SearchResult>()
    const controller = new AbortController()
    searchAbort.current = controller
    setSearching(true)
    setProgress({ completed: 0, total: codes.length })

    try {
      await Promise.all(codes.map(async code => {
        const page = nextPages.current.get(code) || 1
        try {
          const result = await lx.search(keyword, code, page, controller.signal)
          if (controller.signal.aborted) return
          responses.set(code, result)
          const failure = result.errors.find(error => error.platform === code)
          if (failure) {
            failures.set(code, failure)
          } else {
            failures.delete(code)
            nextPages.current.set(code, result.hasMore ? page + 1 : 0)
          }
        } catch (error) {
          if (controller.signal.aborted) return
          const failure = { platform: code, message: message(error) }
          responses.set(code, { tracks: [], errors: [failure], warnings: [], page, hasMore: false })
          failures.set(code, failure)
        }
        if (controller.signal.aborted) return
        const received = codes.map(code => responses.get(code)).filter(response => response !== undefined)
        const tracks = mergeTracks(base, received.flatMap(value => value.tracks))
        const hasMore = [...nextPages.current].some(([code, next]) => {
          const requestSettled = !codes.includes(code) || responses.has(code)
          return requestSettled && next > 0 && !failures.has(code)
        })
        setSearchTracks(current => applyStates(tracks, new Map(current.map(track => [track.id, track]))))
        setSearchResult({
          tracks,
          errors: [...failures.values()],
          warnings: [...new Set([...(previous?.warnings ?? []), ...received.flatMap(value => value.warnings)])],
          page: Math.max(previous?.page ?? 1, ...received.map(value => value.page)),
          hasMore
        })
        setProgress({ completed: responses.size, total: codes.length })
      }))
    } finally {
      if (!controller.signal.aborted && searchAbort.current === controller) {
        setSearching(false)
        searchAbort.current = null
      }
    }
  }
  async function readLink(link: string, more = false) {
    const url = more ? previewedUrl.current : link.trim()
    if (!ready || previewAbort.current || !url) return
    const controller = new AbortController()
    previewAbort.current = controller
    setPreviewing(true)
    setPreviewError('')
    try {
      const result = await lx.preview(url, more ? (preview?.page ?? 1) + 1 : 1, controller.signal)
      if (controller.signal.aborted) return
      if (more && result.tracks.every(track => previewTracks.some(old => old.id === track.id))) {
        setPreviewError('平台未返回新的歌曲，已停止继续读取。当前列表已保留，请在原平台核对完整内容。')
        setPreview({ ...result, hasMore: false })
        return
      }
      setPreview(result)
      setPreviewTracks(current => {
        if (!more) return result.tracks
        const beforeRequest = new Map(previewTracks.map(track => [track.id, track]))
        // Preserve download state updated while the next page was in flight.
        const updated = new Map(current.filter(track => track !== beforeRequest.get(track.id)).map(track => [track.id, track]))
        return applyStates(mergeTracks(current, result.tracks), updated)
      })
      if (!more) {
        previewedUrl.current = url
        setPreviewSelected([])
      }
    } catch (error) {
      if (!controller.signal.aborted) setPreviewError(message(error))
    } finally {
      if (!controller.signal.aborted && previewAbort.current === controller) {
        setPreviewing(false)
        previewAbort.current = null
      }
    }
  }
  async function refreshTrackStates() {
    if (statesAbort.current) return
    const ids = [...new Set([...searchTracks, ...previewTracks].filter(track => track.downloading).map(track => track.id))]
    if (!ids.length) return
    const controller = new AbortController()
    statesAbort.current = controller
    try {
      const states = new Map<string, Track>()
      for (let index = 0; index < ids.length; index += 1000) {
        const updated = await lx.trackStates(ids.slice(index, index + 1000), controller.signal)
        if (controller.signal.aborted) return
        for (const track of updated) states.set(track.id, track)
      }
      setSearchTracks(current => applyStates(current, states))
      setPreviewTracks(current => applyStates(current, states))
    } catch {
      // The records panel owns errors. A later refresh retries the availability check.
    } finally {
      if (statesAbort.current === controller) statesAbort.current = null
    }
  }
  function markDownloading(chosen: Track[]) {
    const ids = new Set(chosen.map(track => track.id))
    const mark = (tracks: Track[]) => tracks.map(track => ids.has(track.id) ? { ...track, downloading: true } : track)
    setSearchTracks(mark)
    setPreviewTracks(mark)
    setSearchSelected(current => current.filter(id => !ids.has(id)))
    setPreviewSelected(current => current.filter(id => !ids.has(id)))
  }

  return {
    ready, platform, setPlatform, supported, search, resetSearch, searchTracks, searchResult, searching, progress, searchedQuery,
    searchSelected, setSearchSelected, resultFilter, setResultFilter, version, setVersion, sort, setSort,
    readLink, preview, previewTracks, previewing, previewError, previewSelected, setPreviewSelected, refreshTrackStates, markDownloading,
  }
}
