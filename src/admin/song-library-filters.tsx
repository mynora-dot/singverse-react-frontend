import { Check, ChevronUp, Search, SlidersHorizontal } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { dimensionNames } from './modules/classification/types'
import type { SongTag, SourceOption } from './songs-api'
import { TextInput } from '@/components/workbench/fields'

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
  children: (trigger: ReactNode) => ReactNode
  sources: Choices<SourceOption>
  labels: Record<string, string>
  tags: Choices<SongTag>
  sourceId: string
  status: string
  selectedTags: string[]
  unclassified: boolean
  onChange: (values: Record<string, string>) => void
}

export function SongLibraryFilters({ children, sources, labels, tags, sourceId, status, selectedTags, unclassified, onChange }: SongLibraryFiltersProps) {
  const [open, setOpen] = useState(false)
  const [sourceQuery, setSourceQuery] = useState('')
  const [tagQuery, setTagQuery] = useState('')
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const source = useRef<HTMLSelectElement>(null)
  useLayoutEffect(() => {
    if (open) source.current?.focus({ preventScroll: true })
  }, [open])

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

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  function reset() {
    setSourceQuery('')
    setTagQuery('')
    if (count) onChange({ sourceId: '', status: '', tagIds: '', unclassified: '' })
    source.current?.focus({ preventScroll: true })
  }

  return <div className="min-w-0" onKeyDown={event => {
    if (!open || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    close()
  }}>
    {children(
      <Button ref={trigger} type="button" variant="ghost" size="sm" className="sv-song-filter-trigger"
        aria-label={count ? `来源与分类筛选 · 已选 ${count} 项` : '来源与分类筛选'} aria-expanded={open} aria-controls={id}
        onClick={() => open ? close() : setOpen(true)}>
        <SlidersHorizontal aria-hidden="true" />
        筛选
        {count > 0 && <span aria-hidden="true" className="sv-song-filter-badge">{count}</span>}
      </Button>,
    )}
    <div className="sv-song-filter-disclosure" data-open={open}>
      <div className="min-h-0 overflow-hidden" inert={!open} aria-hidden={!open}>
        <section id={id} aria-label="来源与分类筛选" className="sv-song-filter-panel">
          <div className="sv-song-filter-fields">
            <label className="grid min-w-0 gap-1 text-sm font-medium">歌曲来源
              <select ref={source} className={cn(field, 'font-normal')} value={sourceId} onChange={event => {
                setSourceQuery('')
                onChange({ sourceId: event.target.value })
              }}>
                <option value="">全部来源</option>
                {sourceId && !matchingSources.some(source => source.id === sourceId) && <option value={sourceId}>{labels[sourceId] ?? '当前来源'}</option>}
                {matchingSources.map(source => <option key={source.id} value={source.id}>{labels[source.id]}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm font-medium">文件名识别状态
              <select className={cn(field, 'font-normal')} value={status}
                onChange={event => onChange({ status: event.target.value === 'ALL' ? '' : event.target.value })}>
                {Object.entries(recognitionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <div className="sv-song-filter-actions">
              <Button type="button" variant="outline" size="sm" aria-label="重置面板筛选" disabled={!count && !sourceQuery && !tagQuery} onClick={reset}>重置</Button>
              <Button type="button" variant="ghost" size="sm" onClick={close}><ChevronUp aria-hidden="true" />收起</Button>
            </div>
          </div>
          {(sources.values.length > 1 || sourceQuery || sources.error) && <div className="grid min-w-0 gap-1 sm:max-w-64">
            {(sources.values.length > 1 || sourceQuery) && <TextInput className={field} type="search" aria-label="搜索歌曲来源" placeholder="搜索来源名称"
              value={sourceQuery} onChange={event => setSourceQuery(event.target.value)} />}
            {sourceNeedle && !matchingSources.length && <span role="status" className="text-sm text-muted-foreground">未找到匹配来源</span>}
            {sources.error && <div role="alert" className="text-sm text-destructive">{sources.error}
              <Button type="button" variant="ghost" size="sm" onClick={sources.retry}>重试来源</Button>
            </div>}
          </div>}
          <section aria-labelledby={id + '-tags'} className="grid min-w-0 content-start gap-2 border-t border-border pt-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <h3 id={id + '-tags'} className="text-sm font-semibold">分类标签</h3>
              {activeTags.length > 0 && <div className="relative order-last w-full min-w-0 sm:order-0 sm:max-w-xs">
                <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <TextInput className={cn(field, 'pl-9')} type="search" placeholder="搜索标签或别名" aria-label="搜索筛选分类标签"
                  value={tagQuery} onChange={event => setTagQuery(event.target.value)} />
              </div>}
              <div className="ml-auto flex flex-wrap items-center gap-x-3">
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" checked={unclassified} className="size-4 accent-primary"
                    onChange={event => onChange({ unclassified: event.target.checked ? 'true' : '' })} />仅未分类
                </label>
                {selectedTags.length > 0 && <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ tagIds: '' })}>清除分类筛选</Button>}
              </div>
            </div>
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
                          <Check className={cn('size-3 shrink-0', !selected && 'invisible')} aria-hidden="true" />
                          {tag.name}
                          {formattedCount !== undefined && <small aria-hidden="true" className="sv-song-tag-count">{formattedCount}</small>}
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
        </section>
      </div>
    </div>
  </div>
}
