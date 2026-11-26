import { ArrowUpRight } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { requestId } from '@/lib/request-id'
import { cn } from '@/lib/utils'
import { artists } from './api'
import { ErrorAlert, Modal, Pages, problem } from './shared'
import { artworkItemStates, artworkPlatforms, type ArtistFilter, type ArtworkBatch, type ArtworkPlatform } from './types'

const limit = 1000
const radioBox = 'flex min-h-11 items-start gap-2 rounded-lg border border-border px-3 py-2.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-secondary has-[:disabled]:opacity-60'

export function ArtworkDialog({ open, selectedIds, single, filter, total, onClose, onCreated }: {
  open: boolean
  selectedIds: string[]
  single: string
  filter: ArtistFilter
  total: number
  onClose: () => void
  onCreated: (batch: ArtworkBatch) => void
}) {
  const [scope, setScope] = useState<'SELECTED' | 'FILTER'>('SELECTED')
  const [provider, setProvider] = useState<ArtworkPlatform>('AUTO')
  const [enabled, setEnabled] = useState<ArtworkPlatform[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requests = useRef(new Map<string, string>())
  const writing = useRef(false)
  const active = useRef(false)
  const count = scope === 'SELECTED' ? selectedIds.length : total
  const canStart = !busy && !loading && enabled.includes(provider) && count >= 1 && count <= limit
  const initialize = useEffectEvent(() => {
    setScope(selectedIds.length ? 'SELECTED' : 'FILTER')
    setError('')
    setLoading(true)
    setEnabled([])
  })

  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  useEffect(() => {
    if (!open) return
    initialize()
    const request = new AbortController()
    void artists.artworkPlatforms(request.signal)
      .then(result => { if (!request.signal.aborted) setEnabled(result.enabled) })
      .catch(reason => { if (!request.signal.aborted) setError(problem(reason, '平台读取失败，请重新打开面板')) })
      .finally(() => { if (!request.signal.aborted) setLoading(false) })
    return () => request.abort()
  }, [open])

  async function start() {
    if (!canStart || writing.current) return
    const input = { artistIds: scope === 'SELECTED' ? [...selectedIds].sort() : [], allMatching: scope === 'FILTER', filter: { ...filter }, provider }
    const key = JSON.stringify(input)
    const id = requests.current.get(key) ?? requestId()
    requests.current.set(key, id)
    writing.current = true
    setBusy(true)
    setError('')
    try {
      const batch = await artists.startArtworkBatch({ ...input, requestId: id })
      requests.current.delete(key)
      if (!active.current) return
      onCreated(batch)
      onClose()
    } catch (reason) {
      if (active.current) setError(problem(reason, '提交失败，请保留当前选择后重试'))
    } finally {
      writing.current = false
      if (active.current) setBusy(false)
    }
  }

  if (!open) return null
  return <Modal title="获取歌手封面" description="选择范围和图片平台，提交后在后台获取封面。" busy={busy} className="grid-rows-[auto_minmax(0,1fr)] overflow-hidden sm:max-w-[660px]" onClose={onClose}>
    <form className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-3" onSubmit={event => { event.preventDefault(); void start() }}>
      <div className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain scroll-py-1 p-1">
        {single ? <p className="text-sm">为 <strong>{single}</strong> 查找封面</p> : (
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold">获取哪些歌手的封面</legend>
            <label className={radioBox}><input className="mt-0.5 size-4 accent-primary" type="radio" name="artwork-scope" value="SELECTED" checked={scope === 'SELECTED'} disabled={busy || !selectedIds.length} onChange={() => setScope('SELECTED')} />
              <strong>已选 {selectedIds.length} 位歌手</strong>
            </label>
            <label className={radioBox}><input className="mt-0.5 size-4 accent-primary" type="radio" name="artwork-scope" value="FILTER" checked={scope === 'FILTER'} disabled={busy || !total} onChange={() => setScope('FILTER')} />
              <strong>全部筛选结果 · {total} 位</strong>
            </label>
          </fieldset>
        )}
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="mb-2 text-sm font-semibold">选择图片平台</legend>
          {loading && <p className="col-span-2 text-sm text-muted-foreground" role="status">正在读取平台设置…</p>}
          {Object.entries(artworkPlatforms).map(([code, label]) => <label key={code} className={radioBox}>
            <input type="radio" className="mt-0.5 size-4 shrink-0 accent-primary" name="artwork-platform" checked={provider === code} value={code}
              disabled={busy || !enabled.includes(code as ArtworkPlatform)} onChange={() => setProvider(code as ArtworkPlatform)} aria-label={label} />
            <span className="grid gap-1"><strong>{label}</strong>{!loading && !enabled.includes(code as ArtworkPlatform) && <small className="text-muted-foreground">尚未启用</small>}</span>
          </label>)}
        </fieldset>
        <Link to="/system/music-platforms?returnTo=%2Flibrary%2Fartists" className="inline-flex min-h-11 w-fit items-center gap-1 text-sm text-primary hover:underline"
          aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); else onClose() }}>
          音乐平台设置 <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
        <ErrorAlert error={count > limit ? '每批最多 1000 位歌手，请缩小筛选范围或分批选择。' : error} />
      </div>
      <footer className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
        <Button type="submit" disabled={!canStart}>{busy ? '正在提交…' : `开始获取 · ${count} 位`}</Button>
      </footer>
    </form>
  </Modal>
}

