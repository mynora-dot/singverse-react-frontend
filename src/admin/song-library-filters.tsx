import { Check, Search, SlidersHorizontal, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { dimensionNames } from './modules/classification/types'
import type { SongTag, SourceOption } from './songs-api'

export const recognitionLabels = {
  ALL: '全部识别状态',
  REVIEW: '文件名识别不完整',
  MATCHED: '无需文件名复核',
}

const dimensions = ['LANGUAGE', 'GENRE', 'DECADE', 'MOOD', 'SCENE', 'CUSTOM', 'OTHER'] as const
const field = 'min-h-11 w-full min-w-0 rounded-md border border-border bg-card px-3 text-base sm:text-sm'

interface Choices<T> {
  values: T[]
  ready: boolean
  error: string
  retry: () => void
}

interface SongLibraryFiltersProps {
  sources: Choices<SourceOption>
  labels: Record<string, string>
  tags: Choices<SongTag>
  sourceId: string
  status: string
  selectedTags: string[]
  unclassified: boolean
  onChange: (values: Record<string, string>) => void
}

export function SongLibraryFilters({ sources, labels, tags, sourceId, status, selectedTags, unclassified, onChange }: SongLibraryFiltersProps) {
  const [open, setOpen] = useState(false)
  const [sourceQuery, setSourceQuery] = useState('')
  const [tagQuery, setTagQuery] = useState('')
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const count = Number(!!sourceId) + Number(status !== 'ALL') + selectedTags.length + Number(unclassified)
  const sourceNeedle = sourceQuery.trim().toLowerCase()
  const matchingSources = sources.values.filter(source => labels[source.id].toLowerCase().includes(sourceNeedle))
  const tagNeedle = tagQuery.trim().toLowerCase()
  const activeTags = tags.values.filter(tag => tag.active)
  const matchingTags = activeTags.filter(tag => [tag.name, ...(tag.aliases ?? [])].some(text => text.toLowerCase().includes(tagNeedle)))
  const grouped = new Map<string, SongTag[]>()
  for (const tag of matchingTags) {
    const dimension = dimensions.find(value => value === tag.dimension) ?? 'OTHER'
    const group = grouped.get(dimension) ?? []
    group.push(tag)
    grouped.set(dimension, group)
  }

  useEffect(() => {
    if (!open) return
    panel.current?.focus({ preventScroll: true })
    function dismiss(event: Event) {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  return <div className="flex shrink-0" onKeyDown={event => {
    if (!open || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    close()
  }}>
    <Button ref={trigger} type="button" variant="outline" className={cn('relative h-full min-h-11 gap-1.5 px-3 sm:px-4', open && 'border-primary bg-secondary')}
      aria-label={count ? `来源与分类筛选 · 已选 ${count} 项` : '来源与分类筛选'} aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => {
        if (open) { close(); return }
        setSourceQuery('')
        setTagQuery('')
        setOpen(true)
      }}>
      <SlidersHorizontal aria-hidden="true" />
      <span className="hidden min-[480px]:inline">筛选</span>
      {count > 0 && <span aria-hidden="true" className="min-w-5 rounded-full bg-secondary px-1 text-xs leading-5 text-primary max-[479px]:absolute max-[479px]:-top-2 max-[479px]:-right-1">{count}</span>}
    </Button>
    {open && <section ref={panel} id={id} tabIndex={-1} aria-labelledby={id + '-title'}
      className="absolute inset-x-0 top-full z-30 mt-2 grid max-h-[min(65dvh,35rem)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-xl border border-border bg-card shadow-lg outline-none max-sm:fixed max-sm:inset-x-4 max-sm:top-auto max-sm:bottom-4 max-sm:mt-0 max-sm:max-h-[72dvh] sm:left-auto sm:w-[min(100%,45rem)]">
      <header className="flex min-h-14 items-center justify-between gap-2 border-b border-border py-1 pr-2 pl-4 sm:pl-5">
        <h2 id={id + '-title'} className="font-semibold">来源与分类筛选</h2>
        <Button type="button" variant="ghost" size="icon" aria-label="关闭筛选" onClick={close}><X aria-hidden="true" /></Button>
      </header>
      <div className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain p-4 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:p-5">
        <div className="grid min-w-0 content-start gap-3 max-sm:grid-cols-2 max-sm:items-end sm:gap-4">
          <fieldset className="grid min-w-0 gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">歌曲来源</legend>
            {(sources.values.length > 1 || sourceQuery) && <input className={field} type="search" aria-label="搜索歌曲来源" placeholder="搜索来源名称"
              value={sourceQuery} onChange={event => setSourceQuery(event.target.value)} />}
            <select className={field} aria-label="歌曲来源" value={sourceId} onChange={event => {
              setSourceQuery('')
              onChange({ sourceId: event.target.value })
            }}>
              <option value="">全部来源</option>
              {sourceId && !matchingSources.some(source => source.id === sourceId) && <option value={sourceId}>{labels[sourceId] ?? '当前来源'}</option>}
              {matchingSources.map(source => <option key={source.id} value={source.id}>{labels[source.id]}</option>)}
            </select>
            {sourceNeedle && !matchingSources.length && <span role="status" className="text-sm text-muted-foreground">未找到匹配来源</span>}
            {sources.error && <div role="alert" className="text-sm text-destructive">{sources.error}
              <Button type="button" variant="ghost" size="sm" onClick={sources.retry}>重试来源</Button>
            </div>}
          </fieldset>
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">文件名识别状态
            <select className={cn(field, 'pr-1 font-normal max-sm:text-sm')} value={status} onChange={event => onChange({ status: event.target.value === 'ALL' ? '' : event.target.value })}>
              {Object.entries(recognitionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        <section aria-labelledby={id + '-tags'} className="grid min-w-0 content-start gap-2 rounded-lg border border-border bg-muted/45 p-3">
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-1">
            <h3 id={id + '-tags'} className="text-sm font-semibold">分类标签</h3>
            {selectedTags.length > 0 && <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ tagIds: '' })}>清除分类筛选</Button>}
          </div>
          {activeTags.length > 0 && <div className="relative">
            <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden="true" />
            <input className={cn(field, 'pl-9')} type="search" placeholder="搜索标签或别名" aria-label="搜索筛选分类标签"
              value={tagQuery} onChange={event => setTagQuery(event.target.value)} />
          </div>}
          <div>
            {dimensions.map(dimension => {
              const choices = grouped.get(dimension)
              if (!choices) return null
              const name = dimension === 'OTHER' ? '其他' : dimensionNames[dimension]
              return <div key={dimension} role="group" aria-labelledby={id + dimension}
                className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-1.5 border-b border-border last:border-0">
                <h4 id={id + dimension} className="pt-3.5 text-xs font-medium text-muted-foreground">{name}</h4>
                <div className="flex flex-wrap items-start gap-x-1.5">
                  {choices.map(tag => {
                    const selected = selectedTags.includes(tag.id)
                    const formattedCount = tag.count?.toLocaleString('zh-CN')
                    const countLabel = formattedCount === undefined ? undefined : `全库 ${formattedCount} 首`
                    return <label key={tag.id} className="relative inline-flex min-h-11 min-w-11 max-w-full cursor-pointer items-center">
                      <input type="checkbox" className="peer absolute inset-0 m-0 size-full cursor-pointer opacity-0" checked={selected} aria-description={countLabel}
                        onChange={event => onChange({ tagIds: (event.target.checked ? [...selectedTags, tag.id] : selectedTags.filter(id => id !== tag.id)).join(',') })} />
                      <span data-dimension={dimension} data-selected={selected || undefined} title={countLabel}
                        className="sv-song-tag inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium wrap-anywhere peer-hover:border-current peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2">
                        {selected && <Check className="size-3 shrink-0" aria-hidden="true" />}
                        {tag.name}
                        {formattedCount !== undefined && <small aria-hidden="true" className="text-xs tabular-nums">{formattedCount}</small>}
                      </span>
                    </label>
                  })}
                </div>
              </div>
            })}
            {!tags.error && !matchingTags.length && <p role="status" className="py-2 text-sm text-muted-foreground">
              {!tags.ready ? '正在读取分类标签…' : activeTags.length ? '未找到匹配标签' : '暂无启用的分类标签'}
            </p>}
            {tags.error && <div role="alert" className="text-sm text-destructive">{tags.error}
              <Button type="button" variant="ghost" size="sm" onClick={tags.retry}>重试分类</Button>
            </div>}
          </div>
        </section>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-1.5 sm:px-5">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={unclassified} className="size-4 accent-primary"
            onChange={event => onChange({ unclassified: event.target.checked ? 'true' : '' })} />仅未分类
        </label>
        <Button type="button" variant="outline" onClick={close}>查看结果</Button>
      </footer>
    </section>}
  </div>
}
