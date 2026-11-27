import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, CircleAlert, GripVertical, Headphones, Pencil, Plus, Sparkles, Trash2, Undo2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { SongCover } from '@/components/song-cover'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { maxPlaylistSongs, type Draft, type Generation, type Model, type PlaylistFields, type Song } from './api'
import { fieldClass, playlistSongSource, playlistSongVersion } from './presentation'
import { TextArea, TextInput, WorkbenchForm } from '@/components/workbench/fields'

interface PlaylistEditorProps {
  editing: boolean
  form: PlaylistFields
  songs: Record<string, Song>
  generation: Generation
  models: Model[] | undefined
  modelError: string
  proposal: Draft | null
  busy: boolean
  generating: boolean
  dirty: boolean
  error: string
  reload?: () => void
  savedChanges?: Partial<PlaylistFields>
  undoLabel: string
  onClose: () => void
  onSave: () => void
  onForm: (patch: Partial<PlaylistFields>) => void
  onGeneration: (patch: Partial<Generation>) => void
  onOpenPicker: () => void
  onReorder: (from: number, to: number) => void
  onRemove: (index: number) => void
  onGenerate: () => void
  onDismissProposal: () => void
  onUseProposal: () => void
  onUndo: () => void
  restoreFocus: (event: Event) => void
}

