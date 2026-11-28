import { History, Music2, Play, RefreshCw } from 'lucide-react'
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { NumberedPages } from '@/components/admin/numbered-pages'
import { SongCover } from '@/components/song-cover'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AdminPage, SearchToolbar } from '@/components/admin'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { usePlaySongById } from '../../player/use-play-song-by-id'
import { playbackHistory, rankingByTotal, playbackSessionStats, type Page, type Period, type PlaybackEntry, type PopularSong } from './api'
import { clientNames, date, duration, inclusionLabel, relativePlaybackTime, statusNames, versionLabel } from './presentation'
import './living.css'

type SongIdentity = Pick<PopularSong, 'songId' | 'title' | 'artists' | 'versionLabel' | 'sourceName'>
type Settled<F, Data> = { filter: F; result?: Data; error?: string }
const periods: { value: Period; label: string }[] = [
  { value: '7d', label: '近 7 天' }, { value: '30d', label: '近 30 天' }, { value: 'all', label: '全部时间' },
]
const message = (value: unknown) => value instanceof Error ? value.message : '读取失败，请重试'
const number = (value: number) => value.toLocaleString('zh-CN')
const empty = 'p-5 text-center text-sm text-muted-foreground'
const pageSize = 20

function SongName({ song, showContext = false }: { song: SongIdentity; showContext?: boolean }) {
  return <div className="flex min-w-0 items-center gap-2">
    <SongCover songId={song.songId} title={song.title} className="size-9 rounded-md" />
    <div className="min-w-0">
      <strong className="block truncate text-sm" title={song.title}>{song.title || '未命名歌曲'}</strong>
      <p className="truncate text-xs text-muted-foreground" title={song.artists.join(' / ')}>{song.artists.join(' / ') || '未知歌手'}</p>
      {showContext && <small className="block truncate text-xs text-muted-foreground">{versionLabel(song.versionLabel)}{song.sourceName && ' · ' + song.sourceName}</small>}
    </div>
  </div>
}

function PlaybackEntries({ items, singleSong = false, openHistory }: { items: PlaybackEntry[]; singleSong?: boolean; openHistory?: (song: SongIdentity, trigger: HTMLElement) => void }) {
  return <div className="divide-y divide-border">
    {items.map(entry => {
      const outcome = <Badge variant={entry.status === 'ERROR' ? 'destructive' : entry.status === 'COMPLETED' ? 'success' : 'secondary'}>{statusNames[entry.status] || entry.status}</Badge>
      const terminal = entry.clientType === 'ADMIN' ? 'Web' : entry.clientType === 'MOBILE' ? '手机' : 'TV'
      if (!singleSong) return <article key={entry.id} className="sv-history-track">
        <SongName song={entry} />
        <div className="sv-history-track-meta">
          <div><Badge variant="outline" title={entry.deviceName || clientNames[entry.clientType]}>{terminal}</Badge>{outcome}</div>
          <div><time dateTime={entry.startedAt} title={date(entry.startedAt)}>{relativePlaybackTime(entry.startedAt)}</time><span>·</span><span>{duration(entry.playedMs)}</span></div>
        </div>
        {openHistory && <Button type="button" variant="ghost" size="icon" className="sv-history-entry-button" aria-label={'查看' + entry.title + '的全部播放历史'}
          title="播放历史" onClick={event => openHistory(entry, event.currentTarget)}><History aria-hidden="true" /></Button>}
      </article>
      return <article key={entry.id} className="sv-history-entry">
        <time className="self-center text-sm tabular-nums" dateTime={entry.startedAt}>{date(entry.startedAt)}</time>
        <div className="flex flex-wrap items-center gap-1.5">
          {outcome}
          <Badge variant={entry.effective ? 'secondary' : 'outline'}>{inclusionLabel(entry)}</Badge>
        </div>
        <div className="sv-history-entry-meta">
          {entry.endedAt && <time dateTime={entry.endedAt}>结束 {date(entry.endedAt)}</time>}
          <span className="sv-media-spec">{entry.clientType === 'ADMIN' ? 'Web' : entry.clientType === 'MOBILE' ? 'Mobile' : 'TV'}</span>
          <span title={entry.requestedBy || undefined}>{entry.deviceName || clientNames[entry.clientType]}{entry.requestedBy ? ' · ' + entry.requestedBy : ''}</span>
          <strong>{duration(entry.playedMs)}</strong>
        </div>
      </article>
    })}
  </div>
}

