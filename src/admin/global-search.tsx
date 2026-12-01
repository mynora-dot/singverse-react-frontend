import { ArrowRight, Check, ChevronDown, Clock3, Flame, Mic, Play, Search, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { useLocation } from 'react-router'
import { SongCover } from '@/components/song-cover'
import { playbackHistory } from './modules/playback-history/api'
import { toPlayerSong, useAdminPlayer } from './player/admin-player'
import { listSongs, songArtists, songTitle, type MediaSong } from './songs-api'
import './global-search.css'

export type SearchScope = 'identity' | 'path'
type SearchTerm = { scope: SearchScope; value: string }
type Suggestion = { kind: 'song'; song: MediaSong } | { kind: 'artist'; name: string }
type Panel = 'scope' | 'suggestions' | null
type Matches = { key: string; items: Suggestion[]; failed?: boolean }

const scopes = [
  { value: 'identity', label: '曲库', placeholder: '搜索歌曲或歌手' },
  { value: 'path', label: '路径', placeholder: '搜索文件名或 NAS 路径' },
] as const
const maxRecent = 5

function readRecent(key: string): SearchTerm[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (!Array.isArray(stored)) return []
    return stored.filter((term): term is SearchTerm => term && (term.scope === 'identity' || term.scope === 'path') &&
      typeof term.value === 'string' && !!term.value.trim() && term.value.length <= 200).slice(0, maxRecent)
  } catch { return [] }
}

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return text
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.split(new RegExp('(' + escaped + ')', 'gi')).map((part, index) => (
    index % 2 ? <mark key={index}>{part}</mark> : part
  ))
}

function suggestions(songs: MediaSong[], term: string, scope: SearchScope): Suggestion[] {
  const results: Suggestion[] = songs.slice(0, 6).map(song => ({ kind: 'song', song }))
  if (scope === 'path') return results
  const needle = term.toLowerCase()
  const names = new Map<string, string>()
  for (const name of songs.flatMap(songArtists)) {
    const key = name.toLowerCase()
    if (key.includes(needle) && !names.has(key)) names.set(key, name)
  }
  return results.concat([...names.values()].slice(0, 2).map(name => ({ kind: 'artist', name })))
}

