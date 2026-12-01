import { ArrowRight, Clock3, Headphones, Tags } from 'lucide-react'
import { DataPanel, DataToolbar, SearchToolbar, StatusDot } from '@/components/admin'
import { WorkbenchTable } from '@/components/admin/workbench-table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'
import { Check, ErrorAlert, Modal, dimensionLabels, dimensions, field, tagNames } from './controls'
import { NumberedPages } from '@/components/admin/numbered-pages'
import { tagCoverUrl } from './tag-cover-editor'
import { dimensionNames, originNames, statusNames, type Dimension, type Item, type Preview, type Start, type Tag, type Task } from './types'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'

const resultNames: Record<string, string> = { REVIEW: '待确认', APPLIED: '已保存', FAILED: '未成功' }

function formatDate(value: string) {
  return new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function Song({ item }: { item: Item }) {
  return <div className="flex min-w-0 items-start gap-3">
    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-secondary text-primary"><Headphones className="size-5" aria-hidden="true" /></span>
    <div className="min-w-0 space-y-1">
      <h3 className="font-semibold wrap-anywhere">{item.input.title || '未识别歌名'}</h3>
      <p className="text-sm text-muted-foreground wrap-anywhere">{item.input.artists.join('、') || '未识别歌手'}</p>
      {item.input.album && <p className="text-xs text-muted-foreground wrap-anywhere">{item.input.album}</p>}
    </div>
  </div>
}

interface TaskResultsProps {
  task: Task
  tags: Tag[]
  enabled: boolean
  loading: boolean
  busy: boolean
  hasResultPage: boolean
  filter: string
  page: number
  loadedAt: string
  onControl: (action: 'pause' | 'resume' | 'cancel') => void
  onFilter: (value: string) => void
  onPage: (page: number) => void
  onReview: (item: Item) => void
  onRetry: (item: Item) => void
  onEdit: (id: string) => void
}

export function TaskResults({ task, tags, enabled, loading, busy, hasResultPage, filter, page, loadedAt, onControl, onFilter, onPage, onReview, onRetry, onEdit }: TaskResultsProps) {
  const reviewCount = task.counts.REVIEW ?? 0
  const pages = Math.max(1, Math.ceil(task.totalElements / 20))
  const actionsBusy = busy || loading
  return <>
    <section className="grid min-w-0 gap-2.5 rounded-[var(--sv-radius-lg)] border border-[var(--border-subtle)] bg-[color-mix(in_oklab,var(--card)_86%,transparent)] px-4 py-3.5 shadow-[var(--surface-highlight),var(--shadow-sm)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusDot tone={task.status === 'COMPLETED' ? 'success' : task.status === 'PAUSED' ? 'warning' : 'neutral'} pulse={task.status === 'RUNNING'}>{statusNames[task.status] ?? task.status}</StatusDot>
          <h3 className="text-sm font-semibold">{reviewCount ? `${reviewCount} 首待确认` : task.status === 'RUNNING' ? '分类整理中' : task.status === 'PAUSED' ? '已暂停' : '已完成'}</h3>
        </div>
        <div className="flex flex-wrap gap-2">
          {task.status === 'RUNNING' && <Button variant="outline" size="sm" disabled={actionsBusy} onClick={() => onControl('pause')}>暂停</Button>}
          {task.status === 'PAUSED' && <Button variant="outline" size="sm" disabled={actionsBusy || !enabled} onClick={() => onControl('resume')}>继续</Button>}
          {['RUNNING', 'PAUSED'].includes(task.status) && <Button variant="destructive-outline" size="sm" disabled={actionsBusy} onClick={() => onControl('cancel')}>终止</Button>}
        </div>
      </div>
      <Progress className="w-full" aria-label="分类进度" max={task.total || 1} value={task.completed} />
      <div className="flex flex-wrap justify-between gap-2 text-sm text-muted-foreground">
        <span>已处理 {task.completed} / {task.total} 首</span>
        <span>模型：{task.model} · {task.autoDimensions.length ? `自动保存：${dimensionLabels(task.autoDimensions)}` : '建议需确认后保存'}</span>
      </div>
      {task.status === 'PAUSED' && !enabled && <p className="text-sm text-destructive">分类服务未启用，请先前往 AI 设置检查配置。</p>}
    </section>
    <section className="grid min-w-0 gap-2">
      <DataToolbar aria-label="分类结果筛选">
        {['', 'REVIEW', 'APPLIED', 'FAILED'].map(status => <Button key={status} variant={filter === status ? 'secondary' : 'ghost'} size="sm" className="rounded-full px-2 text-xs sm:text-sm"
          aria-pressed={filter === status} disabled={busy} onClick={() => onFilter(status)}>
          {status ? resultNames[status] : '全部'} <span className="tabular-nums">{status ? task.counts[status] ?? 0 : task.total}</span>
        </Button>)}
        <select className={cn(field, 'min-h-9 max-w-32 px-2')} aria-label="其他明细状态" value={filter} disabled={busy} onChange={event => onFilter(event.target.value)}>
          <option value="">全部状态</option>
          {Object.entries(task.counts).map(([status, count]) => <option key={status} value={status}>{statusNames[status] ?? status} {count}</option>)}
        </select>
      </DataToolbar>
      <DataPanel loading={loading} loadingLabel="正在读取分类结果…" pagination={hasResultPage && <nav className="flex flex-wrap items-center justify-end gap-2" aria-label="结果分页">
          <span className="mr-auto text-muted-foreground">共 {task.totalElements} 首</span>
          {pages > 1 && <>
          <Button variant="outline" size="sm" disabled={actionsBusy || page <= 1} onClick={() => onPage(page - 1)}>上一页</Button>
          <NumberedPages page={page} pages={pages} jump={5} loading={actionsBusy} onPage={onPage} />
          <Button variant="outline" size="sm" disabled={actionsBusy || page >= pages} onClick={() => onPage(page + 1)}>下一页</Button>
          </>}
        </nav>}>
      {!loading && hasResultPage && (
        <div className="divide-y divide-border" aria-label="分类结果">
          {task.items.map(item => <article key={item.id} className="grid min-w-0 gap-2 px-3 py-2.5 hover:bg-muted/40 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] sm:px-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
            <Song item={item} />
            <div className="min-w-0 space-y-2 text-sm text-muted-foreground">
              {task.dimensions.map(dim => {
                const suggestion = item.suggestion?.dimensions[dim]
                const current = item.current.dimensions[dim]
                return <div className="space-y-1" key={dim}>
                  {item.status !== 'APPLIED' && !!suggestion?.length && <p>{dimensionNames[dim]} <span data-dimension={dim} className="sv-song-tag inline-flex rounded-sm border px-1.5 py-0.5 text-xs">{tagNames(tags, suggestion)}</span></p>}
                  {!!current?.tagIds.length && <p className="wrap-anywhere">当前{dimensionNames[dim]}：{tagNames(tags, current.tagIds)} <small>{originNames[current.origin]}{current.locked ? ' · 已锁定' : ''}</small></p>}
                </div>
              })}
              {!task.dimensions.some(dim => item.suggestion?.dimensions[dim]?.length) && !Object.keys(item.current.dimensions).length &&
                <p>{item.status === 'PENDING' ? '等待处理，稍后可查看分类建议。' : item.status === 'PROCESSING' ? '正在为这首歌整理分类…' : '暂无可用分类，可以手动整理。'}</p>}
              {!!item.suggestion?.newTagSuggestions.length && <p className="wrap-anywhere">新标签建议（未发布）：{item.suggestion.newTagSuggestions.join('、')}</p>}
              {item.error && <p className={cn('wrap-anywhere', item.status === 'FAILED' && 'text-destructive')}>{item.error}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-1 lg:justify-end">
              <Badge variant={item.status === 'APPLIED' ? 'success' : item.status === 'FAILED' ? 'destructive' : item.status === 'REVIEW' ? 'warning' : 'secondary'}>{resultNames[item.status] ?? statusNames[item.status] ?? item.status}</Badge>
              {item.status === 'REVIEW' && <Button size="sm" disabled={actionsBusy} onClick={() => onReview(item)}>查看建议</Button>}
              {['FAILED', 'REVIEW', 'UNCHANGED'].includes(item.status) && task.status !== 'CANCELLED' && <Button variant="ghost" size="sm" disabled={actionsBusy || !enabled} onClick={() => onRetry(item)}>{item.status === 'FAILED' ? '重试' : '重新生成'}</Button>}
              <Button variant="ghost" size="sm" disabled={actionsBusy || item.status === 'PROCESSING'} onClick={() => onEdit(item.songId)}>手动整理 / 历史</Button>
            </div>
          </article>)}
          {!task.items.length && <div className="grid justify-items-center gap-2 py-6 text-center">
            <h3>{filter === 'REVIEW' ? '当前没有待确认的歌曲' : filter === 'FAILED' ? '当前没有失败的歌曲' : '这个条件下没有歌曲'}</h3>
            <Button variant="ghost" disabled={busy} onClick={() => onFilter('')}>查看全部</Button>
          </div>}
        </div>
      )}
      </DataPanel>
      <details className="text-sm text-muted-foreground"><summary className="py-2">记录详情</summary><p>最近更新：{loadedAt}</p></details>
    </section>
  </>
}

export function TaskHistory({ tasks, page, loading, onSelect, onPage, onNew }: {
  tasks: Task[]; page: number; loading: boolean; onSelect: (id: string) => void; onPage: (page: number) => void; onNew: () => void
}) {
  return <DataPanel loading={!tasks.length && loading} loadingLabel="正在读取分类记录…" empty={!loading && !tasks.length && <>
    <Clock3 className="size-8 text-muted-foreground" aria-hidden="true" />
    <h3>{page ? '这一页没有更多记录' : '还没有分类记录'}</h3>
    <Button onClick={onNew}>去开始分类</Button>
  </>} pagination={(!!tasks.length || page > 0) && <nav className="flex flex-wrap items-center justify-end gap-2 text-muted-foreground" aria-label="分类记录分页">
      <span className="mr-auto">当前第 {page + 1} 页，每页最多 20 条记录</span>
      <Button variant="outline" size="sm" disabled={page === 0 || loading} onClick={() => onPage(page - 1)}>上一页记录</Button>
      <Button variant="outline" size="sm" disabled={tasks.length < 20 || loading} onClick={() => onPage(page + 1)}>下一页记录</Button>
    </nav>}>
    <div className="divide-y divide-border">
      {tasks.map(record => <button key={record.id} type="button" className="flex w-full min-w-0 flex-wrap items-center gap-2 px-3 py-2.5 text-left hover:bg-muted/40" onClick={() => onSelect(record.id)}>
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-secondary text-primary"><Tags className="size-5" aria-hidden="true" /></span>
        <span className="min-w-0 grow">
          <strong className="block">{record.total} 首歌曲的分类</strong>
          <small className="block text-muted-foreground">{formatDate(record.createdAt)} · {dimensionLabels(record.dimensions)}</small>
        </span>
        <span className="grid gap-1">
          <StatusDot tone={record.status === 'COMPLETED' ? 'success' : record.status === 'PAUSED' ? 'warning' : 'neutral'}>{statusNames[record.status] ?? record.status}</StatusDot>
          <small className="text-muted-foreground">{record.completed} / {record.total} 首已处理{record.counts.REVIEW ? ` · ${record.counts.REVIEW} 首待确认` : ''}</small>
        </span>
        <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>)}
    </div>
  </DataPanel>
}

export function PreviewDialog({ preview, input, busy, error, onClose, onConfirm }: {
  preview: Preview; input: Start; busy: boolean; error: string; onClose: () => void; onConfirm: () => void
}) {
  return <Modal title="确认这次分类" description="核对本次任务将处理的歌曲和分类内容。" wide busy={busy} onClose={onClose}
    footer={<>
      <Button variant="outline" disabled={busy} onClick={onClose}>返回修改</Button>
      <Button disabled={busy} onClick={onConfirm}>确认开始分类</Button>
    </>}>
    <div className="grid gap-2 sm:grid-cols-3">
      {[[preview.total, '首歌曲'], [input.dimensions.length, '种分类内容'], input.autoDimensions.length ? ['部分自动保存', dimensionLabels(input.autoDimensions)] : ['先看建议', '确认后才会写入分类']].map(([value, label]) =>
        <div key={label} className="grid gap-1 rounded-lg bg-muted p-3"><strong>{value}</strong><span className="text-sm text-muted-foreground">{label}</span></div>
      )}
    </div>
    <p className="text-sm">{dimensionLabels(input.dimensions)}</p>
    <p className="rounded-lg border border-border bg-secondary p-3 text-sm">将歌曲文字信息发送给已配置模型，AI 判断可能有误。不会发送媒体、路径或修改原文件。</p>
    <h3 className="font-semibold">将整理的歌曲 <small className="text-muted-foreground">预览前 {preview.items.length} 首，共 {preview.total} 首</small></h3>
    <div className="max-h-[30dvh] divide-y divide-border overflow-y-auto">
      {preview.items.map(song => <div key={song.songId} className="grid gap-1 py-2"><strong>{song.title || '未识别歌名'}</strong><small className="text-muted-foreground">{song.artists.join('、') || '未识别歌手'}</small></div>)}
    </div>
    <details className="rounded-lg border border-border px-3">
      <summary className="py-3 text-sm">查看专辑、年份等补充信息</summary>
      <p className="text-sm">模型：{preview.model.model}</p>
      <div className="max-h-60 min-w-0 overflow-y-auto">
        <WorkbenchTable compact label="待分类歌曲资料" scrollLabel="歌曲补充信息对照" minWidth={608}
          dataSource={preview.items} rowKey="songId" columns={[
            { key: 'title', title: '歌名', dataIndex: 'title', rowScope: 'row', render: value => typeof value === 'string' && value ? value : '—' },
            { key: 'album', title: '专辑', dataIndex: 'album', render: value => typeof value === 'string' && value ? value : '—' },
            { key: 'releaseDate', title: '发行日期', dataIndex: 'releaseDate', render: value => typeof value === 'string' && value ? value : '—' },
            { key: 'language', title: '语种', dataIndex: 'language', render: value => typeof value === 'string' && value ? value : '—' },
            { key: 'version', title: '版本', dataIndex: 'version', render: value => typeof value === 'string' && value ? value : '—' },
            { key: 'qualityTags', title: '质量标签', render: (_, song) => song.qualityTags.join('、') || '—' },
          ]} />
      </div>
    </details>
    <ErrorAlert error={error} />
  </Modal>
}

export function ReviewDialog({ item, tags, visible, selected, busy, error, reload, reloaded, onToggle, onClose, onSave }: {
  item: Item; tags: Tag[]; visible: Dimension[]; selected: Dimension[]; busy: boolean; error: string;
  reload?: () => void; reloaded: boolean;
  onToggle: (dim: Dimension, checked: boolean) => void; onClose: () => void; onSave: () => void
}) {
  return <Modal title="确认歌曲的分类" description="对照当前分类与 AI 建议，保存所选维度。" onClose={onClose} wide busy={busy}
    footer={<>
      {reload && <Button variant="outline" disabled={busy} onClick={reload}>读取最新分类</Button>}
      <Button variant="outline" disabled={busy} onClick={onClose}>暂不保存</Button>
      <Button disabled={busy || Boolean(reload) || !selected.length} onClick={onSave}>保存选中的分类</Button>
    </>}>
    <Song item={item} />
    {!!item.suggestion?.newTagSuggestions.length && <p className="text-sm text-muted-foreground">新标签建议（未发布）：{item.suggestion.newTagSuggestions.join('、')}</p>}
    {visible.map(dim => {
      const current = item.current.dimensions[dim]
      const suggestion = item.suggestion?.dimensions[dim]
      return <section key={dim} className="grid gap-2 border-t border-border pt-2">
        <Check checked={selected.includes(dim)} disabled={busy || !suggestion?.length || !!current?.locked} onChange={event => onToggle(dim, event.target.checked)}>
          {dimensionNames[dim]}{current?.locked ? ' · 已锁定' : ''}
        </Check>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg bg-muted p-3 text-sm"><small>当前分类</small><p>{tagNames(tags, current?.tagIds)}</p>{current && <small>{originNames[current.origin]}</small>}</div>
          <div className="rounded-lg bg-secondary p-3 text-sm"><small>AI 建议</small><p>{tagNames(tags, suggestion)}</p></div>
        </div>
        {item.suggestion?.reasons[dim] && <p className="text-sm text-muted-foreground">{item.suggestion.reasons[dim]}</p>}
      </section>
    })}
    <ErrorAlert error={error} />
    {reloaded && <p role="status" className="text-sm text-primary">已读取最新分类，请核对所选维度后保存。</p>}
  </Modal>
}

export type EditableTag = { id?: string; dimension: Dimension; name: string; aliases: string; active: boolean; revision: number }

export function TagEditor({ value, busy, error, onChange, onSave, onClose }: {
  value: EditableTag; busy: boolean; error: string; onChange: (patch: Partial<EditableTag>) => void; onSave: () => void; onClose: () => void
}) {
  return <Modal title="维护分类标签" description="新增或编辑分类词表中的标签。" busy={busy} onClose={onClose}
    footer={<><Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
      <Button type="submit" form="classification-tag-form" disabled={busy || !value.name.trim()}>保存标签</Button></>}>
    <WorkbenchForm id="classification-tag-form" className="grid gap-3" onSubmit={event => { event.preventDefault(); onSave() }}>
      <label className="grid gap-2 text-sm">分类内容
        <select className={field} disabled={!!value.id || busy} value={value.dimension} onChange={event => onChange({ dimension: event.target.value as Dimension })}>
          {dimensions.map(dim => <option key={dim} value={dim}>{dimensionNames[dim]}</option>)}
        </select>
      </label>
      <label className="grid gap-2 text-sm">标签名称
        <TextInput className={field} maxLength={80} required disabled={busy} value={value.name} onChange={event => onChange({ name: event.target.value })} />
      </label>
      <label className="grid gap-2 text-sm">别名
        <TextInput className={field} disabled={busy} placeholder="多个别名用顿号分隔" value={value.aliases} onChange={event => onChange({ aliases: event.target.value })} />
      </label>
      <Check checked={value.active} disabled={busy} onChange={event => onChange({ active: event.target.checked })}>启用这个标签</Check>
      <ErrorAlert error={error} />
    </WorkbenchForm>
  </Modal>
}

export function Vocabulary({ tags, search, dimension, onSearch, onDimension, onRefresh, onTag, onCover, onSongs }: {
  tags: Tag[]; search: string; dimension: string; onSearch: (value: string) => void; onDimension: (value: string) => void;
  onRefresh: () => void; onTag: (tag?: Tag) => void; onCover: (tag: Tag) => void; onSongs: (tag: Tag) => void
}) {
  const matches = tags.filter(tag => !search || [tag.name, ...tag.aliases].some(value => value.includes(search)))
  const visible = matches.filter(tag => !dimension || tag.dimension === dimension)
  return <section className="grid min-w-0 gap-1.5">
    <SearchToolbar label="搜索分类标签" placeholder="标签或别名" submitLabel={null} value={search} onChange={onSearch} onSubmit={event => event.preventDefault()}
      filters={<select className={cn(field, 'max-w-36 px-2')} aria-label="分类维度筛选" value={dimension} onChange={event => onDimension(event.target.value)}>
        <option value="">全部分类内容</option>{dimensions.map(dim => <option key={dim} value={dim}>{dimensionNames[dim]}</option>)}
      </select>} />
    <DataToolbar actions={<>
      <Button variant="outline" size="sm" onClick={onRefresh}>刷新词表</Button><Button size="sm" onClick={() => onTag()}>新增标签</Button>
    </>}>
      <h2 className="sr-only">分类词表</h2><span className="text-xs text-muted-foreground">共 {visible.length} 个标签</span>
      <div className="hidden flex-wrap gap-0.5 md:flex" role="group" aria-label="按分类内容快速筛选">
        {['', ...dimensions].map(dim => <Button key={dim} type="button" variant={dimension === dim ? 'secondary' : 'ghost'} size="sm" className="gap-1 rounded-full px-1.5 text-xs sm:px-2 sm:text-sm" aria-pressed={dimension === dim} onClick={() => onDimension(dim)}>
          {dim ? dimensionNames[dim as Dimension] : '全部'} <span className="tabular-nums">{matches.filter(tag => !dim || tag.dimension === dim).length}</span>
        </Button>)}
      </div>
    </DataToolbar>
    <DataPanel empty={!visible.length && '没有符合条件的标签'}>
      <div className="divide-y divide-border">
      {visible.map(tag => <article key={tag.id} className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2.5 hover:bg-muted/40 sm:flex-nowrap sm:px-4">
        <button type="button" className="grid h-11 w-16 shrink-0 place-items-center overflow-hidden rounded-lg bg-secondary text-xs font-semibold"
          aria-label={`设置${tag.name}封面`} onClick={() => onCover(tag)}>
          {tagCoverUrl(tag) ? <img src={tagCoverUrl(tag)} alt={`${tag.name}封面`} className="size-full object-cover" loading="lazy" /> : tag.name.slice(0, 2)}
        </button>
        <div className="min-w-0 grow basis-32">
          <h3 className="text-[15px] font-semibold wrap-anywhere sm:text-base">{tag.name}</h3>
          <span data-dimension={tag.dimension} className="sv-song-tag inline-flex rounded-sm border px-1.5 py-0.5 text-xs">{dimensionNames[tag.dimension]}</span>
          {!!tag.aliases.length && <p className="text-sm text-muted-foreground wrap-anywhere">{tag.aliases.join('、')}</p>}
        </div>
        {!tag.active && <StatusDot tone="warning">已停用</StatusDot>}
        <div className="ml-auto flex flex-wrap gap-1">
          <Button variant="ghost" size="sm" disabled={!tag.active} onClick={() => onSongs(tag)}>{tag.count} 首歌曲</Button>
          <Button variant="ghost" size="sm" onClick={() => onCover(tag)}>{tag.coverPath ? '更换封面' : '上传封面'}</Button>
          <Button variant="ghost" size="sm" onClick={() => onTag(tag)}>编辑</Button>
        </div>
      </article>)}
      </div>
    </DataPanel>
  </section>
}

export function TaskHeading({ task }: { task?: Task | null }) {
  if (!task) return <h2 className="sr-only">分类记录</h2>

  return <div className="space-y-1">
    <h2 className="font-semibold">这次分类</h2>
    <p className="text-sm text-muted-foreground">{formatDate(task.createdAt)} · {dimensionLabels(task.dimensions)}</p>
  </div>
}
