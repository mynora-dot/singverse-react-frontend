import { Bookmark, ChevronDown, Trash2 } from 'lucide-react'
import { MobileCellLabel, WorkbenchTable } from '@/components/admin/workbench-table'
import { SongCover } from '@/components/song-cover'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NumberedPages } from '@/components/admin/numbered-pages'
import type { CacheEntry, CachePin } from './api'
import { bytes, completeness, date, deletionBlocked, format, lifecycles, pageSize, reasons, score, shortDate, shortFormat } from './display'

export const muted = 'text-sm text-muted-foreground wrap-anywhere'
export const flex = 'flex flex-wrap items-center gap-2'
export const input = 'min-h-11 min-w-0 rounded-md border border-input bg-card px-3 text-sm'

export function CachePageNav({ label, total, page, disabled, setPage }: { label: string; total: number; page: number; disabled: boolean; setPage: (page: number) => void }) {
  const pages = Math.ceil(total / pageSize)
  return pages > 1 && <nav className={flex + ' justify-end'} aria-label={label}>
    <Button type="button" size="sm" variant="outline" disabled={disabled || page === 0} onClick={() => setPage(page - 1)}>上一页</Button>
    <NumberedPages page={page + 1} pages={pages} loading={disabled} onPage={value => setPage(value - 1)} />
    <Button type="button" size="sm" variant="outline" disabled={disabled || page + 1 >= pages} onClick={() => setPage(page + 1)}>下一页</Button>
  </nav>
}
function CacheDetails({ entry, title }: { entry: CacheEntry; title: string }) {
  return (
    <div id={`cache-detail-${entry.id}`} role="region" aria-label={title + '的缓存详情'} className="bg-muted/60 px-3 py-2.5 sm:px-4">
      <dl className="grid gap-3 sm:grid-cols-3">
        <div><dt className="font-semibold">缓存规格</dt><dd className={muted}>{format(entry)}</dd></div>
        <div><dt className="font-semibold">使用记录</dt><dd className={muted}>命中 {entry.hits} 次<br />最近访问 {date(entry.lastAccessAt)}<br />生成于 {date(entry.createdAt)}</dd></div>
        <div><dt className="font-semibold">播放与评分</dt><dd className={muted}>{entry.lifecycle && (lifecycles[entry.lifecycle] || entry.lifecycle) + ' / '}近 7 天有效 {entry.playCount7d ?? 0} 次{entry.lifecycle && ' / 综合 ' + score(entry.score)}<br />
          {entry.H !== undefined && <>H {score(entry.H)} / R {score(entry.R)} / F {score(entry.F)} / 保留优先级 {score(entry.priority)}<br /></>}实际播放于 {date(entry.lastPlayedAt)}</dd></div>
      </dl>
    </div>
  )
}
export function CacheEntries({ entries, expanded, busy, disableDeletion, toggle, pin, remove }: {
  entries: CacheEntry[]; expanded: ReadonlySet<string>; busy: boolean; disableDeletion: boolean;
  toggle: (id: string) => void; pin: (entry: CacheEntry) => void; remove: (entry: CacheEntry) => void
}) {
  const entryTitle = (entry: CacheEntry) => entry.title || '未命名歌曲'
  return <WorkbenchTable label="歌曲缓存副本" className="sv-table--two-column" stacked dataSource={entries} rowKey="id"
    onRow={entry => ({ className: 'wrap-anywhere', 'data-cache-id': entry.id, 'data-song-id': entry.songId })}
    expandable={{
      showExpandColumn: false, forceRender: true, expandedRowKeys: [...expanded],
      expandedRowRender: entry => <CacheDetails entry={entry} title={entryTitle(entry)} />,
    }}
    columns={[
      { key: 'song', title: '歌曲', rowScope: 'row', className: 'col-span-2', render: (_, entry) => {
        const title = entryTitle(entry)
        const details = expanded.has(entry.id)
        return <div className="flex items-center gap-2"><SongCover songId={entry.songId ?? ''} title={title} className="size-9 rounded-md sm:size-10" />
          <button type="button" className="flex min-h-11 items-center gap-2 text-left" aria-label={'查看' + title + '的缓存详情'} aria-describedby={entry.artist || entry.songId ? 'cache-artist-' + entry.id : undefined} aria-expanded={details} aria-controls={'cache-detail-' + entry.id} onClick={() => toggle(entry.id)}>
            <div className="min-w-0 wrap-anywhere"><strong>{title}</strong>{(entry.artist || entry.songId) && <span id={'cache-artist-' + entry.id} className={muted + ' block font-normal'}>{entry.artist || entry.songId}</span>}</div><ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${details ? 'rotate-180' : ''}`} />
          </button>
        </div>
      } },
      { key: 'format', title: '缓存版本', render: (_, entry) => <>
        <MobileCellLabel>缓存版本</MobileCellLabel>{entry.target.mode === 'ORIGINAL' ? '原片' : '兼容缓存'} · {entry.mediaType === 'AUDIO' ? '音频' : '视频'}
        {entry.target.mode !== 'ORIGINAL' && <small className="block text-muted-foreground">{shortFormat(entry)}</small>}
      </> },
      { key: 'bytes', title: '占用', className: 'tabular-nums', render: (_, entry) => <>
        <MobileCellLabel>占用</MobileCellLabel>{bytes(entry.bytes)}{completeness(entry).startsWith('部分') && <small className="block text-muted-foreground">{completeness(entry)}</small>}
        {(entry.residueBytes ?? 0) > 0 && <small className="block text-muted-foreground">另有残留占用 {bytes(entry.residueBytes ?? 0)}</small>}
      </> },
      { key: 'protection', title: '保护', render: (_, entry) => {
        const protections = entry.protectionReasons ?? []
        return <div className={flex}>
            {entry.pinned && !protections.includes('PINNED') && <Badge variant="secondary">固定保护</Badge>}
            {protections.map(reason => <Badge key={reason} variant={reason === 'PINNED' ? 'secondary' : 'warning'}>{reasons[reason] || reason}</Badge>)}
            {!protections.length && !entry.pinned && <span className={muted}>{entry.state === 'DELETING' ? '正在删除' : entry.leased ? '正在使用' : '可回收'}</span>}
          </div>
      } },
      { key: 'access', title: '最近访问', render: (_, entry) => <>
        <MobileCellLabel>最近访问</MobileCellLabel><time className={muted} dateTime={entry.lastAccessAt} title={date(entry.lastAccessAt)}>{shortDate(entry.lastAccessAt)}</time>
      </> },
      { key: 'actions', title: '操作', width: 128, align: 'right', className: 'col-span-2', render: (_, entry) => {
        const title = entryTitle(entry)
        const blocked = deletionBlocked(entry)
        return <div className={flex + ' justify-end'}>
            {entry.songId && <Button type="button" variant={entry.pinned ? 'secondary' : 'ghost'} size="icon" aria-pressed={!!entry.pinned} aria-label={'固定' + title + '的缓存'} title={entry.pinned ? '取消整首歌的固定' : '固定此歌曲的全部缓存'} disabled={busy || entry.state === 'DELETING'} onClick={() => pin(entry)}><Bookmark aria-hidden="true" /></Button>}
            <Button type="button" variant="ghost" size="icon" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label={'删除' + title + '的缓存'} title={blocked ? '固定或使用中的缓存暂不能删除' : entry.protectionReasons?.includes('RECENT_PLAY') ? '单份删除需确认覆盖近期保护' : '删除这一份缓存'} disabled={blocked || busy || disableDeletion} onClick={() => remove(entry)}><Trash2 aria-hidden="true" /></Button>
          </div>
      } },
    ]} />
}
export function CachePinList({ pins, busy, toggle }: { pins: CachePin[]; busy: boolean; toggle: (pin: CachePin) => void }) {
  return <ul role="list" className="divide-y divide-border">{pins.map(pin => (
    <li className={flex + ' px-3 py-2.5 hover:bg-muted/40 sm:px-4'} data-pin-song-id={pin.songId} key={pin.songId}><SongCover songId={pin.songId} title={pin.title} /><div className="min-w-0 grow wrap-anywhere"><strong>{pin.title || pin.songId}</strong>{pin.artist && <p className={muted}>{pin.artist}</p>}</div>{pin.hasCache === false && <span className={muted}>尚无缓存</span>}
      <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={'取消固定' + (pin.title || pin.songId)} onClick={() => toggle(pin)}>取消固定</Button>
    </li>
  ))}</ul>
}
