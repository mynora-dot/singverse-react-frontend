import { RefreshCw, Search, X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { NumberedPages } from '@/admin/modules/classification/numbered-pages'
import { SongCover } from '@/components/song-cover'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { playbackHistory, type Page, type Period, type PlaybackEntry, type PlaybackSummary, type PopularSong } from './api'
import { clientNames, date, duration, inclusionLabel, statusNames, versionLabel } from './presentation'

type SongIdentity = Pick<PopularSong, 'songId' | 'title' | 'artists' | 'versionLabel' | 'sourceName'>
type HistoryView = 'popular' | 'records'
type Filter = { tab: HistoryView; q: string; period: Period; page: number }
type Result = { stats: PlaybackSummary; total: number } &
  ({ tab: 'popular'; items: PopularSong[] } | { tab: 'records'; items: PlaybackEntry[] })
type Settled<F, Data> = { filter: F; result?: Data; error?: string }
const defaults: Filter = { tab: 'popular', q: '', period: '30d', page: 0 }
const periods: { value: Period; label: string }[] = [
  { value: '7d', label: '近 7 天' }, { value: '30d', label: '近 30 天' }, { value: 'all', label: '全部时间' },
]
const tabs: { value: HistoryView; label: string }[] = [{ value: 'popular', label: '热门排行' }, { value: 'records', label: '播放记录' }]
const message = (value: unknown) => value instanceof Error ? value.message : '读取失败，请重试'
const number = (value: number) => value.toLocaleString('zh-CN')
const empty = 'p-9 text-center text-sm text-muted-foreground'
const wideEntryColumns = '@min-[1081px]:grid-cols-[minmax(230px,1.6fr)_minmax(155px,1.1fr)_minmax(100px,0.7fr)_minmax(125px,0.9fr)_minmax(112px,0.8fr)_88px]'

function SongName({ song, showContext = false }: { song: SongIdentity; showContext?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <SongCover key={song.songId} songId={song.songId} title={song.title} />
      <div className="min-w-0 wrap-anywhere">
        <h3 className="font-semibold">{song.title || '未命名歌曲'}</h3>
        <p className="text-sm text-muted-foreground">{song.artists.join(' / ') || '未知歌手'}</p>
        {showContext && <small className="text-muted-foreground">{versionLabel(song.versionLabel)}{song.sourceName && ' · ' + song.sourceName}</small>}
      </div>
    </div>
  )
}

function PlaybackEntries({ items, singleSong = false, openHistory }: { items: PlaybackEntry[]; singleSong?: boolean; openHistory?: (song: SongIdentity, trigger: HTMLElement) => void }) {
  return (
    <div className="@container divide-y divide-border">
      {!singleSong && <div aria-hidden="true" className={cn('hidden gap-5 bg-muted px-5 py-3 text-sm text-muted-foreground @min-[1081px]:grid', wideEntryColumns)}>
        <span>歌曲 / 歌手</span><span>开始 / 结束时间</span><span>实际播放</span><span>设备 / 点歌人</span><span>播放结果</span><span>操作</span>
      </div>}
      {items.map(entry => (
        <article key={entry.id} className={cn('grid grid-cols-2 items-center gap-y-3 text-sm wrap-anywhere', singleSong
          ? "gap-x-5 py-4 [grid-template-areas:'time_time'_'played_device'_'result_result']"
          : ["gap-x-3 px-4 py-5 [grid-template-areas:'song_song'_'time_time'_'played_device'_'result_history']",
              "@min-[581px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_112px] @min-[581px]:gap-x-5 @min-[581px]:px-5 @min-[581px]:[grid-template-areas:'song_time_history'_'played_device_result']",
              "@min-[1081px]:py-3.5 @min-[1081px]:[grid-template-areas:'song_time_played_device_result_history']", wideEntryColumns])}>
          {!singleSong && <div className="min-w-0 [grid-area:song]"><SongName song={entry} showContext /></div>}
          <div className="min-w-0 tabular-nums [grid-area:time]"><time dateTime={entry.startedAt}>{date(entry.startedAt)}</time>{entry.endedAt && <small className="block text-muted-foreground">结束于 {date(entry.endedAt)}</small>}</div>
          <div className="min-w-0 tabular-nums [grid-area:played]"><small className={cn('block text-muted-foreground', !singleSong && '@min-[1081px]:hidden')}>实际播放</small>{duration(entry.playedMs)}</div>
          <div className="min-w-0 [grid-area:device]">{entry.deviceName || clientNames[entry.clientType]}<small className="block text-muted-foreground">点歌人：{entry.requestedBy || '未记录'}</small></div>
          <div className={cn('min-w-0 [grid-area:result]', singleSong && 'flex flex-wrap items-center gap-2')}><Badge variant={entry.status === 'PLAYING' ? 'default' : 'secondary'} className={entry.status === 'ERROR' ? 'text-destructive' : undefined}>{statusNames[entry.status] || entry.status}</Badge><small className="block text-muted-foreground">{inclusionLabel(entry)}</small></div>
          {openHistory && <Button type="button" variant="ghost" className="min-h-11 min-w-[88px] justify-self-end [grid-area:history]" aria-label={`查看${entry.title}的全部播放历史`} onClick={event => openHistory(entry, event.currentTarget)}>播放历史</Button>}
        </article>
      ))}
    </div>
  )
}

function Pagination({ page, total, onChange }: { page: number; total: number; onChange: (page: number) => void }) {
  return total > 20 && (
    <nav aria-label="播放历史分页" className="flex flex-wrap items-center justify-end gap-2 border-t border-border p-3 text-sm">
      <span className="mr-1 tabular-nums text-muted-foreground">第 {page + 1} / {Math.ceil(total / 20)} 页</span>
      <Button type="button" size="sm" variant="outline" disabled={page === 0} onClick={() => onChange(page - 1)}>上一页</Button>
      <div className="hidden min-[581px]:block"><NumberedPages page={page + 1} pages={Math.ceil(total / 20)} loading={false} onPage={number => onChange(number - 1)} /></div>
      <Button type="button" size="sm" variant="outline" disabled={(page + 1) * 20 >= total} onClick={() => onChange(page + 1)}>下一页</Button>
    </nav>
  )
}

function Failure({ error, retry }: { error: string; retry: () => void }) {
  return <Alert variant="destructive"><AlertTitle>{error}</AlertTitle><AlertDescription><Button type="button" size="sm" variant="outline" onClick={retry}>重试</Button></AlertDescription></Alert>
}

function SongHistory({ song, close, opener }: { song: SongIdentity; close: () => void; opener: HTMLElement }) {
  const [position, setPosition] = useState({ page: 0 })
  const [settled, setSettled] = useState<Settled<typeof position, Page<PlaybackEntry>>>()
  const current = settled?.filter === position ? settled : undefined
  const loading = !current
  const result = current?.result
  const error = current?.error
  useEffect(() => {
    const controller = new AbortController()
    void playbackHistory.list({ songId: song.songId, period: 'all', page: position.page, size: 20 }, controller.signal).then(data => {
      if (controller.signal.aborted) return
      const page = Math.max(0, Math.ceil(data.totalElements / 20) - 1)
      if (position.page > page) setPosition(current => current === position ? { page } : current)
      else setSettled({ filter: position, result: data })
    }).catch(error => {
      if (!controller.signal.aborted) setSettled({ filter: position, error: message(error) })
    })
    return () => controller.abort()
  }, [position, song.songId])
  return (
    <Dialog open onOpenChange={open => { if (!open) close() }}>
      <DialogContent className="inset-y-0 right-0 left-auto h-dvh max-h-dvh w-full max-w-[720px] translate-none grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-none p-0 sm:max-w-[720px] sm:p-0"
        aria-describedby={undefined} onCloseAutoFocus={event => { if (opener.isConnected) { event.preventDefault(); opener.focus() } }}>
        <DialogHeader className="border-b border-border px-5 py-4 pr-14 sm:px-6 sm:pr-14"><DialogTitle>全部播放历史</DialogTitle></DialogHeader>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6 sm:py-5">
          <SongName song={song} showContext />
          <p className="flex justify-between gap-2 text-sm text-muted-foreground"><span>全部时间</span>{result && !loading && <span>共 {result.totalElements} 条</span>}</p>
          {loading ? <p role="status" className={empty}>正在读取单曲历史…</p> : error ? <Failure error={error} retry={() => setPosition({ ...position })} /> : result && (
            <>
              {result.items.length ? <PlaybackEntries items={result.items} singleSong /> : <p className={empty}>这首歌曲暂无播放记录。</p>}
              <Pagination page={position.page} total={result.totalElements} onChange={page => setPosition({ page })} />
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function PopularRanking({ songs, page, openHistory }: { songs: PopularSong[]; page: number; openHistory: (song: SongIdentity, trigger: HTMLElement) => void }) {
  return (
    <table className="w-full text-left text-sm" aria-label="热门排行" role="table">
      <thead className="sr-only bg-muted text-muted-foreground lg:not-sr-only" role="rowgroup"><tr role="row">
        <th scope="col" className="px-4 py-3">排名</th><th scope="col" className="px-2 py-3">歌曲 / 歌手</th><th scope="col" className="px-2 py-3">版本 / 来源</th><th scope="col" aria-sort="descending" className="px-2 py-3">有效播放 <span aria-hidden="true">↓</span></th><th scope="col" className="px-2 py-3">全部 / 自然播完</th><th scope="col" className="px-2 py-3">最近播放</th><th scope="col" className="px-2 py-3">操作</th>
      </tr></thead>
      <tbody role="rowgroup">{songs.map((song, index) => (
        <tr key={song.songId} role="row" className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-2 border-b border-border px-4 py-3 wrap-anywhere last:border-0 lg:table-row">
          <td role="cell" className={page === 0 && index < 3 ? 'font-bold text-primary lg:px-4' : 'tabular-nums text-muted-foreground lg:px-4'}>{page * 20 + index + 1}</td>
          <td role="cell" className="col-start-2 lg:p-2"><SongName song={song} /></td>
          <td role="cell" className="col-span-2 col-start-2 lg:p-2">{versionLabel(song.versionLabel)}<small className="block text-muted-foreground">{song.sourceName || '来源未记录'}</small></td>
          <td role="cell" className="col-span-2 col-start-2 lg:p-2"><strong>{number(song.effectivePlayCount)}</strong><small className="lg:hidden"> 次有效播放</small></td>
          <td role="cell" className="col-span-2 col-start-2 lg:p-2">全部 {number(song.playCount)} 次<small className="block text-muted-foreground">自然播完 {number(song.completedCount)} 次</small></td>
          <td role="cell" className="col-span-2 col-start-2 text-muted-foreground lg:p-2"><small className="lg:hidden">最近播放 </small><time dateTime={song.lastPlayedAt}>{date(song.lastPlayedAt)}</time></td>
          <td role="cell" className="col-start-3 row-start-1 lg:p-2"><Button type="button" variant="ghost" size="sm" aria-label={`查看${song.title}的全部播放历史`} onClick={event => openHistory(song, event.currentTarget)}>播放历史</Button></td>
        </tr>
      ))}</tbody>
    </table>
  )
}

export function PlaybackHistoryView() {
  const [filter, setFilter] = useState(defaults)
  const [query, setQuery] = useState('')
  const [settled, setSettled] = useState<Settled<Filter, Result>>()
  const [coverRevision, setCoverRevision] = useState(0)
  const [selection, setSelection] = useState<{ song: SongIdentity; opener: HTMLElement }>()
  const searchInput = useRef<HTMLInputElement>(null)
  const popularTab = useRef<HTMLButtonElement>(null)
  const recordsTab = useRef<HTMLButtonElement>(null)
  const current = settled?.filter === filter ? settled : undefined
  const loading = !current
  const result = current?.result
  const error = current?.error
  useEffect(() => {
    const controller = new AbortController()
    const { q, period, page, tab } = filter
    const list = { q, period, page, size: 20 }
    const records = tab === 'popular'
      ? playbackHistory.popular(list, controller.signal).then(data => ({ ...data, tab: 'popular' as const }))
      : playbackHistory.list(list, controller.signal).then(data => ({ ...data, tab: 'records' as const }))
    void Promise.all([playbackHistory.summary({ q, period }, controller.signal), records]).then(([stats, data]) => {
      if (controller.signal.aborted) return
      const last = Math.max(0, Math.ceil(data.totalElements / 20) - 1)
      if (page > last) setFilter(current => current === filter ? { ...filter, page: last } : current)
      else setSettled({ filter, result: { stats, total: data.totalElements, ...data } })
    }).catch(error => {
      if (!controller.signal.aborted) setSettled({ filter, error: message(error) })
    })
    return () => controller.abort()
  }, [filter])

  function selectTab(tab: HistoryView) {
    if (filter.tab !== tab) setFilter({ ...filter, tab, page: 0 })
  }
  function handlesTabs(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const tab = event.key === 'Home' ? 'popular' : event.key === 'End' ? 'records' : filter.tab === 'popular' ? 'records' : 'popular'
    selectTab(tab)
    ;(tab === 'popular' ? popularTab : recordsTab).current?.focus()
  }
  function reset() {
    setQuery('')
    setFilter({ ...defaults, tab: filter.tab })
  }
  function clearSearch() {
    setQuery('')
    setFilter({ ...filter, q: '', page: 0 })
    searchInput.current?.focus()
  }
  function openHistory(song: SongIdentity, opener: HTMLElement) {
    setSelection({ song, opener })
  }
  const stats = !loading && result?.stats
  const total = result?.total ?? 0
  return (
    <section className="grid gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-3xl font-semibold">播放与热门</h1><Button type="button" variant="outline" disabled={loading} onClick={() => { setCoverRevision(value => value + 1); setFilter({ ...filter }) }}><RefreshCw aria-hidden="true" />刷新</Button></header>
      <form className="flex flex-wrap items-center justify-between gap-3" onSubmit={event => { event.preventDefault(); setFilter({ ...filter, q: query.trim(), page: 0 }) }}>
        <div className="flex min-w-0 grow basis-72 gap-2 sm:max-w-lg">
          <div className="relative min-w-0 grow">
            <input className="min-h-11 w-full rounded-md border border-input bg-card py-1 pr-11 pl-3 text-sm [&::-webkit-search-cancel-button]:hidden" type="search"
              aria-label="搜索播放记录" placeholder="搜索歌曲或歌手" maxLength={200} ref={searchInput} value={query} onChange={event => setQuery(event.target.value)} />
            {query && <Button type="button" variant="ghost" size="icon" aria-label="清除搜索" title="清除搜索"
              className="absolute top-1/2 right-0 size-11 -translate-y-1/2" onClick={clearSearch}><X aria-hidden="true" /></Button>}
          </div>
          <Button type="submit" disabled={loading}><Search aria-hidden="true" />搜索</Button>
        </div>
        <fieldset className="flex flex-wrap gap-1 rounded-lg border border-border bg-card p-1">
          <legend className="sr-only">播放统计时间</legend>
          {periods.map(({ value, label }) => <Button key={value} type="button" variant={filter.period === value ? 'secondary' : 'ghost'} aria-pressed={filter.period === value} onClick={() => { if (filter.period !== value) setFilter({ ...filter, period: value, page: 0 }) }}>{label}</Button>)}
        </fieldset>
      </form>
      <dl aria-label="当前筛选下的播放统计" aria-busy={loading} className="grid grid-cols-2 gap-4 rounded-xl border border-border bg-card p-4 lg:grid-cols-4">
        {[
          { label: '有效播放', value: stats && number(stats.effectivePlays), unit: '次' },
          { label: '有效播放歌曲', value: stats && number(stats.playedSongs), unit: '首' },
          { label: '全部播放记录', value: stats && number(stats.totalPlays), unit: '条' },
          { label: '实际播放时长', value: stats && duration(stats.playedMs) },
        ].map(({ label, value, unit }) => <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{value || '—'} {value && unit && <small className="text-xs text-muted-foreground">{unit}</small>}</dd></div>)}
      </dl>
      <Card role="region" aria-label="歌曲播放查询结果" className="gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap items-center justify-between gap-1 border-b border-border px-4 pt-1">
          <div role="tablist" aria-label="播放记录视图" className="flex gap-4" onKeyDown={handlesTabs}>{tabs.map(tab => (
            <button key={tab.value} ref={tab.value === 'popular' ? popularTab : recordsTab} id={`history-${tab.value}-tab`} type="button" role="tab" aria-controls="history-result-panel" aria-selected={filter.tab === tab.value} tabIndex={filter.tab === tab.value ? 0 : -1} className="min-h-12 border-b-2 border-transparent px-1 text-sm text-muted-foreground aria-selected:border-primary aria-selected:font-semibold aria-selected:text-primary" onClick={() => selectTab(tab.value)}>{tab.label}</button>
          ))}</div>
          <p className="text-xs text-muted-foreground" role="status">{loading ? '正在读取…' : error ? '读取失败' : `共 ${number(total)} ${filter.tab === 'popular' ? '首歌曲' : '条记录'}`}</p>
        </div>
        <div id="history-result-panel" role="tabpanel" aria-labelledby={`history-${filter.tab}-tab`} aria-busy={loading}>
          {loading ? <p role="status" className={empty}>正在读取播放记录…</p> : error ? <div className="p-4"><Failure error={error} retry={() => setFilter({ ...filter })} /></div> : !total ? (
            <div className={empty}><h2 className="mb-3 text-base font-semibold">{filter.q ? '没有找到匹配的播放记录' : filter.tab === 'popular' ? '暂无热门歌曲' : '暂无播放记录'}</h2>{filter.q || filter.period !== '30d' ? <Button type="button" variant="outline" onClick={reset}>清除条件</Button> : filter.tab === 'popular' && <Button type="button" variant="outline" onClick={() => selectTab('records')}>查看播放记录</Button>}</div>
          ) : result?.tab === 'popular' ? <PopularRanking key={coverRevision} songs={result.items} page={filter.page} openHistory={openHistory} /> : result && <PlaybackEntries key={coverRevision} items={result.items} openHistory={openHistory} />}
        </div>
        {!loading && !error && <Pagination page={filter.page} total={total} onChange={page => setFilter({ ...filter, page })} />}
      </Card>
      {selection && <SongHistory key={selection.song.songId} song={selection.song} opener={selection.opener} close={() => setSelection(undefined)} />}
    </section>
  )
}
