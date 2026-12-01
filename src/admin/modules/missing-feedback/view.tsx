import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AdminPage, DataPanel, SearchToolbar } from '@/components/admin'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { requestId } from '@/lib/request-id'
import { Plus, Search } from 'lucide-react'
import { Link } from 'react-router'
import { listSongs, songArtists, songTitle, type MediaSong, type SongPage } from '../../songs-api'
import { NumberedPages } from '@/components/admin/numbered-pages'
import { missingFeedback, type FeedbackCreate, type FeedbackPage, type FeedbackStatus, type MissingFeedback } from './api'
import { AcquireHeaderActions } from '../lx-downloads/workspace-context'
import { TextArea, TextInput, WorkbenchForm } from '@/components/workbench/fields'
import './missing-feedback.css'

const statusNames: Record<FeedbackStatus, string> = { PENDING: '待处理', PROCESSING: '处理中', RESOLVED: '已补齐', CLOSED: '已关闭' }
const field = 'sv-field w-full'
const empty = 'p-8 text-center text-sm text-muted-foreground'
const readError = (error: unknown) => error instanceof Error ? error.message : '请求失败，请重试'
const date = (value: string) => new Date(value).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
const sourceName = (item: MissingFeedback) => item.source === 'PARTY' ? '亲友点歌' : '后台登记'
const pageSize = 20
type Handling = Pick<MissingFeedback, 'status' | 'handlingNote' | 'resolvedSongId' | 'resolvedSongTitle' | 'resolvedSongArtists' | 'resolvedSongAvailable'>
type FeedbackFilter = { q: string; status: string; page: number }

function Pagination({ page, total, loading, onPage }: { page: number; total: number; loading: boolean; onPage: (page: number) => void }) {
  const pages = Math.ceil(total / pageSize)
  return pages > 1 ? (
    <nav aria-label="分页" className="flex flex-wrap items-center justify-end gap-2">
      <Button type="button" variant="outline" size="sm" disabled={loading || page === 0} onClick={() => onPage(page - 1)}>上一页</Button>
      <NumberedPages page={page + 1} pages={pages} loading={loading} jump={5} onPage={number => onPage(number - 1)} />
      <Button type="button" variant="outline" size="sm" disabled={loading || page + 1 >= pages} onClick={() => onPage(page + 1)}>下一页</Button>
    </nav>
  ) : null
}

function RequestError({ error, label, retry }: { error: string; label?: string; retry?: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{error}</AlertTitle>
      {retry && <AlertDescription><Button variant="outline" type="button" size="sm" onClick={retry}>{label ?? '重新加载'}</Button></AlertDescription>}
    </Alert>
  )
}

function SongPicker({ title, onClose, onChoose, onCloseAutoFocus }: {
  title: string; onClose: () => void; onChoose: (song: MediaSong) => void; onCloseAutoFocus: (event: Event) => void
}) {
  const [keyword, setKeyword] = useState(title)
  const [filter, setFilter] = useState({ q: title, page: 0 })
  const [settled, setSettled] = useState<{ filter: typeof filter; data?: SongPage; error?: string }>()
  const current = settled?.filter === filter ? settled : undefined
  const loading = !current
  const error = current?.error
  const result = error ? undefined : current?.data
  const total = settled?.filter.q === filter.q ? settled.data?.totalElements : undefined

  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams({ search: filter.q, page: String(filter.page + 1) })
    void listSongs(query, controller.signal).then(data => {
      if (controller.signal.aborted) return
      const last = Math.max(0, Math.ceil(data.totalElements / pageSize) - 1)
      if (filter.page > last) setFilter({ ...filter, page: last })
      else setSettled({ filter, data })
    }).catch(reason => {
      if (!controller.signal.aborted) setSettled(previous => ({
        filter, error: readError(reason), data: previous?.filter.q === filter.q ? previous.data : undefined,
      }))
    })
    return () => controller.abort()
  }, [filter])

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-[720px]" onInteractOutside={event => event.preventDefault()} onCloseAutoFocus={onCloseAutoFocus} aria-describedby={undefined}
        header={<DialogHeader><DialogTitle>关联已补齐的歌曲</DialogTitle></DialogHeader>}
        footer={<Button type="button" variant="outline" onClick={onClose}>取消选择</Button>}>
        <SearchToolbar label="搜索关联歌曲" placeholder="曲库歌名、歌手或文件名" clearLabel="清除关联歌曲搜索" submitLabel="搜索歌曲" maxLength={200}
          clearVisible={!!(keyword || filter.q)} value={keyword} onChange={setKeyword} submitDisabled={loading}
          onSubmit={event => { event.preventDefault(); setFilter({ q: keyword.trim(), page: 0 }) }}
          onClear={() => { setKeyword(''); setFilter({ q: '', page: 0 }) }} />
        {error && <RequestError error={error} label="重新读取歌曲" retry={() => setFilter({ ...filter })} />}
        {loading && <p role="status" className={empty}>正在读取曲库…</p>}
        {result && !result.items.length && <p className={empty}>没有匹配歌曲</p>}
        {result && result.items.length > 0 && <div className="divide-y divide-border">
          {result.items.map(song => (
            <article className="flex items-center justify-between gap-3 py-3" key={song.id}>
              <div className="min-w-0 wrap-anywhere"><strong>{songTitle(song)}</strong><p className="text-sm">{songArtists(song).join(' / ') || '未知歌手'}</p><small className="text-muted-foreground">{song.sourceName} · {song.relativePath}</small></div>
              <Button type="button" variant="outline" aria-label={`关联歌曲：${songTitle(song)}`} onClick={() => onChoose(song)}>关联此歌</Button>
            </article>
          ))}
        </div>}
        {!error && total !== undefined && <Pagination page={filter.page} total={total} loading={loading} onPage={page => setFilter({ ...filter, page })} />}
      </DialogContent>
    </Dialog>
  )
}

