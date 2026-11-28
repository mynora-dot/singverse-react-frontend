import { File, ImagePlus, Plus, Video } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { StatusDot } from '@/components/admin'
import { cn } from '@/lib/utils'
import { formalArtists, formalLibrary, formalTitle, type FormalDetail, type FormalDocument, type FormalLocation } from './api'
import { Artwork, ErrorAlert, field, FormalDialog, PageControls, problem, versionKinds, versionLabel } from './shared'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'

export type MediaAction = 'bind' | 'move' | 'replace' | 'split'

const locationStates: Record<string, string> = {
  PENDING: '待核对媒体路径', PRESENT: '目录已核对', MISSING: '未找到媒体文件', MISMATCH: '媒体大小不符',
  SUPERSEDED: '此条目的位置或文件信息已变更', UNREACHABLE: '无法连接或读取目录', UNBOUND: '位置已解绑', REPLACED: '文件已替换',
}

function duration(value: unknown) {
  const ms = typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN
  return Number.isFinite(ms) ? <>{ms / 1000} <small>秒</small></> : '—'
}

interface VersionsProps {
  detail: FormalDetail | null
  variant: FormalDetail | null
  selectedVariant: string
  songLoading: boolean
  variantLoading: boolean
  error: string
  songError: string
  variantError: string
  busy: boolean
  findSource: (id?: string | null) => string
  onClose: () => void
  inline?: boolean
  activeMediaId?: string
  onSongPage: (page: number) => void
  onVariant: (id: string, page?: number) => void
  onRetrySong: () => void
  onRetryVariant: () => void
  onNew: () => void
  onEdit: (document: FormalDocument) => void
  onPlay: (document: FormalDocument) => void
  onOpenFile: (id: string) => void
  onAction: (action: MediaAction, document: FormalDocument, location?: FormalLocation) => void
}