function HistoryEmpty({ icon: Icon, children }: { icon: typeof History; children: ReactNode }) {
  return <div className="sv-history-empty"><span><Icon aria-hidden="true" /></span><p>{children}</p></div>
}

function Pagination({ page, total, onChange }: { page: number; total: number; onChange: (page: number) => void }) {
  return total > 20 && (
    <nav aria-label="播放历史分页" className="flex flex-wrap items-center justify-end gap-2 text-sm">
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
    <Sheet open onOpenChange={open => { if (!open) close() }}>
      <SheetContent className="max-w-[720px]"
        header={<SheetHeader><SheetTitle>全部播放历史</SheetTitle><SongName song={song} showContext /></SheetHeader>}
        footer={<>
          <Button variant="outline" size="sm" onClick={close}>返回记录</Button>
          {result && <Pagination page={position.page} total={result.totalElements} onChange={page => setPosition({ page })} />}
        </>}
        aria-describedby={undefined} onCloseAutoFocus={event => { if (opener.isConnected) { event.preventDefault(); opener.focus() } }}>
        <p className="flex justify-between gap-2 text-sm text-muted-foreground"><span>全部时间</span>{result && !loading && <span>共 {result.totalElements} 条</span>}</p>
        {loading ? <p role="status" className={empty}>正在读取单曲历史…</p> : error ? <Failure error={error} retry={() => setPosition({ ...position })} />
          : result?.items.length ? <PlaybackEntries items={result.items} singleSong /> : <p className={empty}>这首歌曲暂无播放记录。</p>}
      </SheetContent>
    </Sheet>
  )
}

function PopularRanking({ songs, page, openHistory }: { songs: PopularSong[]; page: number; openHistory: (song: SongIdentity, trigger: HTMLElement) => void }) {
  const byId = usePlaySongById()
  return <>
    {byId.error && <Alert variant="destructive"><AlertTitle>{byId.error}</AlertTitle></Alert>}
    <ol className="divide-y divide-border" start={page * pageSize + 1} aria-label="按播放次数降序排列">
      {songs.map((song, index) => {
        const rank = page * pageSize + index + 1
        return <li className="sv-history-ranking-row" key={song.songId}>
          <span className="sv-history-rank" data-podium={rank <= 3 || undefined}>{rank}</span>
          <button type="button" className="min-w-0 rounded-md text-left hover:text-primary" onClick={event => openHistory(song, event.currentTarget)}
            aria-label={'查看' + song.title + '的全部播放历史'}><SongName song={song} showContext /></button>
          <div className="grid text-right tabular-nums">
            <strong className="whitespace-nowrap text-sm">{number(song.playCount)} 次</strong>
            <small className="text-muted-foreground">有效 {number(song.effectivePlayCount)} · 完播 {number(song.completedCount)}</small>
          </div>
          <Button type="button" size="icon" variant="ghost" className="size-9" aria-label={'播放 ' + song.title} disabled={byId.loadingId === song.songId}
            onClick={() => void byId.playById(song.songId)}><Play aria-hidden="true" /></Button>
        </li>
      })}
    </ol>
  </>
}

function useRead<T>(key: string, read: (signal: AbortSignal) => Promise<T>) {
  const fetch = useEffectEvent(read)
  const [state, setState] = useState<Settled<string, T>>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    void fetch(signal).then(result => {
      if (!signal.aborted) setState({ filter: key, result })
    }, error => { if (!signal.aborted) setState({ filter: key, error: message(error) }) })
    return () => request.abort()
  }, [key, attempt])
  const current = state?.filter === key ? state : undefined
  return { data: current?.result, error: current?.error, retry: () => setAttempt(value => value + 1) }
}

function PlaybackPanel({ title, caption, children }: { title: string; caption?: string; children: ReactNode }) {
  return <section className="sv-history-pane" aria-label={title}>
    <header><h2>{title}</h2>{caption && <span>{caption}</span>}</header>
    {children}
  </section>
}