export function GlobalSearch({ account, locationSearch, locationScope, onSearch }: {
  account: string
  locationSearch: string
  locationScope: SearchScope
  onSearch: (query: string, scope: SearchScope) => void
}) {
  const { key: locationKey } = useLocation()
  const { play } = useAdminPlayer()
  const id = useId()
  const listId = id + '-suggestions'
  const scopeMenuId = id + '-scopes'
  const form = useRef<HTMLFormElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const scopeTrigger = useRef<HTMLButtonElement>(null)
  const scopeMenu = useRef<HTMLDivElement>(null)
  const [value, setValue] = useState(locationSearch)
  const [scope, setScope] = useState<SearchScope>(locationScope)
  const [panel, setPanel] = useState<Panel>(null)
  const [active, setActive] = useState(-1)
  const [composing, setComposing] = useState(false)
  const [matches, setMatches] = useState<Matches>()
  const [popular, setPopular] = useState<SearchTerm[] | null>()
  const storageKey = 'singverse.admin.recent-search:' + account
  const [recent, setRecent] = useState(() => readRecent(storageKey))
  const keyword = value.trim()
  const requestKey = scope + ':' + keyword
  const scopeOpen = panel === 'scope'
  const suggestionsOpen = panel === 'suggestions'
  const readingSuggestions = suggestionsOpen && !!keyword && !composing
  const showingTerms = suggestionsOpen && !keyword
  const current = matches?.key === requestKey && !composing ? matches : undefined
  const items = current?.items ?? []
  const terms = [...recent, ...(popular ?? [])]
  const options = keyword ? items : terms
  const optionId = (index: number) => listId + '-' + index
  const selectedScope = scopes[scope === 'path' ? 1 : 0]
  const shortcutHint = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'

  useEffect(() => {
    setValue(locationSearch)
    setScope(locationScope)
  }, [locationSearch, locationScope])
  useEffect(() => {
    setPanel(null)
    setActive(-1)
  }, [locationKey])
  useEffect(() => {
    function focusSearch(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey ||
        !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k' || !input.current?.getClientRects().length) return
      if (document.querySelector('[data-slot="dialog-content"][data-state="open"], dialog:modal')) return
      event.preventDefault()
      input.current.focus({ preventScroll: true })
      input.current.select()
      setPanel('suggestions')
      setActive(-1)
    }
    document.addEventListener('keydown', focusSearch)
    return () => document.removeEventListener('keydown', focusSearch)
  }, [])
  useEffect(() => {
    if (!panel) return
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !form.current?.contains(event.target)) {
        setPanel(null)
        setActive(-1)
      }
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [panel])
  useLayoutEffect(() => {
    if (scopeOpen) scopeMenu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true })
  }, [scopeOpen])
  useLayoutEffect(() => {
    if (suggestionsOpen && active >= 0) document.getElementById(listId + '-' + active)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, listId, suggestionsOpen])
  useEffect(() => {
    if (!readingSuggestions) return
    const request = new AbortController()
    const { signal } = request
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ [scope === 'path' ? 'q' : 'search']: keyword })
      void listSongs(params, signal).then(page => {
        if (!signal.aborted) setMatches({ key: requestKey, items: suggestions(page.items, keyword, scope) })
      }).catch(() => {
        if (!signal.aborted) setMatches({ key: requestKey, items: [], failed: true })
      })
    }, 240)
    return () => { window.clearTimeout(timer); request.abort() }
  }, [keyword, readingSuggestions, requestKey, scope])
  useEffect(() => {
    if (!showingTerms) return
    const request = new AbortController()
    const { signal } = request
    void playbackHistory.popular({ period: '30d', size: 5 }, signal).then(({ items: songs }) => {
      const titles = [...new Set(songs.map(song => song.title.trim()).filter(Boolean))]
      if (!signal.aborted) setPopular(titles.map(value => ({ value, scope: 'identity' })))
    }).catch(() => {
      if (!signal.aborted) setPopular(previous => previous ?? null)
    })
    return () => request.abort()
  }, [showingTerms])

  function updateRecent(next: SearchTerm[]) {
    setRecent(next)
    try { localStorage.setItem(storageKey, JSON.stringify(next)) }
    catch { /* The current session can still use its search history. */ }
  }

  function remember(term: SearchTerm) {
    if (!term.value) return
    const rest = recent.filter(item => item.scope !== term.scope || item.value.toLowerCase() !== term.value.toLowerCase())
    updateRecent([term, ...rest].slice(0, maxRecent))
  }

  function showSuggestions() {
    setPanel('suggestions')
    setActive(-1)
  }

  function focusInput() {
    input.current?.focus({ preventScroll: true })
    showSuggestions()
  }

  function dismiss() {
    setPanel(null)
    setActive(-1)
  }

  function search(term: SearchTerm) {
    remember(term)
    setValue(term.value)
    dismiss()
    onSearch(term.value, term.scope)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!composing) search({ scope, value: keyword })
  }

  function activate(option: SearchTerm | Suggestion) {
    if (!('kind' in option)) {
      setScope(option.scope)
      setValue(option.value.slice(0, 200))
      focusInput()
      return
    }
    if (option.kind === 'artist') {
      search({ scope: 'identity', value: option.name.slice(0, 200) })
      return
    }
    const song = option.song
    const selected = (scope === 'path' ? song.relativePath : songTitle(song)).slice(0, 200)
    remember({ scope, value: selected })
    setValue(selected)
    dismiss()
    play(toPlayerSong(song))
  }

  function inputKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (composing || event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setPanel('suggestions')
      if (options.length) setActive(index => {
        if (event.key === 'ArrowDown') return (index + 1) % options.length
        return index <= 0 ? options.length - 1 : index - 1
      })
    } else if (event.key === 'Enter' && suggestionsOpen && options[active]) {
      event.preventDefault()
      activate(options[active])
    }
  }

  function menuKeys(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = [...event.currentTarget.querySelectorAll('button')]
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'Tab') {
      scopeTrigger.current?.focus({ preventScroll: true })
      dismiss()
      return
    }
    const last = buttons.length - 1
    const next = { ArrowDown: index === last ? 0 : index + 1, ArrowUp: index <= 0 ? last : index - 1, Home: 0, End: last }[event.key]
    if (next === undefined) return
    event.preventDefault()
    buttons[next]?.focus({ preventScroll: true })
  }

  function optionProps(index: number, option: SearchTerm | Suggestion) {
    return {
      id: optionId(index),
      role: 'option',
      'aria-selected': active === index,
      onMouseDown: (event: MouseEvent) => event.preventDefault(),
      onClick: () => activate(option),
    }
  }

  return <form ref={form} role="search" aria-label="曲库快捷搜索" className="sv-admin-search-form" onSubmit={submit}
    onBlur={event => {
      if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) dismiss()
    }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || composing || event.nativeEvent.isComposing || event.keyCode === 229) return
      if (!panel && event.target !== input.current) return
      event.preventDefault()
      if (!panel) return
      event.stopPropagation()
      if (scopeOpen) scopeTrigger.current?.focus({ preventScroll: true })
      else if (event.target !== input.current) input.current?.focus({ preventScroll: true })
      dismiss()
    }}>
    <div className="sv-search-bar">
      <div className="sv-search-scope">
        <button ref={scopeTrigger} className="sv-search-scope-trigger" type="button" aria-label={'搜索范围：' + selectedScope.label}
          aria-haspopup="menu" aria-expanded={scopeOpen} aria-controls={scopeMenuId}
          onClick={() => { setPanel(scopeOpen ? null : 'scope'); setActive(-1) }}
          onKeyDown={event => {
            if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
            event.preventDefault()
            setPanel('scope')
            setActive(-1)
          }}>{selectedScope.label}<ChevronDown aria-hidden="true" /></button>
        <div ref={scopeMenu} id={scopeMenuId} role="menu" aria-label="搜索范围" className="sv-search-popover sv-search-scope-menu"
          inert={!scopeOpen} data-open={scopeOpen || undefined} onKeyDown={menuKeys}>
          {scopes.map(option => <button key={option.value} type="button" role="menuitemradio" tabIndex={-1}
            aria-checked={scope === option.value} onClick={() => { setScope(option.value); focusInput() }}>
            {option.label}{scope === option.value && <Check aria-hidden="true" />}
          </button>)}
        </div>
      </div>
      <span className="sv-search-divider" aria-hidden="true" />
      <input ref={input} type="search" role="combobox" aria-label={selectedScope.placeholder}
        aria-keyshortcuts="Meta+K Control+K" aria-expanded={suggestionsOpen} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={suggestionsOpen && options[active] ? optionId(active) : undefined}
        autoComplete="off" enterKeyHint="search" maxLength={200} value={value} placeholder={selectedScope.placeholder}
        onChange={event => { setValue(event.currentTarget.value); showSuggestions() }} onFocus={showSuggestions}
        onClick={() => { if (!suggestionsOpen) showSuggestions() }} onKeyDown={inputKeys}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} />
      {value && <button type="button" className="sv-search-icon" aria-label="清空搜索输入"
        onClick={() => { setValue(''); focusInput() }}><X aria-hidden="true" /></button>}
      <button type="submit" className="sv-search-icon" aria-label="搜索"><Search aria-hidden="true" /></button>
      <kbd aria-hidden="true">{shortcutHint}</kbd>
    </div>

    <div className="sv-search-popover sv-search-panel" inert={!suggestionsOpen || (!keyword && !recent.length && !popular?.length && popular !== undefined && popular !== null)}
      data-open={(suggestionsOpen && (!!keyword || !!recent.length || !!popular?.length || popular === undefined || popular === null)) || undefined}>
      {!keyword && !!recent.length && <button type="button" className="sv-search-clear-history"
        onClick={() => { updateRecent([]); focusInput() }}>清空</button>}
      <div id={listId} className="sv-search-list" role="listbox" aria-label={keyword ? '搜索联想' : '搜索建议'}
        aria-busy={readingSuggestions && !current || undefined}>
        {keyword ? <>
          <div className="sv-search-heading" aria-hidden="true">{selectedScope.label}联想</div>
          {!items.length && <p className="sv-search-message" role="status">{current?.failed ? '暂不可用' :
            current ? '无匹配结果' : composing ? '' : '搜索中…'}</p>}
          {items.map((item, index) => {
            if (item.kind === 'artist') return <div key={'artist:' + item.name} className="sv-search-result" {...optionProps(index, item)}>
              <span className="sv-search-result-icon"><Mic aria-hidden="true" /></span>
              <span className="sv-search-result-copy"><strong><Highlight text={item.name} query={keyword} /></strong><small>歌手</small></span>
              <span className="sv-search-result-action">搜歌曲<ArrowRight aria-hidden="true" /></span>
            </div>
            const song = item.song
            const title = songTitle(song)
            const artist = songArtists(song).join(' / ')
            const matchesIdentity = [title, artist].some(text => text.toLowerCase().includes(keyword.toLowerCase()))
            const detail = scope === 'path' || !matchesIdentity ? song.relativePath : artist || '未知歌手'
            return <div key={'song:' + song.id} className="sv-search-result" {...optionProps(index, item)}>
              <SongCover songId={song.id} title={title} artist={artist} metadata={song.metadata} className="size-9 rounded-[10px]" />
              <span className="sv-search-result-copy">
                <strong title={title}><Highlight text={title} query={keyword} /></strong>
                <small title={detail}><Highlight text={detail} query={keyword} /></small>
              </span>
              <span className="sv-search-result-action"><Play aria-hidden="true" />点唱</span>
            </div>
          })}
        </> : <>
          {!!recent.length && <div role="group" aria-labelledby={id + '-recent'}>
            <div id={id + '-recent'} className="sv-search-heading">最近搜索</div>
            <div className="sv-search-tags">{recent.map((term, index) => <div key={term.scope + ':' + term.value}
              className="sv-search-tag" {...optionProps(index, term)} title={term.value}>
              <Clock3 aria-hidden="true" /><span>{term.value}</span>{term.scope === 'path' && <small>路径</small>}
            </div>)}</div>
          </div>}
          {(!!popular?.length || popular === undefined || popular === null) && <div role="group" aria-labelledby={id + '-popular'}>
            <div id={id + '-popular'} className="sv-search-heading">家庭热搜</div>
            {popular?.length ? <div className="sv-search-tags">{popular.map((term, index) => <div key={term.value}
              className="sv-search-tag" {...optionProps(recent.length + index, term)} title={term.value}>
              <Flame aria-hidden="true" /><span>{term.value}</span>
            </div>)}</div> : <p className="sv-search-message" role="status">{popular === null ? '暂不可用' : '读取中…'}</p>}
          </div>}
        </>}
      </div>
      {keyword && <div className="sv-search-panel-footer">
        {!!items.length && <span aria-hidden="true">↑ ↓ · Enter</span>}
        <button type="submit">全部结果<ArrowRight aria-hidden="true" /></button>
      </div>}
    </div>
  </form>
}
