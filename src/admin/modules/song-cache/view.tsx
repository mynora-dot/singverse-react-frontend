import { ChevronDown, RefreshCw, Settings2 } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useBlocker, useLocation } from 'react-router'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { AdminPage, DataPanel, DataToolbar, SearchToolbar } from '@/components/admin'
import { PageActions } from '@/components/ui/page-header'
import { cn } from '@/lib/utils'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ApiError } from '@/lib/auth'
import { songCache, type CacheEntry, type CachePage, type CachePin, type CachePins, type CacheSettings, type CleanupRequest } from './api'
import { CacheEntries, CachePageNav, CachePinList, flex, input, muted } from './cache-tables'
import { useCleanupJob } from './cleanup'
import { bytes, deletionBlocked, format, gib, jobFailure, jobStates, pageSize, policies, policyLabel, policyValue, reasons, running } from './display'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'

interface Draft { capacity: string; policy: 'HYBRID' | 'MANUAL'; high: string; low: string }
interface Editor { settings: CacheSettings; draft: Draft; conflict: boolean }
type GuardText = { title: string; description: string; confirm: string; cancel?: string; recent?: CacheEntry; destructive?: boolean }
type Guard = GuardText & ({ action: () => void } | { cleanup: CleanupRequest })
type Tab = 'cache' | 'pins'
const toGiB = (value: string) => Math.round(Number(value) * gib)
const message = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback
const errorClass = 'text-sm text-destructive wrap-anywhere'
const panelTitle = 'font-semibold'
const discardMessage = '放弃尚未保存的缓存容量、策略和水位修改？'
function editorOf(settings: CacheSettings): Editor {
  return { settings, conflict: false, draft: { capacity: String(settings.maxBytes / gib), policy: policyValue(settings.policy), high: String(settings.highWatermarkPercent ?? 90), low: String(settings.lowWatermarkPercent ?? 75) } }
}
function edited(editor?: Editor) {
  if (!editor) return false
  const { settings, draft } = editor
  return toGiB(draft.capacity) !== settings.maxBytes || draft.policy !== policyValue(settings.policy) || Number(draft.high) !== (settings.highWatermarkPercent ?? 90) || Number(draft.low) !== (settings.lowWatermarkPercent ?? 75)
}
function matches(value: CacheEntry | CachePin, term: string) {
  return !term || [value.title, value.artist, value.songId].some(text => text?.toLocaleLowerCase().includes(term))
}
function ActionDialog({ guard, close, confirm }: { guard: GuardText; close: () => void; confirm: () => void }) {
  const [accepted, setAccepted] = useState(false)
  const opener = useRef<HTMLElement>(null)
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent onOpenAutoFocus={() => {
      const active = document.activeElement
      if (active instanceof HTMLElement) opener.current = active
    }} onCloseAutoFocus={event => {
      const target = opener.current
      if (target?.isConnected && !target.matches(':disabled')) {
        event.preventDefault()
        target.focus({ preventScroll: true })
      }
    }}
      header={<DialogHeader><DialogTitle>{guard.title}</DialogTitle><DialogDescription>{guard.description}</DialogDescription></DialogHeader>}
      footer={<>
        <Button type="button" variant="outline" onClick={close}>{guard.cancel ?? '保留'}</Button>
        <Button type="button" variant={guard.destructive ? 'destructive' : 'default'} disabled={!!guard.recent && !accepted} onClick={confirm}>{guard.confirm}</Button>
      </>}>
      {guard.recent && (
        <>
          <div className="rounded-md bg-muted p-3 text-sm wrap-anywhere"><strong>{guard.recent.title || '未命名歌曲'}</strong><p>{guard.recent.artist || guard.recent.songId}</p><p className={muted}>{format(guard.recent)} / {bytes(guard.recent.bytes)}</p></div>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={accepted} onChange={event => setAccepted(event.target.checked)} />我确认覆盖近期播放保护，只删除这一份缓存</label>
        </>
      )}
    </DialogContent>
  </Dialog>
}
function CleanupStatus({ cleanup }: { cleanup: ReturnType<typeof useCleanupJob> }) {
  const { job, error, details, setDetails, busy, restoring, cancel, poll } = cleanup
  if (!job && !error && !restoring) return null
  const active = running(job)
  const hasWatermarkTarget = !job?.mode || job.mode === 'POLICY'
  return <section aria-label="缓存清理任务" className="grid min-w-0 gap-2 rounded-2xl border border-(--border-subtle) bg-card/88 px-4 py-3 shadow-(--shadow-sm) sm:px-5">
    <div className={flex + ' justify-between'}><div role="status"><h2 className={panelTitle}>{job ? jobStates[job.state] || job.state : '读取清理任务'}</h2>{job && <p className={muted}>已清理 {job.removed} 份缓存，释放 {bytes(job.freedBytes)}，跳过 {job.skipped} 份，失败 {job.failed} 份。</p>}</div>
      {job && <div className={flex}>{active && <Button type="button" variant="destructive-outline" size="sm" disabled={busy || job.state === 'CANCELLING'} onClick={cancel}>取消清理</Button>}<Button type="button" variant="ghost" size="sm" aria-expanded={details} aria-controls="cache-job-details" onClick={() => setDetails(!details)}>任务详情<ChevronDown aria-hidden="true" /></Button></div>}
    </div>
    {error && <div role="alert" className={flex + ' ' + errorClass}>{error}<Button type="button" variant="outline" size="sm" onClick={() => void poll()}>重试读取进度</Button></div>}
    {job?.spaceInsufficient && <p role="alert" className={errorClass}>清理后空间仍不足，还需 {bytes(job.shortfallBytes)}。</p>}
    {job && <div hidden={!details} id="cache-job-details" className={'space-y-2 border-t border-border pt-3 ' + muted}>
      <p>占用 {bytes(job.usageBeforeBytes)} → {bytes(job.usageAfterBytes)}{hasWatermarkTarget && `，目标 ${bytes(job.targetBytes)}`}</p>
      {hasWatermarkTarget && !job.spaceInsufficient && !active && !job.targetReached && <p>未达到目标水位，当前仍有可用缓存空间。</p>}
      {!!Object.keys(job.skippedByReason ?? {}).length && <ul className="list-disc pl-5">{Object.entries(job.skippedByReason).map(([reason, count]) => <li key={reason}>{reasons[reason] || reason}：{count} 份</li>)}</ul>}
      {!!job.errors?.length && <ul className="list-disc pl-5 text-destructive">{job.errors.map((item, index) => <li key={index}>{jobFailure(item)}</li>)}</ul>}
    </div>}
  </section>
}

