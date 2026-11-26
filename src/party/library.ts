import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Artist, Page, Song, Tag } from './api'
import { externalState } from './external-state'
import type { IconName } from './icon'
import type { PartySession } from './session'

export type Finder = 'category' | 'artists' | 'recent' | 'popular' | 'favorites'
export const finders: { id: Finder; label: string; icon: IconName }[] = [
  { id: 'category', label: '分类', icon: 'grid' }, { id: 'artists', label: '歌手', icon: 'person' },
  { id: 'recent', label: '最近', icon: 'clock' }, { id: 'popular', label: '热门', icon: 'fire' },
  { id: 'favorites', label: '家庭收藏', icon: 'heart' },
]
export const dimensions = [
  { id: 'LANGUAGE', label: '语种' }, { id: 'DECADE', label: '年代' }, { id: 'GENRE', label: '风格' },
  { id: 'MOOD', label: '情绪' }, { id: 'SCENE', label: '场景' },
]

interface Catalog {
  entry: Finder
  query: string
  period: string
  selected: string[]
  tags: Tag[]
  songs: Song[]
  artists: Artist[]
  artist: Artist | null
  page: number
  total: number
  loading: boolean
  error: string
  tagError: string
  moreFailed: boolean
}

type Scroll = { position: () => number; move: (position: number) => void }

function createLibrary(session: Pick<PartySession, 'get' | 'call'>) {
  const emptyPage = { songs: [] as Song[], artists: [] as Artist[], page: 0, total: 0, error: '', moreFailed: false }
  const initial: Catalog = {
    ...emptyPage, entry: 'category', query: '', period: '30d', selected: [], tags: [], artist: null,
    loading: false, tagError: '',
  }
  const state = externalState(initial)
  const { get, update } = state
  let sequence = 0
  let artistQuery = ''
  let artistScroll = 0
  let cache: Pick<Catalog, 'artists' | 'total' | 'page'> | null = null
  let debounce: ReturnType<typeof setTimeout> | undefined

  async function load(more = false) {
    const credential = session.get().credential
    const { entry, artist, query, selected, period, page: currentPage, total, loading } = get()
    if (!credential || (more && (loading || (currentPage + 1) * 30 >= total))) return
    clearTimeout(debounce)
    const turn = ++sequence
    update({ loading: true, error: '', moreFailed: false })
    const page = more ? currentPage + 1 : 0
    const params = new URLSearchParams({ q: query, page: String(page), size: '30' })
    let path = 'library/songs'
    if (entry === 'artists') path = artist ? `library/artists/${encodeURIComponent(artist.id)}/songs` : 'library/artists'
    if (entry === 'category') selected.forEach(id => params.append('tagIds', id))
    if (entry === 'recent' || entry === 'popular') {
      path = `library/${entry}`
      if (entry === 'popular') params.set('period', period)
    }
    if (entry === 'favorites') path = 'favorites'
    try {
      const result = await session.call<Page<Song | Artist>>(`${path}?${params}`)
      if (turn !== sequence || credential.token !== session.get().credential?.token) return
      update({
        ...(entry === 'artists' && !artist
          ? { artists: (more ? [...get().artists, ...result.items] : result.items) as Artist[] }
          : { songs: (more ? [...get().songs, ...result.items] : result.items) as Song[] }),
        total: result.totalElements, page,
      })
    } catch (error) {
      if (turn === sequence) update({ error: error instanceof Error ? error.message : '曲库读取失败', moreFailed: more })
    } finally {
      if (turn === sequence) update({ loading: false })
    }
  }

  async function loadTags() {
    const token = session.get().credential?.token
    if (!token) return
    update({ tagError: '' })
    try {
      const tags = await session.call<Tag[]>('library/classification-tags')
      if (token === session.get().credential?.token) update({ tags })
    } catch (error) {
      if (token === session.get().credential?.token) update({ tagError: error instanceof Error ? error.message : '分类读取失败' })
    }
  }

  function close() {
    sequence++
    clearTimeout(debounce)
  }

  function reset(token?: string) {
    close()
    cache = null
    const { entry, period } = get()
    update({ ...initial, entry, period })
    if (token) void Promise.allSettled([loadTags(), load()])
  }

  function changeFilters(patch: Partial<Pick<Catalog, 'query' | 'period' | 'selected'>>) {
    const current = get()
    const { query = current.query, period = current.period, selected = current.selected } = patch
    const sameTags = selected.length === current.selected.length && selected.every((id, index) => id === current.selected[index])
    if (query === current.query && period === current.period && sameTags) return
    close()
    update({ ...emptyPage, query, period, selected, loading: true })
    debounce = setTimeout(() => { void load() }, 180)
  }

  async function openArtist(artist: Artist, scroll: Scroll) {
    const { query, artists, total, page } = get()
    artistScroll = scroll.position()
    artistQuery = query
    cache = { artists, total, page }
    update({ ...emptyPage, artist, query: '' })
    const loading = load()
    const turn = sequence
    await loading
    requestAnimationFrame(() => { if (sequence === turn && get().artist?.id === artist.id) scroll.move(0) })
  }

  function closeArtist(scroll: Scroll) {
    close()
    update({ ...emptyPage, artist: null, query: artistQuery, loading: false, ...cache })
    requestAnimationFrame(() => { if (get().entry === 'artists' && !get().artist) scroll.move(artistScroll) })
  }

  async function switchEntry(entry: Finder, onSettled: () => void) {
    update({ ...emptyPage, entry, artist: null })
    const loading = load()
    const turn = sequence
    await loading
    requestAnimationFrame(() => { if (sequence === turn) onSettled() })
  }

  function toggleTag(id: string) {
    const { selected } = get()
    changeFilters({ selected: selected.includes(id) ? selected.filter(tag => tag !== id) : [...selected, id] })
  }

  return { ...state, load, loadTags, reset, close, changeFilters, openArtist, closeArtist, switchEntry, toggleTag }
}

export function usePartyLibrary(session: PartySession) {
  const [library] = useState(() => createLibrary(session))
  const [dimension, setDimension] = useState('LANGUAGE')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const state = useSyncExternalStore(library.subscribe, library.get)
  const token = session.state.credential?.token
  const revision = session.state.favoriteRevision
  useEffect(() => {
    library.reset(token)
    return library.close
  }, [library, token])
  useEffect(() => {
    if (revision >= 0 && library.get().entry === 'favorites') void library.load()
  }, [library, revision])
  return { ...library, state, dimension, setDimension, filtersOpen, setFiltersOpen }
}
