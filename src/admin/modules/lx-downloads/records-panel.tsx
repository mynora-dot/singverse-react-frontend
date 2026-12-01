import { CircleCheck, Download, LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router'
import { DataPanel } from '@/components/admin'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { active, bytes, lx, qualities, stateNames, type Batch, type Item, type Page, type Status } from './api'
import { itemPercent, queueFilters, retryCount, savedCount, type DownloadQueue } from './download-queue'
import { catalogText, displayTrack, sourceDetails } from './presentation'
import { ConfirmAction, DownloadError, PlatformBadge, RadioGroup, TrackArtwork, group, muted, restoreButtonFocus } from './ui'
import { useAcquireWorkspace } from './workspace-context'

const qualityName = (value: string) => value === 'auto' ? '自动音质' : qualities[value] || value
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const date = (value: string) => {
  const time = Date.parse(value)
  return Number.isFinite(time) ? dateFormat.format(time) : '—'
}
const songLink = (id: string) => '/library/songs?' + new URLSearchParams({ detailSongId: id })
const savedSong = (item?: Item) => item && ['SUCCESS', 'SKIPPED'].includes(item.status) ? item.songId || item.track.songId : null

function batchTone(batch: Batch) {
  if (batch.status === 'COMPLETED') return 'success'
  if (active(batch.status)) return 'secondary'
  return batch.status === 'FAILED' || batch.status === 'INTERRUPTED' ? 'destructive' : 'warning'
}

function BatchBadge({ batch }: { batch: Batch }) {
  const label = batch.status === 'COMPLETED' ? '已入库' : stateNames[batch.status] || batch.status
  return <Badge variant={batchTone(batch)} className="sv-lx-queue-badge">
    {batch.status === 'RUNNING' && batch.total === 1 && batch.counts.PUBLISHING ? '入库中' : label}
  </Badge>
}

function PageNav<T>({ label, data, loading, unit, setPage }: { label: string; data: Page<T>; loading: boolean; unit: string; setPage: (page: number) => void }) {
  const { page, size, total } = data
  return total > size && <nav className={group + ' justify-center'} aria-label={label}>
    <Button type="button" variant="outline" size="sm" disabled={loading || page === 0} onClick={() => setPage(page - 1)}>上一页</Button>
    <span className="text-xs text-muted-foreground">第 {page + 1} 页 · 共 {total} {unit}</span>
    <Button type="button" variant="outline" size="sm" disabled={loading || (page + 1) * size >= total} onClick={() => setPage(page + 1)}>下一页</Button>
  </nav>
}

export function QueueActions({ queue }: { queue: DownloadQueue }) {
  return <div className="sv-lx-queue-tools">
    <RadioGroup label="下载队列筛选" className="sv-lx-queue-filters" options={queueFilters.map(option => ({
      ...option, label: <>{option.label}<span className="sv-tab-count">{queue.counts[option.value]}</span></>,
    }))} value={queue.filter} onChange={queue.setFilter} />
    <Button type="button" variant="outline" size="icon" className="sv-lx-queue-refresh" aria-label="刷新队列" title="刷新队列"
      disabled={queue.busy} onClick={queue.refresh}><RefreshCw aria-hidden="true" /></Button>
  </div>
}

function ItemRow({ item, onSearch }: { item: Item; onSearch: (title: string) => void }) {
  const track = displayTrack(item.track)
  const percent = itemPercent(item)
  const song = savedSong(item)
  const done = ['SUCCESS', 'SKIPPED'].includes(item.status)
  const failed = ['FAILED', 'INTERRUPTED'].includes(item.status)
  return <li className="sv-lx-queue-song">
    <TrackArtwork url={track.coverUrl} />
    <div className="min-w-0">
      <strong className="block truncate text-sm" title={track.title}>{track.title}</strong>
      <p className="truncate text-xs text-muted-foreground" title={track.artists.join(' / ')}>{track.artists.join(' / ') || '歌手未知'}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <PlatformBadge platform={track.platform} short />
        {item.resolvedQuality && <span>{qualityName(item.resolvedQuality)}</span>}
      </div>
    </div>
    <div className="flex flex-col items-end gap-0.5">
      <Badge className="sv-lx-queue-badge" variant={done ? 'success' : failed ? 'destructive' : 'secondary'}>{stateNames[item.status] || item.status}</Badge>
      {failed && <Button type="button" variant="ghost" size="sm" className="px-1.5 text-xs" onClick={() => onSearch(track.title)}>重新搜索</Button>}
      {song && <Button asChild variant="ghost" size="sm" className="px-1.5 text-xs text-primary"><Link to={songLink(song)}>查看歌曲</Link></Button>}
    </div>
    {item.status === 'DOWNLOADING' && <div className="sv-lx-queue-song-progress">
      <div className="flex justify-between gap-2 text-xs text-muted-foreground">
        <span>{bytes(item.receivedBytes)}{item.totalBytes ? ' / ' + bytes(item.totalBytes) : ''}</span>
        {percent !== undefined && <span>{percent}%</span>}
      </div>
      <Progress aria-label={track.title + '下载进度'} value={percent} />
    </div>}
    {item.message && <p className={'col-span-full text-xs wrap-anywhere ' + (failed ? 'text-destructive' : 'text-muted-foreground')}>{catalogText(item.message)}</p>}
  </li>
}

function BatchDrawer({ open, queue, onClose, onSearch, focusSongs, restoreFocus }: {
  open: boolean; queue: DownloadQueue; onClose: () => void; onSearch: (title: string) => void;
  focusSongs: boolean; restoreFocus: (event: Event) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const songs = useRef<HTMLHeadingElement>(null)
  const { drawerBatch: batch, drawerItems: items, itemLoading, itemError } = queue
  return <Sheet open={open} onOpenChange={value => { if (!value) onClose() }}>
    <SheetContent className="sv-lx-queue-drawer max-w-[420px]" aria-describedby={undefined}
      onOpenAutoFocus={event => {
        event.preventDefault()
        if (focusSongs) songs.current?.focus()
        else title.current?.focus({ preventScroll: true })
      }}
      onCloseAutoFocus={restoreFocus}
      header={<SheetHeader className="sv-lx-queue-drawer-header">
        <div className="grid min-w-0 justify-items-start gap-1.5">
          <SheetTitle ref={title} tabIndex={-1} className="sv-lx-queue-drawer-title">{catalogText(batch?.name || '下载详情')}</SheetTitle>
          {batch && <BatchBadge batch={batch} />}
        </div>
        <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label="刷新详情" title="刷新详情"
          disabled={queue.busy} onClick={queue.refresh}><RefreshCw aria-hidden="true" /></Button>
      </SheetHeader>}>
      {batch && <dl className="sv-lx-queue-facts">
        <dt>创建时间</dt><dd><time dateTime={batch.createdAt}>{date(batch.createdAt)}</time></dd>
        <dt>保存目录</dt><dd>{batch.path || '—'}</dd>
        <dt>音质策略</dt><dd>{qualityName(batch.quality)}</dd>
      </dl>}
      <section aria-label="歌曲明细" className="grid min-w-0 gap-2">
        <h3 ref={songs} tabIndex={-1} className="text-sm font-semibold">歌曲明细</h3>
        <DownloadError error={itemError} retry={queue.refresh} />
        {!items && itemLoading && <p role="status" className={muted}>读取中…</p>}
        {!itemLoading && items?.items.length === 0 && <p className={muted}>暂无歌曲</p>}
        {!!items?.items.length && <ul className="divide-y divide-border" aria-label="任务歌曲">
          {items.items.map(item => <ItemRow key={item.id} item={item} onSearch={onSearch} />)}
        </ul>}
        {items && <PageNav label="歌曲明细分页" data={items} loading={itemLoading} unit="首" setPage={queue.setItemPage} />}
      </section>
    </SheetContent>
  </Sheet>
}

export function RecordsPanel({ visible, status, batchId, queue, onChoose, onSearch, fallbackFocus }: {
  visible: boolean; status?: Status; batchId: string; queue: DownloadQueue;
  onChoose: (id?: string) => void; onSearch: (title: string) => void; fallbackFocus: () => HTMLButtonElement | null;
}) {
  const navigate = useNavigate()
  const { setPopup } = useAcquireWorkspace()
  const drawerOpener = useRef<{ id: string; button: HTMLButtonElement; songs: boolean }>(null)
  const confirmOpener = useRef<HTMLButtonElement>(null)
  const lookup = useRef<AbortController>(null)
  const [lookingUp, setLookingUp] = useState('')
  const { confirm } = queue
  const retrySource = confirm?.type === 'retry' && confirm.configuration.activeSource

  useEffect(() => {
    if (visible) return () => lookup.current?.abort()
    lookup.current = null
    setLookingUp('')
  }, [visible])

  function cancelLookup() {
    lookup.current?.abort()
    lookup.current = null
    setLookingUp('')
  }

  function openDrawer(batch: Batch, button: HTMLButtonElement, songs = false) {
    cancelLookup()
    setPopup(null)
    drawerOpener.current = { id: batch.id, button, songs }
    onChoose(batch.id)
  }

  async function viewSong(batch: Batch, button: HTMLButtonElement) {
    if (batch.total !== 1) { openDrawer(batch, button, true); return }
    lookup.current?.abort()
    const request = new AbortController()
    lookup.current = request
    setLookingUp(batch.id)
    try {
      const { items } = await lx.items(batch.id, 0, request.signal)
      if (request.signal.aborted) return
      const song = savedSong(items[0])
      if (song) void navigate(songLink(song))
      else openDrawer(batch, button, true)
    } catch {
      if (!request.signal.aborted) openDrawer(batch, button, true)
    } finally {
      if (lookup.current === request) { lookup.current = null; setLookingUp('') }
    }
  }

  return <>
    <DownloadError error={queue.error} retry={queue.refresh} />
    <DataPanel className="sv-lx-queue-list" loading={queue.loading && !queue.counts.all} loadingLabel="读取队列…"
      empty={!queue.displayed.length && !queue.loading && !queue.error && (queue.counts.all ? '无匹配项' : '—')}
      pagination={queue.list && queue.list.total > queue.list.size && <PageNav label="下载队列分页" data={queue.list} loading={queue.loading} unit="批" setPage={queue.setListPage} />}>
      <ul className="divide-y divide-[var(--border-subtle)]" aria-label="下载任务">
        {queue.displayed.map((batch, idx) => {
          const running = active(batch.status)
          const tone = batchTone(batch)
          const Icon = tone === 'success' ? CircleCheck : batch.status === 'RUNNING' ? LoaderCircle : running ? Download : TriangleAlert
          const item = queue.liveItems.get(batch.id)
          const saved = savedCount(batch)
          const publishing = batch.total === 1 && !!batch.counts.PUBLISHING
          const percent = publishing ? 100 : item ? itemPercent(item) : batch.total > 0 ? Math.min(100, Math.floor(saved / batch.total * 100)) : undefined
          const label = percent !== undefined ? percent + '%' : item ? bytes(item.receivedBytes) : '—'
          const title = catalogText(batch.name)
          const titleId = 'lx-queue-title-' + batch.id
          return <li key={batch.id} className="sv-lx-queue-row sv-motion-stagger" style={{ '--stagger-index': Math.min(idx, 10) } as CSSProperties}>
            <span className="sv-lx-queue-icon" data-tone={tone}><Icon className={batch.status === 'RUNNING' ? 'motion-safe:animate-spin' : undefined} aria-hidden="true" /></span>
            <div className="sv-lx-queue-copy">
              <strong id={titleId} title={title}>{title}</strong>
              <p><time dateTime={batch.createdAt}>{date(batch.createdAt)}</time> · {batch.total} 首 · {qualityName(batch.quality)}</p>
              {running && <div className="sv-lx-queue-progress">
                <Progress aria-label={title + (item || publishing ? '下载进度' : '入库进度')} value={percent} />
                <span>{label}</span>
              </div>}
            </div>
            <div className="sv-lx-queue-actions">
              <BatchBadge batch={batch} />
              {tone === 'success' && <Button type="button" variant="outline" size="sm" className="sv-lx-queue-action" aria-describedby={titleId}
                aria-disabled={lookingUp === batch.id || undefined} aria-busy={lookingUp === batch.id || undefined}
                onClick={event => { if (lookingUp !== batch.id) void viewSong(batch, event.currentTarget) }}>
                {lookingUp === batch.id && <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />}查看歌曲
              </Button>}
              {running && <Button type="button" variant="ghost" size="sm" className="sv-lx-queue-action" aria-describedby={titleId}
                disabled={queue.busy || batch.status === 'CANCELLING'} onClick={event => {
                  cancelLookup()
                  confirmOpener.current = event.currentTarget
                  queue.setConfirm({ batch, type: 'cancel' })
                }}>取消下载</Button>}
              {!!retryCount(batch) && !running && <Button type="button" variant="outline" size="sm" className="sv-lx-queue-action" aria-describedby={titleId}
                disabled={queue.busy || !status?.ready} onClick={event => {
                  if (!status?.ready) return
                  cancelLookup()
                  confirmOpener.current = event.currentTarget
                  queue.setConfirm({ batch, type: 'retry', configuration: status })
                }}>重试</Button>}
              <button type="button" className="sv-lx-queue-details" aria-haspopup="dialog" aria-describedby={titleId}
                onClick={event => openDrawer(batch, event.currentTarget)}>详情</button>
            </div>
          </li>
        })}
      </ul>
    </DataPanel>
    <BatchDrawer open={visible && !!batchId} queue={queue} onClose={() => onChoose()} onSearch={onSearch}
      focusSongs={drawerOpener.current?.id === batchId && drawerOpener.current.songs}
      restoreFocus={event => {
        const opener = drawerOpener.current?.button
        restoreButtonFocus(event, opener?.isConnected ? opener : fallbackFocus())
        drawerOpener.current = null
      }} />
    {confirm && <ConfirmAction title={confirm.type === 'cancel' ? '取消未完成下载' : '重新尝试下载'}
      message={confirm.type === 'cancel' ? `取消“${catalogText(confirm.batch.name)}”中排队、解析和传输中的下载？` : [confirm.configuration.target.path || '目录未设', retrySource ? sourceDetails(retrySource.name).name : '音源未启用', qualityName(confirm.batch.quality)].join(' · ')}
      busy={queue.busy} error={queue.actionError} confirmLabel={confirm.type === 'cancel' ? '取消下载' : confirm.configuration.ready ? '开始重试' : '核对配置'}
      onCancel={queue.dismissAction} onConfirm={() => void queue.action()}
      onCloseAutoFocus={event => {
        const opener = confirmOpener.current
        restoreButtonFocus(event, opener?.isConnected && !opener.disabled ? opener : fallbackFocus())
        confirmOpener.current = null
      }} />}
  </>
}