export function SongCacheView() {
  const { search } = useLocation()
  const links = new URLSearchParams(search).getAll('job')
  const jobLink = links.length === 1 ? links[0] ?? null : null
  const [result, setResult] = useState<CachePage>()
  const [editor, setEditor] = useState<Editor>()
  const [settingsExpanded, setSettingsExpanded] = useState(false)
  const [request, setRequest] = useState({ page: 0, replaceSettings: false })
  const [pins, setPins] = useState<CachePins>()
  const [pinRequest, setPinRequest] = useState({ page: 0 })
  const [loading, setLoading] = useState(true)
  const [pinsLoading, setPinsLoading] = useState(true)
  const [error, setError] = useState('')
  const [listError, setListError] = useState('')
  const [pinError, setPinError] = useState('')
  const [notice, setNotice] = useState('')
  const [mutating, setMutating] = useState(false)
  const [guard, setGuard] = useState<Guard>()
  const [tab, setTab] = useState<Tab>('cache')
  const [keyword, setKeyword] = useState('')
  const [typeFilter, setTypeFilter] = useState('ALL')
  const [expanded, setExpanded] = useState(new Set<string>())
  const cacheTab = useRef<HTMLButtonElement>(null)
  const pinsTab = useRef<HTMLButtonElement>(null)
  const mutation = useRef<AbortController>(null)

  function reload(replaceSettings = false) { setRequest(current => ({ page: current.page, replaceSettings })) }
  function reloadPins() { setPinRequest(current => ({ ...current })) }
  const cleanup = useCleanupJob(jobLink, () => { reload(); reloadPins() })
  const busy = mutating || cleanup.busy
  const runningJob = running(cleanup.job)
  const dirty = edited(editor)
  const draft = editor?.draft
  const maxBytes = toGiB(draft?.capacity ?? '')
  const high = Number(draft?.high)
  const low = Number(draft?.low)
  const capacityInvalid = !Number.isSafeInteger(maxBytes) || maxBytes < 64 * 1024 ** 2 || maxBytes > 1024 ** 5
  const validation = capacityInvalid ? '缓存容量应在 0.0625～1048576 GiB 之间。' : !Number.isInteger(high) || !Number.isInteger(low) || low < 1 || high > 100 || low >= high ? '水位应为 1～100 的整数，低水位必须小于高水位。' : ''
  const watermarkInvalid = dirty && !capacityInvalid && !!validation
  const usagePending = result?.usageReady === false
  const statisticsPending = usagePending || result?.statisticsReady === false
  const showingPreviousRead = !!listError && result?.page === request.page
  const canInspectEntries = !listError || showingPreviousRead
  const cleanupDisabled = busy || loading || !!listError || cleanup.restoring || runningJob || statisticsPending || !result || (result.usageBytes <= 0 && result.entryCount <= 0)
  const policyDisabled = result?.settings.policy === 'MANUAL' ? '当前策略为手动清理' : statisticsPending ? '占用或播放评分统计准备中' : ''
  const ratio = result && result.settings.maxBytes > 0 ? result.usageBytes / result.settings.maxBytes * 100 : 0
  const remaining = Math.max(0, (result?.settings.maxBytes ?? 0) - (result?.usageBytes ?? 0))
  const term = keyword.trim().toLocaleLowerCase()
  const filtered = (result?.items ?? []).filter(entry => matches(entry, term) && (typeFilter === 'ALL' || (entry.target.mode === 'ORIGINAL' ? 'ORIGINAL' : 'COMPATIBLE') === typeFilter))
  const filteredPins = (pins?.items ?? []).filter(pin => matches(pin, term))
  const filtering = !!term || typeFilter !== 'ALL'
  const blocker = useBlocker(({ currentLocation, nextLocation }) => (dirty || busy) && currentLocation.pathname !== nextLocation.pathname)

  useEffect(() => { if (blocker.state === 'blocked' && busy) blocker.reset() }, [blocker, busy])
  useEffect(() => {
    if (!dirty && !busy) return
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty, busy])
  useEffect(() => () => mutation.current?.abort(), [])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setListError('')
    void songCache.list(request.page, pageSize, controller.signal).then(data => {
      if (controller.signal.aborted) return
      setResult(data)
      setExpanded(previous => new Set([...previous].filter(id => data.items.some(entry => entry.id === id))))
      setEditor(previous => !previous || request.replaceSettings || (!edited(previous) && previous.settings.revision <= data.settings.revision) ? editorOf(data.settings) : previous)
      const last = Math.max(0, Math.ceil(data.totalElements / pageSize) - 1)
      if (request.page > last) setRequest({ page: last, replaceSettings: false })
    }).catch(error => {
      if (!controller.signal.aborted) setListError(message(error, '读取缓存失败，请重试'))
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [request])
  useEffect(() => {
    const controller = new AbortController()
    setPinsLoading(true)
    setPinError('')
    void songCache.pins(pinRequest.page, pageSize, controller.signal).then(data => {
      if (controller.signal.aborted) return
      setPins(data)
      const last = Math.max(0, Math.ceil(data.totalElements / pageSize) - 1)
      if (pinRequest.page > last) setPinRequest({ page: last })
    }).catch(error => {
      if (!controller.signal.aborted) setPinError(message(error, '读取固定歌曲失败'))
    }).finally(() => { if (!controller.signal.aborted) setPinsLoading(false) })
    return () => controller.abort()
  }, [pinRequest])

  function resetFilters() { setKeyword(''); setTypeFilter('ALL') }
  function changeView(value: Tab, focus = false) {
    setTab(value)
    resetFilters()
    if (focus) (value === 'cache' ? cacheTab : pinsTab).current?.focus()
  }
  function tabsKeydown(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    changeView(event.key === 'Home' ? 'cache' : event.key === 'End' ? 'pins' : tab === 'cache' ? 'pins' : 'cache', true)
  }
  function details(id: string) {
    setExpanded(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  }
  function changeDraft(change: Partial<Draft>) {
    setEditor(current => current && ({ ...current, draft: { ...current.draft, ...change } }))
  }
  function discard(action: () => void) {
    if (!dirty) { action(); return }
    setGuard({ title: '有未保存的设置', description: discardMessage, confirm: '放弃修改', cancel: '继续编辑', action })
  }
  function resetDraft() {
    setEditor(current => current && editorOf(current.settings))
  }
  function toggleSettings() {
    if (busy) return
    if (!settingsExpanded) { setSettingsExpanded(true); return }
    discard(() => { resetDraft(); setSettingsExpanded(false) })
  }
  async function change(operation: (signal: AbortSignal) => Promise<void>, fallback: string, onError?: (error: unknown) => void) {
    if (mutation.current) return
    const controller = new AbortController()
    mutation.current = controller
    setMutating(true)
    setError('')
    setNotice('')
    try { await operation(controller.signal) }
    catch (error) {
      if (!controller.signal.aborted) { setError(message(error, fallback)); onError?.(error) }
    } finally {
      if (mutation.current === controller) mutation.current = null
      if (!controller.signal.aborted) setMutating(false)
    }
  }
  function save() {
    if (!editor || busy || loading || runningJob || !dirty || editor.conflict || validation) return
    void change(async signal => {
      const saved = await songCache.save({ maxBytes, policy: editor.draft.policy, ttlHours: editor.settings.ttlHours, revision: editor.settings.revision, highWatermarkPercent: high, lowWatermarkPercent: low }, signal)
      if (!signal.aborted) {
        setEditor(editorOf(saved))
        setResult(current => current && { ...current, settings: saved })
        setNotice('缓存设置已保存')
        reload()
      }
    }, '保存缓存设置失败，请重试', error => {
      if (error instanceof ApiError && error.status === 409) setEditor(current => current && ({ ...current, conflict: true }))
    })
  }
  function start(input: CleanupRequest) {
    if (input.mode === 'DELETE') {
      const entry = result?.items.find(item => item.id === input.entryId)
      if (!entry || busy || loading || listError || cleanup.restoring || runningJob || statisticsPending || deletionBlocked(entry) ||
          (entry.protectionReasons?.includes('RECENT_PLAY') && !input.confirmRecent)) {
        setError('缓存状态或保护已变化，请刷新列表后重新确认。')
        return
      }
    } else if (cleanupDisabled || (input.mode === 'POLICY' && policyDisabled)) {
      setError('缓存状态已变化，请重新确认清理范围。')
      return
    }
    setError('')
    setNotice('')
    cleanup.start(input, error => setError(message(error, '缓存清理失败，请重试')))
  }
  function clear(mode: 'CLEAR' | 'POLICY') {
    if (cleanupDisabled || !result || (mode === 'POLICY' && policyDisabled)) return
    const low = result.settings.lowWatermarkPercent ?? 75
    const target = result.settings.maxBytes * low / 100
    setGuard(mode === 'CLEAR'
      ? { title: '清理缓存', description: '清理所有未受保护的歌曲缓存，不受低水位目标限制？固定、近 24 小时实际播放、正在播放或下载的条目会跳过，原始歌曲和离线兼容版本会保留。', confirm: '开始清理', destructive: true, cleanup: { mode } }
      : { title: '按策略回收', description: `按当前混合评分回收到低水位 ${low}%（${bytes(target)}）？${result.usageBytes <= target ? ' 当前占用已低于目标，本次无需删除缓存。' : ''}固定、近期播放和使用中的数据受保护，可能无法达到目标。`, confirm: '开始回收', destructive: true, cleanup: { mode } })
  }
  function remove(entry: CacheEntry) {
    if (deletionBlocked(entry) || busy || runningJob || loading || listError || cleanup.restoring || statisticsPending) return
    const title = entry.title || '未命名歌曲'
    if (entry.protectionReasons?.includes('RECENT_PLAY')) {
      setGuard({ title: '覆盖近期保护并删除？', description: '这份缓存近 24 小时内播放过。原始歌曲与离线兼容版本会保留。', confirm: '覆盖保护并删除', destructive: true, cancel: '保留缓存', recent: entry, cleanup: { mode: 'DELETE', entryId: entry.id, confirmRecent: true } })
    } else {
      setGuard({ title: `删除“${title}”的缓存`, description: entry.target.mode === 'ORIGINAL' ? '删除原片缓存副本？WebDAV 源文件会保留，下次播放将按需重新读取。' : '删除这份兼容缓存？原始歌曲会保留，下次需要时将重新生成。', confirm: '删除缓存', destructive: true, cleanup: { mode: 'DELETE', entryId: entry.id } })
    }
  }
  function togglePin(value: CacheEntry | CachePin) {
    const id = value.songId
    if (!id || busy) return
    const pinned = !value.pinned
    const revision = 'target' in value ? value.pinRevision ?? 0 : value.revision
    setGuard({
      title: pinned ? '固定歌曲缓存' : '取消固定',
      description: pinned ? '固定此歌曲的所有原片及兼容缓存，包括以后产生的变体。固定不会强制下载整曲，空间不足也不会自动取消固定。' : '取消此歌曲所有现有及未来缓存的固定？取消后仍保留实际播放等保护；删除缓存需要另行确认。',
      confirm: pinned ? '固定歌曲' : '取消固定', action: () => void change(async signal => {
        const saved = await songCache.pin(id, pinned, revision, signal)
        if (signal.aborted) return
        setResult(current => current && ({ ...current, items: current.items.map(entry => entry.songId === id ? { ...entry, pinned: saved.pinned, pinRevision: saved.revision } : entry) }))
        setNotice(saved.pinned ? '已固定此歌曲的所有缓存' : '已取消此歌曲的固定')
        reload()
        reloadPins()
      }, '保存固定状态失败，请重试'),
    })
  }

  return <AdminPage>
    <PageActions title="存储与缓存">
      {result && <Button type="button" variant="outline" size="sm" disabled={busy || loading} aria-label="刷新列表" onClick={() => reload()}><RefreshCw aria-hidden="true" />刷新</Button>}
    </PageActions>
    {error && <p role="alert" className={errorClass}>{error}</p>}{notice && <p className={muted} role="status">{notice}</p>}
    {listError && <p role="alert" className={errorClass}>{listError}</p>}
    {!result ? <DataPanel loading={loading} loadingVariant="form" loadingCount={4} loadingLabel="正在读取缓存…" empty={<><h2 className={panelTitle}>暂时无法读取歌曲缓存</h2><Button type="button" variant="outline" onClick={() => reload()}>重试</Button></>} /> : (
        <div className="sv-setting-group grid min-w-0 gap-y-2 py-2 sm:grid-cols-2 sm:divide-x sm:divide-border/50">
            <section aria-labelledby="cache-storage-title" className="grid min-w-0 content-center gap-1.5 px-4 py-2 sm:px-5">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
                <h2 id="cache-storage-title" className="text-sm font-semibold">缓存占用</h2>
                <div className="flex flex-wrap items-baseline gap-x-1.5"><strong className="text-sm font-semibold tabular-nums sm:text-base" role={usagePending ? 'status' : undefined}>{usagePending ? '正在计算…' : bytes(result.usageBytes)}</strong><span className="text-xs text-muted-foreground">/ {bytes(result.settings.maxBytes)}</span></div>
              </div>
              <div className="grid min-w-0 gap-1 lg:flex lg:items-center lg:gap-2.5">
                <Progress className="w-full min-w-0 lg:max-w-48" value={usagePending ? undefined : Math.min(100, ratio)} max={100} aria-label="缓存容量使用比例" />
                <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground lg:shrink-0">{!usagePending && result.settings.maxBytes > 0 && <span>已用 {ratio.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}%</span>}{!usagePending && <span>剩余 {bytes(remaining)}</span>}{(result.reservedBytes ?? 0) > 0 && <span>预留 {bytes(result.reservedBytes!)}</span>}</div>
              </div>
            </section>
            <section aria-labelledby="cache-policy-title" className="flex min-w-0 flex-wrap content-center items-center justify-between gap-x-2 gap-y-0.5 px-3 py-1.5 sm:px-4">
              <header className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                <h2 id="cache-policy-title" className="text-sm font-semibold">回收策略</h2>
                <p className="text-xs text-muted-foreground">{policyLabel(result.settings.policy)}</p>
                <Button type="button" variant="ghost" size="sm" className="h-8 px-1 text-xs [@media(pointer:coarse)]:h-11 lg:px-2" disabled={busy}
                  aria-label="缓存设置" title="缓存设置" aria-expanded={settingsExpanded} aria-controls="cache-settings" onClick={toggleSettings}>
                  <Settings2 className="size-4" aria-hidden="true" /><span className="hidden md:inline">缓存设置</span>
                </Button>
              </header>
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                <Button type="button" size="sm" className="h-8 px-1.5 text-xs [@media(pointer:coarse)]:h-11 sm:px-2 sm:text-sm" disabled={cleanupDisabled || !!policyDisabled} title={policyDisabled || undefined} onClick={() => clear('POLICY')}>按策略回收</Button>
                <Button type="button" variant="destructive-outline" size="sm" className="h-8 px-1.5 text-xs [@media(pointer:coarse)]:h-11 sm:px-2 sm:text-sm" disabled={cleanupDisabled} onClick={() => clear('CLEAR')}>清理缓存</Button>
              </div>
              {!usagePending && statisticsPending && <p className={muted} role="status">正在准备播放评分统计…</p>}
            </section>
            {draft && <WorkbenchForm id="cache-settings" aria-label="缓存设置" hidden={!settingsExpanded} className="col-span-2 min-w-0 space-y-3 border-t border-border p-3 sm:p-4" noValidate onSubmit={event => { event.preventDefault(); save() }}>
              <div className="grid">
                <label className="sv-setting-row sv-setting-control text-sm">容量上限（GiB）<TextInput id="cache-capacity" className={input} type="number" min={.0625} max={1048576} step="any" required disabled={busy || loading} value={draft.capacity} aria-invalid={dirty && capacityInvalid} aria-describedby={dirty && capacityInvalid ? 'cache-settings-validation' : undefined} onChange={event => changeDraft({ capacity: event.target.value })} /></label>
                <label className="sv-setting-row sv-setting-control text-sm">回收策略<select id="cache-policy-select" className={input} disabled={busy || loading} value={draft.policy} onChange={event => changeDraft({ policy: policyValue(event.target.value) })}>{Object.entries(policies).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                <label className="sv-setting-row sv-setting-control text-sm">触发水位（%）<TextInput id="cache-high-watermark" className={input} type="number" min={2} max={100} step={1} required disabled={busy || loading || runningJob} value={draft.high} aria-invalid={watermarkInvalid} aria-describedby={watermarkInvalid ? 'cache-settings-validation' : undefined} onChange={event => changeDraft({ high: event.target.value })} /></label>
                <label className="sv-setting-row sv-setting-control text-sm">目标水位（%）<TextInput id="cache-low-watermark" className={input} type="number" min={1} max={99} step={1} required disabled={busy || loading || runningJob} value={draft.low} aria-invalid={watermarkInvalid} aria-describedby={watermarkInvalid ? 'cache-settings-validation' : undefined} onChange={event => changeDraft({ low: event.target.value })} /></label>
              </div>
              {dirty && validation && <p id="cache-settings-validation" className={errorClass} role="alert">{validation}</p>}
              <div className={flex + ' justify-end'}><Button type="button" variant="outline" disabled={busy || loading} onClick={() => discard(() => reload(true))}>重新读取设置</Button>{dirty && <Button type="button" variant="outline" disabled={busy || loading} onClick={() => discard(resetDraft)}>放弃修改</Button>}<Button type="submit" disabled={busy || loading || runningJob || !dirty || !!validation || editor?.conflict}>保存设置</Button></div>
            </WorkbenchForm>}
        </div>
    )}
    <CleanupStatus cleanup={cleanup} />
    {result && (
        <section className="grid min-w-0 gap-2.5" aria-label="缓存管理">
          <DataToolbar className="border-b border-border">
            <div className="flex flex-wrap items-center gap-3" role="tablist" aria-label="缓存管理视图" onKeyDown={tabsKeydown}>
              <Button ref={cacheTab} type="button" role="tab" id="cache-list-tab" aria-label="缓存明细" aria-selected={tab === 'cache'} aria-controls="cache-list-panel" aria-describedby="cache-list-count" tabIndex={tab === 'cache' ? 0 : -1}
                variant="ghost" size="sm" className="h-9 rounded-none border-b-2 border-transparent px-1.5 text-sm aria-selected:border-primary aria-selected:text-primary" onClick={() => changeView('cache')}>
                缓存明细<small id="cache-list-count" className="ml-1 text-muted-foreground">{result.totalElements} 份</small>
              </Button>
              <Button ref={pinsTab} type="button" role="tab" id="cache-pins-tab" aria-label="固定歌曲" aria-selected={tab === 'pins'} aria-controls="cache-pins-panel" aria-describedby={pins ? 'cache-pins-count' : undefined} tabIndex={tab === 'pins' ? 0 : -1}
                variant="ghost" size="sm" className="h-9 rounded-none border-b-2 border-transparent px-1.5 text-sm aria-selected:border-primary aria-selected:text-primary" onClick={() => changeView('pins')}>
                固定歌曲{pins && <small id="cache-pins-count" className="ml-1 text-muted-foreground">{pins.totalElements} 首</small>}
              </Button>
            </div>
          </DataToolbar>
          <SearchToolbar compact label={tab === 'cache' ? '查找当前页歌曲或歌手' : '查找当前页固定歌曲'} placeholder="搜索本页" maxLength={200}
            inputControls={tab === 'cache' ? 'cache-list-panel' : 'cache-pins-panel'}
            submitLabel={null} value={keyword} onChange={setKeyword} onSubmit={event => event.preventDefault()} disabled={tab === 'cache' ? loading || !canInspectEntries : pinsLoading}
            filters={tab === 'cache' ? <select className={cn(input, 'min-h-9 max-w-36 px-2 text-xs sm:text-sm')} aria-label="筛选当前页缓存类型" aria-controls="cache-list-panel" value={typeFilter} disabled={loading || !canInspectEntries} onChange={event => setTypeFilter(event.target.value)}><option value="ALL">全部类型</option><option value="ORIGINAL">原片</option><option value="COMPATIBLE">兼容缓存</option></select>
              : <Button type="button" variant="ghost" size="icon" aria-label="刷新固定歌曲" disabled={pinsLoading || busy} onClick={reloadPins}><RefreshCw aria-hidden="true" /></Button>} />
          <section hidden={tab !== 'cache'} id="cache-list-panel" role="tabpanel" aria-labelledby="cache-list-tab" aria-busy={loading} className="space-y-3">
            {listError && <div className={flex}>
              {showingPreviousRead && <p className={muted}>当前显示上次读取的缓存明细。</p>}
              <Button type="button" variant="outline" disabled={busy || loading} onClick={() => reload()}>重试读取缓存明细</Button>
            </div>}
            <DataPanel loading={loading} loadingLabel="正在读取缓存…"
              empty={!loading && canInspectEntries && (!result.items.length ? '暂无歌曲缓存' : !filtered.length && <>
                <p>当前页没有匹配的缓存</p><Button type="button" variant="outline" onClick={resetFilters}>重置筛选</Button>
              </>)}
              pagination={canInspectEntries && (!!result.totalElements && filtering || result.totalElements > pageSize) && <div className={flex + ' justify-between'}>
                {!!result.totalElements && filtering && <span className={muted}>本页 {filtered.length} / {result.items.length} 份</span>}
                <CachePageNav label="缓存分页" total={result.totalElements} page={request.page} disabled={busy || loading} setPage={page => setRequest({ page, replaceSettings: false })} />
              </div>}>
              {canInspectEntries && !!filtered.length && <CacheEntries entries={filtered} expanded={expanded} busy={busy || !!listError} disableDeletion={runningJob || cleanup.restoring || statisticsPending} toggle={details} pin={togglePin} remove={remove} />}
            </DataPanel>
          </section>
          <section hidden={tab !== 'pins'} id="cache-pins-panel" role="tabpanel" aria-labelledby="cache-pins-tab" aria-busy={pinsLoading} className="space-y-3">
            {pinError ? <div role="alert" className={flex + ' ' + errorClass}>{pinError}<Button type="button" size="sm" variant="outline" disabled={busy || pinsLoading} onClick={reloadPins}>重试读取固定</Button></div> :
              <DataPanel loading={pinsLoading} loadingLabel="正在读取固定歌曲…"
                empty={!pinsLoading && (!pins?.items.length ? <><p>尚未固定歌曲</p><Button type="button" variant="outline" onClick={() => changeView('cache', true)}>查看缓存明细</Button></>
                  : !filteredPins.length && <><p>当前页没有匹配的固定歌曲</p><Button type="button" variant="outline" onClick={resetFilters}>重置筛选</Button></>)}
                pagination={pins && (!!pins.totalElements && !!term || pins.totalElements > pageSize) && <div className={flex + ' justify-between'}>
                  {!!pins.totalElements && !!term && <span className={muted}>本页 {filteredPins.length} / {pins.items.length} 首</span>}
                  <CachePageNav label="固定歌曲分页" total={pins.totalElements} page={pinRequest.page} disabled={busy || pinsLoading} setPage={page => setPinRequest({ page })} />
                </div>}>
                {!!filteredPins.length && <CachePinList pins={filteredPins} busy={busy} toggle={togglePin} />}
              </DataPanel>}
          </section>
        </section>
    )}
    {guard && <ActionDialog guard={guard} close={() => setGuard(undefined)} confirm={() => {
      setGuard(undefined)
      if ('cleanup' in guard) start(guard.cleanup)
      else guard.action()
    }} />}
    {blocker.state === 'blocked' && !busy && <ActionDialog guard={{ title: '有未保存的设置', description: discardMessage, confirm: '放弃修改', cancel: '继续编辑' }}
      confirm={blocker.proceed} close={blocker.reset} />}
  </AdminPage>
}
