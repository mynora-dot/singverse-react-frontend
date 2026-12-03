import { ArrowUpRight, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useConfirmation } from '@/components/use-confirmation'
import { cn } from '@/lib/utils'
import { useAdminNavigationBlocker } from '../../navigation-blocker'
import type { MediaSong } from '../../songs-api'
import { mediaVerification } from '../background-tasks/share-imports'
import { singleReview } from './api'
import { CandidateList } from './candidate-list'
import { filterCandidates } from './candidate-selection'
import { CoverImage, InlineCoverPicker, type CoverReviewPreview } from './cover-picker'
import { FieldComparison, reviewFieldName } from './field-comparison'
import { fieldInputValue, parseFieldInput, type InlineEdit } from './metadata-editor'
import { ReviewSearch } from './review-search'
import { ReviewSummary } from './review-summary'
import { display, fieldEqual, fieldPresent, savedCoverUrl } from './review-values'
import { reviewChangeOrder, type CoverSelection, type EditableReviewField, type FieldEdit, type SingleReview, type Values } from './single-types'
import type { MetadataCandidate } from './types'
import { useSongReview } from './use-song-review'
import './song-review.css'

const wideReview = '(min-width: 48rem)'

export type { MetadataCandidate } from './types'
type ReviewProps = {
  songId: string
  initialCandidates?: MetadataCandidate[]
  batchId?: string
  itemId?: string
  autoSelectThreshold?: number
  presentation?: 'dialog' | 'drawer' | 'inline'
  leaveRef?: RefObject<(() => Promise<boolean>) | null>
  onClose: () => void
  onApplied: (song: MediaSong) => void
}

function recordingWarning(before: Values, draft: Values) {
  const current = [before.title, before.album].filter(Boolean).join(' ')
  const proposed = [draft.title, draft.album].filter(Boolean).join(' ')
  const live = /\blive\b|现场|演唱会/i
  if (live.test(current) && !live.test(proposed)) return '当前为现场版，候选未标记现场版'
  if (!live.test(current) && live.test(proposed)) return '候选为现场版，当前未标记现场版'
  if (current.includes('伴奏') && !proposed.includes('伴奏')) return '当前为伴奏，候选未标记伴奏'
  return ''
}

function CurrentSong({ values, coverUrl }: { values: Values; coverUrl?: string }) {
  const title = display(values, 'title')
  const artists = display(values, 'artists')
  return <div className="flex min-w-0 items-center gap-2.5">
    <CoverImage src={coverUrl} label="当前歌曲封面" className="size-9 rounded-lg [&_small]:hidden" empty="暂无封面" />
    <div className="min-w-0">
      <p className="truncate text-sm leading-5 font-semibold" title={title}>{title}</p>
      <p className="truncate text-xs leading-4 text-muted-foreground" title={artists}>{artists}</p>
    </div>
  </div>
}

function MediaInfo({ context }: { context: SingleReview }) {
  const { song, values } = context
  const extension = song.relativePath.split(/[\\/]/).at(-1)?.match(/\.([^.]+)$/)?.[1]?.toUpperCase()
  const verification = song.metadata?.stale ? '媒体属性已变化，需重新核验媒体。已保存的歌曲资料继续保留。' : mediaVerification(song.mediaVerification)
  return <div className="sv-review-file-pill flex min-w-0 flex-wrap items-center justify-end rounded-full px-2.5 py-0.5 text-xs" role="group" aria-label="媒体信息">
    <div className="sv-review-media-values flex flex-wrap justify-end text-muted-foreground tabular-nums">
      <span><span className="sr-only">文件格式 </span>{extension || '未知'}</span>
      <span><span className="sr-only">文件大小 </span>{song.fileSize == null ? '未知' : `${(song.fileSize / 1024 ** 2).toFixed(1)} MiB`}</span>
      {fieldPresent(values, 'durationMs') && <span><span className="sr-only">平台时长 </span>{display(values, 'durationMs')}</span>}
    </div>
    <details data-review-disclosure="" className="shrink-0">
      <summary className="flex min-h-6 cursor-pointer list-none items-center gap-1 rounded-full font-medium hover:text-primary focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="sv-review-file-divider text-muted-foreground">·</span>文件位置<ArrowUpRight className="size-3" aria-hidden="true" />
      </summary>
      <div className="absolute end-0 top-full z-30 mt-1 max-h-24 w-full max-w-lg overflow-y-auto rounded-lg border border-border bg-card p-3 text-muted-foreground shadow-md wrap-anywhere">
        <p>{song.sourceName} / {song.relativePath}</p>
        {verification && <p role="status" className="mt-1">{verification}</p>}
      </div>
    </details>
  </div>
}

