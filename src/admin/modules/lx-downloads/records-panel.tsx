import { FolderDown, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { DataPanel, DataToolbar } from '@/components/admin'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { active, bytes, lx, message, qualities, stateNames, type Batch, type Item, type Page, type Status } from './api'
import { downloadConfiguration } from './catalog'
import { catalogText, displayTrack } from './presentation'
import { ConfirmAction, DownloadError, PlatformBadge, RadioGroup, TrackArtwork, group, muted } from './ui'

const filters = [{ value: 'all', label: '全部' }, { value: 'active', label: '进行中' }, { value: 'done', label: '已完成' }, { value: 'attention', label: '需处理' }]
const matches = (batch: Batch, value: string) => value === 'all' || (value === 'active' ? active(batch.status) : value === 'done' ? batch.status === 'COMPLETED' : !active(batch.status) && batch.status !== 'COMPLETED')
const saved = (batch: Batch) => (batch.counts.SUCCESS || 0) + (batch.counts.SKIPPED || 0)
const processing = (batch: Batch) => (batch.counts.RESOLVING || 0) + (batch.counts.DOWNLOADING || 0) + (batch.counts.PUBLISHING || 0)
const attention = (batch: Batch) => (batch.counts.FAILED || 0) + (batch.counts.INTERRUPTED || 0) + (batch.counts.CANCELLED || 0)
const qualityName = (value: string) => value === 'auto' ? '自动音质' : qualities[value] || value
const date = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false })
type Confirmation = { type: 'cancel'; batch: Batch } | { type: 'retry'; batch: Batch; configuration: Status }

function Progress({ label, percent, value, max = 100 }: { label: string; percent?: number; value?: number; max?: number }) {
  return <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={label} aria-valuenow={value ?? percent} aria-valuemin={0} aria-valuemax={max}>
    <div className={`h-full rounded-full bg-primary ${percent === undefined ? 'motion-safe:animate-pulse' : ''}`} style={{ width: (percent ?? 35) + '%' }} />
  </div>
}

function PageNav({ label, total, page, loading, unit, setPage }: { label: string; total: number; page: number; loading: boolean; unit: string; setPage: (page: number) => void }) {
  return total > 20 && <nav className={group + ' justify-center'} aria-label={label}><Button type="button" variant="outline" disabled={loading || page === 0} onClick={() => setPage(page - 1)}>上一页</Button><span className={muted}>第 {page + 1} 页 · 共 {total} {unit}</span><Button type="button" variant="outline" disabled={loading || (page + 1) * 20 >= total} onClick={() => setPage(page + 1)}>下一页</Button></nav>
}

function ItemRow({ item, onSearch }: { item: Item; onSearch: (title: string) => void }) {
  const track = displayTrack(item.track)
  const percent = item.totalBytes && item.totalBytes > 0 ? Math.min(100, Math.floor(item.receivedBytes / item.totalBytes * 100)) : undefined
  return <li className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
    <div className="flex min-w-0 items-center gap-3"><TrackArtwork url={track.coverUrl} /><div className="min-w-0 wrap-anywhere"><strong>{track.title}</strong><div className={group + ' text-xs text-muted-foreground'}><span>{track.artists.join(' / ')}</span><PlatformBadge platform={track.platform} />{item.resolvedQuality && <span>{qualities[item.resolvedQuality] || item.resolvedQuality}</span>}</div></div></div>
    <div className={group + ' text-sm'}><Badge variant="secondary" role="status">{stateNames[item.status] || item.status}</Badge>
      {['FAILED', 'INTERRUPTED'].includes(item.status) && <Button type="button" variant="ghost" size="sm" onClick={() => onSearch(track.title)}>重新搜索此歌</Button>}
      {item.songId && ['SUCCESS', 'SKIPPED'].includes(item.status) && <Button asChild variant="ghost" size="sm"><Link to={`/library/songs?detailSongId=${encodeURIComponent(item.songId)}`}>打开歌曲 ↗</Link></Button>}
    </div>
    {item.status === 'DOWNLOADING' && <div className="grid gap-1 sm:col-span-2"><div className="flex justify-between gap-2 text-xs text-muted-foreground"><span>{bytes(item.receivedBytes)}{item.totalBytes ? ' / ' + bytes(item.totalBytes) : ' · 正在接收'}</span>{percent !== undefined && <span>{percent}%</span>}</div><Progress label={track.title + '下载进度'} percent={percent} /></div>}
    {item.message && <p className="text-sm text-destructive wrap-anywhere sm:col-span-2">{catalogText(item.message)}</p>}
  </li>
}