function StatusOptions() {
  return <>{Object.entries(statusNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</>
}

export function MissingFeedbackView() {
  const [keyword, setKeyword] = useState('')
  const [filter, setFilter] = useState<FeedbackFilter>({ q: '', status: 'ALL', page: 0 })
  const [snapshot, setSnapshot] = useState<{ filter: FeedbackFilter; data: FeedbackPage }>()
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ scope: 'list' | 'detail'; message: string }>()
  const [notice, setNotice] = useState('')
  const [creation, setCreation] = useState<FeedbackCreate>()
  const [detail, setDetail] = useState<{ item: MissingFeedback; handling: Handling }>()
  const [opening, setOpening] = useState(false)
  const [dialogError, setDialogError] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const listController = useRef<AbortController>(null)
  const detailController = useRef<AbortController>(null)
  const mutation = useRef<{ controller: AbortController; refreshingList: boolean }>(null)
  const opener = useRef<HTMLElement>(null)
  const pickerTrigger = useRef<HTMLButtonElement>(null)

  useEffect(() => () => {
    detailController.current?.abort()
    mutation.current?.controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let correctingPage = false
    listController.current = controller
    setLoading(true)
    setError(undefined)
    void missingFeedback.list(filter.q, filter.status, filter.page, controller.signal).then(data => {
      if (controller.signal.aborted) return
      const page = Math.max(0, Math.ceil(data.totalElements / pageSize) - 1)
      if (filter.page > page) {
        correctingPage = true
        setFilter({ ...filter, page })
      } else setSnapshot({ filter, data })
    }).catch(error => {
      if (!controller.signal.aborted) setError({ scope: 'list', message: readError(error) })
    }).finally(() => {
      if (controller.signal.aborted || correctingPage) return
      setLoading(false)
      if (mutation.current?.refreshingList) {
        mutation.current = null
        setBusy(false)
      }
    })
    return () => controller.abort()
  }, [filter, attempt])

  function reloadList() {
    listController.current?.abort()
    if (error?.scope === 'detail') setSnapshot(undefined)
    setAttempt(value => value + 1)
  }

  function openCreate(trigger: HTMLElement) {
    if (mutation.current || opening) return
    opener.current = trigger
    setDialogError('')
    setNotice('')
    setCreation({ requestId: requestId(), title: '', artist: '', versionLabel: '', description: '', submittedBy: '' })
  }
  async function openDetail(id: string, trigger?: HTMLElement) {
    if (mutation.current) return
    if (trigger) opener.current = trigger
    detailController.current?.abort()
    const controller = new AbortController()
    detailController.current = controller
    setOpening(true)
    setDialogError('')
    setNotice('')
    try {
      const item = await missingFeedback.get(id, controller.signal)
      if (!controller.signal.aborted) setDetail({ item, handling: item })
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = readError(error)
        if (detail) setDialogError(message)
        else setError({ scope: 'detail', message })
      }
    } finally {
      if (detailController.current === controller) { detailController.current = null; setOpening(false) }
    }
  }
  async function submit() {
    if (mutation.current || opening || pickerOpen) return
    if (creation && !creation.title.trim()) return
    if (detail?.handling.status === 'RESOLVED' && !(detail.handling.resolvedSongId && detail.handling.resolvedSongAvailable)) return
    const controller = new AbortController()
    const write = { controller, refreshingList: false }
    mutation.current = write
    setBusy(true)
    setDialogError('')
    try {
      if (creation) {
        await missingFeedback.create(creation, controller.signal)
        if (controller.signal.aborted) return
        setCreation(undefined)
        setNotice('缺歌已登记')
        if (filter.page) setFilter(current => ({ ...current, page: 0 }))
      } else if (detail) {
        const { status, handlingNote, resolvedSongId } = detail.handling
        const saved = await missingFeedback.update(detail.item.id, { revision: detail.item.revision, status, handlingNote, resolvedSongId: status === 'RESOLVED' ? resolvedSongId : null }, controller.signal)
        if (controller.signal.aborted) return
        setSnapshot(current => {
          if (current?.filter !== filter || !current.data.items.some(item => item.id === saved.id)) return current
          const { items, totalElements } = current.data
          const matches = filter.status === 'ALL' || filter.status === saved.status
          return { filter, data: {
            ...current.data,
            items: matches ? items.map(item => item.id === saved.id ? saved : item) : items.filter(item => item.id !== saved.id),
            totalElements: matches ? totalElements : Math.max(0, totalElements - 1),
          } }
        })
        setDetail(undefined)
        setNotice('处理结果已保存')
      }
      write.refreshingList = true
      reloadList()
    } catch (error) {
      if (!controller.signal.aborted) setDialogError(readError(error))
    } finally {
      if (mutation.current === write && !write.refreshingList) {
        mutation.current = null
        if (!controller.signal.aborted) setBusy(false)
      }
    }
  }
  function closeDetail() {
    if (busy || pickerOpen) return
    detailController.current?.abort()
    detailController.current = null
    setOpening(false)
    setDetail(undefined)
  }
  function updateHandling(change: Partial<Handling>) {
    setDetail(current => current && ({ ...current, handling: { ...current.handling, ...change } }))
  }
  const restoreFocus = useCallback((event: Event) => {
    if (!opener.current?.isConnected) return
    event.preventDefault()
    opener.current.focus()
  }, [])
  const assignment = detail?.handling
  const canSave = assignment?.status !== 'RESOLVED' || (assignment.resolvedSongId && assignment.resolvedSongAvailable)
  const result = error?.scope !== 'detail' && snapshot?.filter === filter ? snapshot.data : undefined
  const pageTotal = !error && snapshot?.filter.q === filter.q && snapshot.filter.status === filter.status ? snapshot.data.totalElements : undefined

  return (
    <AdminPage className="gap-3 sm:gap-3">
      <AcquireHeaderActions>
        <div className="sv-acquire-actions"><Button type="button" disabled={busy || opening}
          onClick={event => openCreate(event.currentTarget)}><Plus aria-hidden="true" />登记缺歌</Button></div>
      </AcquireHeaderActions>
      <section className="sv-feedback grid min-w-0 gap-3" aria-label="缺歌清单">
        <div className="sv-inline-tools">
          <div className="sv-library-quick-filters" role="group" aria-label="缺歌处理状态">
            {[['ALL', '全部'], ...Object.entries(statusNames)].map(([value, label]) => <button key={value} type="button"
              aria-pressed={filter.status === value} onClick={() => setFilter({ ...filter, status: value, page: 0 })}>{label}</button>)}
          </div>
          <SearchToolbar inline className="sv-feedback-search" label="搜索缺歌反馈" placeholder="歌名 / 歌手 / 版本" clearLabel="清除缺歌搜索" maxLength={200}
            clearVisible={!!(keyword || filter.q)} value={keyword} onChange={setKeyword} submitDisabled={loading}
            onSubmit={event => { event.preventDefault(); setFilter({ ...filter, q: keyword.trim(), page: 0 }) }}
            onClear={() => { setKeyword(''); setFilter({ ...filter, q: '', page: 0 }) }} />
        </div>
        {notice && <p role="status">{notice}</p>}
        {error && <RequestError error={error.message} retry={reloadList} />}
        {opening && !detail && <p role="status" className="text-sm text-muted-foreground">读取中…</p>}
        {!loading && !error && result && <p role="status" className="sr-only">共 {result.totalElements} 条</p>}
        <DataPanel className="sv-feedback-list" aria-busy={loading} loading={loading && !result?.items.length} loadingLabel="读取心愿…"
          empty={!loading && !error && result?.items.length === 0 && (filter.q || filter.status !== 'ALL' ? '无匹配心愿' : '—')}
          pagination={pageTotal !== undefined && pageTotal > pageSize && <Pagination page={filter.page} total={pageTotal} loading={loading || !result} onPage={page => setFilter({ ...filter, page })} />}>
          {!!result?.items.length && <div className="sv-feedback-row sv-feedback-head border-b border-[var(--border-subtle)] text-[11px] font-medium tracking-[0.02em] text-muted-foreground" aria-hidden="true">
            <span>缺歌心愿</span><span>来源 / 时间</span><span>状态</span><span className="text-right">操作</span>
          </div>}
        {!!result?.items.length && (
          <div className="divide-y divide-[var(--border-subtle)]">{result.items.map((item, idx) => (
            <article className="sv-feedback-row sv-motion-stagger hover:bg-[color-mix(in_oklab,var(--foreground)_3.8%,transparent)]"
              style={{ '--stagger-index': Math.min(idx, 10) } as CSSProperties} key={item.id}>
              <div className="min-w-0 wrap-anywhere"><h3 className="text-[15px] font-semibold sm:text-base">{item.title}</h3><p className="text-sm text-muted-foreground">{item.artist || '歌手未填写'}{item.versionLabel && ' · ' + item.versionLabel}</p>{item.description && <p className="line-clamp-1 text-xs text-muted-foreground" title={item.description}>{item.description}</p>}</div>
              <div className="sv-feedback-origin min-w-0 text-xs text-muted-foreground">
                <p className="truncate" title={sourceName(item) + ' · ' + (item.submittedBy || '管理员')}>{sourceName(item)} · {item.submittedBy || '管理员'}</p>
                <time dateTime={item.createdAt} className="block tabular-nums">{date(item.createdAt)}</time>
              </div>
              <div className="sv-feedback-status grid min-w-0 justify-items-start gap-1"><Badge variant={item.status === 'RESOLVED' ? 'success' : item.status === 'PENDING' ? 'warning' : 'secondary'}>{statusNames[item.status]}</Badge>{item.status === 'RESOLVED' ? <p className="text-sm wrap-anywhere">{item.resolvedSongId && item.resolvedSongAvailable
                ? <Link className="text-primary hover:underline" to={'/library/songs?' + new URLSearchParams({ lens: 'songs', detailSongId: item.resolvedSongId })}>{item.resolvedSongTitle}</Link>
                : item.resolvedSongTitle}{!item.resolvedSongAvailable && <small className="block text-muted-foreground">已下架</small>}</p> : item.handlingNote && <p className="line-clamp-1 text-sm wrap-anywhere" title={item.handlingNote}>{item.handlingNote}</p>}</div>
              <div className="sv-feedback-actions">
                {(item.status === 'PENDING' || item.status === 'PROCESSING') && <Button asChild size="sm" variant="outline">
                  <Link to={'/library/downloads?' + new URLSearchParams({ tab: 'search', q: [item.title, item.artist].filter(Boolean).join(' ').slice(0, 100) })}><Search aria-hidden="true" />搜歌</Link>
                </Button>}
                <Button type="button" variant="secondary" size="sm" disabled={opening || busy || loading} onClick={event => void openDetail(item.id, event.currentTarget)}>处理</Button>
              </div>
            </article>
          ))}</div>
        )}
        </DataPanel>
      </section>

      <Dialog open={!!creation} onOpenChange={open => { if (!open && !busy) setCreation(undefined) }}>
        <DialogContent className="sm:max-w-[600px]" showCloseButton={!busy} onInteractOutside={event => event.preventDefault()} onCloseAutoFocus={restoreFocus} aria-describedby={undefined}
          header={<DialogHeader><DialogTitle>登记缺歌</DialogTitle></DialogHeader>}
          footer={<><Button type="button" variant="outline" disabled={busy} onClick={() => setCreation(undefined)}>取消</Button><Button type="submit" form="missing-feedback-create" disabled={busy || !creation?.title.trim()}>保存登记</Button></>}>
          {dialogError && <RequestError error={dialogError} />}
          {creation && (
            <WorkbenchForm id="missing-feedback-create" className="grid gap-3" onSubmit={event => { event.preventDefault(); void submit() }}>
              <label className="grid gap-2 text-sm">歌曲名称 <TextInput required className={field} maxLength={200} aria-label="缺歌名称" value={creation.title} disabled={busy} onChange={event => setCreation({ ...creation, title: event.target.value })} /></label>
              <div className="grid gap-4 md:grid-cols-2">
                <label className="grid gap-2 text-sm">歌手<TextInput className={field} maxLength={200} aria-label="缺歌歌手" value={creation.artist} disabled={busy} onChange={event => setCreation({ ...creation, artist: event.target.value })} /></label>
                <label className="grid gap-2 text-sm">想要的版本<TextInput className={field} maxLength={120} placeholder="例如：原版 MV、现场版" aria-label="缺歌版本" value={creation.versionLabel} disabled={busy} onChange={event => setCreation({ ...creation, versionLabel: event.target.value })} /></label>
              </div>
              <label className="grid gap-2 text-sm">补充说明<TextArea className={field} rows={3} maxLength={2000} aria-label="缺歌补充说明" value={creation.description} disabled={busy} onChange={event => setCreation({ ...creation, description: event.target.value })} /></label>
              <label className="grid gap-2 text-sm">登记人<TextInput className={field} maxLength={80} placeholder="可留空" aria-label="缺歌登记人" value={creation.submittedBy} disabled={busy} onChange={event => setCreation({ ...creation, submittedBy: event.target.value })} /></label>
            </WorkbenchForm>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!detail} onOpenChange={open => { if (!open) closeDetail() }}>
        <DialogContent className="sm:max-w-[680px]" showCloseButton={!busy && !pickerOpen} onInteractOutside={event => event.preventDefault()} onCloseAutoFocus={restoreFocus} aria-describedby={undefined}
          header={<DialogHeader><DialogTitle>处理缺歌反馈</DialogTitle></DialogHeader>}
          footer={<><Button type="button" variant="outline" disabled={busy || pickerOpen} onClick={closeDetail}>取消</Button><Button type="submit" form="missing-feedback-handle" disabled={!canSave || busy || opening || pickerOpen}>保存处理结果</Button></>}>
          {detail && assignment && (
            <>
              {dialogError && <RequestError error={dialogError} label="重新读取反馈" retry={busy || opening ? undefined : () => void openDetail(detail.item.id)} />}
              <div className="space-y-1 rounded-md bg-muted/60 p-3 wrap-anywhere"><h3 className="font-semibold">{detail.item.title}</h3><p className="text-sm">{detail.item.artist || '歌手未填写'}{detail.item.versionLabel && ' · ' + detail.item.versionLabel}</p>{detail.item.description && <p className="text-sm whitespace-pre-wrap">{detail.item.description}</p>}<small className="text-muted-foreground">{detail.item.submittedBy || '管理员'} · {sourceName(detail.item)} · {date(detail.item.createdAt)}</small></div>
              <WorkbenchForm id="missing-feedback-handle" className="grid gap-3" onSubmit={event => { event.preventDefault(); void submit() }}>
                <label className="grid gap-2 text-sm">处理状态<select className={field} aria-label="设置缺歌处理状态" value={assignment.status} disabled={busy || opening} onChange={event => updateHandling({ status: event.target.value as FeedbackStatus })}><StatusOptions /></select></label>
                {assignment.status === 'RESOLVED' && (
                  <div className="grid gap-2 border-y border-border py-2.5 text-sm"><p>关联曲库歌曲 <span className="text-muted-foreground">必选</span></p>
                    {assignment.resolvedSongId && <div><strong>{assignment.resolvedSongTitle}</strong><p>{assignment.resolvedSongArtists.join(' / ') || '未知歌手'}</p>{!assignment.resolvedSongAvailable && <p className="text-destructive">这首歌已下架，请重新关联可用歌曲。</p>}</div>}
                    <Button ref={pickerTrigger} type="button" variant="outline" className="justify-self-start" disabled={busy || opening} onClick={() => setPickerOpen(true)}>{assignment.resolvedSongId ? '重新关联歌曲' : '选择已补齐的歌曲'}</Button>
                  </div>
                )}
                <label className="grid gap-2 text-sm">处理备注<TextArea className={field} rows={4} maxLength={2000} aria-label="缺歌处理备注" placeholder="记录查找进度、补齐版本或关闭原因" value={assignment.handlingNote} disabled={busy || opening} onChange={event => updateHandling({ handlingNote: event.target.value })} /></label>
                <p className="text-xs text-muted-foreground">最近更新：{date(detail.item.updatedAt)}{detail.item.resolvedAt && ' · 补齐时间：' + date(detail.item.resolvedAt)}</p>
              </WorkbenchForm>
            </>
          )}
        </DialogContent>
      </Dialog>
      {pickerOpen && detail && <SongPicker title={detail.item.title} onClose={() => setPickerOpen(false)} onCloseAutoFocus={event => {
        if (pickerTrigger.current?.isConnected) { event.preventDefault(); pickerTrigger.current.focus() }
      }} onChoose={song => {
        updateHandling({ resolvedSongId: song.id, resolvedSongTitle: songTitle(song), resolvedSongArtists: songArtists(song), resolvedSongAvailable: true })
        setPickerOpen(false)
      }} />}
    </AdminPage>
  )
}
