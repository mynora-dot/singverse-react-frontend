import { BadgeCheck, ChevronDown, Image, Search, SquarePen } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useConfirmation } from '@/components/use-confirmation'
import { cn } from '@/lib/utils'
import { useAdminNavigationBlocker } from '../../navigation-blocker'
import { fieldClass } from '../../password-recovery'
import type { MediaSong } from '../../songs-api'
import { mediaVerification } from '../background-tasks/share-imports'
import { providerIcons } from '../music-platforms/icons'
import { reviewPlatforms, singleReview } from './api'
import { candidateDetails, hasCloseAlternative } from './candidate-selection'
import { CoverImage, CoverPicker } from './cover-picker'
import { MetadataEditor } from './metadata-editor'
import { candidateValues, display, fieldEqual, fieldPresent } from './review-values'
import { reviewFields, type CoverSelection, type ReviewField, type ReviewResult, type Values } from './single-types'
import { fieldNames, providerNames, type MetadataCandidate, type MusicProvider } from './types'
import { useSongReview } from './use-song-review'

const wideReviewLayout = '(min-width: 40rem)'

export type { MetadataCandidate } from './types'
type ReviewProps = {
  songId: string
  initialCandidates?: MetadataCandidate[]
  batchId?: string
  itemId?: string
  autoSelectThreshold?: number
  presentation?: 'dialog' | 'drawer'
  onClose: () => void
  onApplied: (song: MediaSong) => void
}

function FieldValue({ field, values, label, image, retry, onImageFailure }: {
  field: ReviewField; values: Values; label: string; image?: string; retry?: number; onImageFailure?: () => void
}) {
  if (field === 'cover') return <CoverImage src={image} label={label} className="size-16 rounded-md" empty="暂无封面" retryable retry={retry} onFailure={onImageFailure} />
  if (field !== 'lyrics' || !fieldPresent(values, 'lyrics')) return <span className="wrap-anywhere">{display(values, field)}</span>
  const format = values.lyrics?.timing === 'none' ? '纯文本歌词' : '同步歌词'
  return <details>
    <summary className="min-h-8 py-1" aria-label={`${label}，${format}`}>{format}</summary>
    <div className="max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere" role="region" aria-label={label} tabIndex={0}>{display(values, field)}</div>
  </details>
}

function recordingWarning(before: Values, draft: Values) {
  const current = [before.title, before.album].filter(Boolean).join(' ')
  const proposed = [draft.title, draft.album].filter(Boolean).join(' ')
  const live = /\blive\b|现场|演唱会/i
  if (live.test(current) && !live.test(proposed)) return '当前歌名包含现场版本，候选未标记现场版。请核对录音版本后再应用。'
  if (!live.test(current) && live.test(proposed)) return '候选标记为现场 / 演唱会版本，当前资料未标记。请核对录音版本后再应用。'
  if (current.includes('伴奏') && !proposed.includes('伴奏')) return '当前歌名包含伴奏版本，候选未标记伴奏。请核对候选，保留正确的版本信息。'
  return ''
}

function focusCandidate(event: KeyboardEvent<HTMLUListElement>) {
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
  const index = buttons.findIndex(button => button === document.activeElement)
  if (index < 0) return
  event.preventDefault()
  const last = buttons.length - 1
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? last
    : event.key === 'ArrowDown' ? Math.min(last, index + 1) : Math.max(0, index - 1)
  buttons[target]?.focus()
}

function savedCoverUrl(songId: string, value: string, metadata: MediaSong['metadata']) {
  const version = [value, metadata?.fieldStates?.cover?.revision, metadata?.origins?.cover?.appliedAt].filter(Boolean).join('|')
  return reviewPlatforms.songCover(songId, version)
}

