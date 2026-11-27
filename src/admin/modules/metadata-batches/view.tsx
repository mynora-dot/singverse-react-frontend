import { ArrowRight, Check, Clock, Play, RefreshCw, Settings } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useNavigation } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { AdminPage, DataPanel, DataToolbar, SearchToolbar, StatusStrip } from '@/components/admin'
import { PageActions } from '@/components/ui/page-header'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { NumberedPages } from '@/components/admin/numbered-pages'
import { media, type MediaSource } from '../media-library/api'
import { musicPlatformSettings } from '../music-platforms/api'
import { SongReviewDialog } from '../song-review'
import { metadataDefaults, providerNames, type MetadataSettings } from '../song-review/types'
import { defaultFilters, itemStatusNames, metadataBatches, type BatchFilters, type MetadataBatch, type MetadataItem } from './api'
import { BatchSongTable } from './batch-table'

const basePath = '/library/songs/metadata'
const validStatuses = new Set(['APPLIED', ...Object.keys(itemStatusNames)])
const sortOptions = ['DEFAULT', 'TITLE', 'SCORE_DESC', 'UPDATED_DESC']
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 4 })
const batchNames: Record<string, string> = { RUNNING: '正在匹配', PAUSED: '已暂停', COMPLETED: '匹配完成', CANCELLED: '已终止' }
const statusValue = (value?: string) => value && validStatuses.has(value) ? value : ''
function routeParameter(query: URLSearchParams, name: string) {
  const values = query.getAll(name)
  return values.length === 1 ? values[0] : undefined
}
const message = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback
const field = 'min-h-8 min-w-0 max-w-full rounded-md border border-border bg-card px-2 text-xs sm:min-h-9 sm:text-sm'
const group = 'flex flex-wrap items-center gap-2'
const muted = 'text-sm text-muted-foreground wrap-anywhere'
type Confirm = { type: 'cancel'; batchId: string } | { type: 'retry'; batchId: string; itemId: string } | { type: 'reason'; item: MetadataItem }
interface ReadState { routeId: string; batch: MetadataBatch | null; filters?: BatchFilters; loading: boolean; error: string; observedAt: string }
type ConfigRead = { routeId: string; config?: MetadataSettings; error?: string }
function initialRead(routeId: string, receipt?: MetadataBatch): ReadState {
  if (receipt?.id === routeId) return { routeId, batch: receipt, filters: defaultFilters, loading: true, error: '', observedAt: receipt.observedAt ?? '' }
  return { routeId, batch: null, loading: true, error: '', observedAt: '' }
}

function ReadError({ error, action, retry }: { error: string; action?: string; retry?: () => void }) {
  return <Alert variant="destructive"><AlertTitle>{error}</AlertTitle>{retry && <AlertDescription><Button size="sm" type="button" variant="outline" onClick={retry}>{action ?? '重试'}</Button></AlertDescription>}</Alert>
}

function BatchStatus({ batch, previous, busy, loading, configured, notify, refresh }: { batch: MetadataBatch; previous: boolean; busy: boolean; loading: boolean; configured: boolean; notify: (kind: 'pause' | 'resume' | 'cancel') => void; refresh: () => void }) {
  const percent = batch.total ? Math.min(100, Math.round(batch.completed / batch.total * 100)) : 0
  const Icon = batch.status === 'COMPLETED' ? Check : Clock
  return <section className="grid min-w-0 gap-0.5 rounded-[0.625rem] border border-border bg-card px-3 py-1 sm:px-4" aria-label="匹配批次">
    <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs sm:text-sm">
      <h2 className="sr-only lg:not-sr-only lg:font-semibold">{previous ? '上一次匹配结果' : '当前查看的匹配批次'}</h2>
      <span className="inline-flex items-center gap-1 font-semibold text-primary"><Icon className="size-4" aria-hidden="true" />{batchNames[batch.status] || batch.status}</span>
      <span><strong className="tabular-nums">{batch.completed} / {batch.total}</strong> 首已处理</span>
      <span className="hidden text-muted-foreground lg:inline"><strong>{batch.applied}</strong> 已应用 · <strong>{batch.review}</strong> 待审核</span>
      {!!batch.failed && <span className="hidden text-destructive lg:inline"><strong>{batch.failed}</strong> 失败</span>}
      <span className="text-muted-foreground"><span className="hidden sm:inline">本批次</span>自动写入：<strong>{batch.autoApply ? '开启' : '关闭'}</strong></span>
      <div className={group + ' ml-auto gap-0.5'}>
        {batch.status === 'RUNNING' && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => notify('pause')}>暂停</Button>}
        {batch.status === 'PAUSED' && <Button type="button" variant="ghost" size="sm" disabled={busy || !configured} title={!configured ? '请在设置 → 音乐平台启用平台查询' : undefined} onClick={() => notify('resume')}>继续</Button>}
        {['RUNNING', 'PAUSED'].includes(batch.status) && <Button type="button" variant="destructive-outline" size="sm" disabled={busy} onClick={() => notify('cancel')}>终止</Button>}
        <Button type="button" variant="ghost" size="icon" className="size-7 sm:size-8" disabled={busy || loading} aria-label="刷新进度" title="刷新进度" onClick={refresh}><RefreshCw aria-hidden="true" /></Button>
      </div>
    </div>
    <div className="h-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="歌曲匹配处理进度" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-primary" style={{ width: percent + '%' }} /></div>
  </section>
}

