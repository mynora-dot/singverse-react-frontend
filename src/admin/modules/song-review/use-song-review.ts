import { useEffect, useRef, useState } from 'react'
import { requestId } from '@/lib/request-id'
import { highSimilarityCandidate } from './candidate-selection'
import { reviewPlatforms, singleReview } from './api'
import { candidateCover, candidateValues, equal, fieldEqual, fieldPresent, present } from './review-values'
import { editableReviewFields, reviewFields, type CoverSelection, type LyricsState, type ReviewApply, type ReviewEdits, type ReviewField, type ReviewResult, type SingleReview, type Values } from './single-types'
import { metadataDefaults, providerNames, type MetadataCandidate, type MusicProvider, type SearchResult } from './types'

type Draft = {
  selected: MetadataCandidate | null
  values: Values
  edits: ReviewEdits
  cover: CoverSelection | null
  checked: ReviewField[]
  automatic: boolean
  initialFields: string
}

function newDraft(before: Values, selected: MetadataCandidate | null = null, automatic = false): Draft {
  const values = selected ? candidateValues(selected) : structuredClone(before)
  const checked = selected ? reviewFields.filter(field => field !== 'lyrics' && !fieldPresent(before, field) && fieldPresent(values, field)) : []
  return { selected, values, edits: {}, cover: selected ? candidateCover(selected) : null, checked, automatic, initialFields: JSON.stringify(checked) }
}

const errorMessage = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback

export function useSongReview(songId: string, initialCandidates?: MetadataCandidate[], thresholdOverride?: number) {
  const [context, setContext] = useState<SingleReview | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [keyword, setKeyword] = useState('')
  const [platforms, setPlatforms] = useState<MusicProvider[]>([])
  const [available, setAvailable] = useState<MusicProvider[]>([])
  const [threshold, setThreshold] = useState<number>(metadataDefaults.threshold)
  const [settingsError, setSettingsError] = useState(false)
  const [loading, setLoading] = useState(true)
  const [searched, setSearched] = useState(false)
  const [candidates, setCandidates] = useState<MetadataCandidate[]>([])
  const [pending, setPending] = useState<MusicProvider[]>([])
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [warning, setWarning] = useState('')
  const [searchError, setSearchError] = useState('')
  const [error, setError] = useState('')
  const [applyBusy, setApplyBusy] = useState(false)
  const [result, setResult] = useState<ReviewResult | null>(null)
  const [lyricsState, setLyricsState] = useState<LyricsState>('IDLE')
  const [lyricsError, setLyricsError] = useState('')
  const [lyricsTurn, setLyricsTurn] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const lifetime = useRef<AbortController>(null)
  const search = useRef<AbortController>(null)
  const lyricsRequest = useRef<AbortController>(null)
  const apply = useRef<{ signature: string; input: ReviewApply }>(null)
  const applying = useRef(false)
  const selectionVersion = useRef(0)
  const chosen = useRef<MetadataCandidate | null>(null)
  const draftCandidate = draft?.selected
  const draftSongId = context?.song.id
  const changed = context && draft ? reviewFields.filter(field => draft.checked.includes(field) && fieldPresent(draft.values, field) && !fieldEqual(context.values, draft.values, field)) : []
  const dirty = !!draft && !!context && !result &&
    (changed.length > 0 || Object.keys(draft.edits).length > 0) &&
    (!draft.automatic || JSON.stringify(draft.checked) !== draft.initialFields || Object.keys(draft.edits).length > 0 ||
      !!draft.cover && (draft.cover.kind !== 'candidate' || draft.cover.id !== draft.selected?.id || draft.cover.quality !== 'ORIGINAL'))

  function choose(candidate: MetadataCandidate | null, before: Values, automatic = false) {
    selectionVersion.current++
    chosen.current = candidate
    lyricsRequest.current?.abort()
    setDraft(newDraft(before, candidate, automatic))
    if (candidate) setLyricsTurn(value => value + 1)
    setError('')
    setResult(null)
    apply.current = null
  }

  function stopSearch() {
    search.current?.abort()
    search.current = null
    setPending([])
  }

  async function findCandidates(before: Values, query: string, enabled: MusicProvider[], minimum: number) {
    if (search.current || !query.trim() || !enabled.length || applying.current) return
    const selected = [...new Set(enabled)]
    const controller = new AbortController()
    search.current = controller
    const { signal } = controller
    const responses = new Map<MusicProvider, SearchResult>()
    const failures = new Map<MusicProvider, string>()
    choose(null, before)
    const version = selectionVersion.current
    setSearched(true)
    setCandidates([])
    setPending(selected)
    setProgress({ done: 0, total: selected.length })
    setWarning('')
    setSearchError('')
    let top: MetadataCandidate[] = []
    await Promise.all(selected.map(async platform => {
      try {
        const response = await reviewPlatforms.search(songId, query.trim(), platform, signal)
        if (!signal.aborted) responses.set(platform, response)
      } catch (error) {
        if (!signal.aborted) failures.set(platform, errorMessage(error, '搜索失败'))
      }
      if (signal.aborted) return
      const unique = new Map<string, MetadataCandidate>()
      for (const item of selected.flatMap(key => responses.get(key)?.candidates ?? [])) {
        if (!unique.has(item.id)) unique.set(item.id, item)
      }
      top = [...unique.values()].sort((a, b) => b.score - a.score).slice(0, 10)
      if (chosen.current && !top.some(item => item.id === chosen.current?.id)) top.splice(9, 1, chosen.current)
      const notices = selected.flatMap(key => failures.has(key)
        ? [`${providerNames[key]}：${failures.get(key)}`]
        : (responses.get(key)?.errors ?? []).map(item => `${providerNames[item.provider]}：${item.message}`))
      setCandidates(top)
      setWarning(notices.join('；'))
      setPending(items => items.filter(item => item !== platform))
      setProgress({ done: responses.size + failures.size, total: selected.length })
    }))
    if (signal.aborted) return
    search.current = null
    if (!responses.size) setSearchError(selected.length === 1 ? failures.get(selected[0]!) ?? '搜索失败' : '所选平台均暂时不可用，请更换平台或稍后重试')
    if (version === selectionVersion.current) {
      const best = highSimilarityCandidate(top, minimum)
      if (best) choose(best, before, true)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    lifetime.current = controller
    setLoading(true)
    setContext(null)
    setDraft(null)
    setCandidates([])
    setProgress({ done: 0, total: 0 })
    setError('')
    setWarning('')
    setSearchError('')
    setSearched(false)
    setAvailable([])
    setPlatforms([])
    setSettingsError(false)
    setResult(null)
    apply.current = null
    applying.current = false
    setApplyBusy(false)
    stopSearch()
    void Promise.allSettled([singleReview.load(songId, signal), reviewPlatforms.settings(signal)]).then(([loaded, settings]) => {
      if (signal.aborted) return
      const selected = settings.status === 'fulfilled' && settings.value.enabled ? settings.value.providers : []
      const minimum = thresholdOverride ?? (settings.status === 'fulfilled' ? settings.value.threshold : metadataDefaults.threshold)
      setSettingsError(settings.status === 'rejected')
      setAvailable(selected)
      setPlatforms(selected)
      setThreshold(minimum)
      setLoading(false)
      if (loaded.status === 'rejected') {
        setError(errorMessage(loaded.reason, '读取歌曲失败'))
        return
      }
      const { values } = loaded.value
      const query = [values.title, ...(Array.isArray(values.artists) ? values.artists : [])].filter(Boolean).join(' ').slice(0, 200)
      setContext(loaded.value)
      setKeyword(query)
      const best = initialCandidates ? highSimilarityCandidate(initialCandidates, minimum) : null
      choose(best, values, !!best)
      if (initialCandidates) {
        setCandidates(initialCandidates)
        setSearched(true)
      } else if (selected.length && query) void findCandidates(values, query, selected, minimum)
    })
    return () => {
      controller.abort()
      search.current?.abort()
      search.current = null
    }
    // Candidate snapshots seed a newly opened review. Batch refreshes must not replace an open draft.
  }, [songId, attempt])

  useEffect(() => {
    setLyricsState('IDLE')
    setLyricsError('')
    if (!draftCandidate || !draftSongId || result) return
    const controller = new AbortController()
    lyricsRequest.current = controller
    const { signal } = controller
    setLyricsState('LOADING')
    void singleReview.lyrics(draftSongId, draftCandidate.id, signal).then(response => {
      if (signal.aborted) return
      setDraft(current => current?.selected?.id === draftCandidate.id ? { ...current, values: { ...current.values, lyrics: response.lyrics } } : current)
      setLyricsState(response.status)
    }, error => {
      if (signal.aborted) return
      setLyricsError(errorMessage(error, '歌词获取失败'))
      setLyricsState('ERROR')
    })
    return () => {
      controller.abort()
      lyricsRequest.current = null
    }
  }, [draftCandidate, draftSongId, lyricsTurn, result])

  function setChecked(field: ReviewField, checked: boolean) {
    selectionVersion.current++
    setDraft(current => current && ({
      ...current, checked: checked ? [...new Set([...current.checked, field])] : current.checked.filter(item => item !== field),
    }))
  }

  function saveValues(values: Values) {
    if (!context) return
    selectionVersion.current++
    setDraft(current => {
      if (!current) return current
      const base = current.selected ? candidateValues(current.selected) : context.values
      const next = { ...current, values: { ...current.values }, edits: { ...current.edits }, checked: [...current.checked] }
      for (const field of editableReviewFields) {
        if (equal(current.values[field], values[field])) continue
        next.values[field] = values[field]
        if (equal(base[field], values[field])) delete next.edits[field]
        else next.edits[field] = values[field]
        if (present(values[field]) && !next.checked.includes(field)) next.checked.push(field)
      }
      return next
    })
    apply.current = null
    setError('')
  }

  function saveCover(cover: CoverSelection) {
    selectionVersion.current++
    setDraft(current => current && ({
      ...current, cover, values: { ...current.values, cover: cover.value }, checked: [...new Set([...current.checked, 'cover' as const])],
    }))
    apply.current = null
    setError('')
  }

  async function submit(execute: (id: string, input: ReviewApply) => Promise<ReviewResult>) {
    if (!context || !draft || !changed.length || applying.current) return undefined
    const controller = lifetime.current
    stopSearch()
    const { selected, cover, edits } = draft
    const input = {
      fingerprint: context.fingerprint, version: context.version, candidateId: selected?.id ?? null, fields: changed, edits,
      coverCandidateId: cover?.kind === 'candidate' ? cover.id : null,
      coverAssetId: cover?.kind === 'asset' ? cover.id : null,
      ...(cover?.kind === 'candidate' ? { coverQuality: cover.quality ?? 'ORIGINAL' } : {}),
    } satisfies Omit<ReviewApply, 'requestId'>
    const signature = JSON.stringify(input)
    if (apply.current?.signature !== signature) apply.current = { signature, input: { ...input, requestId: requestId() } }
    applying.current = true
    setApplyBusy(true)
    setError('')
    try {
      const applied = await execute(context.song.id, apply.current.input)
      if (controller?.signal.aborted) return undefined
      setResult(applied)
      return applied
    } catch (error) {
      if (!controller?.signal.aborted) setError(errorMessage(error, '应用失败，请重试'))
      return undefined
    } finally {
      if (!controller?.signal.aborted) {
        applying.current = false
        setApplyBusy(false)
      }
    }
  }

  return {
    context, draft, keyword, setKeyword, available, platforms, setPlatforms, candidates, pending, progress, warning,
    settingsError, loading, searched, searchError, error, applyBusy, result, lyricsState, lyricsError, changed, dirty,
    reload: () => setAttempt(value => value + 1),
    reloadLyrics: () => { if (!applying.current) setLyricsTurn(value => value + 1) },
    beginEditing: () => selectionVersion.current++,
    choose: (candidate: MetadataCandidate | null) => { if (context) choose(candidate, context.values) },
    search: () => { if (context) void findCandidates(context.values, keyword, platforms.filter(item => available.includes(item)), threshold) },
    setChecked, saveValues, saveCover, submit,
  }
}
