import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { active, lx, message, type Batch, type Item, type Page, type Status } from './api'
import { downloadConfiguration } from './catalog'

export const queueFilters = [
  { value: 'all', label: '全部' }, { value: 'active', label: '进行中' },
  { value: 'done', label: '已完成' }, { value: 'attention', label: '需处理' },
] as const
type Filter = typeof queueFilters[number]['value']
type Confirmation = { type: 'cancel'; batch: Batch } | { type: 'retry'; batch: Batch; configuration: Status }
type Details = { id: string; batch?: Batch; items?: Page<Item>; error: string }

export const savedCount = (batch: Batch) => (batch.counts.SUCCESS ?? 0) + (batch.counts.SKIPPED ?? 0)
export const retryCount = (batch: Batch) => (batch.counts.FAILED ?? 0) + (batch.counts.INTERRUPTED ?? 0) + (batch.counts.CANCELLED ?? 0)
export const itemPercent = (item: Item) => item.totalBytes && item.totalBytes > 0
  ? Math.min(100, Math.max(0, Math.floor(item.receivedBytes / item.totalBytes * 100))) : undefined

function bucket(batch: Batch): Exclude<Filter, 'all'> {
  if (batch.status === 'COMPLETED') return 'done'
  return active(batch.status) ? 'active' : 'attention'
}