export function Versions({ detail, variant, selectedVariant, songLoading, variantLoading, error, songError, variantError, busy, findSource,
  onClose, inline, activeMediaId, onSongPage, onVariant, onRetrySong, onRetryVariant, onNew, onEdit, onPlay, onOpenFile, onAction }: VersionsProps) {
  const variants = detail?.children.filter(item => item.type === 'VARIANT') ?? []
  const selectedOffPage = selectedVariant && !variants.some(item => item.id === selectedVariant)
  const files = variant?.children.filter(item => item.type === 'MEDIA') ?? []
  const songUnavailable = busy || songLoading || Boolean(songError)
  const variantUnavailable = songUnavailable || variantLoading || Boolean(variantError)
  const actions = <>
    {!inline && <Button type="button" variant="outline" disabled={busy} onClick={onClose}>返回歌曲列表</Button>}
    {detail && <Button type="button" disabled={songUnavailable} onClick={onNew}><Plus aria-hidden="true" />新增版本</Button>}
  </>
  const content = <>
    <ErrorAlert message={error} />
    <ErrorAlert message={songError} />
    {songLoading && <p role="status" className="text-sm text-muted-foreground">正在读取歌曲资料…</p>}
    {songError && <Button variant="outline" className="justify-self-start" disabled={busy} onClick={onRetrySong}>重试读取歌曲</Button>}
    {detail && <>
      {Boolean(detail.saveStatus?.attachmentsPending || detail.saveStatus?.derivativesPending) && <div role="status" className="grid gap-2 rounded-lg bg-secondary p-3 text-sm">
        {!!detail.saveStatus?.attachmentsPending && <p>{detail.saveStatus.attachmentsPending} 项封面正在保存。已有原图继续可用。</p>}
        {!!detail.saveStatus?.derivativesPending && <p>{detail.saveStatus.derivativesPending} 项衍生文件等待生成。</p>}
      </div>}
      <section className="grid gap-2">
        <header className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">版本</h3><StatusDot tone="success">文字资料已保存</StatusDot></header>
        <div className="flex flex-wrap items-center gap-2">
          {(variants.length > 0 || selectedOffPage) ? <select className={cn(field, 'max-w-full grow')} aria-label="选择媒体版本" value={selectedVariant} disabled={songUnavailable}
            onChange={event => { if (event.target.value) onVariant(event.target.value) }}>
            {selectedOffPage && <option value={selectedVariant}>{variant?.document.id === selectedVariant ? versionLabel(variant.document) : '当前版本'}</option>}
            {variants.map(item => <option value={item.id} key={item.id}>{versionLabel(item)}</option>)}
          </select> : <p className="mr-auto text-sm text-muted-foreground">这首歌还没有版本</p>}
          {variant && <Button variant="ghost" disabled={variantUnavailable} onClick={() => onEdit(variant.document)}>订正版本资料</Button>}
        </div>
        {detail.childrenPage && detail.childrenPage.totalElements > 20 && <PageControls label="歌曲版本分页" loading={songUnavailable}
          page={detail.childrenPage.page + 1} total={detail.childrenPage.totalElements}
          onPage={page => onSongPage(page - 1)} />}
      </section>

      {selectedVariant && <section aria-busy={variantLoading} className="grid gap-3 border-t border-border pt-4">
        <header className="flex items-center justify-between gap-2"><h3 className="font-semibold">媒体文件</h3>{variant && <span className="text-sm text-muted-foreground">{variant.childrenPage?.totalElements ?? files.length} 个</span>}</header>
        <ErrorAlert message={variantError} />
        {variantLoading && <p role="status" className="text-sm text-muted-foreground">正在读取版本…</p>}
        {variantError && <Button variant="outline" className="justify-self-start" disabled={songUnavailable} onClick={onRetryVariant}>重试读取版本</Button>}
        {!variantLoading && !variantError && variant && !files.length && <p className="py-5 text-center text-sm text-muted-foreground">这个版本尚未关联媒体文件</p>}
        <div className="divide-y divide-border">{files.map(file => {
          const location = variant?.locations?.find(item => item.media_id === file.id)
          return <article className="grid gap-2 py-3 first:pt-0" key={file.id}>
            <div className="flex min-w-0 flex-wrap items-start gap-2">
              <span className="grid size-10 shrink-0 place-items-center rounded-md bg-secondary text-primary"><File className="size-5" aria-hidden="true" /></span>
              <div className="min-w-0 grow"><h4 className="font-semibold wrap-anywhere">{location?.relative_path || '媒体位置待绑定'}</h4><p className="text-sm text-muted-foreground">{findSource(location?.source_id)}</p></div>
              <Badge variant={location?.state === 'PRESENT' ? 'success' : 'warning'}>{locationStates[location?.state ?? ''] || '待核验'}</Badge>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <div>实际媒体时长 <strong>{duration(file.fields.durationMs)}</strong></div><div>曲目参考时长 <strong>{duration(detail.document.fields.referenceDurationMs)}</strong></div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={location?.state !== 'PRESENT' || variantUnavailable} onClick={() => onPlay(file)}><Video aria-hidden="true" />试听检查</Button>
              <Button variant="ghost" size="sm" asChild><Link to={`/library/audio-processing?${new URLSearchParams({ song: file.id })}`}>查看原唱与伴奏</Link></Button>
              {file.id !== activeMediaId && <Button variant="ghost" size="sm" disabled={variantUnavailable} onClick={() => onOpenFile(file.id)}><ImagePlus aria-hidden="true" />打开单曲工作台</Button>}
            </div>
            <details>
              <summary className="min-h-11 py-2.5 text-sm">管理文件</summary>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={variantUnavailable} onClick={() => onAction('bind', file, location)}>重新绑定位置</Button>
                <Button variant="outline" size="sm" disabled={variantUnavailable} onClick={() => onAction('move', file, location)}>关联其他版本</Button>
                <Button variant="destructive-outline" size="sm" disabled={variantUnavailable} onClick={() => onAction('replace', file, location)}>文件内容已替换</Button>
                <Button variant="outline" size="sm" disabled={variantUnavailable} onClick={() => onAction('split', file)}>拆为新版本</Button>
              </div>
            </details>
          </article>
        })}</div>
        {variant?.childrenPage && variant.childrenPage.totalElements > 20 && <PageControls label="媒体文件分页" loading={variantUnavailable}
          page={variant.childrenPage.page + 1} total={variant.childrenPage.totalElements}
          onPage={page => onVariant(variant.document.id, page - 1)} />}
      </section>}
    </>}
  </>
  if (inline) return <div className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>
    {content}
  </div>
  return <FormalDialog title="版本与文件" description="歌曲版本与关联媒体文件" busy={busy} onClose={onClose} outside drawer className="max-w-[780px]"
    summary={detail && <div className="flex min-w-0 items-center gap-2.5" aria-label="当前歌曲">
      <Artwork cover={detail.document.fields.cover} />
      <div className="min-w-0"><h2 className="font-semibold wrap-anywhere">{formalTitle(detail.document)}</h2><p className="text-sm text-muted-foreground wrap-anywhere">{formalArtists(detail.document)}</p></div>
    </div>} footer={actions}>{content}</FormalDialog>
}