export function MetadataBatchesView() {
  const location = useLocation()
  const navigate = useNavigate()
  const navigation = useNavigation()
  const route = new URLSearchParams(location.search)
  const routeId = routeParameter(route, 'batch') ?? ''
  const receipt = (location.state as { batchReceipt?: MetadataBatch } | null)?.batchReceipt
  const status = statusValue(routeParameter(route, 'status'))
  const requestedPage = routeParameter(route, 'page') ?? ''
  const page = /^\d{1,7}$/.test(requestedPage) ? Math.min(1_000_000, Number(requestedPage)) : 0
  const q = routeParameter(route, 'q')?.trim() ?? ''
  const requestedSort = routeParameter(route, 'sort') ?? ''
  const sort = sortOptions.includes(requestedSort) ? requestedSort : 'DEFAULT'
  const selectedKey = routeParameter(route, 'songIds') ?? ''
  const selectedIds = [...new Set(selectedKey.split(',').filter(Boolean))]
  const selectionPreview = !!selectedIds.length && !routeId
  const [showPrevious, setShowPrevious] = useState(false)
  const [keyword, setKeyword] = useState(q)
  const [read, setRead] = useState(() => initialRead(routeId, receipt))
  const state = read.routeId === routeId ? read : initialRead(routeId, receipt)
  const [readAttempt, setReadAttempt] = useState(0)
  const [configRead, setConfigRead] = useState<ConfigRead>()
  const [configAttempt, setConfigAttempt] = useState(0)
  const [sources, setSources] = useState<MediaSource[]>([])
  const [sourceLoading, setSourceLoading] = useState(true)
  const [sourceError, setSourceError] = useState('')
  const [sourceAttempt, setSourceAttempt] = useState(0)
  const [sourceId, setSourceId] = useState('')
  const [startScope, setStartScope] = useState<'source' | 'selected'>('source')
  const [startAutoApply, setStartAutoApply] = useState(true)
  const [startOpen, setStartOpen] = useState(false)
  const [confirmation, setConfirmation] = useState<Confirm>()
  const [reviewItem, setReviewItem] = useState<MetadataItem>()
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const mutation = useRef<AbortController>(null)
  const accepted = useRef<{ routeId: string; batchId: string; status: string }>(receipt?.id === routeId ? { routeId, batchId: routeId, status: receipt.status } : null)
  const currentRequest = useRef<AbortController>(null)
  const reloadLatest = useRef(false)
  const readAfterApply = useRef(false)
  const pendingQuery = useRef<{ key: string; search: string }>(null)
  const reviewOpener = useRef<HTMLButtonElement>(null)
  const resultsRegion = useRef<HTMLElement>(null)
  const currentConfig = configRead?.routeId === routeId ? configRead : undefined
  const config = currentConfig?.config
  const configError = currentConfig?.error
  const configLoading = !currentConfig
  const batch = state.batch
  const activeBatch = !!batch && ['RUNNING', 'PAUSED'].includes(batch.status)
  const showBatch = !!batch && (!selectionPreview || showPrevious)
  const configured = !!config?.enabled && !!config.providers.length
  const loading = configLoading || (state.loading && !batch)
  const changingQuery = navigation.location?.pathname === basePath && navigation.location.search !== location.search
  const rowsCurrent = state.filters?.page === page && state.filters.status === status && state.filters.q === q && state.filters.sort === sort
  const queryBusy = busy || loading || changingQuery
  const rowsBusy = queryBusy || !rowsCurrent
  const totalPages = Math.ceil((batch?.totalElements ?? 0) / 20)
  const canStart = configured && !activeBatch && !busy && !state.loading
  const selectedSource = sources.find(source => source.id === sourceId)
  const retryReason = batch?.status === 'CANCELLED' ? '已终止批次不能重试，请新建批次' : !configured ? '请到设置 → 音乐平台启用查询' : ''
  const startReason = !config ? '请先成功读取并保存平台设置' : activeBatch ? '已有运行或暂停的批次，请先完成或终止' : !configured ? '请到设置 → 音乐平台启用并选择平台' : ''
  const settingsSummary = config?.enabled ? config.providers.map(provider => providerNames[provider]).join('、') || '尚未选择平台' : '平台查询未启用'
  const thresholdLabel = percent.format(config?.threshold ?? metadataDefaults.threshold)
  const intervalSummary = `${config?.minIntervalSeconds ?? metadataDefaults.minIntervalSeconds}～${config?.maxIntervalSeconds ?? metadataDefaults.maxIntervalSeconds} 秒`
  const reviewOpen = !!reviewItem

  useEffect(() => { setKeyword(q) }, [routeId, q])
  useEffect(() => {
    reviewOpener.current = null
    setReviewItem(undefined)
    setActionError('')
    setNotice('')
  }, [routeId])
  useEffect(() => {
    setConfirmation(undefined)
    setStartOpen(false)
    setBusy(false)
    return () => {
      mutation.current?.abort()
      mutation.current = null
    }
  }, [routeId, selectedKey])
  useEffect(() => {
    setShowPrevious(false)
    if (selectedKey && !routeId) setSourceId('')
  }, [selectedKey, routeId])
  useEffect(() => {
    const controller = new AbortController()
    setConfigRead(undefined)
    void musicPlatformSettings.get(controller.signal).then(result => {
      if (!controller.signal.aborted) setConfigRead({ routeId, config: result })
    }).catch(error => {
      if (!controller.signal.aborted) setConfigRead({ routeId, error: message(error, '设置读取失败') })
    })
    return () => controller.abort()
  }, [configAttempt, routeId])
  useEffect(() => {
    let active = true
    async function load() {
      const items: MediaSource[] = []
      setSourceLoading(true)
      setSourceError('')
      try {
        for (let page = 0; active; page++) {
          const source = await media.list(page, 100)
          if (!active) return
          items.push(...source.items)
          if (!source.items.length || items.length >= source.totalElements) break
        }
        if (active) setSources(items)
      } catch (error) {
        if (active) setSourceError(message(error, '读取媒体来源失败'))
      } finally {
        if (active) setSourceLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [sourceAttempt])

  useEffect(() => {
    if (busy || (reviewOpen && !readAfterApply.current)) return
    readAfterApply.current = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function refresh() {
      clearTimeout(timer)
      currentRequest.current?.abort()
      if (document.hidden) return
      const request = new AbortController()
      currentRequest.current = request
      const valid = () => !request.signal.aborted && !mutation.current && !document.hidden
      const filter: BatchFilters = { page, status, q, sort }
      const storedId = accepted.current?.routeId === routeId ? accepted.current.batchId : ''
      const id = routeId || (reloadLatest.current ? '' : storedId)
      setRead(current => ({ ...(current.routeId === routeId ? current : initialRead(routeId, receipt)), loading: true }))
      let delay: number | undefined
      try {
        let result = id ? await metadataBatches.get(id, filter, request.signal) : await metadataBatches.latest(request.signal)
        if (!valid()) return
        if (!id && result && (filter.status || filter.q || filter.page || filter.sort !== 'DEFAULT')) result = await metadataBatches.get(result.id, filter, request.signal)
        if (!valid()) return
        reloadLatest.current = false
        accepted.current = result ? { routeId, batchId: result.id, status: result.status } : null
        const last = Math.max(0, Math.ceil((result?.totalElements ?? 0) / 20) - 1)
        if (page > last) {
          if (pendingQuery.current?.key !== location.key) void updateRoute({ page: last ? String(last) : undefined })
        } else {
          setRead({ routeId, batch: result ?? null, filters: filter, loading: false, error: '', observedAt: result?.observedAt || new Date().toISOString() })
          if (result?.status === 'RUNNING' && !reviewOpen) delay = 2000
        }
      } catch (error) {
        if (!valid()) return
        setRead(current => ({ ...current, loading: false, error: message(error, '读取批次失败') }))
        if (!reviewOpen && accepted.current?.routeId === routeId && accepted.current.status === 'RUNNING') delay = 5000
      } finally {
        if (delay && valid()) timer = setTimeout(() => void refresh(), delay)
      }
    }
    function visibility() {
      currentRequest.current?.abort()
      clearTimeout(timer)
      if (document.hidden) setRead(current => ({ ...current, loading: false }))
      else if (!reviewOpen) void refresh()
    }
    document.addEventListener('visibilitychange', visibility)
    void refresh()
    return () => {
      currentRequest.current?.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [location.key, location.search, location.hash, navigate, routeId, page, status, q, sort, receipt, readAttempt, busy, reviewOpen])

  function updateRoute(change: Record<string, string | undefined>, refreshSame = false) {
    const base = pendingQuery.current?.key === location.key ? pendingQuery.current.search : route.toString()
    const params = new URLSearchParams(base)
    for (const [key, value] of Object.entries(change)) {
      if (value === undefined) params.delete(key)
      else params.set(key, value)
    }
    const search = params.toString()
    if (search === base) {
      if (refreshSame) refresh()
      return
    }
    const request = { key: location.key, search }
    pendingQuery.current = request
    return navigate({ pathname: basePath, search, hash: location.hash }, { replace: true })?.finally(() => {
      if (pendingQuery.current === request) pendingQuery.current = null
    })
  }
  function changeFilters(change: Partial<BatchFilters>, refreshSame = false) {
    void updateRoute({
      ...(change.page !== undefined && { page: change.page ? String(change.page) : undefined }),
      ...(change.status !== undefined && { status: change.status || undefined }),
      ...(change.q !== undefined && { q: change.q || undefined }),
      ...(change.sort !== undefined && { sort: change.sort === 'DEFAULT' ? undefined : change.sort }),
    }, refreshSame)
  }
  function refresh() { setReadAttempt(value => value + 1) }
  function retryConfiguration() {
    currentRequest.current?.abort()
    reloadLatest.current = !routeId
    setConfigRead(undefined)
    setConfigAttempt(value => value + 1)
    refresh()
  }
  function openReview(item: MetadataItem, opener: HTMLButtonElement) {
    reviewOpener.current = opener
    setReviewItem(item)
  }
  function closeReview() {
    const opener = reviewOpener.current
    const region = resultsRegion.current
    const address = window.location.hash
    reviewOpener.current = null
    setReviewItem(undefined)
    if (!opener || !region) return
    requestAnimationFrame(() => {
      if (reviewOpener.current || resultsRegion.current !== region || window.location.hash !== address) return
      const target = region.contains(opener) && !opener.disabled ? opener : region
      target.focus({ preventScroll: true })
    })
  }
  function finishReview(batchId: string, itemId: string) {
    currentRequest.current?.abort()
    setRead(current => {
      const previous = current.batch
      if (current.routeId !== routeId || previous?.id !== batchId) return current
      const item = previous.items.find(row => row.id === itemId)
      if (item?.status !== 'REVIEW') return current
      const reviewOnly = current.filters?.status === 'REVIEW'
      const items = reviewOnly ? previous.items.filter(row => row.id !== item.id)
        : previous.items.map(row => row.id === item.id ? { ...row, status: 'MANUAL_APPLIED', error: null } : row)
      return { ...current, batch: {
        ...previous, items, review: Math.max(0, previous.review - 1), applied: previous.applied + 1,
        totalElements: reviewOnly ? Math.max(0, previous.totalElements - 1) : previous.totalElements,
      } }
    })
    readAfterApply.current = true
    refresh()
  }
  function openStart() {
    if (!canStart) return
    setActionError('')
    setStartScope(selectedIds.length && !sourceId ? 'selected' : 'source')
    setStartAutoApply(true)
    setStartOpen(true)
  }
  async function action(
    operation: (signal: AbortSignal) => Promise<MetadataBatch>,
    done: (result: MetadataBatch) => void | Promise<void>,
    { opensBatch = false, retryItemId }: { opensBatch?: boolean; retryItemId?: string } = {},
  ) {
    if (mutation.current) return
    currentRequest.current?.abort()
    const controller = new AbortController()
    mutation.current = controller
    setBusy(true)
    setActionError('')
    setNotice('')
    try {
      const result = await operation(controller.signal)
      if (controller.signal.aborted) return
      const receiptRoute = opensBatch ? result.id : routeId
      accepted.current = { routeId: receiptRoute, batchId: result.id, status: result.status }
      const observedAt = result.observedAt ?? new Date().toISOString()
      setRead(current => {
        const previous = current.batch
        const receiptMatchesQuery = page === defaultFilters.page && !status && !q && sort === defaultFilters.sort
        // Action endpoints return the unfiltered first page. Keep other queries intact while refreshing their rows.
        if (!opensBatch && previous?.id === result.id && !receiptMatchesQuery) {
          const { items, page: currentPage, size, totalElements } = previous
          let retainedItems = items
          if (retryItemId) {
            const updated = result.items.find(item => item.id === retryItemId)
            const visibleStatus = current.filters?.status ?? status
            const matchesStatus = updated && (!visibleStatus || visibleStatus === updated.status
              || (visibleStatus === 'APPLIED' && ['AUTO_APPLIED', 'MANUAL_APPLIED'].includes(updated.status)))
            retainedItems = items.flatMap(item => {
              if (item.id !== retryItemId) return [item]
              return matchesStatus ? [updated] : []
            })
          }
          return { routeId, batch: { ...result, items: retainedItems, page: currentPage, size, totalElements }, loading: true, observedAt, error: '' }
        }
        return { routeId: receiptRoute, batch: result, filters: defaultFilters, loading: false, observedAt, error: '' }
      })
      await done(result)
    } catch (error) {
      if (!controller.signal.aborted) setActionError(message(error, '操作失败'))
    } finally {
      if (mutation.current === controller) {
        mutation.current = null
        setBusy(false)
      }
    }
  }
  function start() {
    const all = startScope === 'source'
    if (!canStart || (all ? !!sourceId && !selectedSource : !selectedIds.length)) return
    const input = { all, songIds: all ? [] : selectedIds, sourceId: all && sourceId ? sourceId : undefined, autoApply: startAutoApply }
    void action(signal => metadataBatches.start(input, signal), result => {
      setKeyword('')
      setStartOpen(false)
      const params = new URLSearchParams({ batch: result.id })
      return navigate({ pathname: basePath, search: params.toString(), hash: location.hash }, { replace: true, state: { batchReceipt: result } })
    }, { opensBatch: true })
  }
  function control(kind: 'pause' | 'resume' | 'cancel') {
    if (!batch) return
    if (kind === 'cancel') { setConfirmation({ type: 'cancel', batchId: batch.id }); return }
    handleControl(kind)
  }
  function handleControl(kind: 'pause' | 'resume' | 'cancel') {
    if (!batch) return
    void action(signal => metadataBatches.control(batch.id, kind, signal), result => {
      setNotice(`批次${batchNames[result.status] || result.status}`)
    })
  }
  function handleRetry(id: string) {
    if (!batch) return
    void action(signal => metadataBatches.retry(batch.id, id, signal), () => {
      setNotice('已进入等待处理；尚未完成匹配或写入')
    }, { retryItemId: id })
  }
  function retry(id: string) {
    if (!batch || retryReason) return
    if (batch.autoApply) setConfirmation({ type: 'retry', batchId: batch.id, itemId: id })
    else handleRetry(id)
  }
  function selectStatus(next: string) {
    changeFilters({ status: next, page: 0 }, true)
  }
  function resetFilters() {
    setKeyword('')
    changeFilters({ page: 0, status: '', q: '' }, true)
  }
  function manual(item: MetadataItem) {
    if (!batch) return
    const params = new URLSearchParams({ lens: 'songs', reviewSongId: item.songId, returnBatch: batch.id })
    const filters = new URLSearchParams()
    if (status) filters.set('status', status)
    if (q) filters.set('q', q)
    if (sort !== 'DEFAULT') filters.set('sort', sort)
    if (page) filters.set('page', String(page))
    if (filters.size) params.set('returnBatchQuery', filters.toString())
    void navigate('/library/songs?' + params)
  }

  const primary = [
    { status: '', label: '全部', value: batch?.total }, { status: 'REVIEW', label: '待审核', value: batch?.review },
    { status: 'APPLIED', label: '已应用', value: batch?.applied }, { status: 'SKIPPED_EXISTING', label: '已跳过', value: batch?.skippedExisting },
    { status: 'FAILED', label: '失败', value: batch?.failed },
  ]
  const extras = [
    { status: 'PENDING', label: batch?.status === 'CANCELLED' ? '终止未处理' : '待处理', value: batch?.pending },
    { status: 'PROCESSING', label: '处理中', value: batch?.processing },
    { status: 'AUTO_APPLIED', label: '已自动应用' }, { status: 'MANUAL_APPLIED', label: '已确认应用' },
  ]
  const extraStatus = primary.some(entry => entry.status === status) ? '' : status
  const empty = !rowsCurrent
    ? state.error && !state.loading ? '当前筛选结果暂不可读' : '正在读取符合条件的歌曲…'
    : q ? '未找到歌曲' : status === 'REVIEW' ? '当前没有待审核歌曲' : status === 'FAILED' ? '没有匹配失败的歌曲' : '当前状态下没有歌曲'
  const controlDialog = confirmation?.type === 'cancel'
    ? { title: '终止批次', message: '终止后，未处理歌曲不再继续，不能恢复或重试本批次；已获取候选保留，已完成的歌曲资料写入不会自动撤销。在途平台请求可能仍需结束。之后可新建批次。', agree: '终止批次', decline: '继续处理' }
    : confirmation?.type === 'retry' ? { title: '重新匹配', message: '本批次已启用自动写入。重新匹配会检查当前应用条件，达到阈值的第一项候选可自动应用。', agree: '按现有规则匹配', decline: '取消' }
      : confirmation?.type === 'reason' ? {
          title: confirmation.item.status === 'FAILED' ? '失败原因' : '处理结果', agree: '知道了',
          message: confirmation.item.error || (confirmation.item.status === 'SKIPPED_EXISTING' ? '歌曲已有应用结果，本批次保留原资料。' : confirmation.item.status === 'AUTO_APPLIED' ? '本批次已按自动写入条件完成应用。具体当前字段可在歌曲详情查看。' : '该项已确认或在查询期间获得确认，已有歌曲资料保留。具体字段可在歌曲详情查看。'),
        } : undefined

  return <AdminPage>
    <PageActions title="歌曲信息">
      <Button type="button" size="sm" className="[@media(pointer:coarse)]:h-9" disabled={!canStart} title={startReason} onClick={openStart}><Play aria-hidden="true" />开始匹配</Button>
    </PageActions>
    <StatusStrip aria-label="匹配配置" className="min-h-10 px-2.5 py-1 [&>div:first-child]:w-full [&>div:first-child]:gap-x-1.5 sm:[&>div:first-child]:gap-x-3">
      {selectionPreview ? <div className={group}><span className={muted}>下一次匹配范围</span><strong>曲库所选 {selectedIds.length} 首歌曲</strong><Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setSourceId(''); updateRoute({ songIds: undefined }) }}>改为选择来源</Button></div>
        : <label className="flex min-w-0 items-center gap-1.5 text-xs sm:text-sm"><span className="sr-only shrink-0 sm:not-sr-only">下一次匹配范围</span><select className="min-h-8 w-26 min-w-0 rounded-md border border-border bg-card px-1.5 text-xs sm:w-48 sm:px-2 sm:text-sm" aria-label="匹配歌曲来源" title="用于下一次匹配，不改变当前批次" value={sourceId} disabled={sourceLoading || busy} onChange={event => setSourceId(event.target.value)}><option value="">全部媒体来源</option>{sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}</select></label>}
      <Button asChild variant="ghost" size="sm" className="h-8 gap-1 px-1.5 text-xs [@media(pointer:coarse)]:h-8 sm:px-2 sm:text-sm"><Link title={settingsSummary + '，间隔 ' + intervalSummary} to={'/system/music-platforms?' + new URLSearchParams({ returnTo: location.pathname + location.search + location.hash })}><Settings className="hidden sm:block" aria-hidden="true" />{config ? config.enabled ? `已启用 ${config.providers.length} 个平台` : '平台未启用' : '音乐平台设置'}<ArrowRight className="size-3" aria-hidden="true" /></Link></Button>
      {config && <span className="text-xs text-muted-foreground sm:text-sm">匹配阈值 <strong>{thresholdLabel}</strong></span>}
    </StatusStrip>
    {configError && <ReadError error={configError} action="重新读取配置" retry={retryConfiguration} />}
    {actionError && !startOpen && <ReadError error={actionError} />}
    {state.error && <ReadError error={state.error} action="重新读取进度" retry={refresh} />}
    {notice && <p role="status" className={muted}>{notice}</p>}
    {sourceError && <ReadError error={'媒体来源读取失败：' + sourceError} retry={() => setSourceAttempt(value => value + 1)} />}
    {startReason && !loading && <p className={muted}>{startReason}</p>}
    {loading && <p role="status" className={muted}>正在读取配置与进度…</p>}

    {selectionPreview && !loading && <section className={group + ' rounded-[0.625rem] border border-border bg-card px-3 py-2.5'} aria-label="本次选择">
      <h2 className="font-semibold">已选择 {selectedIds.length} 首歌曲，尚未开始本次匹配</h2>
      {batch && <Button type="button" variant="ghost" aria-expanded={showPrevious} onClick={() => setShowPrevious(value => !value)}>{showPrevious ? '收起历史批次' : '查看上一次匹配结果'}</Button>}
      <Link className="text-primary hover:underline" to="/library/songs">返回曲库重新选择</Link>
    </section>}
    {showBatch && batch ? (
      <div className="grid min-w-0 gap-1">
        <BatchStatus batch={batch} previous={selectionPreview} busy={busy} loading={state.loading} configured={configured} notify={control} refresh={refresh} />
        {batch.status === 'CANCELLED' && <p className={muted}>批次已终止，未处理歌曲不会继续匹配；已获得的候选与应用结果保留。</p>}
        {batch.status === 'PAUSED' && <p className={muted}>批次已暂停，在途请求可能仍在结束；确认平台及设置后可继续。</p>}
        <section ref={resultsRegion} tabIndex={-1} className="grid min-w-0 gap-0.5 sm:gap-1" aria-label="批次歌曲" aria-busy={state.loading || loading || changingQuery}>
          <div className="grid min-w-0 items-center gap-0.5 sm:gap-1 lg:grid-cols-[auto_minmax(0,1fr)] lg:gap-3">
          <DataToolbar className="items-center gap-x-2">
            <div className="flex min-w-0 flex-wrap items-center gap-0.5 sm:gap-1" role="group" aria-label="歌曲处理状态">
              {primary.map(entry => <Button type="button" key={entry.status} variant={status === entry.status ? 'secondary' : 'ghost'} size="sm" className="h-8 rounded-full px-1.5 text-xs [@media(pointer:coarse)]:h-8 sm:px-2.5 sm:text-sm" data-status={entry.status || 'ALL'} aria-pressed={status === entry.status} disabled={busy || loading} onClick={() => selectStatus(entry.status)}>{entry.label} {entry.value ?? 0}</Button>)}
              <select className={field} aria-label="更多歌曲状态" value={extraStatus} disabled={busy || loading} onChange={event => selectStatus(event.target.value)}><option value="" disabled>更多</option>{extras.map(entry => <option value={entry.status} key={entry.status}>{entry.label}{entry.value !== undefined && `（${entry.value}）`}</option>)}</select>
            </div>
          </DataToolbar>
          <SearchToolbar compact searchLabel="批次歌曲筛选" label="搜索批次歌名或歌手" placeholder="原始歌名或歌手" maxLength={200}
            submitLabel="查询" value={keyword} disabled={busy || loading}
            onChange={value => { setKeyword(value); if (!value.trim() && q) changeFilters({ q: '', page: 0 }) }}
            onSubmit={event => { event.preventDefault(); changeFilters({ q: keyword.trim(), page: 0 }, true) }}
            filters={<select className={field + ' max-w-[8.5rem]'} aria-label="批次排序" disabled={busy || loading} value={sort}
              onChange={event => changeFilters({ sort: event.target.value, page: 0 })}>
              <option value="DEFAULT">默认顺序</option><option value="TITLE">原始歌名</option><option value="SCORE_DESC">相似度从高到低</option><option value="UPDATED_DESC">最近处理优先</option>
            </select>} />
          </div>
          <DataPanel pagination={
            <div className={group + ' justify-between text-sm text-muted-foreground'}>
            <span>共 {batch.total} 首歌曲{rowsCurrent && (status || q) && `，当前筛选 ${batch.totalElements} 首`}</span>
            {totalPages > 1 ? <nav className={group} aria-label="批次歌曲分页">
              <Button type="button" size="sm" variant="outline" disabled={!page || rowsBusy} onClick={() => changeFilters({ page: page - 1 })}>上一页</Button>
              <NumberedPages page={page + 1} pages={totalPages} loading={rowsBusy} jump={5} onPage={next => changeFilters({ page: next - 1 })} />
              <Button type="button" size="sm" variant="outline" disabled={page + 1 >= totalPages || rowsBusy} onClick={() => changeFilters({ page: page + 1 })}>下一页</Button>
            </nav> : rowsCurrent && <span>显示 {batch.items.length} 首</span>}
          </div>
          }>
            <BatchSongTable batch={batch} operations={{ busy: rowsBusy, retryReason, onReview: openReview, onManual: manual, onRetry: retry, onReason: item => setConfirmation({ type: 'reason', item }) }} emptyTitle={empty} reset={resetFilters} resetDisabled={queryBusy} />
          </DataPanel>
          {!!batch.legacySkipped && <p className={muted}>此历史批次有 {batch.legacySkipped} 首跳过项仅保存汇总，计入整体进度；没有原始歌曲明细可供搜索和展示。</p>}
          {retryReason && <p className={muted}>重新匹配 / 重试不可用：{retryReason}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Link className="text-sm text-primary hover:underline" to="/library/songs">返回全部歌曲</Link>
            <details><summary className="py-1 text-sm text-muted-foreground">批次详情</summary><dl className={group + ' gap-4 text-sm text-muted-foreground'}><div><dt>创建时间</dt><dd>{batch.createdAt ? new Date(batch.createdAt).toLocaleString('zh-CN', { hour12: false }) : '未记录'}</dd></div><div><dt>待处理</dt><dd>{batch.pending}</dd></div><div><dt>处理中</dt><dd>{batch.processing}</dd></div><div><dt>已应用</dt><dd>{batch.applied}</dd></div><div><dt>待审核</dt><dd>{batch.review}</dd></div><div><dt>已跳过</dt><dd>{batch.skippedExisting}</dd></div>{state.observedAt && <div><dt>最近读取</dt><dd>{new Date(state.observedAt).toLocaleTimeString()}</dd></div>}</dl></details>
          </div>
        </section>
      </div>
    ) : !selectionPreview && !loading && !state.error && <DataPanel empty={<><h2 className="font-semibold">暂无匹配批次</h2><Button type="button" disabled={!canStart} onClick={openStart}>开始匹配</Button><Link className="text-sm text-primary hover:underline" to="/library/songs">返回全部歌曲</Link></>} />}
    <Dialog open={startOpen} onOpenChange={open => { if (!open && !busy) setStartOpen(false) }}>
      <DialogContent showCloseButton={!busy} onInteractOutside={event => { if (busy) event.preventDefault() }} aria-describedby={undefined}
        header={<DialogHeader><DialogTitle>开始匹配歌曲资料</DialogTitle></DialogHeader>}
        footer={<>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setStartOpen(false)}>取消</Button>
          <Button type="button" disabled={!canStart || (startScope === 'source' ? !!sourceId && !selectedSource : !selectedIds.length)} onClick={start}>确认开始匹配</Button>
        </>}>
        {actionError && <ReadError error={actionError} />}
        <fieldset className="grid gap-2" disabled={busy}>
          <legend className="sr-only">匹配范围</legend>
          <label className="flex items-center gap-2 rounded-lg border border-border p-3"><input type="radio" className="accent-primary" name="scope" value="source" checked={startScope === 'source'} onChange={() => setStartScope('source')} /><strong>{selectedSource?.name || '全部媒体来源'}</strong></label>
          {!!selectedIds.length && !sourceId && <label className="flex items-center gap-2 rounded-lg border border-border p-3"><input type="radio" className="accent-primary" name="scope" value="selected" checked={startScope === 'selected'} onChange={() => setStartScope('selected')} /><strong>从曲库选择的 {selectedIds.length} 首歌曲</strong></label>}
        </fieldset>
        <p className={muted}>查询平台：{settingsSummary}</p>
        <div className="grid gap-1">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="batch-auto-apply">自动应用高相似度候选</label>
            <Switch id="batch-auto-apply" aria-describedby="batch-auto-apply-help" checked={startAutoApply} disabled={busy} onChange={event => setStartAutoApply(event.target.checked)} />
          </div>
          <p id="batch-auto-apply-help" className={muted}>{startAutoApply ? `第一项候选达到 ${thresholdLabel} 相似度时直接应用，其余结果可审核。` : '匹配完成后可在审核时确认应用。'} 已应用的歌曲会跳过。</p>
        </div>
        <p className={muted}>查询间隔 {intervalSummary}。歌名与歌手将发送至启用的平台。匹配不会修改媒体文件。</p>
      </DialogContent>
    </Dialog>
    {confirmation && controlDialog && <Dialog open onOpenChange={open => { if (!open) setConfirmation(undefined) }}>
      <DialogContent
        header={<DialogHeader><DialogTitle>{controlDialog.title}</DialogTitle><DialogDescription>{controlDialog.message}</DialogDescription></DialogHeader>}
        footer={<>
          {controlDialog.decline && <Button type="button" variant="outline" onClick={() => setConfirmation(undefined)}>{controlDialog.decline}</Button>}
          <Button type="button" variant={confirmation.type === 'cancel' ? 'destructive' : 'default'} onClick={() => {
            setConfirmation(undefined)
            if (confirmation.type === 'reason' || confirmation.batchId !== batch?.id) return
            if (confirmation.type === 'cancel') handleControl('cancel')
            else handleRetry(confirmation.itemId)
          }}>{controlDialog.agree}</Button>
        </>}>
      </DialogContent>
    </Dialog>}
    {reviewItem && batch && <SongReviewDialog songId={reviewItem.songId} initialCandidates={reviewItem.candidates} batchId={batch.id} itemId={reviewItem.id} autoSelectThreshold={batch.threshold} presentation="drawer" onClose={closeReview} onApplied={() => finishReview(batch.id, reviewItem.id)} />}
  </AdminPage>
}
