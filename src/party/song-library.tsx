import { useRef, useState } from 'react'
import type { Song } from './api'
import { SongArtwork } from './artwork'
import { PartyIcon } from './icon'
import { dimensions, finders, usePartyLibrary, type Finder } from './library'
import type { PartySession } from './session'
import { SongRow } from './song-rows'

const periods = [['30d', '近 30 天'], ['7d', '近 7 天'], ['all', '全部']] as const

type Scroll = { position: () => number; move: (position: number) => void }
type Library = ReturnType<typeof usePartyLibrary>

export function SongLibrary({ hidden, session, library, scroll, canAdd, onDetail, onFavorite, onAdd, onMissing }: {
  hidden: boolean
  session: PartySession
  library: Library
  scroll: Scroll
  canAdd: boolean
  onDetail: (song: Song) => void
  onFavorite: (song: Song) => void
  onAdd: (song: Song) => void
  onMissing: () => void
}) {
  const { state: catalog, changeFilters, load, toggleTag, dimension, setDimension, filtersOpen, setFiltersOpen } = library
  const { state } = session
  const [compositionDraft, setCompositionDraft] = useState<string | null>(null)
  const composing = useRef(false)
  const librarySection = useRef<HTMLElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const resultsHeading = useRef<HTMLHeadingElement>(null)
  const scrolls = useRef(new Map<Finder, number>())
  const title = catalog.artist?.name ?? (catalog.query ? '搜索结果' : ({
    category: catalog.selected.length ? '分类歌曲' : '大家一起唱', artists: '按歌手找歌',
    recent: '最近唱过', popular: '热门歌曲', favorites: '家庭收藏',
  })[catalog.entry])
  const selectedTags = catalog.tags.filter(tag => catalog.selected.includes(tag.id))
  const quickLanguages = catalog.tags.filter(tag => tag.dimension === 'LANGUAGE').slice(0, 2)
  const dimensionTags = catalog.tags.filter(tag => tag.dimension === dimension)
  const customTags = catalog.tags.filter(tag => tag.dimension === 'CUSTOM')
  const showingArtists = catalog.entry === 'artists' && !catalog.artist
  const showResults = !catalog.error || catalog.moreFailed

  function switchEntry(entry: Finder) {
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

  function tagButton(tag: (typeof catalog.tags)[number], showCount = false) {
    const active = catalog.selected.includes(tag.id)
    return <button key={tag.id} className={active ? 'chip active' : 'chip'} aria-pressed={active} onClick={() => toggleTag(tag.id)}>
      {tag.name}{showCount && <> <small>{tag.count}</small></>}
    </button>
  }

  return <section ref={librarySection} hidden={hidden} className="library">
    <div className="search-sticky">
      <form className="search-box" role="search" onSubmit={event => {
        event.preventDefault()
        if (composing.current) return
        resultsHeading.current?.focus({ preventScroll: true })
        scroll.move(0)
        void load()
      }}>
        <PartyIcon name="search" />
        <input ref={searchInput} value={compositionDraft ?? catalog.query} type="search" enterKeyHint="search" maxLength={200} placeholder="搜索歌曲或歌手"
          aria-label="搜索歌曲或歌手" onCompositionStart={event => {
            composing.current = true
            setCompositionDraft(event.currentTarget.value)
          }} onCompositionEnd={event => {
            composing.current = false
            setCompositionDraft(null)
            updateQuery(event.currentTarget.value)
          }} onChange={event => {
            const query = event.currentTarget.value
            if (composing.current) setCompositionDraft(query)
            else updateQuery(query)
          }} />
        {catalog.query && <button type="button" className="clear-search icon-btn" aria-label="清空搜索" onClick={() => {
          changeFilters({ query: '' })
          searchInput.current?.focus({ preventScroll: true })
        }}><PartyIcon name="close" /></button>}
        <button type="button" className="missing-link" onClick={onMissing}>缺歌反馈</button>
      </form>
    </div>
    <div className="finder" role="group" aria-label="找歌方式">
      {finders.map(finder => <button key={finder.id} className={catalog.entry === finder.id ? 'active' : undefined}
        aria-pressed={catalog.entry === finder.id} onClick={() => switchEntry(finder.id)}><PartyIcon name={finder.icon} />{finder.label}</button>)}
    </div>
    {catalog.entry === 'popular' && <div className="period-tabs segmented">
      {periods.map(([id, label]) => <button key={id} className={catalog.period === id ? 'active' : undefined}
        onClick={() => changeFilters({ period: id })}>{label}</button>)}
    </div>}
    {catalog.artist && <button className="artist-back text-button" onClick={() => library.closeArtist(scroll)}><PartyIcon name="back" />返回歌手</button>}
    <div className="section-head">
      <h1 ref={resultsHeading} tabIndex={-1}>{title}</h1>
      <span className="helper result-count">{catalog.total} {showingArtists ? '位' : '首'}</span>
      {catalog.entry === 'category' && catalog.tags.length > 0 && <button className={filtersOpen || catalog.selected.length ? 'chip filter-button active' : 'chip filter-button'}
        aria-expanded={filtersOpen} aria-controls={filtersOpen ? 'song-filters' : undefined} onClick={() => setFiltersOpen(value => !value)}>
        <PartyIcon name="filter" />筛选{catalog.selected.length > 0 && <span>{catalog.selected.length}</span>}
      </button>}
    </div>
    {catalog.entry === 'category' && catalog.tags.length > 0 && <>
      {!catalog.query && !filtersOpen && quickLanguages.length > 0 && <div className="filter-line">
        <button className={!catalog.selected.length ? 'chip active' : 'chip'} aria-pressed={!catalog.selected.length}
          onClick={() => changeFilters({ selected: [] })}>全部</button>
        {quickLanguages.map(tag => tagButton(tag))}
      </div>}
      {filtersOpen && <div id="song-filters" className="filter-panel">
        <div className="filter-tabs">{dimensions.map(item => <button key={item.id} className={dimension === item.id ? 'active' : undefined}
          aria-pressed={dimension === item.id} onClick={() => setDimension(item.id)}>{item.label}</button>)}</div>
        <div className="filter-options">
          {dimensionTags.map(tag => tagButton(tag, true))}
          {!dimensionTags.length && <p className="helper">这个分类还没有标签。</p>}
        </div>
        {customTags.length > 0 && <div className="filter-options"><span className="helper">自定义</span>{customTags.map(tag => tagButton(tag))}</div>}
        <p className="helper">同一维度任选，跨维度同时满足；数量为全库数量。</p>
      </div>}
      {selectedTags.length > 0 && <div className="selected-tags">
        {selectedTags.map(tag => <span key={tag.id} className="pill">{tag.name}</span>)}
        <button className="text-button" onClick={() => changeFilters({ selected: [] })}>清除</button>
      </div>}
    </>}
    {catalog.entry === 'category' && catalog.tagError && <div className="read-error" role="alert">
      <p>{catalog.tagError}</p><button className="outline" onClick={() => { void library.loadTags() }}>重新读取分类</button>
    </div>}
    {['recent', 'popular', 'favorites'].includes(catalog.entry) && <p className="list-context">
      {catalog.entry === 'recent' ? '本 NAS 实际唱过的歌曲，按歌曲去重'
        : catalog.entry === 'popular' ? '按本 NAS 的实际播放记录排行' : '本 NAS 全家共享，大家都能收藏和移除'}
    </p>}
    {catalog.error && <div className="read-error" role="alert"><p>{catalog.error}</p><button className="outline" onClick={() => { void load(catalog.moreFailed) }}>重新读取</button></div>}
    {showResults && (catalog.loading && !catalog.songs.length && !catalog.artists.length ? <div className="empty-state" role="status">正在找歌…</div>
      : !catalog.total ? <div className="empty-state">
        <PartyIcon name={catalog.entry === 'favorites' ? 'heart' : 'search'} />
        <h3>{catalog.query ? '暂时没找到这首歌' : catalog.entry === 'favorites' ? '把全家爱唱的歌放在这里' : '这里还没有歌曲'}</h3>
        <p>{catalog.query ? '试试歌手或更短的关键词，也可以反馈缺歌。'
          : catalog.entry === 'recent' || catalog.entry === 'popular' ? '唱过之后，这里会逐渐留下大家的好歌。' : '先去分类里挑一首喜欢的歌。'}</p>
        {catalog.query && <button className="subtle" onClick={onMissing}>反馈缺歌</button>}
      </div> : showingArtists ? <div className="artist-grid">
        {catalog.artists.map(artist => <button className="artist-item" key={artist.id} onClick={() => { void library.openArtist(artist, scroll) }}>
          <SongArtwork path={artist.portraitPath} version={artist.portraitVersion} token={state.credential?.token} alt={`${artist.name}照片`} fallback={artist.name} />
          <span className="song-meta"><strong className="song-title">{artist.name}</strong><span className="song-artist">{artist.count} 首歌曲</span></span>
          <PartyIcon name="chevron" />
        </button>)}
      </div> : <div className="song-list">
        {catalog.songs.map(song => <SongRow key={song.id} song={song} token={state.credential?.token} favorite={state.favoriteIds.includes(song.id)}
          favoriteDisabled={!state.favoritesReady || state.favoriteBusy.includes(song.id) || !state.online} addDisabled={!canAdd}
          onDetail={onDetail} onFavorite={onFavorite} onAdd={onAdd} />)}
      </div>)}
    {!catalog.error && (catalog.page + 1) * 30 < catalog.total && <button className="outline full load-more" disabled={catalog.loading} onClick={() => { void load(true) }}>
      {catalog.loading ? '正在读取…' : '再看一些'}
    </button>}
  </section>
}