export function PlaylistEditor({
  editing, form, songs, generation, models, modelError, proposal, busy, generating, dirty, error, reload, savedChanges, undoLabel,
  onClose, onSave, onForm, onGeneration, onOpenPicker, onReorder, onRemove, onGenerate,
  onDismissProposal, onUseProposal, onUndo, restoreFocus,
}: PlaylistEditorProps) {
  const editorId = useId()
  const [aiOpen, setAiOpen] = useState(false)
  const [metadataExpanded, setMetadataExpanded] = useState(false)
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const promptInput = useRef<HTMLTextAreaElement>(null)
  const aiHeading = useRef<HTMLHeadingElement>(null)
  const songsHeading = useRef<HTMLHeadingElement>(null)
  const aiButton = useRef<HTMLButtonElement>(null)
  const songRows = useRef<HTMLOListElement>(null)
  const scrollBody = useRef<HTMLDivElement>(null)
  const workspace = useRef<HTMLElement>(null)
  const blocked = busy || generating
  const title = editing ? '编辑歌单' : '创建歌单'
  const coverIds = form.songIds.slice(0, 4)
  if (coverIds.length > 1) while (coverIds.length < 4) coverIds.push(form.songIds[coverIds.length % form.songIds.length]!)
  const validLimit = Number.isInteger(generation.limit) && generation.limit >= 1 && generation.limit <= 50
  const modelStatus = modelError ? '模型读取失败' : models ? '暂无可用模型' : '正在读取模型…'
  const modelName = models?.find(model => model.id === generation.modelServiceId)?.name || modelStatus

  useEffect(() => {
    if (!aiOpen) return
    resetWorkspaceScroll()
    if (proposal) aiHeading.current?.focus({ preventScroll: true })
    else promptInput.current?.focus({ preventScroll: true })
  }, [aiOpen, proposal])

  function resetWorkspaceScroll() {
    if (scrollBody.current) scrollBody.current.scrollTop = 0
    if (workspace.current) workspace.current.scrollTop = 0
  }

  function backToSongs(target: 'ai' | 'songs') {
    setAiOpen(false)
    requestAnimationFrame(() => {
      resetWorkspaceScroll()
      const next = target === 'ai' ? aiButton.current : songsHeading.current
      next?.focus({ preventScroll: true })
    })
  }
  function removeAndFocus(index: number) {
    onRemove(index)
    requestAnimationFrame(() => {
      const buttons = songRows.current?.querySelectorAll<HTMLButtonElement>('[data-remove-song]')
      if (buttons?.length) buttons[Math.min(index, buttons.length - 1)]?.focus()
      else songsHeading.current?.focus()
    })
  }
  function finishDrag() { setDragFrom(null); setDragOver(null) }

  return (
    <Dialog open onOpenChange={open => { if (!open && !blocked) onClose() }}>
      <DialogContent scrollBody={false} className="max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] gap-0 p-0 sm:max-w-[1120px] sm:p-0"
        showCloseButton={false} onCloseAutoFocus={restoreFocus} onPointerDownOutside={event => event.preventDefault()}>
        <div className="grid max-h-[calc(100dvh-1rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-h-[min(790px,calc(100dvh-3rem))]">
          <DialogHeader className="flex-row flex-wrap items-center justify-between border-b border-border px-4 py-2.5 md:px-5">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle className="text-xl">{title}</DialogTitle>
              <Badge variant={dirty ? 'secondary' : 'outline'}>{dirty ? '尚未保存' : '未修改'}</Badge>
            </div>
            <DialogDescription className="sr-only">编辑歌单信息、顺序和歌曲。</DialogDescription>
            <Button type="button" size="icon" variant="ghost" aria-label="关闭歌单编辑" disabled={blocked} onClick={onClose}><X aria-hidden="true" /></Button>
          </DialogHeader>
          <div data-slot="dialog-scroll-body" ref={scrollBody} className="relative grid min-h-0 grid-cols-1 overflow-y-auto overscroll-contain md:grid-cols-[minmax(15rem,1fr)_minmax(0,3fr)] md:overflow-hidden">
            <aside className="min-w-0 space-y-3 border-b border-border bg-muted/65 p-4 md:overflow-y-auto md:border-r md:border-b-0" aria-label="歌单资料">
              <h3 className="hidden text-sm font-semibold md:block">歌单资料</h3>
              <div className="flex items-center gap-3 md:block">
                <div className={cn('aspect-square w-14 shrink-0 overflow-hidden rounded-lg bg-secondary md:w-full',
                  coverIds.length > 1 ? 'grid grid-cols-2 grid-rows-2' : 'grid place-items-center')}
                  role="img" aria-label={coverIds.length ? '由所选歌曲封面组成的歌单封面' : '暂无歌单封面'}>
                  {coverIds.map((id, index) => <SongCover key={`${id}-${index}`} songId={id} title={songs[id]?.title} coverVersion={songs[id]?.coverVersion} fallbackOnly={!songs[id]?.coverPath} className="size-full rounded-none" />)}
                  {!coverIds.length && <Headphones aria-hidden="true" className="size-7 text-muted-foreground md:size-12" />}
                </div>
                <div className="min-w-0 grow md:hidden">
                  <h2 className="truncate text-sm font-semibold">{form.name || '未命名歌单'}</h2>
                  <p className="text-sm text-muted-foreground">{form.songIds.length} 首歌曲</p>
                </div>
                <Button type="button" variant="ghost" size="sm" className="text-foreground md:hidden"
                  aria-expanded={metadataExpanded} aria-controls={`${editorId}-metadata`} disabled={blocked} onClick={() => setMetadataExpanded(value => !value)}>
                  <Pencil aria-hidden="true" />{metadataExpanded ? '收起资料' : '编辑资料'}
                </Button>
              </div>
              <div id={`${editorId}-metadata`} className={cn('gap-3 md:grid', metadataExpanded ? 'grid' : 'hidden')}>
                <label className="grid gap-2 text-sm text-muted-foreground">
                  歌单名称
                  <TextInput className="min-h-11 w-full rounded-md border border-border bg-card px-3 text-base font-semibold text-foreground placeholder:text-muted-foreground" maxLength={120}
                    aria-label="歌单名称" placeholder="给歌单起个名字" value={form.name} disabled={blocked} onChange={event => onForm({ name: event.target.value })} />
                </label>
                <label className="grid gap-2 text-sm text-muted-foreground">
                  简介
                  <TextArea className="w-full rounded-md border border-border bg-card p-3 text-sm text-foreground" rows={4} maxLength={1000}
                    aria-label="歌单简介" value={form.description} disabled={blocked} onChange={event => onForm({ description: event.target.value })} />
                </label>
              </div>
              <p className="hidden items-center gap-2 text-sm text-muted-foreground md:flex"><Headphones className="size-4" aria-hidden="true" />{form.songIds.length} 首歌曲</p>
            </aside>
            <section ref={workspace} className="min-w-0 space-y-3 p-4 md:max-h-full md:overflow-y-auto md:overscroll-contain md:px-5" aria-label={aiOpen ? 'AI 选歌' : '歌曲编排'}>
              {error && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{error}</AlertTitle></Alert>}
              {savedChanges && <div className="grid gap-2 rounded-md border border-border p-3 text-sm">
                <p role="status">已读取最新歌单并保留你的编辑，请核对后保存。</p>
                {savedChanges.name !== undefined && <p className="wrap-anywhere">当前保存的名称为「{savedChanges.name}」</p>}
                {savedChanges.description !== undefined && <div><p>当前保存的简介</p><p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">{savedChanges.description || '空'}</p></div>}
                {savedChanges.songIds && <details>
                  <summary className="cursor-pointer font-medium">查看当前保存的歌曲顺序（{savedChanges.songIds.length} 首）</summary>
                  {savedChanges.songIds.length > 0 && <ol className="mt-2 max-h-44 list-decimal space-y-2 overflow-y-auto pl-5" aria-label="当前保存的歌曲顺序">
                    {savedChanges.songIds.map(id => <li key={id} className="wrap-anywhere">
                      {songs[id]?.title || '已移除歌曲'} {songs[id]?.artists.join(' / ')} <SongMetadata song={songs[id]} />
                    </li>)}
                  </ol>}
                </details>}
              </div>}
              {!aiOpen ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2"><h3 ref={songsHeading} tabIndex={-1} className="font-semibold">歌曲</h3><Badge variant="outline">{form.songIds.length} / {maxPlaylistSongs}</Badge></div>
                    <Button type="button" disabled={blocked} onClick={onOpenPicker}><Plus aria-hidden="true" />选择歌曲</Button>
                  </div>
                  <button type="button" ref={aiButton} disabled={blocked} onClick={() => { setAiOpen(true); setMetadataExpanded(false) }}
                    className="flex min-h-12 w-full items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50">
                    <Sparkles className="size-5 shrink-0 text-primary" aria-hidden="true" /><strong className="shrink-0">AI 选歌</strong><span className="text-muted-foreground">说说你的想法，挑选适合的曲目</span><ArrowRight className="ml-auto size-4 shrink-0" aria-hidden="true" />
                  </button>
                  {form.songIds.length ? (
                    <ol ref={songRows} aria-label="歌单歌曲顺序" className="divide-y divide-border border-y border-border">
                      {form.songIds.map((id, index) => {
                        const song = songs[id]
                        return (
                          <li key={id} className={cn('flex min-w-0 items-center gap-1.5 py-1.5 sm:gap-2', dragFrom === index && 'opacity-50', dragOver === index && dragFrom !== index && 'shadow-[inset_0_2px_var(--primary)]')}
                            draggable={!blocked} onDragStart={event => {
                              if (blocked) { event.preventDefault(); return }
                              setDragFrom(index)
                              event.dataTransfer.effectAllowed = 'move'
                              event.dataTransfer.setData('text/plain', String(index))
                            }} onDragOver={event => { if (dragFrom !== null) { event.preventDefault(); setDragOver(index) } }}
                            onDrop={event => { event.preventDefault(); if (dragFrom !== null && !blocked) onReorder(dragFrom, index); finishDrag() }}
                            onDragEnd={finishDrag}>
                            <span className="flex min-w-6 items-center gap-0.5 text-xs text-muted-foreground tabular-nums sm:min-w-8"><GripVertical className="hidden size-4 sm:block" aria-hidden="true" />{index + 1}</span>
                            <SongCover songId={id} title={song?.title} coverVersion={song?.coverVersion} fallbackOnly={!song?.coverPath} className="size-10" />
                            <div className="mr-auto min-w-0 flex-1 space-y-0.5">
                              <strong className="block truncate text-sm" title={song?.title}>{song?.title || '已选择歌曲'}</strong>
                              <span className="block truncate text-xs text-muted-foreground" title={song?.artists.join(' / ') || id}>{song?.artists.join(' / ') || id}</span>
                              <SongMetadata song={song} />
                            </div>
                            <div className="ml-auto flex shrink-0">
                              <Button type="button" size="icon" variant="ghost" className="sm:size-9" disabled={blocked || index === 0} aria-label={`上移第${index + 1}首`} title="上移" onClick={() => onReorder(index, index - 1)}><ArrowUp aria-hidden="true" /></Button>
                              <Button type="button" size="icon" variant="ghost" className="sm:size-9" disabled={blocked || index === form.songIds.length - 1} aria-label={`下移第${index + 1}首`} title="下移" onClick={() => onReorder(index, index + 1)}><ArrowDown aria-hidden="true" /></Button>
                              <Button type="button" size="icon" variant="ghost" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive sm:size-9" disabled={blocked} aria-label={`移除第${index + 1}首`} title="移除歌曲" data-remove-song onClick={() => removeAndFocus(index)}><Trash2 aria-hidden="true" /></Button>
                            </div>
                          </li>
                        )
                      })}
                    </ol>
                  ) : (
                    <div className="grid min-h-44 place-content-center justify-items-center gap-3 rounded-lg border border-dashed border-border text-center">
                      <Headphones className="size-9 text-muted-foreground" aria-hidden="true" /><h3>歌单里还没有歌曲</h3>
                      <Button type="button" variant="outline" disabled={blocked} onClick={onOpenPicker}><Plus aria-hidden="true" />选择歌曲</Button>
                    </div>
                  )}
                  <p className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground"><span>最多可添加 {maxPlaylistSongs} 首歌曲</span><span className="hidden sm:inline">拖动曲目可调整顺序</span></p>
                </>
              ) : (
                <section className="grid gap-4" aria-label="AI 选歌工作区">
                  <header className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <h3 ref={aiHeading} tabIndex={-1} className="shrink-0 font-semibold">AI 选歌</h3>
                      <Badge variant="outline" className="max-w-52 truncate">{modelName}</Badge>
                    </div>
                    <Button type="button" variant="ghost" size="sm" disabled={blocked} onClick={() => backToSongs('ai')}><ArrowLeft aria-hidden="true" />返回歌曲</Button>
                  </header>
                  {modelError && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{modelError}</AlertTitle></Alert>}
                  {proposal ? (
                    <div className="grid gap-4">
                      <div className="space-y-1 rounded-lg border border-border bg-muted p-4">
                        <h4 className="font-semibold wrap-anywhere">{proposal.name}</h4>
                        <p className="text-sm whitespace-pre-wrap text-muted-foreground wrap-anywhere">{proposal.description}</p>
                        <small>已检查 {proposal.candidateCount} / {proposal.libraryCount} 首候选，推荐 {proposal.songIds.length} 首。尚未保存。</small>
                      </div>
                      <ol className="max-h-[38dvh] divide-y divide-border overflow-y-auto" aria-label="AI 推荐歌曲">
                        {proposal.songs.map(song => (
                          <li key={song.id} className="flex items-center gap-3 py-2">
                            <SongCover songId={song.id} title={song.title} coverVersion={song.coverVersion} fallbackOnly={!song.coverPath} />
                            <div className="min-w-0 grow"><strong className="block truncate">{song.title}</strong><small className="text-muted-foreground">{song.artists.join(' / ') || '未知歌手'}</small></div>
                            <Check className="size-4 text-primary" aria-hidden="true" />
                          </li>
                        ))}
                      </ol>
                      <p className="text-sm text-muted-foreground">{proposal.songIds.length ? `使用后将替换名称、简介和当前 ${form.songIds.length} 首歌曲，可撤销。` : '没有选到合适的歌曲，可调整要求或手动选歌。'}</p>
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button type="button" variant="outline" disabled={blocked} onClick={onDismissProposal}>放弃建议</Button>
                        <Button type="button" disabled={blocked || !proposal.songIds.length} onClick={() => { onUseProposal(); backToSongs('songs') }}><Check aria-hidden="true" />使用建议替换歌单</Button>
                      </div>
                    </div>
                  ) : (
                    <WorkbenchForm className="grid gap-3" onSubmit={event => {
                      event.preventDefault()
                      if (!blocked && validLimit && generation.prompt.trim() && generation.modelServiceId) onGenerate()
                    }}>
                      <h4 className="font-semibold">从曲库推荐歌曲</h4>
                      <label className="grid gap-2 text-sm">你的想法
                        <TextArea ref={promptInput} className={cn(fieldClass, 'py-2')} rows={4} maxLength={1000} value={generation.prompt}
                          placeholder="例如：适合朋友聚会的华语合唱，节奏轻快" disabled={blocked} onChange={event => onGeneration({ prompt: event.target.value })} />
                      </label>
                      <label className="grid gap-2 text-sm">候选关键词（可选）
                        <TextInput className={fieldClass} maxLength={200} value={generation.q} placeholder="歌手、歌名或已有搜索词" disabled={blocked} onChange={event => onGeneration({ q: event.target.value })} />
                      </label>
                      <div className="grid gap-3 md:grid-cols-2">
                        <label className="grid gap-2 text-sm">模型
                          <select className={fieldClass} aria-label="歌单 AI 模型" value={generation.modelServiceId} disabled={blocked || !models?.length}
                            onChange={event => onGeneration({ modelServiceId: event.target.value })}>
                            {!models?.length && <option value="">{modelStatus}</option>}
                            {models?.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
                          </select>
                        </label>
                        <label className="grid gap-2 text-sm">最多推荐首数
                          <TextInput className={fieldClass} type="number" min={1} max={50} step={1} inputMode="numeric" value={generation.limit || ''}
                            aria-invalid={!validLimit} aria-describedby={!validLimit ? `${editorId}-limit-error` : undefined}
                            disabled={blocked} onChange={event => onGeneration({ limit: Number(event.target.value) })} />
                        </label>
                      </div>
                      {!validLimit && <p id={`${editorId}-limit-error`} role="alert" className="text-sm text-destructive">推荐首数请输入 1–50 之间的整数。</p>}
                      {models?.length === 0 && <p className="text-sm text-muted-foreground">尚无可用模型，请先到 AI 设置添加并启用。你仍可返回歌曲手动选歌。</p>}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm text-muted-foreground" role="status">{generating ? '正在从曲库挑选歌曲，请稍候…' : '先预览推荐结果，再由你决定是否使用。'}</span>
                        <Button type="submit" disabled={blocked || !validLimit || !generation.prompt.trim() || !generation.modelServiceId}><Sparkles aria-hidden="true" />生成歌单建议</Button>
                      </div>
                    </WorkbenchForm>
                  )}
                </section>
              )}
            </section>
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-4 py-3 md:px-7">
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" role="status">
              <span>{undoLabel || (dirty ? '有未保存的修改' : '编辑后记得保存')}</span>
              {undoLabel && <Button type="button" size="sm" variant="ghost" disabled={blocked} onClick={() => {
                onUndo()
                if (!aiOpen) requestAnimationFrame(() => songsHeading.current?.focus())
              }}><Undo2 aria-hidden="true" />撤销</Button>}
            </div>
            <div className="ml-auto flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" disabled={blocked} onClick={onClose}>取消</Button>
              {reload && <Button type="button" variant="outline" disabled={blocked} onClick={reload}>{busy ? '正在读取歌单…' : '读取最新歌单'}</Button>}
              <Button type="button" disabled={blocked || Boolean(reload) || !form.name.trim() || form.songIds.length > maxPlaylistSongs} onClick={onSave}>
                <Check aria-hidden="true" />{busy && !reload ? '正在保存…' : '保存歌单'}
              </Button>
            </div>
          </footer>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function SongMetadata({ song }: { song?: Song }) {
  const version = playlistSongVersion(song)
  const source = playlistSongSource(song)
  return (
    <>
      {version && <small title={version} className="block text-muted-foreground wrap-anywhere">{version}</small>}
      {source && <small title={source} className="block text-muted-foreground wrap-anywhere">{source}</small>}
    </>
  )
}