function ReviewSummary({ result, songId }: { result: ReviewResult; songId: string }) {
  const [coverFailed, setCoverFailed] = useState(false)
  const cover = result.after.cover
  let asset: string | undefined
  if (typeof cover === 'string' && cover) {
    asset = cover.startsWith('asset:') ? singleReview.assetUrl(cover.slice(6)) : savedCoverUrl(songId, cover, result.metadata)
  }
  return (
    <section className="grid gap-4" role="status">
      <h2 className="flex items-center gap-2 text-xl font-semibold"><BadgeCheck className="size-6 text-primary" aria-hidden="true" />歌曲资料已应用成功</h2>
      <p>本次更新 {result.updated.length} 项，跳过 {result.skipped.length} 项，保留 {result.retained.length} 项。</p>
      <table className="w-full table-fixed text-left text-sm">
        <thead className="bg-muted"><tr><th className="w-1/5 p-2">字段</th><th className="p-2">应用前</th><th className="p-2">应用后</th></tr></thead>
        <tbody>{result.updated.map(field => <tr key={field} className="border-b border-border">
          <th className="p-2 align-top" scope="row">{fieldNames[field]}</th>
          <td className="p-2 align-top">{field === 'cover' ? display(result.before, field) : <FieldValue field={field} values={result.before} label="应用前的歌词" />}</td>
          <td className="p-2 align-top">{field === 'cover' && asset ? <>
            {!coverFailed && <img src={asset} alt="已实际应用的歌曲封面" className="mb-1 size-16 rounded-md object-cover" onError={() => setCoverFailed(true)} />}
            <span>{coverFailed ? '封面已应用，图片暂不可预览' : '封面已应用'}</span>
          </> : <FieldValue field={field} values={result.after} label="已应用的歌词" />}</td>
        </tr>)}</tbody>
      </table>
      {!!result.skipped.length && <p className="text-sm">跳过（无变化或无值）{result.skipped.map(field => fieldNames[field]).join('、')}</p>}
      <p className="text-sm">保留 {result.retained.map(field => fieldNames[field]).join('、') || '无'}。媒体文件未修改。</p>
    </section>
  )
}

export function SongReviewDialog(props: ReviewProps) {
  return <SongReview key={props.itemId ?? props.songId} {...props} />
}

