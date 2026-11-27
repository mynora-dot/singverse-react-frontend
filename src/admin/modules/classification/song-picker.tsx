import { Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { listSongs, songArtists, songTitle, type MediaSong } from '@/admin/songs-api'
import { SongCover } from '@/components/song-cover'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { classification } from './api'
import { Check, ErrorAlert, Modal, dimensions, field, problem, toggle } from './controls'
import { NumberedPages } from '@/components/admin/numbered-pages'
import { dimensionNames, type Tag } from './types'
import { TextInput } from '@/components/workbench/fields'

const maximum = 5000
const size = 20
const initialFilter = { search: '', sourceId: '', status: 'ALL', tagIds: [] as string[], unclassified: true, page: 1 }

export function ClassificationSongPicker({ selectedIds, onClose, onConfirm }: { selectedIds: string[]; onClose: () => void; onConfirm: (ids: string[]) => void }) {
  const [selection, setSelection] = useState(selectedIds)
  const [options, setOptions] = useState(initialFilter)
  const [keyword, setKeyword] = useState('')
  const [sourceKeyword, setSourceKeyword] = useState('')
  const [tagKeyword, setTagKeyword] = useState('')
  const [more, setMore] = useState(false)
  const [items, setItems] = useState<MediaSong[]>([])
  const [total, setTotal] = useState(0)
  const [tags, setTags] = useState<Tag[]>([])
  const [sources, setSources] = useState<{ id: string; name: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [sourcesError, setSourcesError] = useState('')
  const [tagsError, setTagsError] = useState('')
  const [sourcesLoading, setSourcesLoading] = useState(true)
  const [tagsLoading, setTagsLoading] = useState(true)
  const [sourcesAttempt, setSourcesAttempt] = useState(0)
  const [tagsAttempt, setTagsAttempt] = useState(0)
  const selectAll = useRef<HTMLInputElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const tagInput = useRef<HTMLInputElement>(null)
  const selected = new Set(selection)
  const selectedOnPage = items.filter(item => selected.has(item.id)).length
  const allOnPage = items.length > 0 && items.length === selectedOnPage
  const pageCount = Math.max(1, Math.ceil(total / size))
  const filtered = !!options.search || !!options.sourceId || options.status !== 'ALL' || options.tagIds.length > 0
  const unclassifiedEmpty = options.unclassified && !filtered
  const advanced = Number(options.status !== 'ALL') + Number(options.tagIds.length > 0)
  const sourceQuery = sourceKeyword.trim().toLocaleLowerCase()
  const tagQuery = tagKeyword.trim().toLocaleLowerCase()
  const sourceMatches = sources.filter(source => source.name.toLocaleLowerCase().includes(sourceQuery))
  const currentSource = sources.find(source => source.id === options.sourceId)
  const visibleSources = currentSource && !sourceMatches.includes(currentSource) ? [currentSource, ...sourceMatches] : sourceMatches
  const visibleTags = tags.filter(tag => tag.active && tag.name.toLocaleLowerCase().includes(tagQuery))

  useEffect(() => { if (selectAll.current) selectAll.current.indeterminate = selectedOnPage > 0 && !allOnPage }, [selectedOnPage, allOnPage])
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => {
    const request = new AbortController()
    setSourcesLoading(true)
    setSourcesError('')
    void classification.sources(request.signal).then(result => { if (!request.signal.aborted) setSources(result) })
      .catch(() => { if (!request.signal.aborted) setSourcesError('媒体库读取失败') })
      .finally(() => { if (!request.signal.aborted) setSourcesLoading(false) })
    return () => request.abort()
  }, [sourcesAttempt])
  useEffect(() => {
    const request = new AbortController()
    setTagsLoading(true)
    setTagsError('')
    void classification.tags(request.signal).then(result => { if (!request.signal.aborted) setTags(result) })
      .catch(() => { if (!request.signal.aborted) setTagsError('分类标签读取失败') })
      .finally(() => { if (!request.signal.aborted) setTagsLoading(false) })
    return () => request.abort()
  }, [tagsAttempt])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const params = new URLSearchParams({ page: String(options.page), size: String(size), status: options.status })
    if (options.search) params.set('search', options.search)
    if (options.sourceId) params.set('sourceId', options.sourceId)
    if (options.unclassified) params.set('unclassified', 'true')
    options.tagIds.forEach(id => params.append('tagIds', id))
    setLoading(true)
    setError('')
    setItems([])
    void listSongs(params, signal)
      .then(page => {
        if (signal.aborted) return
        setItems(page.items)
        setTotal(page.totalElements)
      })
      .catch(reason => { if (!signal.aborted) setError(problem(reason)) })
      .finally(() => { if (!signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [options])

  function search(patch: Partial<typeof initialFilter> = {}) {
    setOptions(current => ({ ...current, search: keyword.trim(), page: 1, ...patch }))
  }
  function changeScope(unclassified: boolean) {
    if (options.unclassified === unclassified) return
    if (unclassified) {
      setTagKeyword('')
      search({ unclassified, tagIds: [] })
    } else search({ unclassified })
  }
  function reset() {
    setKeyword('')
    setSourceKeyword('')
    setTagKeyword('')
    setMore(false)
    setOptions({ ...initialFilter })
  }
  function changeSelection(ids: string[], checked: boolean) {
    const next = new Set(selection)
    let limited = false
    for (const id of ids) {
      if (!checked) next.delete(id)
      else if (!next.has(id) && next.size >= maximum) limited = true
      else next.add(id)
    }
    setSelection([...next])
    setNotice(limited ? `已达到 ${maximum} 首上限，其余歌曲未选中` : '')
  }

  return <Modal title="选择要分类的歌曲" description="从当前曲库选择要分类的歌曲。" onClose={onClose} wide
    footer={<>
      <p className="mr-auto text-sm text-muted-foreground">已选择 {selection.length} 首 · 最多 {maximum} 首</p>
      <Button variant="outline" onClick={onClose}>取消</Button>
      <Button disabled={!selection.length && !selectedIds.length} onClick={() => onConfirm(selection)}>确认选择{selection.length ? `（${selection.length} 首）` : ''}</Button>
    </>}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-2" role="group" aria-label="分类状态">
        <Button type="button" variant={options.unclassified ? 'secondary' : 'outline'} aria-pressed={options.unclassified} onClick={() => changeScope(true)}>未分类</Button>
        <Button type="button" variant={!options.unclassified ? 'secondary' : 'outline'} aria-pressed={!options.unclassified} onClick={() => changeScope(false)}>全部歌曲</Button>
        {(!options.unclassified || filtered) && <Button type="button" variant="ghost" onClick={reset}>重置筛选</Button>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <TextInput className={cn(field, 'w-36')} type="search" aria-label="搜索媒体库" placeholder="搜索媒体库" value={sourceKeyword}
          disabled={sourcesLoading || !!sourcesError} onChange={event => setSourceKeyword(event.target.value)} />
        <select className={cn(field, 'max-w-full')} aria-label="媒体库" value={options.sourceId} disabled={sourcesLoading || !!sourcesError} onChange={event => {
          setSourceKeyword('')
          search({ sourceId: event.target.value })
        }}>
          <option value="">全部媒体库</option>{visibleSources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
          {sourceQuery && !sourceMatches.length && <option disabled>没有匹配的媒体库</option>}
        </select>
        <Button type="button" variant="ghost" aria-expanded={more} aria-controls="classification-picker-more-filters" onClick={() => setMore(value => !value)}>
          {more ? '收起筛选' : '更多筛选'}{advanced ? `（${advanced}）` : ''}
        </Button>
      </div>
    </div>
    <form className="flex gap-2" onSubmit={event => { event.preventDefault(); search() }}>
      <TextInput ref={input} className={cn(field, 'flex-1')} type="search" maxLength={200} aria-label="搜索歌名或歌手" placeholder="搜索歌名、歌手或文件名" value={keyword}
        onChange={event => { setKeyword(event.target.value); if (!event.target.value && options.search) search({ search: '' }) }} />
      <Button type="submit" variant="outline"><Search aria-hidden="true" />搜索</Button>
    </form>
    {more && <div className="grid gap-3 rounded-lg border border-border p-3" id="classification-picker-more-filters" aria-label="更多歌曲筛选">
      {!options.unclassified && <details className="rounded-lg bg-muted px-3">
        <summary className="py-3 text-sm font-medium">已有分类标签{options.tagIds.length ? `（${options.tagIds.length}）` : ''}</summary>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <TextInput ref={tagInput} className={cn(field, 'flex-1')} type="search" aria-label="搜索已有分类标签" placeholder="搜索已有分类标签" value={tagKeyword}
            disabled={tagsLoading || !!tagsError} onChange={event => setTagKeyword(event.target.value)} />
          {options.tagIds.length > 0 && <Button variant="ghost" size="sm" onClick={() => { setTagKeyword(''); search({ tagIds: [] }) }}>清空标签筛选</Button>}
        </div>
        {options.tagIds.length > 0 && <div className="mb-2 flex max-h-32 flex-wrap gap-2 overflow-y-auto p-1" role="group" aria-label="已选分类标签">
          {options.tagIds.map(id => {
            const label = tags.find(tag => tag.id === id)?.name ?? id
            return <Button key={id} type="button" variant="outline" size="sm" className="min-h-11 min-w-0 max-w-full"
              aria-label={`移除标签筛选：${label}`} onClick={() => {
                search({ tagIds: options.tagIds.filter(tagId => tagId !== id) })
                tagInput.current?.focus()
              }}><span className="truncate">{label}</span><X aria-hidden="true" /></Button>
          })}
        </div>}
        <div className="max-h-44 overflow-y-auto">
          {!tagsLoading && !tagsError && !visibleTags.length && <p className="pb-2 text-sm text-muted-foreground">没有匹配的分类标签</p>}
          {dimensions.map(dimension => {
            const choices = visibleTags.filter(tag => tag.dimension === dimension)
            return choices.length ? <fieldset key={dimension} disabled={tagsLoading || !!tagsError} className="mb-2 flex flex-wrap gap-x-4 border-t border-border">
              <legend className="text-xs text-muted-foreground">{dimensionNames[dimension]}</legend>
              {choices.map(tag => <Check key={tag.id} checked={options.tagIds.includes(tag.id)} disabled={!options.tagIds.includes(tag.id) && options.tagIds.length >= 40}
                onChange={event => search({ tagIds: toggle(options.tagIds, tag.id, event.target.checked), unclassified: false })}>{tag.name}</Check>)}
            </fieldset> : null
          })}
        </div>
      </details>}
      <select className={field} aria-label="文件名识别状态" value={options.status} onChange={event => search({ status: event.target.value })}>
        <option value="ALL">全部识别状态</option><option value="REVIEW">文件名待复核</option><option value="MATCHED">无需文件名复核</option>
      </select>
    </div>}
    {(sourcesError || more && !options.unclassified && tagsError) && <div role="status" className="flex flex-wrap gap-2 text-sm text-muted-foreground">
      {sourcesError && <span>{sourcesError}<Button variant="ghost" size="sm" onClick={() => setSourcesAttempt(value => value + 1)}>重试媒体库</Button></span>}
      {more && !options.unclassified && tagsError && <span>{tagsError}<Button variant="ghost" size="sm" onClick={() => setTagsAttempt(value => value + 1)}>重试标签</Button></span>}
    </div>}
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/50 px-3 py-1.5 text-sm">
        <Check ref={selectAll} aria-label="选择本页歌曲" disabled={loading || !items.length} checked={allOnPage}
          onChange={event => changeSelection(items.map(item => item.id), event.target.checked)}>选择本页</Check>
        <span className="text-muted-foreground">已选 {selection.length} 首</span>
        {selection.length > 0 && <Button variant="ghost" size="sm" onClick={() => { setSelection([]); setNotice('') }}>清空已选</Button>}
        {notice && <span role="status">{notice}</span>}
      </div>
      <ErrorAlert error={error}><Button variant="outline" size="sm" onClick={() => setOptions(current => ({ ...current }))}>重新加载</Button></ErrorAlert>
      {loading ? <p className="py-6 text-center text-muted-foreground" role="status">正在读取歌曲…</p> : !error && (
        items.length ? <div className="max-h-[36dvh] divide-y divide-border overflow-y-auto">
          {items.map(item => {
            const meta = item.metadata as (MediaSong['metadata'] & { track?: { coverUrl?: string } }) | null
            const hasCover = !!(meta && !meta.stale && meta.fields.includes('cover') && meta.track?.coverUrl)
            const title = songTitle(item)
            return <label key={item.id} className={cn('grid min-w-0 grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-3 py-2 hover:bg-muted/40 sm:grid-cols-[auto_auto_minmax(0,1fr)_minmax(0,1fr)]', selected.has(item.id) && 'bg-secondary')}>
              <input className="size-4 accent-primary" type="checkbox" aria-label={`选择歌曲：${title}`} checked={selected.has(item.id)} disabled={!selected.has(item.id) && selection.length >= maximum}
                onChange={event => changeSelection([item.id], event.target.checked)} />
              <SongCover songId={item.id} title={title} fallbackOnly={!hasCover} />
              <span className="grid min-w-0"><strong className="truncate">{title}</strong><small className="truncate text-muted-foreground">{songArtists(item).join('、') || '未知歌手'}</small></span>
              <span className="col-start-3 grid min-w-0 text-xs text-muted-foreground sm:col-start-auto sm:text-sm sm:text-foreground">
                <strong className="font-normal wrap-anywhere sm:truncate sm:font-semibold">{item.sourceName}</strong>
                <small className="hidden truncate text-muted-foreground sm:block" title={item.relativePath}>{item.relativePath}</small>
              </span>
            </label>
          })}
        </div> : <div className="grid justify-items-center gap-2 py-6">
          <h3>{unclassifiedEmpty ? '没有未分类的歌曲' : filtered ? '没有找到匹配的歌曲' : '曲库中还没有歌曲'}</h3>
          {unclassifiedEmpty ? <Button variant="outline" onClick={() => changeScope(false)}>查看全部歌曲</Button>
            : filtered && <Button variant="outline" onClick={reset}>清除筛选</Button>}
        </div>)}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
      {!loading && !error && <p>{items.length ? `第 ${(options.page - 1) * size + 1}–${(options.page - 1) * size + items.length} 首，共 ${total} 首` : `共 ${total} 首`}</p>}
      {pageCount > 1 && <nav className="ml-auto flex flex-wrap items-center gap-2" aria-label="选歌分页">
        <Button variant="outline" size="sm" disabled={loading || options.page <= 1} onClick={() => setOptions(current => ({ ...current, page: current.page - 1 }))}>上一页</Button>
        <NumberedPages page={options.page} pages={pageCount} loading={loading} onPage={page => setOptions(current => ({ ...current, page }))} />
        <Button variant="outline" size="sm" disabled={loading || options.page >= pageCount} onClick={() => setOptions(current => ({ ...current, page: current.page + 1 }))}>下一页</Button>
      </nav>}
    </div>
  </Modal>
}