export function SongReviewDialog(props: ReviewProps) {
  return <SongReview key={props.itemId ?? props.songId} {...props} />
}

function SongReview({ songId, initialCandidates, batchId, itemId, autoSelectThreshold, presentation = 'dialog', leaveRef, onClose, onApplied }: ReviewProps) {
  const state = useSongReview(songId, initialCandidates, autoSelectThreshold)
  const { context, draft, result } = state
  const inline = presentation === 'inline'
  const [panel, setPanel] = useState<'compare' | 'candidates'>('candidates')
  const [edit, setEdit] = useState<InlineEdit | null>(null)
  const [coverOpen, setCoverOpen] = useState(false)
  const [zoom, setZoom] = useState<CoverReviewPreview | null>(null)
  const [uploading, setUploading] = useState(false)
  const [wide, setWide] = useState(() => window.matchMedia(wideReview).matches)
  const navigate = useNavigate()
  const location = useLocation()
  const { confirm, dialog } = useConfirmation()
  const id = useId()
  const dialogTitle = useRef<HTMLHeadingElement>(null)
  const compareTab = useRef<HTMLButtonElement>(null)
  const acceptedLeave = useRef(false)
  const currentCover: CoverSelection | null = typeof context?.values.cover === 'string' && context.values.cover
    ? { kind: 'current', id: 'current', value: context.values.cover, label: '保留当前封面',
        url: savedCoverUrl(songId, context.values.cover, context.song.metadata) } : null
  const draftCover = context && draft && fieldEqual(context.values, draft.values, 'cover') ? currentCover : draft?.cover ?? null
  const candidates = filterCandidates(state.candidates, state.available, state.platforms)
  const pending = !!state.pending.length
  const busy = state.applyBusy
  const editDirty = !!(edit && draft && edit.text !== fieldInputValue(draft.values, edit.field))
  const disposalNeeded = state.dirty || editDirty
  const canSearch = !busy && !pending && !!state.keyword.trim() && !!state.platforms.length
  const coverKeyword = draft ? [draft.values.title, ...(Array.isArray(draft.values.artists) ? draft.values.artists : [])].filter(Boolean).join(' ').slice(0, 200) : state.keyword
  const versionWarning = context && draft?.selected ? recordingWarning(context.values, draft.values) : ''
  const discard = (text: string) => confirm({ title: '有尚未应用的修改', text, accept: '放弃修改', cancel: '继续审核', tone: 'destructive' })

  useEffect(() => {
    const media = window.matchMedia(wideReview)
    const adjust = () => setWide(media.matches)
    adjust()
    if (!media.addEventListener) {
      media.addListener(adjust)
      return () => media.removeListener(adjust)
    }
    media.addEventListener('change', adjust)
    return () => media.removeEventListener('change', adjust)
  }, [])

  useEffect(() => {
    if (draft?.selected || context && !state.available.length) setPanel('compare')
  }, [context, draft?.selected, state.available.length])

  useAdminNavigationBlocker(disposalNeeded || busy ? target => {
    if (acceptedLeave.current || target.path === location.pathname && target.search === location.search) return true
    return !busy && (!disposalNeeded || discard('离开当前审核并放弃尚未应用的草稿？'))
  } : undefined)

  function resetInline() {
    setEdit(null)
    setCoverOpen(false)
    setZoom(null)
  }

  async function canClose() {
    if (busy || uploading || disposalNeeded && !await discard('关闭将放弃当前审核草稿。')) return false
    acceptedLeave.current = true
    return true
  }

  useLayoutEffect(() => {
    if (!leaveRef) return
    leaveRef.current = canClose
    return () => { leaveRef.current = null }
  })

  async function close() {
    if (await canClose()) onClose()
  }

  async function openSettings() {
    if (busy || disposalNeeded && !await discard('前往设置会离开当前审核并放弃草稿。')) return
    acceptedLeave.current = true
    const params = new URLSearchParams(location.search)
    if (inline) params.set('detailTab', 'review')
    const returnTo = location.pathname + (params.size ? '?' + params : '') + location.hash
    void navigate('/system/music-platforms?' + new URLSearchParams({ returnTo }))
  }

  async function reload() {
    if (busy || disposalNeeded && !await discard('重新加载会放弃草稿，并读取最新歌曲数据。')) return
    resetInline()
    state.reload()
  }

  async function search(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (!canSearch || (state.manual || editDirty) && !await discard('重新匹配会替换候选和已编辑的草稿。')) return
    resetInline()
    setPanel('candidates')
    state.search()
  }

  async function choose(candidate: MetadataCandidate | null) {
    if (busy || (state.manual || editDirty) && !await discard('切换候选会替换已编辑的草稿和封面选择。')) return
    resetInline()
    state.choose(candidate)
    setPanel('compare')
    if (!candidate) requestAnimationFrame(() => document.getElementById(id + '-changes')?.focus({ preventScroll: true }))
    else if (!wide) requestAnimationFrame(() => compareTab.current?.focus({ preventScroll: true }))
  }

  function focusField(field: EditableReviewField) {
    requestAnimationFrame(() => (document.getElementById(id + '-' + field + '-edit') ?? document.getElementById(id + '-changes'))?.focus())
  }

  function commitEdit(returnFocus = false): FieldEdit | false | undefined {
    if (!edit || !draft) return
    const { field, text } = edit
    if (text === fieldInputValue(draft.values, field)) {
      setEdit(null)
      if (returnFocus) focusField(field)
      return
    }
    const parsed = parseFieldInput(field, text)
    if ('error' in parsed) {
      setEdit({ ...edit, error: parsed.error })
      if (returnFocus) document.getElementById(id + '-' + field + '-edit-input')?.focus()
      return false
    }
    setEdit(null)
    if (returnFocus) focusField(field)
    const fieldEdit = { field, value: parsed.value }
    state.saveField(fieldEdit)
    return fieldEdit
  }

  function startEdit(field: EditableReviewField) {
    if (!draft || busy || commitEdit() === false) return
    state.beginEditing()
    setPanel('compare')
    setEdit({ field, text: fieldInputValue(draft.values, field) })
  }

  function closeZoom() {
    setZoom(null)
    zoom?.opener.focus()
  }

  function toggleCover() {
    if (coverOpen) {
      setCoverOpen(false)
      return
    }
    state.beginEditing()
    setCoverOpen(true)
    requestAnimationFrame(() => document.getElementById(id + '-cover-picker')?.scrollIntoView({ block: 'nearest' }))
  }

  function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 'compare' : event.key === 'End' ? 'candidates' : panel === 'candidates' ? 'compare' : 'candidates'
    setPanel(next)
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-review-tab="${next}"]`)?.focus()
  }

  async function apply() {
    if (!context || uploading) return
    const pendingEdit = commitEdit(true)
    if (pendingEdit === false) return
    const applied = await state.submit(batchId && itemId
      ? (_id, input) => singleReview.applyBatch(batchId, itemId, input)
      : singleReview.apply, pendingEdit)
    if (!applied) return
    const old = context.song.metadata
    const next = applied.metadata
    const metadata = next ? { ...old, ...next, variant: next.variant ? { ...old?.variant, ...next.variant } : old?.variant } : old
    onApplied({ ...context.song, metadata })
  }

  const appliedNames = draft ? reviewChangeOrder.filter(field => state.changed.includes(field))
    .map(field => reviewFieldName(field, draft.values)).join('、') : ''
  const appliedSummary = appliedNames ? `将更新：${appliedNames}` : ''
  const isDrawer = presentation === 'drawer'
  const header = inline ? (
    context && draft && !result ? <div className="grid min-w-0 gap-2">
      <ReviewSearch
        keyword={state.keyword} platforms={state.platforms} available={state.available}
        pending={state.pending} progress={state.progress} blocked={busy} settingsError={state.settingsError}
        onKeyword={state.setKeyword} onPlatforms={state.setPlatforms} onSearch={search} onSettings={openSettings} />
    </div> : null
  ) : (<div className="grid min-w-0 gap-2">
          <DialogHeader className="relative min-h-9 flex-row items-center justify-between gap-3 pr-0">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <DialogTitle ref={dialogTitle} tabIndex={-1} className="shrink-0 text-base font-semibold outline-none">核对歌曲信息</DialogTitle>
              <DialogDescription className="sr-only">查找歌曲，核对歌名、歌手等信息，再保存所选修改。</DialogDescription>
              {context && draft && !result && (
                <>
                  <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-border sm:block" />
                  <div className="hidden min-w-0 sm:block"><CurrentSong values={context.values} coverUrl={currentCover?.url} /></div>
                </>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {context && draft && !result && <MediaInfo context={context} />}
              {!busy && <Button type="button" size="icon" variant="ghost" className="size-8 rounded-full text-muted-foreground hover:text-foreground"
                aria-label="关闭" onClick={() => void close()}><X aria-hidden="true" /></Button>}
            </div>
          </DialogHeader>
          {context && draft && !result && <div className="sm:hidden"><CurrentSong values={context.values} coverUrl={currentCover?.url} /></div>}
          {context && draft && !result && <ReviewSearch
            keyword={state.keyword} platforms={state.platforms} available={state.available}
            pending={state.pending} progress={state.progress} blocked={busy} settingsError={state.settingsError}
            onKeyword={state.setKeyword} onPlatforms={state.setPlatforms} onSearch={search} onSettings={openSettings} />}
        </div>)
  const footer = result ? <Button type="button" size="sm" variant="outline" onClick={close}>完成</Button> : <>
          <p className="me-auto line-clamp-2 min-w-0 flex-1 text-xs leading-4 text-muted-foreground wrap-anywhere sm:text-sm"
            role="status" title={appliedSummary || undefined}>{appliedSummary}</p>
          <div className="flex shrink-0 gap-2">
            <Button type="button" size="sm" variant="outline" className="px-2.5 sm:px-4" disabled={busy} onClick={close}>取消</Button>
            <Button type="button" size="sm" className="px-2.5 sm:px-4" disabled={busy || uploading || !state.changed.length} onClick={() => void apply()}>
              {busy ? '正在保存…' : `保存 ${state.changed.length} 项修改`}
            </Button>
          </div>
        </>
  const body = <>
        {result ? <ReviewSummary result={result} songId={songId} /> : <div className="flex min-h-0 min-w-0 flex-auto flex-col">
          {state.loading && <div role="status" aria-label="正在读取当前歌曲" className="grid flex-1 grid-cols-1 gap-4 p-6 md:grid-cols-[310px_minmax(0,1fr)]">
            <div className="grid content-start gap-2.5" aria-hidden="true">
              {Array.from({ length: 6 }, (_, i) => <div key={i} className="flex items-center gap-2.5 py-1">
                <div className="sv-skeleton sv-skeleton-cover size-8" />
                <div className="grid flex-1 gap-1.5"><div className="sv-skeleton sv-skeleton-line h-3 w-3/4" /><div className="sv-skeleton sv-skeleton-line h-2.5 w-1/2 opacity-70" /></div>
              </div>)}
            </div>
            <div className="grid content-start gap-3" aria-hidden="true">
              {Array.from({ length: 4 }, (_, i) => <div key={i} className="sv-skeleton h-14 rounded-xl" />)}
            </div>
          </div>}
          {state.error && <Alert variant="destructive" className="mx-6 my-1 px-2 py-1.5">
            <AlertDescription className="flex flex-wrap items-center gap-x-2 text-xs">
              <span>{state.error}</span><Button type="button" variant="ghost" size="sm" onClick={reload} disabled={busy}>重新加载歌曲</Button>
            </AlertDescription>
          </Alert>}
          {context && draft && <>
            {state.searchError ? <Alert variant="destructive" className="mx-6 my-1 px-2 py-1">
              <AlertDescription className="flex flex-wrap items-center gap-x-2 text-xs">
                <strong>平台请求失败</strong><span>{state.searchError}</span>
                <Button type="button" variant="ghost" size="sm" disabled={!canSearch} onClick={() => void search()}>重试搜索</Button>
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => startEdit('title')}>手工编辑</Button>
              </AlertDescription>
            </Alert> : state.warning && <p role="status" className="max-h-12 shrink-0 overflow-y-auto px-6 py-1 text-xs text-muted-foreground wrap-anywhere">{state.warning}</p>}
            {!wide && <div className="flex shrink-0 gap-1 border-b border-border px-6" role="tablist" aria-label="歌曲信息" onKeyDown={navigateTabs}>
              <Button ref={compareTab} id={id + '-compare-tab'} type="button" role="tab" data-review-tab="compare" aria-controls={id + '-compare'}
                aria-selected={panel === 'compare'} tabIndex={panel === 'compare' ? 0 : -1} variant="ghost" size="sm"
                className="rounded-none border-b-2 border-transparent px-2 aria-selected:border-primary aria-selected:text-primary" onClick={() => setPanel('compare')}>核对与编辑</Button>
              <Button id={id + '-candidates-tab'} type="button" role="tab" data-review-tab="candidates" aria-controls={id + '-candidates'}
                aria-selected={panel === 'candidates'} tabIndex={panel === 'candidates' ? 0 : -1} variant="ghost" size="sm"
                className="rounded-none border-b-2 border-transparent px-2 aria-selected:border-primary aria-selected:text-primary" onClick={() => setPanel('candidates')}>查找歌曲</Button>
            </div>}
            <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[330px_minmax(0,1fr)]">
              <section id={id + '-candidates'} role={wide ? undefined : 'tabpanel'}
                aria-labelledby={wide ? undefined : id + '-candidates-tab'} aria-label={wide ? '歌曲搜索结果' : undefined}
                className={cn('sv-review-candidate-pane flex min-h-0 min-w-0 flex-col', wide && 'border-e border-border/70', !wide && panel !== 'candidates' && 'hidden')}>
                <CandidateList candidates={candidates} total={state.candidates.length} selected={draft.selected?.id} busy={busy}
                  pending={pending} searched={state.searched} searchError={!!state.searchError} hasPlatforms={!!state.available.length}
                  onSelect={choose} onSettings={openSettings} onEdit={() => startEdit('title')} />
              </section>
              <section id={id + '-compare'} role={wide ? undefined : 'tabpanel'}
                aria-labelledby={wide ? undefined : id + '-compare-tab'} aria-label={wide ? '核对与编辑歌曲信息' : undefined}
                className={cn('sv-review-field-pane flex min-h-0 min-w-0 flex-col', !wide && panel !== 'compare' && 'hidden')}>
                <FieldComparison idPrefix={id} before={context.values} draft={draft} currentCover={currentCover} draftCover={draftCover}
                  coverOpen={coverOpen} zoom={zoom} lyricsState={state.lyricsState} lyricsError={state.lyricsError}
                  versionWarning={versionWarning} busy={busy} edit={edit}
                  onEdit={startEdit} onEditInput={text => setEdit(current => current && { ...current, text, error: undefined })} onCommit={commitEdit}
                  onChecked={state.setChecked} onCoverToggle={toggleCover} onZoom={setZoom} onCloseZoom={closeZoom}
                  onRetryLyrics={state.reloadLyrics} onClearCandidate={() => void choose(null)}
                  coverPicker={coverOpen && <InlineCoverPicker id={id + '-cover-picker'} songId={songId} fingerprint={context.fingerprint}
                    keyword={coverKeyword} candidates={candidates} providers={state.platforms} current={currentCover}
                    selection={draftCover} disabled={busy} onUploadBusy={setUploading}
                    onSelect={cover => { setZoom(null); state.saveCover(cover) }} />} />
              </section>
            </div>
          </>}
        </div>}
  </>

  if (inline) return <section className="sv-song-review sv-song-review--inline flex min-h-0 flex-1 flex-col" aria-label="对比不同平台的歌曲信息">
    {header && <div className="min-w-0 shrink-0 border-b border-(--border-subtle) pb-2.5">{header}</div>}
    {body}
    <footer className="sv-glass-panel sticky bottom-0 z-10 mt-auto flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-2 border-t border-(--border-subtle) px-2 py-2.5">{footer}</footer>
    {dialog}
  </section>

  return (
    <Dialog open onOpenChange={open => { if (!open) void close() }}>
      <DialogContent scrollBody={result ? undefined : false} showCloseButton={false}
        onOpenAutoFocus={event => {
          if (!dialogTitle.current) return
          event.preventDefault()
          dialogTitle.current.focus({ preventScroll: true })
        }}
        onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => {
          if (busy) { event.preventDefault(); return }
          if (edit) { event.preventDefault(); setEdit(null); focusField(edit.field); return }
          if (zoom) { event.preventDefault(); closeZoom(); return }
          const details = document.activeElement?.closest<HTMLDetailsElement>('details[data-review-disclosure][open]')
          if (details) { event.preventDefault(); details.open = false; details.querySelector('summary')?.focus(); return }
          if (coverOpen) { event.preventDefault(); setCoverOpen(false); document.getElementById(id + '-cover-toggle')?.focus() }
        }}
        className={cn('sv-song-review max-h-[92dvh]', result ? 'max-w-3xl' : isDrawer
          ? 'top-0 right-0 left-auto h-dvh max-h-dvh w-[min(980px,76vw)] max-sm:w-screen max-w-none translate-none rounded-none border-0 border-l border-(--border-subtle)'
          : 'sv-song-review--workspace h-[calc(100dvh-1rem)] max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-[85rem] sm:h-[92dvh] sm:max-h-[92dvh] sm:w-[calc(100%-2rem)]')}
        header={header} footer={footer}>
        {body}
        {dialog}
      </DialogContent>
    </Dialog>
  )
}