export function useDownloadQueue({ visible, status, batchId, revision, receipt, onCreated, onChanged }: {
  visible: boolean; status?: Status; batchId: string; revision: number; receipt?: Batch;
  onCreated: (batch: Batch) => void; onChanged: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [recordPosition, setRecordPosition] = useState({ revision, page: 0 })
  const [itemPosition, setItemPosition] = useState({ id: batchId, page: 0 })
  const [attempt, setAttempt] = useState(0)
  const [list, setList] = useState<Page<Batch> & { revision: number }>()
  const [details, setDetails] = useState<Details>()
  const [liveItems, setLiveItems] = useState(() => new Map<string, Item>())
  const [loading, setLoading] = useState(true)
  const [itemLoading, setItemLoading] = useState(false)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<Confirmation>()
  const alive = useRef(false)
  const reading = useRef<AbortController>(null)
  const changing = useRef(false)
  const cancellations = useRef(new Set<string>())
  const lastActive = useRef(false)
  const listPage = recordPosition.revision === revision ? recordPosition.page : 0
  const openedId = visible ? batchId : ''
  const itemPage = itemPosition.id === openedId ? itemPosition.page : 0
  const activeBatches = status?.activeBatches ?? 0
  const notifyChanged = useEffectEvent(onChanged)

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  useEffect(() => { if (!visible && !changing.current) setConfirm(undefined) }, [visible])
  useEffect(() => {
    if (!openedId) setItemPosition(position => position.id ? { id: '', page: 0 } : position)
  }, [openedId])

  useEffect(() => {
    if (busy) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let controller: AbortController | undefined

    async function refresh() {
      clearTimeout(timer)
      controller?.abort()
      if (document.hidden) return
      const request = new AbortController()
      controller = reading.current = request
      const { signal } = request
      const valid = () => !signal.aborted && !document.hidden && !changing.current
      setLoading(true)
      setItemLoading(!!openedId)
      let readFailed = false
      let drawerActive = false

      function applyCancellation(batch: Batch) {
        if (!cancellations.current.has(batch.id)) return batch
        if (active(batch.status)) return { ...batch, status: 'CANCELLING' }
        cancellations.current.delete(batch.id)
        return batch
      }

      const listing = lx.batches(listPage, signal).then(result => {
        if (!valid()) return
        const items = result.items.map(applyCancellation)
        lastActive.current = items.some(batch => active(batch.status))
        setList({ ...result, items, revision })
        setError('')
        setLoading(false)
        return items
      }).catch(reason => {
        if (!valid()) return
        readFailed = true
        setError(message(reason))
        setLoading(false)
      })

      const itemRequest = openedId ? lx.items(openedId, itemPage, signal) : undefined
      async function readDrawer() {
        if (!itemRequest) return
        const [summary, songs] = await Promise.allSettled([lx.batch(openedId, signal), itemRequest])
        if (!valid()) return
        const batch = summary.status === 'fulfilled' ? applyCancellation(summary.value) : (await listing)?.find(item => item.id === openedId)
        if (!valid()) return
        const error = songs.status === 'rejected' ? message(songs.reason) : summary.status === 'rejected' && !batch ? message(summary.reason) : ''
        drawerActive = !!batch && active(batch.status)
        readFailed ||= !!error
        setDetails(previous => ({ id: openedId,
          batch: batch ?? (previous?.id === openedId ? previous.batch : undefined),
          items: songs.status === 'fulfilled' ? songs.value : previous?.id === openedId ? previous.items : undefined,
          error,
        }))
        setItemLoading(false)
      }

      async function readLiveProgress() {
        if (!visible) return
        const batches = await listing
        if (!valid() || !batches) return
        // Batch summaries contain counts. Only read byte progress for a single track currently transferring.
        const transfers = batches.filter(batch => batch.total === 1 && active(batch.status) && batch.counts.DOWNLOADING)
        const samples = await Promise.all(transfers.map(async batch => {
          try {
            const result = await (batch.id === openedId && itemPage === 0 && itemRequest ? itemRequest : lx.items(batch.id, 0, signal))
            const item = result.items[0]
            return item?.status === 'DOWNLOADING' ? [batch.id, item] as const : undefined
          } catch { return undefined }
        }))
        if (valid()) setLiveItems(new Map(samples.filter(sample => sample !== undefined)))
      }

      try {
        await Promise.all([listing, readDrawer(), readLiveProgress()])
        if (valid()) notifyChanged()
      } finally {
        if (valid() && (activeBatches > 0 || lastActive.current || drawerActive || (visible && readFailed))) {
          timer = setTimeout(() => void refresh(), readFailed ? 5000 : visible ? 1000 : 2500)
        }
      }
    }

    function onVisibility() {
      clearTimeout(timer)
      controller?.abort()
      if (document.hidden) { setLoading(false); setItemLoading(false) }
      else void refresh()
    }
    document.addEventListener('visibilitychange', onVisibility)
    void refresh()
    return () => {
      controller?.abort()
      if (reading.current === controller) reading.current = null
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [activeBatches, attempt, busy, itemPage, listPage, openedId, revision, visible])

  function refresh() { setAttempt(value => value + 1) }
  function setListPage(page: number) { setRecordPosition({ revision, page }) }
  function setItemPage(page: number) { setItemPosition({ id: openedId, page }) }
  function dismissAction() { setConfirm(undefined); setActionError('') }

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
        setDetails(value => value?.batch ? { ...value, batch: mark(value.batch) } : value)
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
        setFilter('all')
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

  const shownList = list?.page === listPage ? list : undefined
  const records = shownList?.items ?? []
  const currentReceipt = listPage === 0 && list?.revision !== revision && receipt && !records.some(batch => batch.id === receipt.id)
    ? cancellations.current.has(receipt.id) ? { ...receipt, status: 'CANCELLING' } : receipt : undefined
  const batches = currentReceipt ? [currentReceipt, ...records].slice(0, shownList?.size ?? 20) : records
  const counts = { all: batches.length, active: 0, done: 0, attention: 0 }
  for (const batch of batches) counts[bucket(batch)]++
  const displayed = filter === 'all' ? batches : batches.filter(batch => bucket(batch) === filter)
  const drawer = openedId && details?.id !== openedId ? undefined : details
  const drawerBatch = drawer?.batch ?? batches.find(batch => batch.id === openedId)

  return {
    filter, setFilter, counts, displayed, list: shownList, listPage, loading, error, setListPage, refresh, liveItems,
    drawerBatch, drawerItems: drawer?.items, itemLoading, itemError: drawer?.error ?? '', setItemPage,
    confirm, setConfirm, dismissAction, busy, actionError, action,
  }
}

export type DownloadQueue = ReturnType<typeof useDownloadQueue>
