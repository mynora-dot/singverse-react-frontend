import { useMemo, useRef, useState } from 'react'
import type { Item, Song } from './api'
import { SongArtwork } from './artwork'
import { PartyIcon } from './icon'
import { dimensions, kingKongEntries, usePartyLibrary, type ArtistGroup, type Finder, type Subview } from './library'
import type { PartySession } from './session'
import { SongRow } from './song-rows'

const periods = [['30d', '家庭热唱榜'], ['7d', '近7天飙升'], ['all', 'KTV必点金曲']] as const
const playlistGradients = ['lg-grad-0', 'lg-grad-1', 'lg-grad-3', 'lg-grad-2'] as const
const artistGroups: { id: ArtistGroup; label: string }[] = [
  { id: 'ALL', label: '全部' },
  { id: 'MALE', label: '男歌手' },
  { id: 'FEMALE', label: '女歌手' },
  { id: 'GROUP', label: '乐队组合' },
]

type Scroll = { position: () => number; move: (position: number) => void }
type Library = ReturnType<typeof usePartyLibrary>

type SpeechRecognitionLike = {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: (() => void) | null
  start: () => void
}

export function SongLibrary({ hidden, session, library, scroll, canAdd, onDetail, onFavorite, onAdd, onPriority, onMissing, onNotice }: {
  hidden: boolean
  session: PartySession
  library: Library
  scroll: Scroll
  canAdd: boolean
  onDetail: (song: Song) => void
  onFavorite: (song: Song) => void
  onAdd: (song: Song) => void
  onPriority: (item: Item) => void
  onMissing: () => void
  onNotice: (message: string) => void
}) {
  const { state: catalog, changeFilters, load, toggleTag, dimension, setDimension, filtersOpen, setFiltersOpen, setArtistGroup } = library
  const { state, current, waiting } = session
  const [compositionDraft, setCompositionDraft] = useState<string | null>(null)
  const composing = useRef(false)
  const librarySection = useRef<HTMLElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const resultsHeading = useRef<HTMLHeadingElement>(null)
  const scrolls = useRef(new Map<Finder, number>())

  const selectedTags = catalog.tags.filter(tag => catalog.selected.includes(tag.id))
  const quickChips = useMemo(() => {
    const withSongs = catalog.tags.filter(tag => tag.count > 0)
    const primary = withSongs
      .filter(tag => tag.dimension === 'LANGUAGE' || tag.dimension === 'GENRE')
      .sort((a, b) => b.count - a.count)
    const fallback = withSongs
      .filter(tag => tag.dimension !== 'LANGUAGE' && tag.dimension !== 'GENRE')
      .sort((a, b) => b.count - a.count)
    return [...primary, ...fallback].slice(0, 3)
  }, [catalog.tags])
  const dimensionTags = catalog.tags.filter(tag => tag.dimension === dimension)
  const customTags = catalog.tags.filter(tag => tag.dimension === 'CUSTOM')
  const showingArtists = catalog.subview === 'artists' && !catalog.artist
  const showResults = !catalog.error || catalog.moreFailed
  const activePlaying = !!current && !['ENDED', 'IDLE', 'ERROR'].includes(state.snapshot?.playback?.state ?? 'IDLE') && state.snapshot?.playback?.state !== 'PAUSED'

  const hasArtistTypes = useMemo(
    () => catalog.artists.some(artist => artist.type && artist.type !== 'UNKNOWN' && artist.type !== 'PERSON'),
    [catalog.artists],
  )
  const visibleArtists = useMemo(() => {
    if (!hasArtistTypes || catalog.artistGroup === 'ALL') return catalog.artists
    return catalog.artists.filter(artist => artist.type === catalog.artistGroup)
  }, [catalog.artists, catalog.artistGroup, hasArtistTypes])

  const featuredTags = useMemo(() => {
    const withSongs = catalog.tags.filter(tag => tag.count > 0)
    const themed = withSongs
      .filter(tag => ['SCENE', 'MOOD', 'CUSTOM', 'DECADE'].includes(tag.dimension))
      .sort((a, b) => b.count - a.count)
    const others = withSongs
      .filter(tag => !['SCENE', 'MOOD', 'CUSTOM', 'DECADE'].includes(tag.dimension))
      .sort((a, b) => b.count - a.count)
    return [...themed, ...others].slice(0, 3)
  }, [catalog.tags])

  function openSubview(subview: NonNullable<Subview>, initialTagIds?: string[]) {
    if (subview === 'categories') setFiltersOpen(true)
    void library.openSubview(subview, scroll, () => {
      if (librarySection.current?.hidden === false) scroll.move(0)
    }, initialTagIds)
  }

  function backToHome() {
    setFiltersOpen(false)
    void library.closeSubview(scroll, () => { /* Home scroll restored inside closeSubview */ })
  }

  function switchCollectionTab(entry: 'favorites' | 'recent') {
    const previous = library.get().entry
    if (previous === entry) return
    scrolls.current.set(previous, scroll.position())
    void library.switchEntry(entry, () => {
      if (librarySection.current?.hidden === false) scroll.move(scrolls.current.get(entry) ?? 0)
    })
  }

  function updateQuery(query: string) {
    if (query !== library.get().query) changeFilters({ query })
  }

  function startVoiceSearch() {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike
      webkitSpeechRecognition?: new () => SpeechRecognitionLike
    }
    const Recognition = win.SpeechRecognition || win.webkitSpeechRecognition
    if (!Recognition) {
      onNotice('当前浏览器暂不支持语音识别，可输入拼音首字母点歌')
      searchInput.current?.focus({ preventScroll: true })
      return
    }
    try {
      const recognition = new Recognition()
      recognition.lang = 'zh-CN'
      recognition.interimResults = false
      recognition.maxAlternatives = 1
      recognition.onresult = event => {
        const text = event.results?.[0]?.[0]?.transcript?.trim()
        if (text) {
          updateQuery(text)
          onNotice(`语音识别：“${text}”`)
        }
      }
      recognition.onerror = () => {
        onNotice('未识别到语音，请重试或直接输入拼音首字母')
      }
      recognition.start()
    } catch {
      onNotice('无法启动语音识别，请直接输入拼音首字母')
    }
  }

  function tagButton(tag: (typeof catalog.tags)[number], showCount = false) {
    const active = catalog.selected.includes(tag.id)
    return (
      <button key={tag.id} type="button" className={active ? 'chip active' : 'chip glass-pill'} aria-pressed={active} onClick={() => toggleTag(tag.id)}>
        {tag.name}{showCount && <small>{tag.count}</small>}
      </button>
    )
  }

  function renderSongList() {
    if (catalog.loading && !catalog.songs.length && !catalog.artists.length) {
      return <div className="empty-state glass-card" role="status">正在找歌…</div>
    }
    if (!catalog.total) {
      return (
        <div className="empty-state glass-card">
          <PartyIcon name={catalog.entry === 'favorites' ? 'heart' : 'search'} />
          <h3>{catalog.query ? `暂时没找到 “${catalog.query}”` : catalog.entry === 'favorites' ? '把全家爱唱的歌放在这里' : '这里还没有歌曲'}</h3>
          <p>{catalog.query ? '试试更短的关键词或拼音首字母，也可以直接反馈缺歌。' : catalog.entry === 'recent' || catalog.entry === 'popular' ? '唱过之后，这里会逐渐留下大家的好歌。' : '先去分类里挑一首喜欢的歌。'}</p>
          {catalog.query && <button type="button" className="subtle" onClick={onMissing}>去登记缺歌</button>}
        </div>
      )
    }
    if (showingArtists) {
      return (
        <div className="artist-grid">
          {visibleArtists.map(artist => (
            <button type="button" className="artist-item glass-card" key={artist.id} onClick={() => { void library.openArtist(artist, scroll) }}>
              <SongArtwork path={artist.portraitPath} version={artist.portraitVersion} token={state.credential?.token} alt={`${artist.name}照片`} fallback={artist.name} />
              <span className="song-meta">
                <strong className="song-title">{artist.name}</strong>
                <span className="song-artist">{artist.count} 首歌曲</span>
              </span>
              <PartyIcon name="chevron" />
            </button>
          ))}
        </div>
      )
    }
    return (
      <div className="song-list">
        {catalog.songs.map((song, index) => (
          <SongRow
            key={song.id}
            song={song}
            token={state.credential?.token}
            rank={catalog.subview === 'charts' ? index + 1 : undefined}
            playing={activePlaying && current?.songId === song.id}
            waiting={waiting}
            actorId={state.snapshot?.actorId}
            favorite={state.favoriteIds.includes(song.id)}
            favoriteDisabled={!state.favoritesReady || state.favoriteBusy.includes(song.id) || !state.online}
            addDisabled={!canAdd}
            queueDisabled={state.busy || !state.online || !!state.pending || state.snapshot?.status !== 'ACTIVE' || state.snapshot?.queuePolicy !== 'FAIR'}
            onDetail={onDetail}
            onFavorite={onFavorite}
            onAdd={onAdd}
            onPriority={onPriority}
          />
        ))}
      </div>
    )
  }

  const subviewTitle = catalog.subview ? ({
    artists: '歌星点歌',
    charts: '热歌榜单',
    categories: '分类歌单',
    collections: '收藏与常唱',
  })[catalog.subview] : ''

  return (
    <section ref={librarySection} hidden={hidden} className="library">
      {/* Persistent Liquid Glass Search Capsule */}
      <div className="search-sticky">
        <form
          className="search-box glass-card"
          role="search"
          onSubmit={event => {
            event.preventDefault()
            if (composing.current) return
            resultsHeading.current?.focus({ preventScroll: true })
            scroll.move(0)
            void load()
          }}
        >
          <PartyIcon name="search" />
          <input
            ref={searchInput}
            value={compositionDraft ?? catalog.query}
            type="search"
            enterKeyHint="search"
            maxLength={200}
            placeholder="搜歌名、歌手、拼音首字母 (如 qt / hktx)"
            aria-label="搜索歌曲或歌手"
            onCompositionStart={event => {
              composing.current = true
              setCompositionDraft(event.currentTarget.value)
            }}
            onCompositionEnd={event => {
              composing.current = false
              setCompositionDraft(null)
              updateQuery(event.currentTarget.value)
            }}
            onChange={event => {
              const query = event.currentTarget.value
              if (composing.current) setCompositionDraft(query)
              else updateQuery(query)
            }}
          />
          {catalog.query ? (
            <button
              type="button"
              className="search-action-btn lg-muted"
              aria-label="清空搜索"
              onClick={() => {
                changeFilters({ query: '' })
                searchInput.current?.focus({ preventScroll: true })
              }}
            >
              <PartyIcon name="close" />
            </button>
          ) : (
            <button type="button" className="search-action-btn glass-pill lg-accent-text" aria-label="语音点歌" title="语音点歌" onClick={startVoiceSearch}>
              <PartyIcon name="mic" />
            </button>
          )}
        </form>
      </div>

      {/* Subview Navigation Mode */}
      {catalog.subview ? (
        <>
          <div className="subview-bar">
            <button type="button" className="subview-back glass-pill" onClick={backToHome}>
              <PartyIcon name="back" />返回点歌台
            </button>
            <span className="helper">{subviewTitle}</span>
          </div>

          {catalog.subview === 'artists' && (
            catalog.artist ? (
              <div className="artist-hero glass-card">
                <div>
                  <h1 ref={resultsHeading} tabIndex={-1}>{catalog.artist.name}</h1>
                  <span className="helper">共 {catalog.total} 首可点歌曲</span>
                </div>
                <button type="button" className="glass-pill chip" onClick={() => library.closeArtist(scroll)}>
                  <PartyIcon name="back" />返回歌手
                </button>
              </div>
            ) : hasArtistTypes ? (
              <div className="chip-strip no-scrollbar mb-3">
                {artistGroups.map(group => (
                  <button
                    key={group.id}
                    type="button"
                    className={catalog.artistGroup === group.id ? 'chip active' : 'chip glass-pill'}
                    aria-pressed={catalog.artistGroup === group.id}
                    onClick={() => setArtistGroup(group.id)}
                  >
                    {group.label}
                  </button>
                ))}
              </div>
            ) : null
          )}

          {catalog.subview === 'charts' && (
            <div className="chip-strip no-scrollbar mb-3">
              {periods.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={catalog.period === id ? 'chip active' : 'chip glass-pill'}
                  aria-pressed={catalog.period === id}
                  onClick={() => changeFilters({ period: id })}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {catalog.subview === 'categories' && catalog.tags.length > 0 && (
            <>
              <div className="filter-panel glass-card">
                <div className="filter-tabs no-scrollbar">
                  {dimensions.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      className={dimension === item.id ? 'active' : undefined}
                      aria-pressed={dimension === item.id}
                      onClick={() => setDimension(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <div className="filter-options">
                  {dimensionTags.map(tag => tagButton(tag, true))}
                  {!dimensionTags.length && <p className="helper">这个分类还没有标签。</p>}
                </div>
                {customTags.length > 0 && (
                  <div className="filter-options">
                    <span className="helper">自定义</span>
                    {customTags.map(tag => tagButton(tag))}
                  </div>
                )}
              </div>
              {selectedTags.length > 0 && (
                <div className="selected-tags">
                  {selectedTags.map(tag => <span key={tag.id} className="pill">{tag.name}</span>)}
                  <button type="button" className="text-button" onClick={() => changeFilters({ selected: [] })}>清除</button>
                </div>
              )}
            </>
          )}

          {catalog.subview === 'collections' && (
            <>
              <div className="segmented glass-card mb-3">
                <button type="button" className={catalog.entry === 'favorites' ? 'active' : undefined} onClick={() => switchCollectionTab('favorites')}>
                  家庭收藏
                </button>
                <button type="button" className={catalog.entry === 'recent' ? 'active' : undefined} onClick={() => switchCollectionTab('recent')}>
                  最近唱过
                </button>
              </div>
              <p className="helper mb-2">
                {catalog.entry === 'favorites' ? '本 NAS 全家共享，大家都能收藏和移除' : '本 NAS 实际唱过的歌曲，按歌曲去重'}
              </p>
            </>
          )}

          {catalog.subview !== 'artists' && (
            <div className="section-bar">
              <h1 ref={resultsHeading} tabIndex={-1}>{subviewTitle}</h1>
              <span className="helper">{catalog.total} 首</span>
            </div>
          )}
        </>
      ) : catalog.query.trim() ? (
        /* Immediate Search Results on Home */
        <div className="section-bar">
          <h1 ref={resultsHeading} tabIndex={-1}>搜索结果 · {catalog.total} 首</h1>
          <button type="button" className="text-button" onClick={onMissing}>没找到？去登记缺歌</button>
        </div>
      ) : (
        /* Sing Home: 4 King-Kong Cards + Featured Playlists + Song Stream */
        <>
          <div className="kingkong-grid" role="group" aria-label="找歌方式">
            {kingKongEntries.map(item => (
              <button key={item.id} type="button" className="kk-card glass-card" onClick={() => openSubview(item.id)}>
                <span className={`kk-icon-wrap glass-pill ${item.tintClass}`}>
                  <PartyIcon name={item.icon} />
                </span>
                <span className="kk-label">{item.label}</span>
              </button>
            ))}
          </div>

          <div className="playlist-section">
            <div className="section-bar">
              <h2>聚会精选歌单</h2>
              <span className="helper">左滑更多</span>
            </div>
            <div className="playlist-strip no-scrollbar">
              {featuredTags.map((tag, index) => (
                <button
                  key={tag.id}
                  type="button"
                  className={`pl-card ${playlistGradients[index % playlistGradients.length]}`}
                  onClick={() => openSubview('categories', [tag.id])}
                >
                  <div className="pl-card-inner">
                    <span className="pl-badge"><PartyIcon name="music" /></span>
                    <div>
                      <div className="pl-title">{tag.name}</div>
                      <div className="pl-desc">{tag.count} 首可唱</div>
                    </div>
                  </div>
                </button>
              ))}
              <button type="button" className="pl-card lg-grad-4" onClick={() => openSubview('charts')}>
                <div className="pl-card-inner">
                  <span className="pl-badge"><PartyIcon name="charts" /></span>
                  <div>
                    <div className="pl-title">家庭热唱榜</div>
                    <div className="pl-desc">近30天人气金曲</div>
                  </div>
                </div>
              </button>
              <button type="button" className="pl-card lg-grad-5" onClick={() => openSubview('collections')}>
                <div className="pl-card-inner">
                  <span className="pl-badge"><PartyIcon name="heart" /></span>
                  <div>
                    <div className="pl-title">全家收藏常唱</div>
                    <div className="pl-desc">客厅必点保留曲目</div>
                  </div>
                </div>
              </button>
            </div>
          </div>

          <div className="section-bar">
            <h1 ref={resultsHeading} tabIndex={-1}>大家都在唱</h1>
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="chip-strip no-scrollbar min-w-0">
                <button
                  type="button"
                  className={!catalog.selected.length ? 'chip active' : 'chip glass-pill'}
                  aria-pressed={!catalog.selected.length}
                  onClick={() => changeFilters({ selected: [] })}
                >
                  推荐
                </button>
                {quickChips.map(tag => tagButton(tag))}
              </div>
              {catalog.tags.length > 0 && (
                <button
                  type="button"
                  className={filtersOpen || catalog.selected.length ? 'chip active filter-button shrink-0' : 'chip glass-pill filter-button shrink-0'}
                  aria-expanded={filtersOpen}
                  aria-controls={filtersOpen ? 'song-filters' : undefined}
                  onClick={() => setFiltersOpen(value => !value)}
                >
                  <PartyIcon name="filter" />筛选{catalog.selected.length > 0 && <span>{catalog.selected.length}</span>}
                </button>
              )}
            </div>
          </div>

          {filtersOpen && catalog.tags.length > 0 && (
            <div id="song-filters" className="filter-panel glass-card">
              <div className="filter-tabs no-scrollbar">
                {dimensions.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={dimension === item.id ? 'active' : undefined}
                    aria-pressed={dimension === item.id}
                    onClick={() => setDimension(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="filter-options">
                {dimensionTags.map(tag => tagButton(tag, true))}
                {!dimensionTags.length && <p className="helper">这个分类还没有标签。</p>}
              </div>
              {customTags.length > 0 && (
                <div className="filter-options">
                  <span className="helper">自定义</span>
                  {customTags.map(tag => tagButton(tag))}
                </div>
              )}
            </div>
          )}

          {selectedTags.length > 0 && (
            <div className="selected-tags">
              {selectedTags.map(tag => <span key={tag.id} className="pill">{tag.name}</span>)}
              <button type="button" className="text-button" onClick={() => changeFilters({ selected: [] })}>清除</button>
            </div>
          )}
        </>
      )}

      {/* Tag Error & Catalog Error */}
      {catalog.entry === 'category' && catalog.tagError && (
        <div className="read-error glass-card" role="alert">
          <p>{catalog.tagError}</p>
          <button type="button" className="btn-glass" onClick={() => { void library.loadTags() }}>重新读取分类</button>
        </div>
      )}

      {catalog.error && (
        <div className="read-error glass-card" role="alert">
          <p>{catalog.error}</p>
          <button type="button" className="btn-glass" onClick={() => { void load(catalog.moreFailed) }}>重新读取</button>
        </div>
      )}

      {showResults && renderSongList()}

      {!catalog.error && (catalog.page + 1) * 30 < catalog.total && (
        <button type="button" className="btn-glass full load-more" disabled={catalog.loading} onClick={() => { void load(true) }}>
          {catalog.loading ? '正在读取…' : '再看一些'}
        </button>
      )}
    </section>
  )
}
