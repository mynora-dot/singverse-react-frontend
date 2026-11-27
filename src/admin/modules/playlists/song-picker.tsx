import { ChevronLeft, ChevronRight, CircleAlert, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { NumberedPages } from '@/admin/modules/classification/numbered-pages'
import { SongCover } from '@/components/song-cover'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { maxPlaylistSongs, playlists, songPageSize, type Song } from './api'
import { problem } from './presentation'
import { CollectionSearchInput } from './search-input'

interface PickerProps {
  selectedIds: string[]
  onClose: () => void
  onConfirm: (ids: string[], songs: Song[]) => void
}

type PickerFilter = { query: string; page: number }
type PickerResult = { filter: PickerFilter; items: Song[]; total: number; error?: string }

export function PlaylistSongPicker({ selectedIds, onClose, onConfirm }: PickerProps) {
  const [filter, setFilter] = useState<PickerFilter>({ query: '', page: 0 })
  const [text, setText] = useState('')
  const [selected, setSelected] = useState(() => new Set(selectedIds))
  const [result, setResult] = useState<PickerResult>()
  const [notice, setNotice] = useState('')
  const songModels = useRef(new Map<string, Song>())
  const input = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const selectPage = useRef<HTMLInputElement>(null)
  const current = result?.filter === filter ? result : undefined
  const items = current?.items ?? []
  const total = result?.total ?? 0
  const loading = !current
  const error = current?.error
  const pageSelected = items.filter(song => selected.has(song.id)).length
  const allSelected = items.length > 0 && pageSelected === items.length
  const pages = Math.max(1, Math.ceil(total / songPageSize))
  const page = filter.page + 1

  useEffect(() => {
    if (selectPage.current) selectPage.current.indeterminate = pageSelected > 0 && !allSelected
  }, [allSelected, pageSelected])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void playlists.library(filter.query, filter.page, signal)
      .then(value => {
        if (signal.aborted) return
        value.items.forEach(song => songModels.current.set(song.id, song))
        setResult({ filter, items: value.items, total: value.totalElements })
        const last = Math.max(0, Math.ceil(value.totalElements / songPageSize) - 1)
        if (filter.page > last) setFilter(current => current === filter ? { ...current, page: last } : current)
      })
      .catch((reason: unknown) => {
        if (!signal.aborted) setResult(previous => ({ filter, items: [], total: previous?.total ?? 0, error: problem(reason) }))
      })
    return () => controller.abort()
  }, [filter])

  function toggleSongs(ids: string[], checked: boolean) {
    const next = new Set(selected)
    let limited = false
    for (const id of ids) {
      if (!checked) next.delete(id)
      else if (next.has(id) || next.size < maxPlaylistSongs) next.add(id)
      else limited = true
    }
    setSelected(next)
    setNotice(limited ? `已达到 ${maxPlaylistSongs} 首上限，其余歌曲未选中` : '')
  }
  function confirm() {
    const ids = [...selected]
    onConfirm(ids, ids.flatMap(id => {
      const song = songModels.current.get(id)
      return song ? [song] : []
    }))
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-[820px]" onPointerDownOutside={event => event.preventDefault()}
        onOpenAutoFocus={event => {
          const focused = document.activeElement
          opener.current = focused instanceof HTMLElement ? focused : null
          event.preventDefault()
          input.current?.focus()
        }}
        onCloseAutoFocus={event => {
          if (!opener.current?.isConnected) return
          event.preventDefault()
          opener.current.focus()
        }}
        header={<DialogHeader>
          <DialogTitle>选择歌单歌曲</DialogTitle>
          <DialogDescription className="sr-only">搜索并选择曲库歌曲。</DialogDescription>
        </DialogHeader>}
        footer={<><p className="mr-auto text-sm text-muted-foreground">已选择 {selected.size} 首 · 最多 {maxPlaylistSongs} 首</p><Button type="button" variant="outline" onClick={onClose}>取消</Button><Button type="button" disabled={!selected.size && !selectedIds.length} onClick={confirm}>确认选择{selected.size ? `（${selected.size} 首）` : ''}</Button></>}>
        <form className="flex gap-2" onSubmit={event => { event.preventDefault(); setFilter({ query: text.trim(), page: 0 }) }}>
          <CollectionSearchInput inputRef={input} className="flex-1" label="搜索歌名或歌手" placeholder="搜索歌名、歌手或文件名"
            value={text} onChange={setText} onClear={() => { setText(''); setFilter({ query: '', page: 0 }) }} />
          <Button type="submit" variant="outline"><Search aria-hidden="true" />搜索</Button>
        </form>
        <div className="overflow-hidden rounded-lg border border-border">
          <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/50 px-3 py-1.5 text-sm">
            <label className="inline-flex min-h-9 items-center gap-2">
              <input ref={selectPage} type="checkbox" aria-label="选择本页歌曲" className="size-4 accent-primary"
                checked={allSelected} disabled={loading || !items.length} onChange={event => toggleSongs(items.map(song => song.id), event.target.checked)} />
              选择本页
            </label>
            <span className="text-muted-foreground">已选 {selected.size} 首</span>
            {selected.size > 0 && <Button type="button" variant="ghost" size="sm" onClick={() => { setNotice(''); setSelected(new Set()) }}>清空已选</Button>}
          </div>
          {notice && <p role="status" className="border-b border-border bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">{notice}</p>}
          {error && <Alert variant="destructive" className="m-3"><CircleAlert aria-hidden="true" /><AlertTitle>{error}</AlertTitle><AlertDescription>
            <Button type="button" variant="outline" size="sm" onClick={() => setFilter(current => ({ ...current }))}>重新加载</Button>
          </AlertDescription></Alert>}
          {loading ? <p role="status" className="py-8 text-center text-sm text-muted-foreground">正在读取歌曲…</p>
            : !error && !items.length ? <div className="grid justify-items-center gap-2 py-8 text-sm">
                <p>{filter.query ? '没有找到匹配的歌曲' : '曲库中还没有歌曲'}</p>
                {filter.query && <Button type="button" variant="outline" onClick={() => { setText(''); setFilter({ query: '', page: 0 }) }}>清除筛选</Button>}
              </div>
              : !error && <div className="max-h-[42dvh] divide-y divide-border overflow-y-auto">
                  {items.map(song => (
                    <label className={cn('grid min-w-0 grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-3 py-2 hover:bg-muted/40 min-[601px]:grid-cols-[auto_auto_minmax(0,1fr)_minmax(0,1fr)]', selected.has(song.id) && 'bg-secondary')} key={song.id}>
                      <input type="checkbox" className="size-4 accent-primary" aria-label={`选择歌曲：${song.title}`}
                        checked={selected.has(song.id)} disabled={!selected.has(song.id) && selected.size >= maxPlaylistSongs} onChange={event => toggleSongs([song.id], event.target.checked)} />
                      <SongCover songId={song.id} title={song.title} coverVersion={song.coverVersion} fallbackOnly={!song.coverPath} />
                      <span className="grid min-w-0"><strong className="truncate" title={song.title}>{song.title}</strong><small className="truncate text-muted-foreground">{song.artists.join('、') || '未知歌手'}</small></span>
                      <span className="col-start-3 grid min-w-0 text-sm min-[601px]:col-auto">
                        <strong className="truncate">{song.sourceName}</strong>
                        <small className="hidden truncate text-muted-foreground min-[601px]:block" title={song.relativePath}>{song.relativePath}</small>
                      </span>
                    </label>
                  ))}
                </div>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!loading && !error && <p className="text-sm text-muted-foreground">{items.length ? `第 ${filter.page * songPageSize + 1}–${filter.page * songPageSize + items.length} 首，共 ${total} 首` : `共 ${total} 首`}</p>}
          {pages > 1 && <nav aria-label="选歌分页" className="ml-auto flex flex-wrap items-center gap-1 text-sm">
            <Button type="button" size="icon" variant="ghost" aria-label="上一页" disabled={loading || page <= 1}
              onClick={() => setFilter({ ...filter, page: filter.page - 1 })}><ChevronLeft aria-hidden="true" /></Button>
            <NumberedPages page={page} pages={pages} loading={loading} onPage={number => setFilter(current => ({ ...current, page: number - 1 }))} />
            <Button type="button" size="icon" variant="ghost" aria-label="下一页" disabled={loading || page >= pages}
              onClick={() => setFilter({ ...filter, page: filter.page + 1 })}><ChevronRight aria-hidden="true" /></Button>
          </nav>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