function SongReview({ songId, initialCandidates, batchId, itemId, autoSelectThreshold, presentation = 'dialog', onClose, onApplied }: ReviewProps) {
  const state = useSongReview(songId, initialCandidates, autoSelectThreshold)
  const { context, draft, result } = state
  const [panel, setPanel] = useState<'compare' | 'candidates'>('candidates')
  const [metadataOpen, setMetadataOpen] = useState(false)
  const [coverOpen, setCoverOpen] = useState(false)
  const [coverRetry, setCoverRetry] = useState(0)
  const [coverFailed, setCoverFailed] = useState(false)
  const [wide, setWide] = useState(() => window.matchMedia(wideReviewLayout).matches)
  const navigate = useNavigate()
  const location = useLocation()
  const { confirm, dialog } = useConfirmation()
  const tabId = useId()
  const compareTab = useRef<HTMLButtonElement>(null)
  const acceptedLeave = useRef(false)
  const currentCover: CoverSelection | null = typeof context?.values.cover === 'string' && context.values.cover
    ? { kind: 'current', id: 'current', value: context.values.cover, label: '保留当前封面',
        url: savedCoverUrl(songId, context.values.cover, context.song.metadata) } : null
  const draftCoverUrl = context && draft && fieldEqual(context.values, draft.values, 'cover') ? currentCover?.url : draft?.cover?.url
  const previewCover = state.changed.includes('cover') ? draft?.cover?.url : currentCover?.url
  const file = context?.song
  const fileExtension = file?.relativePath.split('/').at(-1)?.match(/\.([^.]+)$/)?.[1]?.toUpperCase()
  const fileStatus = file?.metadata?.stale
    ? '媒体属性已变化，需重新核验媒体。已保存的歌曲资料继续保留。'
    : mediaVerification(file?.mediaVerification)
  const warning = context && draft?.selected ? recordingWarning(context.values, draft.values) : ''
  const manualDraft = !!draft && (Object.keys(draft.edits).length > 0 || !!draft.cover &&
    (draft.cover.kind !== 'candidate' || draft.cover.id !== draft.selected?.id || draft.cover.quality === 'HIGH'))
  const coverKeyword = draft ? [draft.values.title, ...(Array.isArray(draft.values.artists) ? draft.values.artists : [])].filter(Boolean).join(' ').slice(0, 200) : state.keyword
  const platforms = Object.keys(providerNames) as MusicProvider[]
  const busy = state.applyBusy
  const scopeLabel = !state.available.length ? '平台未启用'
    : !state.platforms.length ? '请选择查询平台'
      : state.platforms.length === state.available.length ? '全部已启用平台'
        : state.platforms.length === 1 ? providerNames[state.platforms[0]!] : `已选 ${state.platforms.length} 个平台`
  const canSearch = !busy && !state.pending.length && !!state.keyword.trim() && state.platforms.some(platform => state.available.includes(platform))
  const discard = (message: string) => confirm({ title: '有尚未应用的修改', text: message, accept: '放弃修改', cancel: '继续审核', tone: 'destructive' })
  const closeDraft = (message: string) => !state.dirty || discard(message)
  const isDrawer = presentation === 'drawer'
  const tabbed = !isDrawer && !wide
  const SearchDisclosure = isDrawer ? 'details' : 'div'
  const platformOptions = <fieldset className="flex flex-wrap gap-x-3">
    <legend className="text-sm font-medium">查询平台</legend>
    {platforms.map(platform => <label key={platform} className="flex min-h-9 items-center gap-1.5 text-sm">
      <input type="checkbox" checked={state.platforms.includes(platform)} disabled={!state.available.includes(platform) || !!state.pending.length || busy}
        onChange={event => state.setPlatforms(event.target.checked ? [...state.platforms, platform] : state.platforms.filter(item => item !== platform))} />
      <img src={providerIcons[platform]} width={16} height={16} alt="" />{providerNames[platform]}{!state.available.includes(platform) && <small>（未启用）</small>}
    </label>)}
  </fieldset>

  useEffect(() => {
    const query = window.matchMedia(wideReviewLayout)
    const update = () => setWide(query.matches)
    update()
    if (!query.addEventListener) {
      query.addListener(update)
      return () => query.removeListener(update)
    }
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    if (context && !state.available.length) setPanel('compare')
  }, [context, state.available.length])
  useEffect(() => {
    if (!draft?.selected) return
    setPanel('compare')
    compareTab.current?.focus({ preventScroll: true })
  }, [draft?.selected, isDrawer])

  useAdminNavigationBlocker(state.dirty || busy ? target => {
    if (acceptedLeave.current) return true
    if (target.path === location.pathname && target.search === location.search) return true
    return !busy && closeDraft('离开当前审核并放弃尚未应用的草稿？')
  } : undefined)

  async function close() {
    if (busy || !await closeDraft('关闭将放弃当前审核草稿。已上传但未应用的图片会在过期后清理。')) return
    acceptedLeave.current = true
    onClose()
  }

  async function openSettings() {
    if (busy || !await closeDraft('前往设置会离开当前审核并放弃草稿。')) return
    acceptedLeave.current = true
    const returnTo = location.pathname + location.search + location.hash
    void navigate('/system/music-platforms?' + new URLSearchParams({ returnTo }))
  }

  async function reload() {
    if (!busy && await closeDraft('重新加载会放弃草稿，并读取最新歌曲数据。')) state.reload()
  }

  async function search(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (!canSearch) return
    if (manualDraft && !await discard('重新搜索会清除候选选择、手工草稿和封面选择。')) return
    setPanel('candidates')
    state.search()
  }

  async function clearSelection() {
    if (!manualDraft || await discard('取消候选将恢复当前入库信息并放弃尚未应用的草稿。')) state.choose(null)
  }

  async function choose(candidate: MetadataCandidate) {
    if (manualDraft && !await discard('切换候选会替换已编辑的草稿和封面选择。')) return
    state.choose(candidate)
    setPanel('compare')
  }

  function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 'compare' : event.key === 'End' ? 'candidates' : panel === 'candidates' ? 'compare' : 'candidates'
    setPanel(next)
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-review-tab="${next}"]`)?.focus()
  }

  function addEditor(target: 'cover' | 'metadata') {
    state.beginEditing()
    if (target === 'cover') setCoverOpen(true)
    else setMetadataOpen(true)
  }

  async function apply() {
    if (!context) return
    const applied = await state.submit(batchId && itemId
      ? (_id, input) => singleReview.applyBatch(batchId, itemId, input)
      : singleReview.apply)
    if (!applied) return
    const old = context.song.metadata
    const next = applied.metadata
    const metadata = next ? { ...old, ...next, variant: next.variant ? { ...old?.variant, ...next.variant } : old?.variant } : old
    onApplied({ ...context.song, metadata })
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) close() }}>
      <DialogContent showCloseButton={!busy} onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => {
        if (busy) { event.preventDefault(); return }
        const details = document.activeElement?.closest<HTMLDetailsElement>('details[data-review-disclosure][open]')
        if (details) {
          event.preventDefault()
          details.open = false
          details.querySelector('summary')?.focus()
        }
      }}
        className={cn('max-h-[92dvh]', result ? 'max-w-3xl' : isDrawer
          ? 'top-0 right-0 left-auto h-dvh max-h-dvh w-[min(680px,100vw)] max-w-none translate-none rounded-none border-0 border-l border-border'
          : 'h-[92dvh] max-w-[min(85rem,calc(100%-2rem))]')}
        header={<DialogHeader>
          <DialogTitle>核对歌曲信息</DialogTitle>
          <DialogDescription className="sr-only">查询候选、核对字段，并明确确认要应用的变更。</DialogDescription>
          {context && !result && <div className="flex min-w-0 items-center gap-2.5">
            <CoverImage src={currentCover?.url} label="当前有效封面" empty="暂无封面" retryable retry={coverRetry} />
            <div className="min-w-0"><h2 className="font-semibold wrap-anywhere">{display(context.values, 'title')}</h2>
              <p className="text-xs text-muted-foreground wrap-anywhere sm:text-sm">{display(context.values, 'artists')}</p>
            </div>
          </div>}
        </DialogHeader>}
        footer={result ? <Button type="button" variant="outline" onClick={close}>完成</Button> : <>
          <div className="mr-auto min-w-0 text-xs text-muted-foreground sm:text-sm" role="status">
            <p>{state.changed.length} 项变更已勾选</p>
            {!isDrawer && !!state.changed.length && <p className="wrap-anywhere">将应用{state.changed.map(field => fieldNames[field]).join('、')}</p>}
          </div>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
          <Button type="button" disabled={busy || !state.changed.length} onClick={() => void apply()}>{busy ? '正在应用…' : `确认应用（${state.changed.length} 项）`}</Button>
        </>}>
        {result ? <ReviewSummary result={result} songId={songId} /> :
          <>
            {state.error && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2">
              <span>{state.error}</span><Button type="button" variant="ghost" size="sm" onClick={reload} disabled={busy}>重新加载歌曲</Button>
              {context && <span className="w-full text-sm">重新加载会先确认是否放弃草稿。若应用时遇到网络错误，可直接重试。</span>}
            </AlertDescription></Alert>}
            {state.loading && <p role="status" className="text-muted-foreground">正在读取当前歌曲与确认歌曲资料…</p>}
            {context && draft && <>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                  <div className="flex flex-wrap gap-x-3 text-sm text-muted-foreground" role="group" aria-label="媒体信息">
                    <span>文件格式 {fileExtension || '未知'}</span>
                    <span>文件大小 {context.song.fileSize == null ? '未知' : `${(context.song.fileSize / 1024 ** 2).toFixed(1)} MiB`}</span>
                    {fieldPresent(context.values, 'durationMs') && <span>平台时长 {display(context.values, 'durationMs')}</span>}
                  </div>
                  <details data-review-disclosure="">
                    <summary className="text-sm">文件位置</summary>
                    <p className="text-sm wrap-anywhere">{context.song.sourceName} / {context.song.relativePath}</p>
                    {fileStatus && <p role="status" className="text-sm text-muted-foreground wrap-anywhere">{fileStatus}</p>}
                  </details>
              </div>
              <SearchDisclosure data-review-disclosure={isDrawer ? '' : undefined} className="border-y border-border px-1">
                {isDrawer && <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">重新搜索或更换平台</summary>}
                <form onSubmit={search} className="grid gap-2 py-2">
                  {isDrawer && platformOptions}
                  <div className="flex flex-wrap gap-2">
                    <input type="search" className={fieldClass + ' min-w-36 flex-1 basis-48'} aria-label="单曲搜索关键词" value={state.keyword}
                      placeholder="歌名 歌手" maxLength={200} disabled={busy} onChange={event => state.setKeyword(event.target.value)} />
                    <Button type="submit" disabled={!canSearch}><Search aria-hidden="true" />重新搜索</Button>
                  </div>
                  {!isDrawer && <details data-review-disclosure="" className="group">
                    <summary className="flex min-h-9 w-fit cursor-pointer list-none items-center gap-1.5 rounded-md px-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                      {scopeLabel}<ChevronDown className="size-4 group-open:rotate-180" aria-hidden="true" />
                    </summary>
                    <div className="mt-1 rounded-md border border-border px-2 py-2">{platformOptions}</div>
                  </details>}
                </form>
                {!state.available.length && <div className="flex flex-wrap items-center gap-2 pb-3 text-sm text-muted-foreground">
                  <span>{state.settingsError ? '无法读取平台配置。' : '平台查询未启用。'}仍可手工编辑或上传封面。</span>
                  <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={openSettings}>打开音乐平台设置</Button>
                </div>}
              </SearchDisclosure>
              {!!state.pending.length && <p className="text-sm" role="status" aria-live="polite">已完成 {state.progress.done}/{state.progress.total} 个平台 · 正在查询{state.pending.map(item => providerNames[item]).join('、')}</p>}
              {state.warning && <Alert><AlertDescription>{state.warning}</AlertDescription></Alert>}
              {state.searchError && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2"><strong>平台请求失败</strong><span>{state.searchError}</span>
                <Button type="button" variant="ghost" size="sm" disabled={!canSearch} onClick={() => void search()}>重试搜索</Button>
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => addEditor('metadata')}>手工编辑</Button>
              </AlertDescription></Alert>}
              {state.candidates[0] && !draft.selected && hasCloseAlternative(state.candidates, state.candidates[0]) && <p className="text-sm text-muted-foreground">多个候选分数接近，请核对专辑、年份与时长后选择录音版本。</p>}
              {coverFailed && <div className="flex flex-wrap items-center gap-2 text-sm" role="status">部分封面加载失败。
                <Button type="button" variant="ghost" size="sm" onClick={() => { setCoverFailed(false); setCoverRetry(value => value + 1) }}>重试封面</Button>
              </div>}
              {tabbed && <div className="flex flex-wrap gap-1 border-b border-border" role="tablist" aria-label="审核工作区" onKeyDown={navigateTabs}>
                <Button ref={compareTab} id={`${tabId}-compare-tab`} type="button" role="tab" data-review-tab="compare" aria-controls={`${tabId}-compare`} aria-selected={panel === 'compare'} tabIndex={panel === 'compare' ? 0 : -1}
                  variant="ghost" className="rounded-none border-b-2 border-transparent px-2 aria-selected:border-primary aria-selected:text-primary" onClick={() => setPanel('compare')}>核对与编辑字段</Button>
                <Button id={`${tabId}-candidates-tab`} type="button" role="tab" data-review-tab="candidates" aria-controls={`${tabId}-candidates`} aria-selected={panel === 'candidates'} tabIndex={panel === 'candidates' ? 0 : -1}
                  variant="ghost" className="rounded-none border-b-2 border-transparent px-2 aria-selected:border-primary aria-selected:text-primary" onClick={() => setPanel('candidates')}>查找匹配候选</Button>
              </div>}
              <div className={cn('min-w-0 flex-1', isDrawer ? 'grid gap-4' : 'grid gap-4 sm:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)]')}>
                <section id={`${tabId}-candidates`} role={tabbed ? 'tabpanel' : undefined}
                  aria-labelledby={tabbed ? `${tabId}-candidates-tab` : undefined} aria-label={tabbed ? undefined : '歌曲候选'}
                  className={cn('min-w-0', !tabbed && 'sm:border-r sm:border-border sm:pr-3', tabbed && panel !== 'candidates' && 'hidden')}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">匹配候选</h3>
                    <small className="text-muted-foreground">{state.pending.length ? '查询中' : state.searchError ? '查询失败' : state.searched ? `${state.candidates.length} 条结果` : '尚未搜索'}</small>
                    {!!state.available.length && <Button type="button" variant="ghost" size="sm" disabled={busy || !!state.pending.length} onClick={openSettings}>平台设置</Button>}
                  </div>
                  {isDrawer && !!state.candidates.length ? (
                    <label className="grid gap-1 text-sm"><span className="sr-only">匹配候选</span>
                      <select className={fieldClass} value={draft.selected?.id ?? ''} disabled={busy} onChange={event => {
                        const candidate = state.candidates.find(item => item.id === event.target.value)
                        if (candidate) void choose(candidate)
                        else void clearSelection()
                      }}>
                        <option value="">选择候选后核对字段</option>
                        {state.candidates.map(candidate => <option key={candidate.id} value={candidate.id}>{providerNames[candidate.track.provider]} · {candidate.track.title} / {candidate.track.artists.join('、')} / {candidateDetails(candidate)} / {Math.round(candidate.score * 100)}%</option>)}
                      </select>
                    </label>
                  ) : <ul className="grid max-h-80 divide-y divide-border overflow-y-auto overscroll-contain" onKeyDown={focusCandidate}>
                    {state.candidates.map(candidate => <li key={candidate.id}>
                      <button type="button" aria-pressed={draft.selected?.id === candidate.id} disabled={busy} onClick={() => choose(candidate)}
                        className="flex w-full items-start gap-2 p-2 text-left hover:bg-muted/40 aria-pressed:bg-secondary">
                        <CoverImage retry={coverRetry} src={candidate.track.coverUrl ? reviewPlatforms.candidateCover(candidate.id, 'ORIGINAL') : null} label="候选歌曲封面" onFailure={() => setCoverFailed(true)} />
                        <span className="grid min-w-0 flex-1 gap-0.5 text-sm">
                          <strong className="wrap-anywhere">{candidate.track.title}</strong>
                          <span className="wrap-anywhere">{candidate.track.artists.join('、') || '未知歌手'}</span>
                          <small className="text-muted-foreground wrap-anywhere">{candidateDetails(candidate)}</small>
                          <Badge variant="secondary"><img src={providerIcons[candidate.track.provider]} width={14} height={14} alt="" />{providerNames[candidate.track.provider]}</Badge>
                        </span>
                        <span className="text-xs font-semibold tabular-nums">{Math.round(candidate.score * 100)}%</span>
                      </button>
                    </li>)}
                  </ul>}
                  {!state.pending.length && !state.candidates.length && !state.searchError && <div className="grid justify-items-start gap-2 py-3">
                    <p className="text-sm text-muted-foreground">{!state.available.length ? '平台查询未就绪' : state.searched ? '未找到匹配结果' : '尚未搜索歌曲'}</p>
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => addEditor('metadata')}>手工编辑歌曲资料</Button>
                    <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => addEditor('cover')}>选择或上传封面</Button>
                  </div>}
                </section>
                <section id={`${tabId}-compare`} role={tabbed ? 'tabpanel' : undefined}
                  aria-labelledby={tabbed ? `${tabId}-compare-tab` : undefined} aria-label={tabbed ? undefined : '歌曲资料预览与审核'}
                  className={cn('grid min-w-0 content-start gap-2.5', tabbed && panel !== 'compare' && 'hidden')}>
                  <div className="flex flex-wrap items-center gap-2">
                    <CoverImage retry={coverRetry} src={previewCover} label="审核草稿封面" retryable empty="尚未选择封面" onFailure={() => setCoverFailed(true)} />
                    <div className="min-w-0 grow"><h3 className="font-semibold">{draft.selected ? '选中候选与应用预览' : manualDraft ? '手工编辑草稿 · 尚未应用' : '当前入库信息 · 尚未选择候选'}</h3>
                      {draft.selected && <p className="text-sm text-muted-foreground">{providerNames[draft.selected.track.provider]} · {Math.round(draft.selected.score * 100)}% 匹配{draft.automatic && ' · 自动选中，待确认'}</p>}
                      {draft.cover?.kind === 'asset' && state.changed.includes('cover') && <small className="text-muted-foreground">本地封面已上传，尚未应用</small>}</div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {draft.selected && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={clearSelection}>取消候选</Button>}
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => addEditor('metadata')}><SquarePen aria-hidden="true" />编辑歌曲资料</Button>
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => addEditor('cover')}><Image aria-hidden="true" />选择封面</Button>
                  </div>
                  {warning && <Alert><AlertDescription>{warning}</AlertDescription></Alert>}
                  <dl className="divide-y divide-border overflow-hidden rounded-[0.625rem] border border-border">
                    {reviewFields.map(field => {
                      const hasValue = fieldPresent(draft.values, field)
                      const changed = hasValue && !fieldEqual(context.values, draft.values, field)
                      const selected = draft.checked.includes(field)
                      const status = !hasValue ? '无候选值' : !changed ? '无变化' : !selected ? '不应用' : fieldPresent(context.values, field) ? '将修改' : '待补全'
                      return <div key={field} data-field={field} className="grid min-w-0 grid-cols-2 gap-x-2 gap-y-1 p-2 text-sm md:grid-cols-[7rem_minmax(0,1fr)_minmax(0,1fr)]">
                        <dt className="col-span-2 min-w-0 md:col-span-1">
                          <label className="flex min-h-9 items-center gap-2 font-semibold"><input type="checkbox" aria-label={`更新${fieldNames[field]}`} checked={selected} disabled={!changed || busy}
                            onChange={event => state.setChecked(field, event.target.checked)} />{fieldNames[field]}</label>
                          {(field !== 'lyrics' || state.lyricsState === 'AVAILABLE') && <Badge variant={changed && selected ? 'warning' : 'secondary'}>{status}</Badge>}
                          {field !== 'lyrics' && field !== 'cover' && field in draft.edits && <small className="text-primary">手工草稿</small>}
                        </dt>
                        <dd className="min-w-0 border-l border-border px-2 py-1"><small className="block text-muted-foreground">当前值</small><FieldValue values={context.values} field={field} label={field === 'cover' ? '当前有效封面' : '当前入库歌词'} image={field === 'cover' ? currentCover?.url : undefined} retry={coverRetry} /></dd>
                        <dd className="min-w-0 border-l border-border px-2 py-1">
                          <small className="block text-muted-foreground">草稿值</small>
                          <FieldValue values={draft.values} field={field} label={field === 'cover' ? '待核对封面' : '候选歌词'} image={field === 'cover' ? draftCoverUrl : undefined}
                            retry={coverRetry} onImageFailure={() => setCoverFailed(true)} />
                          {field === 'lyrics' && state.lyricsState === 'IDLE' && <span>选择候选后获取歌词</span>}
                          {field === 'lyrics' && state.lyricsState === 'LOADING' && <span role="status">正在读取候选歌词…</span>}
                          {field === 'lyrics' && state.lyricsState === 'ERROR' && <div className="flex flex-wrap gap-1 text-destructive">{state.lyricsError}<Button type="button" variant="ghost" size="sm" disabled={busy} onClick={state.reloadLyrics}>重试歌词</Button></div>}
                          {field === 'lyrics' && state.lyricsState === 'MISSING' && <span>候选没有歌词</span>}
                          {field === 'lyrics' && state.lyricsState === 'UNSUPPORTED' && <span>平台暂不支持读取此候选的歌词</span>}
                        </dd>
                      </div>
                    })}
                  </dl>
                </section>
              </div>
            </>}
          </>}
        {metadataOpen && context && draft && <MetadataEditor before={context.values} draft={draft.values} candidate={draft.selected ? candidateValues(draft.selected) : undefined}
          onClose={() => setMetadataOpen(false)} onCover={() => addEditor('cover')} onSave={values => { state.saveValues(values); setPanel('compare'); setMetadataOpen(false) }} />}
        {coverOpen && context && draft && <CoverPicker songId={songId} fingerprint={context.fingerprint} keyword={coverKeyword}
          candidates={state.candidates} current={currentCover} selection={draft.cover} available={state.available} preferred={state.platforms}
          onClose={() => setCoverOpen(false)} onSelect={selection => { state.saveCover(selection); setPanel('compare'); setCoverOpen(false) }} />}
        {dialog}
      </DialogContent>
    </Dialog>
  )
}