interface ArtworkProgressProps {
  batchId?: string
  refresh: number
  onChanged: () => void
  onArtist: (id: string) => void
}

export function ArtworkProgress(props: ArtworkProgressProps) {
  return <ArtworkProgressPanel key={props.batchId} {...props} />
}

function ArtworkProgressPanel({ batchId, refresh, onChanged, onArtist }: ArtworkProgressProps) {
  const [record, setRecord] = useState<ArtworkBatch | null>(null)
  const [expanded, setExpanded] = useState(!!batchId)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const current = useRef<ArtworkBatch | null>(null)
  const changed = useEffectEvent(() => onChanged())

  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    let timer: ReturnType<typeof setTimeout> | undefined
    async function load() {
      if (signal.aborted) return
      setLoading(true)
      const id = batchId ?? current.current?.id
      try {
        const result = id ? await artists.artworkBatch(id, page - 1, signal) : await artists.latestArtworkBatch(signal)
        if (signal.aborted) return
        const previous = current.current
        current.current = result ?? null
        setRecord(result ?? null)
        setError('')
        if (result && (result.id !== previous?.id || result.updatedAt !== previous?.updatedAt)) changed()
      } catch (reason) { if (!signal.aborted) setError(problem(reason, '获取进度读取失败')) }
      finally {
        if (!signal.aborted) {
          setLoading(false)
          if (current.current?.status === 'RUNNING') timer = setTimeout(() => void load(), 4000)
        }
      }
    }
    void load()
    return () => { request.abort(); clearTimeout(timer) }
  }, [attempt, batchId, page, refresh])

  if (!error && !record) return null
  const percent = record?.total ? Math.floor(record.completed / record.total * 100) : 0
  return <section className="sv-panel grid gap-4 rounded-xl border border-border p-4 sm:p-5" aria-label="封面获取进度">
    {record && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1">
          <h2 className="font-semibold">{record.status === 'RUNNING' ? '正在为歌手收集封面' : '最近一次封面获取'}</h2>
          <p className="text-sm text-muted-foreground">{artworkPlatforms[record.provider]} · 已处理 {record.completed} / {record.total} 位</p>
        </div>
        <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
          <span><b className="text-foreground">{record.counts.APPLIED || 0}</b> 已获取</span>
          <span><b className="text-foreground">{record.counts.REVIEW || 0}</b> 待确认</span>
          <span><b className="text-foreground">{record.counts.FAILED || 0}</b> 失败</span>
        </div>
        <Button variant="outline" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? '收起结果' : '查看结果'}</Button>
      </div>
      {record.status === 'RUNNING' && <progress className="h-2 w-full accent-primary" value={record.completed} max={record.total || 1} aria-label={`封面获取进度 ${percent}%`} />}
      {expanded && <div className="grid gap-2">
        <p className="text-sm text-muted-foreground">{record.counts.NO_MATCH || 0} 位未找到匹配 · {record.counts.SKIPPED || 0} 位保留原有设置</p>
        <ul className="divide-y divide-border">{record.items.map(item => <li key={item.id} className="flex flex-wrap items-center gap-2 py-2">
          <Button variant="ghost" size="sm" onClick={() => onArtist(item.artistId)}>{item.name}</Button>
          <Badge variant="outline">{artworkItemStates[item.status] || item.status}</Badge>
          <small className="min-w-0 text-muted-foreground wrap-anywhere">{item.message}</small>
        </li>)}</ul>
        {record.totalElements > 20 && <Pages page={page} total={record.totalElements} size={20} busy={loading} onPage={setPage} />}
      </div>}
    </>}
    <ErrorAlert error={error}><Button variant="outline" size="sm" disabled={loading} onClick={() => setAttempt(value => value + 1)}>重试读取进度</Button></ErrorAlert>
  </section>
}
