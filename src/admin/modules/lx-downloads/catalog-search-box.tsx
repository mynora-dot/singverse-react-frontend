import { Check, Clock3, Mic, Music2, X } from 'lucide-react'
import { useCallback, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { WorkbenchForm } from '@/components/workbench/fields'
import { AcquireMenu } from './acquire-menu'
import { AcquirePopover } from './acquire-popover'
import { lx, type Track } from './api'
import { displayTrack, searchResults } from './presentation'
import { shortPlatformNames } from './ui'
import { useAcquireWorkspace } from './workspace-context'

const platformChoices = ['all', 'tx', 'wy', 'kg', 'kw', 'mg', 'qs']
const platformName = (code: string) => code === 'all' ? '聚合' : shortPlatformNames[code]
const maxQueryLength = 100
const maxSuggestions = 6
const maxRecent = 3

type Match = { kind: 'song' | 'artist'; title: string; artist?: string; query: string }
type Option = Match | { kind: 'recent'; title: string; query: string }
const optionKey = (option: Option) => `${option.kind}:${option.query}`

function readRecent(key: string): string[] {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(values)) return values.filter((value): value is string => typeof value === 'string' && !!value.trim() && value.length <= maxQueryLength).slice(0, maxRecent)
  } catch { /* Search works without local storage. */ }
  return []
}

export function useCatalogSearchHistory(account: string) {
  const storageKey = 'singverse.admin.lx-search:' + account
  const [recent, setRecent] = useState(() => readRecent(storageKey))
  function remember(keyword: string) {
    const saved = [keyword, ...recent.filter(term => term.toLowerCase() !== keyword.toLowerCase())].slice(0, maxRecent)
    setRecent(saved)
    try { localStorage.setItem(storageKey, JSON.stringify(saved)) }
    catch { /* Keep the current session's history available. */ }
  }
  return [recent, remember] as const
}

function toMatches(tracks: Track[], keyword: string): Match[] {
  const songs = new Map<string, Match>()
  const artists = new Map<string, Match>()
  const words = keyword.toLowerCase().split(/\s+/)
  for (const track of searchResults(tracks, keyword, '', 'all', 'relevance')) {
    const { title, artists: names } = displayTrack(track)
    const query = [title, names[0]].filter(Boolean).join(' ').slice(0, maxQueryLength).trimEnd()
    const key = query.toLowerCase()
    if (title && !songs.has(key)) songs.set(key, { kind: 'song', title, artist: names.join(' / '), query })
    for (const name of names) {
      const normalized = name.toLowerCase()
      if (artists.size >= 2 || artists.has(normalized) || !words.some(word => normalized.includes(word))) continue
      artists.set(normalized, { kind: 'artist', title: name, query: name.slice(0, maxQueryLength) })
    }
  }
  return [...[...songs.values()].slice(0, maxSuggestions - artists.size), ...artists.values()]
}

function Highlight({ text, keyword }: { text: string; keyword: string }) {
  const words = keyword.split(/\s+/).sort((a, b) => b.length - a.length).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return text.split(new RegExp(`(${words.join('|')})`, 'gi')).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)
}

function PlatformIcon({ code }: { code: string }) {
  return code === 'all' ? <span className="sv-acquire-aggregate" aria-hidden="true" />
    : <span className="sv-acquire-platform-dot" data-platform={code} aria-hidden="true" />
}