type NewVersionDraft = { title: string; kind: string }

export function NewVersion({ draft, onChange, onSave, onClose, busy, error }: {
  draft: NewVersionDraft; onChange: (draft: NewVersionDraft) => void
  onSave: (title: string, kind: string) => void; onClose: () => void; busy: boolean; error: string
}) {
  const { title, kind } = draft
  const formId = useId()
  return <FormalDialog title="新增媒体版本" description="填写版本名称和类型。" busy={busy} onClose={onClose} outside footer={<>
    <Button variant="outline" type="button" disabled={busy} onClick={onClose}>取消</Button><Button type="submit" form={formId} disabled={busy || !title.trim()}>创建版本</Button>
  </>}>
    <ErrorAlert message={error} />
    <WorkbenchForm id={formId} className="grid gap-3" onSubmit={event => { event.preventDefault(); if (title.trim()) onSave(title.trim(), kind) }}>
      <label className="grid gap-2 text-sm">版本名称
        <TextInput className={field} value={title} maxLength={500} placeholder="例如：2024 现场完整版" disabled={busy} onChange={event => onChange({ ...draft, title: event.target.value })} />
      </label>
      <label className="grid gap-2 text-sm">版本类型
        <select className={field} aria-label="版本类型" value={kind} disabled={busy} onChange={event => onChange({ ...draft, kind: event.target.value })}>
          {Object.entries(versionKinds).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
    </WorkbenchForm>
  </FormalDialog>
}

type MediaOperationFeedbackProps = { busy: boolean; error: string; reload?: () => void; latestLocation?: string }

function MediaOperationFeedback({ busy, error, reload, latestLocation }: MediaOperationFeedbackProps) {
  return <>
    <ErrorAlert message={error} />
    {reload && <Button type="button" variant="outline" className="justify-self-start" disabled={busy} onClick={reload}>
      {busy ? '正在读取最新媒体资料…' : '读取最新媒体资料'}
    </Button>}
    {latestLocation && <p role="status" className="text-sm text-muted-foreground wrap-anywhere">当前媒体位置为 {latestLocation}。请核对后继续。</p>}
  </>
}

export function BindFile({ sources, location, onSave, onClose, ...feedback }: MediaOperationFeedbackProps & {
  sources: { id: string; name: string }[]; location?: FormalLocation; onSave: (source: string, path: string) => void; onClose: () => void
}) {
  const { busy, reload } = feedback
  const [source, setSource] = useState(location?.source_id ?? '')
  const [path, setPath] = useState(location?.relative_path ?? '')
  const canSave = !busy && !reload && source && path
  const formId = useId()
  return <FormalDialog title="重新绑定媒体文件位置" description="填写来源和相对路径。保存后核验路径，歌曲资料、封面与本机订正会保留。" visibleDescription busy={busy} onClose={onClose} footer={<>
    <Button variant="outline" type="button" disabled={busy} onClick={onClose}>取消</Button><Button type="submit" form={formId} disabled={!canSave}>保存位置</Button>
  </>}>
    <MediaOperationFeedback {...feedback} />
    <WorkbenchForm id={formId} className="grid gap-3" onSubmit={event => { event.preventDefault(); if (canSave) onSave(source, path) }}>
      <label className="grid gap-2 text-sm">媒体来源
        <select className={field} aria-label="新的媒体来源" value={source} disabled={busy} onChange={event => setSource(event.target.value)}>
          <option value="">选择来源</option>{sources.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label className="grid gap-2 text-sm">相对路径
        <TextInput className={field} aria-label="新的媒体相对路径" value={path} disabled={busy} maxLength={2048} placeholder="华语/歌手/歌曲.mkv" onChange={event => setPath(event.target.value)} />
      </label>
    </WorkbenchForm>
  </FormalDialog>
}

export function MoveFile({ onSave, onClose, ...feedback }: MediaOperationFeedbackProps & { onSave: (id: string) => void; onClose: () => void }) {
  const { busy, reload } = feedback
  const formId = useId()
  const [keyword, setKeyword] = useState('')
  const [search, setSearch] = useState('')
  const composingSearch = useRef(false)
  const [songId, setSongId] = useState('')
  const [variantId, setVariantId] = useState('')
  const [songs, setSongs] = useState<FormalDocument[]>([])
  const [variants, setVariants] = useState<FormalDocument[]>([])
  const [songPage, setSongPage] = useState(0)
  const [variantPage, setVariantPage] = useState(0)
  const [songTotal, setSongTotal] = useState(0)
  const [variantTotal, setVariantTotal] = useState(0)
  const [songAttempt, setSongAttempt] = useState(0)
  const [variantAttempt, setVariantAttempt] = useState(0)
  const [songLoading, setSongLoading] = useState(true)
  const [variantLoading, setVariantLoading] = useState(false)
  const [songError, setSongError] = useState('')
  const [variantError, setVariantError] = useState('')
  const canSave = !busy && !reload && !songLoading && !variantLoading && songs.some(song => song.id === songId) && variants.some(variant => variant.id === variantId)

  useEffect(() => {
    const request = new AbortController()
    setSongLoading(true)
    setSongError('')
    const timer = setTimeout(() => void formalLibrary.list(search, songPage, '', request.signal)
      .then(result => { if (!request.signal.aborted) { setSongs(result.items); setSongTotal(result.totalElements) } })
      .catch(reason => { if (!request.signal.aborted) setSongError(problem(reason, '读取目标歌曲失败')) })
      .finally(() => { if (!request.signal.aborted) setSongLoading(false) }), search ? 200 : 0)
    return () => { clearTimeout(timer); request.abort() }
  }, [search, songPage, songAttempt])
  useEffect(() => {
    if (!songId) return
    const request = new AbortController()
    setVariantLoading(true)
    setVariantError('')
    void formalLibrary.detail(songId, variantPage, request.signal)
      .then(result => {
        if (request.signal.aborted) return
        const next = result.children.filter(item => item.type === 'VARIANT')
        setVariants(next)
        setVariantTotal(result.childrenPage?.totalElements ?? next.length)
      })
      .catch(reason => { if (!request.signal.aborted) setVariantError(problem(reason, '读取目标版本失败')) })
      .finally(() => { if (!request.signal.aborted) setVariantLoading(false) })
    return () => request.abort()
  }, [songId, variantPage, variantAttempt])

  function chooseSong(id: string) {
    setSongId(id)
    setVariantId('')
    setVariants([])
    setVariantPage(0)
    setVariantTotal(0)
    setVariantError('')
    setVariantLoading(Boolean(id))
  }
  function changeSearch(value: string) {
    setKeyword(value)
    const next = value.trim()
    if (composingSearch.current || next === search) return
    setSearch(next)
    chooseSong('')
    setSongs([])
    setSongPage(0)
    setSongTotal(0)
  }
  function changeSongPage(page: number) {
    chooseSong('')
    setSongs([])
    setSongPage(page - 1)
  }
  function changeVariantPage(page: number) {
    setVariantId('')
    setVariants([])
    setVariantPage(page - 1)
  }

  return <FormalDialog title="关联媒体版本" description="选择相同演绎、剪辑与时间轴的版本。不同演唱者的翻唱请保留为不同歌曲。" visibleDescription busy={busy} onClose={onClose} outside footer={<>
    <Button variant="outline" type="button" disabled={busy} onClick={onClose}>取消</Button><Button type="submit" form={formId} disabled={!canSave}>保存关联</Button>
  </>}>
    <MediaOperationFeedback {...feedback} />
    <WorkbenchForm id={formId} className="grid gap-3" onSubmit={event => { event.preventDefault(); if (canSave) onSave(variantId) }}>
      <label className="grid gap-2 text-sm">搜索目标歌曲
        <TextInput className={field} value={keyword} maxLength={200} disabled={busy}
          onChange={event => changeSearch(event.currentTarget.value)}
          onCompositionStart={() => { composingSearch.current = true }}
          onCompositionEnd={event => {
            composingSearch.current = false
            changeSearch(event.currentTarget.value)
          }}
          onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} />
      </label>
      <label className="grid gap-2 text-sm">目标歌曲
        <select className={field} aria-label="目标歌曲" value={songId} disabled={busy || songLoading || !songs.length} onChange={event => chooseSong(event.target.value)}>
          <option value="">{songLoading ? '正在读取目标歌曲…' : songs.length || songError ? '选择歌曲' : '没有符合条件的歌曲'}</option>
          {songs.map(song => <option key={song.id} value={song.id}>{formalTitle(song)} · {formalArtists(song)}</option>)}
        </select>
      </label>
      <ErrorAlert message={songError} />
      {songError && <Button type="button" variant="outline" className="justify-self-start" onClick={() => setSongAttempt(value => value + 1)}>重试读取目标歌曲</Button>}
      {songTotal > 20 && <PageControls label="目标歌曲分页" page={songPage + 1} total={songTotal} loading={busy || songLoading} onPage={changeSongPage} />}
      <label className="grid gap-2 text-sm">目标版本
        <select className={field} aria-label="目标版本" value={variantId} disabled={busy || variantLoading || !variants.length} onChange={event => setVariantId(event.target.value)}>
          <option value="">{variantLoading ? '正在读取目标版本…' : songId && !variants.length && !variantError ? '这首歌还没有版本' : '选择版本'}</option>
          {variants.map(variant => <option key={variant.id} value={variant.id}>{versionLabel(variant)}</option>)}
        </select>
      </label>
      <ErrorAlert message={variantError} />
      {variantError && <Button type="button" variant="outline" className="justify-self-start" onClick={() => setVariantAttempt(value => value + 1)}>重试读取目标版本</Button>}
      {variantTotal > 20 && <PageControls label="目标版本分页" page={variantPage + 1} total={variantTotal} loading={busy || variantLoading} onPage={changeVariantPage} />}
    </WorkbenchForm>
  </FormalDialog>
}

export function ConfirmMediaReplacement({ onSave, onClose, ...feedback }: MediaOperationFeedbackProps & { onSave: () => void; onClose: () => void }) {
  const { busy, reload } = feedback
  return <FormalDialog title="确认文件内容变更" description="确认此路径的文件内容已经被替换？系统将登记新媒体，保留原媒体记录与歌曲资料。新文件的时长、音轨需要重新确认。" visibleDescription busy={busy} onClose={onClose} footer={<>
      <Button variant="outline" disabled={busy} onClick={onClose}>取消</Button><Button variant="destructive-outline" disabled={busy || Boolean(reload)} onClick={onSave}>登记新媒体</Button>
    </>}>
    <MediaOperationFeedback {...feedback} />
  </FormalDialog>
}