export function RecordsPanel({ visible, status, batchId, revision, receipt, onCreated, onChanged, onChoose, onSearch }: {
  visible: boolean; status?: Status; batchId: string; revision: number; receipt?: Batch; onCreated: (batch: Batch) => void;
  onChanged: () => void; onChoose: (id: string) => void; onSearch: (title: string) => void
}) {
  const [filter, setFilter] = useState('all')
  const [recordPosition, setRecordPosition] = useState({ revision, page: 0 })
  const [itemPosition, setItemPosition] = useState({ id: batchId, page: 0 })
  const [attempt, setAttempt] = useState(0)
  const [list, setList] = useState<Page<Batch>>()
  const [readBatch, setSelected] = useState<Batch>()
  const [selectedFromList, setSelectedFromList] = useState<Batch>()
  const [itemResult, setItems] = useState<{ id: string; result: Page<Item> }>()
  const [loading, setLoading] = useState(true)
  const [itemLoading, setItemLoading] = useState(false)
  const [error, setError] = useState('')
  const [itemError, setItemError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<Confirmation>()
  const alive = useRef(false)
  const reading = useRef<AbortController>(null)
  const changing = useRef(false)
  const cancellations = useRef(new Set<string>())
  const detailRef = useRef<HTMLElement>(null)
  const revealed = useRef('')
  const focusRequested = useRef('')
  const currentSelection = useRef('')
  const lastActive = useRef({ list: false, selection: false })
  const changed = useRef(onChanged)
  const sameRevision = recordPosition.revision === revision
  const listPage = sameRevision ? recordPosition.page : 0
  const matchingReceipt = batchId && receipt?.id === batchId ? receipt : undefined
  const visibleReceipt = matchingReceipt && cancellations.current.has(matchingReceipt.id) ? { ...matchingReceipt, status: 'CANCELLING' } : matchingReceipt
  const selected = (!batchId || batchId === readBatch?.id ? readBatch : undefined) ?? visibleReceipt
    ?? (batchId === selectedFromList?.id ? selectedFromList : undefined)
  const itemPage = itemPosition.id === batchId ? itemPosition.page : 0
  const items = itemResult && itemResult.id === selected?.id ? itemResult.result : undefined
  const activeBatches = status?.activeBatches ?? 0

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  useEffect(() => { changed.current = onChanged }, [onChanged])
  useEffect(() => { if (!visible && !changing.current) setConfirm(undefined) }, [visible])
  useEffect(() => {
    if (!batchId) revealed.current = ''
    if (!visible || !batchId || selected?.id !== batchId || !items || itemLoading || (revealed.current === batchId && focusRequested.current !== batchId)) return
    revealed.current = batchId
    focusRequested.current = ''
    const element = detailRef.current
    element?.focus({ preventScroll: true })
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    element?.scrollIntoView({ behavior, block: 'start' })
  }, [batchId, itemLoading, items, selected?.id, visible])

  useEffect(() => {
    if (busy) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let controller: AbortController | undefined

    async function refresh() {
      clearTimeout(timer)
      controller?.abort()
      if (document.hidden) return
      const request = new AbortController()
      controller = request
      reading.current = request
      setLoading(true)
      const valid = () => !request.signal.aborted && !document.hidden && !changing.current
      let readFailed = false
      const preferredId = batchId || currentSelection.current
      const pendingCancellations = new Set(cancellations.current)
      function applyCancellation(batch: Batch) {
        if (!pendingCancellations.has(batch.id)) return batch
        if (!active(batch.status)) {
          cancellations.current.delete(batch.id)
          return batch
        }
        return { ...batch, status: 'CANCELLING' }
      }
      async function loadList() {
        try {
          const result = await lx.batches(listPage, request.signal)
          if (!valid()) return
          const entries = result.items.map(applyCancellation)
          setList({ ...result, items: entries })
          setError('')
          lastActive.current.list = entries.some(batch => active(batch.status))
          if (preferredId) return entries.find(batch => batch.id === preferredId)
          if (visible) return entries.find(batch => active(batch.status)) || entries[0]
        } catch (error) {
          if (!valid()) return
          setError(message(error))
          readFailed = true
        }
      }

      async function loadDetails(id: string, listing: Promise<Batch | undefined>) {
        setItemLoading(true)
        setItemError('')
        if (currentSelection.current !== id) {
          currentSelection.current = id
          lastActive.current.selection = false
          setItems(undefined)
        }
        let detailError = ''
        const batchRequest = batchId
          ? lx.batch(id, request.signal).catch(async error => {
            const listed = await listing
            if (listed) return listed
            throw error
          })
          : listing.then(listed => listed ?? lx.batch(id, request.signal))
        await Promise.all([
          batchRequest.then(value => {
            if (!valid()) return
            const batch = applyCancellation(value)
            setSelected(batch)
            lastActive.current.selection = active(batch.status)
          }).catch(error => { detailError = message(error) }),
          lx.items(id, itemPage, request.signal).then(result => {
            if (valid()) setItems({ id, result })
          }).catch(error => { detailError ||= message(error) }),
        ])
        if (valid()) {
          setItemLoading(false)
          setItemError(detailError)
          readFailed ||= !!detailError
        }
      }

      try {
        const listing = loadList()
        if (batchId) {
          await Promise.all([listing, loadDetails(batchId, listing)])
        } else {
          const listed = await listing
          const id = listed?.id || preferredId
          if (valid() && id) await loadDetails(id, listing)
        }
        if (valid()) changed.current()
      } finally {
        if (valid()) {
          setLoading(false)
          const processing = activeBatches > 0 || lastActive.current.list || lastActive.current.selection
          if (processing || (visible && readFailed)) {
            const delay = readFailed ? 5000 : visible ? 1000 : 2500
            timer = setTimeout(() => void refresh(), delay)
          }
        }
      }
    }
    function visibility() {
      clearTimeout(timer)
      controller?.abort()
      if (document.hidden) { setLoading(false); setItemLoading(false) }
      else void refresh()
    }
    document.addEventListener('visibilitychange', visibility)
    void refresh()
    return () => {
      controller?.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [activeBatches, attempt, batchId, busy, itemPage, listPage, revision, visible])

  function choose(batch: Batch) {
    const { id } = batch
    setSelectedFromList(batch)
    focusRequested.current = id
    setItemPosition({ id, page: 0 })
    if (batchId === id) setAttempt(value => value + 1)
    onChoose(id)
  }
  async function action() {
    if (!confirm || changing.current) return
    const { type, batch } = confirm
    reading.current?.abort()
    changing.current = true
    setBusy(true)
    setActionError('')
    try {
      if (type === 'cancel') {
        await lx.cancel(batch.id)
        if (!alive.current) return
        cancellations.current.add(batch.id)
        const mark = (value: Batch) => value.id === batch.id && active(value.status) ? { ...value, status: 'CANCELLING' } : value
        setList(value => value && { ...value, items: value.items.map(mark) })
        setSelected(value => value && mark(value))
        setRecordPosition({ revision, page: 0 })
      } else {
        const current = await lx.status()
        if (!alive.current) return
        if (!current.ready || downloadConfiguration(current) !== downloadConfiguration(confirm.configuration)) {
          setConfirm({ ...confirm, configuration: current })
          setActionError(current.ready ? '保存位置或音源已变化，请核对后重新确认' : current.target.reason || '下载配置尚未就绪，请重新核对')
          return
        }
        const result = await lx.retry(batch.id)
        if (!alive.current) return
        focusRequested.current = result.batch.id
        onCreated(result.batch)
      }
      setConfirm(undefined)
    } catch (error) {
      if (alive.current) setActionError(message(error))
    } finally {
      changing.current = false
      if (alive.current) setBusy(false)
    }
  }

  const shownList = sameRevision || list?.page === listPage ? list : undefined
  const records = shownList?.items ?? []
  const currentReceipt = (shownList?.page ?? listPage) === 0 && batchId && receipt?.id === batchId && !records.some(batch => batch.id === receipt.id) ? selected : undefined
  const batches = currentReceipt ? [currentReceipt, ...records].slice(0, 20) : records
  const displayed = batches.filter(batch => matches(batch, filter))
  return <section aria-label="下载记录" hidden={!visible} className="min-w-0 space-y-3">
    <DataToolbar actions={<Button type="button" variant="ghost" size="icon" className="size-9" aria-label="刷新记录" title="刷新记录" disabled={loading} onClick={() => setAttempt(value => value + 1)}><RefreshCw aria-hidden="true" /></Button>}>
      <h2 className="sr-only md:not-sr-only md:font-semibold">下载记录</h2>
      <RadioGroup label="下载记录筛选" options={filters.map(option => ({ ...option, label: option.label + ' ' + batches.filter(batch => matches(batch, option.value)).length }))} value={filter} onChange={setFilter} />
    </DataToolbar>
    <DownloadError error={error} retry={() => setAttempt(value => value + 1)} />
    {!!batches.length && !displayed.length && <p role="status" className={muted}>当前页暂无{filters.find(option => option.value === filter)?.label}的下载批次。</p>}
    <DataPanel loading={loading && !batches.length} loadingLabel="正在读取下载记录" empty={!batches.length && !loading && !error && '暂无下载记录'}
      pagination={shownList && shownList.total > 20 && <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">筛选当前页的 {batches.length} 个批次</span>
        <PageNav label="下载记录分页" total={shownList.total} page={shownList.page} loading={loading} unit="批" setPage={page => {
          if (page === listPage) setAttempt(value => value + 1)
          else setRecordPosition({ revision, page })
        }} />
      </div>}>
      <div className="divide-y divide-border">
    {displayed.map(batch => {
      const processed = saved(batch)
      const progress = batch.total ? Math.min(100, Math.round(processed / batch.total * 100)) : 0
      const retryCount = attention(batch)
      return <article key={batch.id} className={`grid min-w-0 gap-1.5 px-3 py-3 hover:bg-muted/40 sm:px-4 ${selected?.id === batch.id ? 'bg-secondary/40' : ''}`}>
        <div className={group}>
          <span className="grid size-9 shrink-0 place-items-center rounded-md bg-secondary text-primary"><FolderDown className="size-5" aria-hidden="true" /></span>
          <div className="min-w-0 grow wrap-anywhere"><div className={group}><button className="text-left font-semibold hover:underline" type="button" onClick={() => choose(batch)}>{catalogText(batch.name)}</button><Badge variant={retryCount ? 'warning' : batch.status === 'SUCCEEDED' ? 'success' : 'secondary'}>{stateNames[batch.status] || batch.status}</Badge></div><p className={muted}>{date(batch.createdAt)} · {batch.total} 首 · {qualityName(batch.quality)}</p></div>
          <div className={group}><Button type="button" variant="outline" size="sm" onClick={() => choose(batch)}>{selected?.id === batch.id ? '刷新详情' : '查看歌曲'}</Button>
            {active(batch.status) && <Button type="button" variant="destructive-outline" size="sm" disabled={busy || batch.status === 'CANCELLING'} onClick={() => setConfirm({ batch, type: 'cancel' })}>取消未完成项目</Button>}
            {!!retryCount && <Button type="button" size="sm" disabled={busy || !status?.ready} onClick={() => { if (status?.ready) setConfirm({ batch, type: 'retry', configuration: status }) }}>重试未完成歌曲</Button>}
          </div>
        </div>
        <p className="flex justify-between gap-2 text-sm text-muted-foreground" aria-live="polite"><span>已加入曲库 {processed} / {batch.total} 首</span><span>{progress}%</span></p>
        <Progress label={catalogText(batch.name) + '入库进度'} percent={progress} value={processed} max={batch.total || 100} />
        <p className={group + ' text-xs text-muted-foreground'}><span>排队 {batch.counts.QUEUED || 0}</span><span>处理中 {processing(batch)}</span><span>已入库 {processed}</span></p>
        {!!retryCount && <p className="text-sm text-destructive">{retryCount} 首歌曲未完成</p>}
        <details><summary className="py-2 text-sm text-muted-foreground">保存位置与任务信息</summary><p className={muted}>保存到：{batch.path}</p><p className={muted}>音质：{qualityName(batch.quality)}</p></details>
      </article>
    })}
      </div>
    </DataPanel>
    {(selected || itemError || (itemLoading && batchId)) && <section ref={detailRef} aria-label="批次歌曲详情" tabIndex={-1} className="grid min-w-0 scroll-mt-20 gap-2 rounded-[0.625rem] border border-primary/25 bg-secondary/20 p-3 sm:p-4">
      <DataToolbar><h3 className="font-semibold wrap-anywhere">{catalogText(selected?.name || '下载详情')}</h3><p className={muted}>保存位置：{selected?.path}</p></DataToolbar>
      <DownloadError error={itemError} retry={() => setAttempt(value => value + 1)} />
      <DataPanel loading={itemLoading && !items} loadingLabel="正在读取歌曲记录…" pagination={items && items.total > 20 && <PageNav label="批次歌曲分页" total={items.total} page={items.page} loading={itemLoading} unit="首" setPage={page => {
        if (page === itemPage) setAttempt(value => value + 1)
        else setItemPosition({ id: batchId, page })
      }} />}>
        <ul className="divide-y divide-border px-3 sm:px-4">{items?.items.map(item => <ItemRow key={item.id} item={item} onSearch={onSearch} />)}</ul>
      </DataPanel>
    </section>}
    {confirm && <ConfirmAction title={confirm.type === 'cancel' ? '取消未完成下载' : '重新尝试下载'}
      message={confirm.type === 'cancel' ? `取消“${catalogText(confirm.batch.name)}”中尚未完成的歌曲？已经下载并入库的歌曲会保留。正在发布完整文件的歌曲会完成入库。` : `重试失败、中断和取消的歌曲。保存到：${confirm.configuration.target.path || '未设置'}；使用音源：${confirm.configuration.activeSource?.name || '未启用'}；音质：${qualityName(confirm.batch.quality)}。`}
      busy={busy} error={actionError} confirmLabel={confirm.type === 'cancel' ? '取消下载' : confirm.configuration.ready ? '开始重试' : '重新核对配置'}
      onCancel={() => { setConfirm(undefined); setActionError('') }} onConfirm={() => void action()} />}
  </section>
}