export function CatalogSearchBox({ query, platform, visible, recent, onChange, onPlatform, onSearch, onClear }: {
  query: string; platform: string; visible: boolean; recent: string[]; onChange: (query: string) => void; onPlatform: (platform: string) => void
  onSearch: (query: string, platform: string) => void; onClear: () => void
}) {
  const { popup, setPopup } = useAcquireWorkspace()
  const id = useId()
  const listId = id + '-suggestions'
  const input = useRef<HTMLInputElement>(null)
  const field = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const pending = useRef<{ request: AbortController; timer: number }>(null)
  const [response, setResponse] = useState<{ draft: string; platform: string; items: Match[] }>()
  const [activeKey, setActiveKey] = useState<string>()
  const keyword = query.trim()
  const requested = visible && popup === 'suggestions' && !!keyword
  const matches = response?.draft === query && response.platform === platform ? response.items : undefined
  const history = recent.filter(value => !matches?.some(match => match.query.toLowerCase() === value.toLowerCase()))
  const options: Option[] = [...(matches ?? []), ...history.map(value => ({ kind: 'recent' as const, title: value, query: value }))]
  const active = options.findIndex(option => optionKey(option) === activeKey)
  const expanded = requested && (!matches || options.length > 0)
  const optionId = (index: number) => `${listId}-${index}`

  const cancel = useCallback(() => {
    if (!pending.current) return
    window.clearTimeout(pending.current.timer)
    pending.current.request.abort()
    pending.current = null
  }, [])

  useLayoutEffect(() => {
    if (!requested || composing.current) return
    const request = new AbortController()
    const timer = window.setTimeout(() => {
      // This endpoint has a fixed page size. Only the first page is needed here.
      void lx.search(keyword, platform, 1, request.signal).then(({ tracks }) => {
        if (!request.signal.aborted) setResponse({ draft: query, platform, items: toMatches(tracks, keyword) })
      }).catch(() => {
        if (!request.signal.aborted) setResponse({ draft: query, platform, items: [] })
      })
    }, 300)
    pending.current = { request, timer }
    return cancel
  }, [cancel, keyword, platform, query, requested])

  useLayoutEffect(() => {
    if (expanded && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, expanded, listId])

  function resetSuggestions() {
    cancel()
    setResponse(undefined)
    setActiveKey(undefined)
  }

  function dismissSuggestions() {
    resetSuggestions()
    setPopup(current => current === 'suggestions' ? null : current)
  }

  function openSuggestions() {
    if (!keyword || composing.current || popup === 'suggestions') return
    resetSuggestions()
    setPopup('suggestions')
  }

  function change(value: string, focused = true) {
    if (value === query && popup === 'suggestions' && focused && !composing.current) return
    resetSuggestions()
    onChange(value)
    const blank = !value.trim()
    if (blank && !composing.current) onClear()
    setPopup(focused && !composing.current && !blank ? 'suggestions' : null)
  }

  function submit(value: string, code = platform) {
    const next = value.trim()
    if (!next || composing.current) return
    dismissSuggestions()
    onSearch(next, code)
  }

  function inputKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (composing.current || event.nativeEvent.isComposing) return
    if (event.keyCode === 229) {
      if (event.key === 'Enter') event.preventDefault()
      return
    }
    if (event.key === 'Enter' && expanded && options[active]) {
      event.preventDefault()
      submit(options[active].query)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!keyword) return
      event.preventDefault()
      if (!requested) { openSuggestions(); return }
      if (options.length) {
        const next = event.key === 'ArrowDown' ? (active + 1) % options.length : active <= 0 ? options.length - 1 : active - 1
        setActiveKey(optionKey(options[next]))
      }
    }
  }

  function renderOption(option: Option, index: number) {
    const Icon = option.kind === 'song' ? Music2 : option.kind === 'artist' ? Mic : Clock3
    return <div key={optionKey(option)} id={optionId(index)} role="option" aria-selected={active === index}
      className="sv-lx-suggestion" onMouseDown={event => event.preventDefault()} onClick={() => submit(option.query)}>
      <span className="sv-lx-suggestion-icon"><Icon aria-hidden="true" /></span>
      <span className="sv-lx-suggestion-label"><strong><Highlight text={option.title} keyword={keyword} /></strong>
        {'artist' in option && option.artist && <small><Highlight text={option.artist} keyword={keyword} /></small>}
      </span>
      {option.kind !== 'recent' && <span className="sv-lx-suggestion-kind">{option.kind === 'artist' ? '歌手' : '单曲'}</span>}
    </div>
  }

  return <WorkbenchForm role="search" aria-label="在线搜歌" className="sv-lx-search" data-acquire-popup="suggestions"
    onSubmit={event => { event.preventDefault(); submit(query) }} onKeyDown={event => {
      if (event.key !== 'Escape' || !requested || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
      event.preventDefault()
      event.stopPropagation()
      dismissSuggestions()
    }}>
    <div ref={field} className="sv-lx-search-field">
      <AcquireMenu kind="platform" label={'搜索平台：' + platformName(platform)} value={<><PlatformIcon code={platform} /><span>{platformName(platform)}</span></>}>
        {close => platformChoices.map(code => <button key={code} type="button" role="menuitemradio" aria-checked={code === platform} tabIndex={-1}
          onClick={() => {
            close()
            if (code === platform) return
            onPlatform(code)
            submit(query, code)
          }}><PlatformIcon code={code} /><span>{platformName(code)}</span>{code === platform && <Check className="size-3.5" aria-hidden="true" />}</button>)}
      </AcquireMenu>
      <span className="sv-lx-search-divider" aria-hidden="true" />
      <input ref={input} type="search" role="combobox" aria-label="歌名 / 歌手" aria-autocomplete="list" aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined} aria-activedescendant={expanded && options[active] ? optionId(active) : undefined}
        autoComplete="off" enterKeyHint="search" spellCheck={false} maxLength={maxQueryLength} value={query} placeholder="歌名 / 歌手"
        onFocus={openSuggestions} onClick={openSuggestions} onChange={event => change(event.currentTarget.value)} onKeyDown={inputKeys}
        onCompositionStart={() => { composing.current = true; dismissSuggestions() }}
        onCompositionEnd={event => { composing.current = false; change(event.currentTarget.value, document.activeElement === event.currentTarget) }} />
      {query && <Button type="button" variant="ghost" size="icon" className="sv-lx-clear" aria-label="清空搜索"
        onClick={() => { input.current?.focus({ preventScroll: true }); change('') }}><X aria-hidden="true" /></Button>}
      <Button type="submit" size="sm" className="sv-lx-submit" disabled={!keyword}>搜索</Button>
    </div>
    {expanded && <AcquirePopover kind="suggestions" anchor={field}>
      {!matches && <p role="status" className="sv-lx-suggestion-loading">联想中…</p>}
      <div id={listId} role="listbox" aria-label="搜索建议" aria-busy={!matches || undefined}>
        {matches?.map(renderOption)}
        {!!history.length && <div role="group" aria-labelledby={id + '-recent'} className="sv-lx-recent">
          <div id={id + '-recent'}>最近搜索</div>
          {options.slice(matches?.length ?? 0).map((option, index) => renderOption(option, (matches?.length ?? 0) + index))}
        </div>}
      </div>
    </AcquirePopover>}
  </WorkbenchForm>
}