export function PlaybackHistoryView() {
  const [period, setPeriod] = useState<Period>('30d')
  const [query, setQuery] = useState('')
  const [q, setSearch] = useState('')
  const [rankPage, setRankPage] = useState(0)
  const [entryPage, setEntryPage] = useState(0)
  const [selection, setSelection] = useState<{ song: SongIdentity; opener: HTMLElement }>()
  const key = JSON.stringify([period, q])
  const ranking = useRead(key, signal => rankingByTotal({ q, period }, signal))
  const recent = useRead(key + ':' + entryPage, signal => playbackHistory.list({ q, period, page: entryPage, size: pageSize }, signal))
  const summary = useRead(key, signal => playbackHistory.summary({ q, period }, signal))
  const sessionStats = useRead(key, signal => playbackSessionStats({ q, period }, signal))
  const stats = sessionStats.data

  function submit(search: string, nextPeriod = period) {
    setSearch(search)
    setPeriod(nextPeriod)
    setRankPage(0)
    setEntryPage(0)
  }
  function openHistory(song: SongIdentity, opener: HTMLElement) {
    setSelection({ song, opener })
  }

  const ranks = ranking.data?.slice(rankPage * pageSize, (rankPage + 1) * pageSize)
  const recentCount = recent.data?.totalElements
  return <AdminPage aria-label="客厅点唱统计">
    <div className="sv-metric-strip" aria-label="当前时间窗口的播放统计">
      <div><span>累计播放</span><strong>{summary.data ? number(summary.data.totalPlays) : '—'} <small>{summary.data ? number(summary.data.effectivePlays) + ' 次有效' : ''}</small></strong></div>
      <div title="自然播完记录占全部播放记录的比例"><span>完播率</span><strong>{stats?.total ? (100 * stats.completed / stats.total).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + '%' : '—'}</strong></div>
      <div title="至少有一次有效播放的曲目"><span>覆盖曲目</span><strong>{summary.data ? number(summary.data.playedSongs) : '—'}</strong></div>
      <div title="按客户端类型和已记录的设备名称去重"><span>活跃终端</span><strong>{stats ? number(stats.namedDevices) : '—'}</strong></div>
    </div>
    {summary.error && <Failure error={summary.error} retry={summary.retry} />}
    {sessionStats.error && <Failure error={sessionStats.error} retry={sessionStats.retry} />}
    <div className="sv-history-tools">
      <div role="group" className="sv-library-quick-filters" aria-label="播放统计时间">
        {periods.map(({ value, label }) => <button type="button" key={value} aria-pressed={period === value} onClick={() => submit(q, value)}>{label}</button>)}
      </div>
      <SearchToolbar inline label="搜索播放记录" placeholder="歌曲或歌手" clearLabel="清除搜索" maxLength={200} value={query} onChange={setQuery}
        onClear={() => { setQuery(''); submit('') }} onSubmit={event => { event.preventDefault(); submit(query.trim()) }}
        filters={<Button type="button" variant="outline" size="sm" onClick={() => {
          ranking.retry(); recent.retry(); summary.retry(); sessionStats.retry()
        }}><RefreshCw aria-hidden="true" />刷新</Button>} />
    </div>
    <div className="sv-history-layout">
      <PlaybackPanel title="家庭热唱 TOP 榜" caption="播放次数 ↓">
        {ranking.error ? <Failure error={ranking.error} retry={ranking.retry} /> : !ranks
          ? <p className={empty} role="status">正在读取热唱排行…</p> : ranks.length
            ? <PopularRanking songs={ranks} page={rankPage} openHistory={openHistory} /> : <HistoryEmpty icon={Music2}>暂无符合条件的热唱记录</HistoryEmpty>}
        {!!ranking.data?.length && ranking.data.length > pageSize && <footer><Pagination page={rankPage} total={ranking.data.length} onChange={setRankPage} /></footer>}
      </PlaybackPanel>
      <PlaybackPanel title="最近播放流水" caption={recentCount === undefined ? undefined : number(recentCount) + ' 条'}>
        {recent.error ? <Failure error={recent.error} retry={recent.retry} /> : !recent.data
          ? <p className={empty} role="status">正在读取播放记录…</p> : recent.data.items.length
            ? <PlaybackEntries items={recent.data.items} openHistory={openHistory} /> : <HistoryEmpty icon={History}>暂无符合条件的播放记录</HistoryEmpty>}
        {recentCount !== undefined && recentCount > pageSize && <footer><Pagination page={entryPage} total={recentCount} onChange={setEntryPage} /></footer>}
      </PlaybackPanel>
    </div>
    {selection && <SongHistory key={selection.song.songId} song={selection.song} opener={selection.opener} close={() => setSelection(undefined)} />}
  </AdminPage>
}
