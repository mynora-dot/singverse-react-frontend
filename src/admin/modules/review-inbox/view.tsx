import { ArrowRight, FileDiff, Headphones, ListChecks, RefreshCw, Tags, WandSparkles } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { AdminPage } from '@/components/admin'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { SongCover } from '@/components/song-cover'
import { ApiError } from '@/lib/auth'
import { useAdminSession } from '../../admin-shell'
import { useVisiblePolling } from '../../use-visible-polling'
import type { Node } from '../audio-processing/api'
import { latestAnalysis, readiness, rolesSummary } from '../audio-processing/presentation'
import { AudioRolesDialog } from '../audio-processing/roles-dialog'
import { audioWorkbench } from '../audio-processing/workbench-api'
import { classification } from '../classification/api'
import { ClassificationEditor } from '../classification/classification-editor'
import { dimensionNames, type Dimension, type Tag } from '../classification/types'
import { formalArtists, formalTitle } from '../formal-library/api'
import { FormalMetadataDifferences } from '../formal-library/metadata-differences'
import { FormalMetadataEditor } from '../formal-library/metadata-editor'
import { SongReviewDialog } from '../song-review'
import { fieldNames, providerNames } from '../song-review/types'
import { InboxClassificationReview } from './classification-review'
import { readAudioReview, readClassificationReview, readFormalReviewPage, readMetadataReview, type AudioReview, type FormalReview, type Review, type ReviewGroup } from './data'
import './review-inbox.css'

const filters = {
  all: { label: '全部待审', icon: ListChecks },
  metadata: { label: '资料刮削候选', icon: WandSparkles },
  audio: { label: '音轨角色待确认', icon: Headphones },
  classification: { label: 'AI 分类建议', icon: Tags },
  formal: { label: '正式资料差异', icon: FileDiff },
}

function useReviewGroup(read: (limit: number, signal: AbortSignal) => Promise<ReviewGroup>) {
  const [data, setData] = useState<ReviewGroup>()
  const [limit, setLimit] = useState(12)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [indexing, setIndexing] = useState(false)
  const [busy, setBusy] = useState(true)
  useVisiblePolling(async (signal, reason) => {
    if (reason === 'initial') setBusy(true)
    try {
      const result = await read(limit, signal)
      if (!signal.aborted) { setData(result); setError(''); setIndexing(false) }
    } catch (failure) {
      if (signal.aborted) return
      const indexing = failure instanceof ApiError && failure.status === 503
      setIndexing(indexing)
      setError(indexing ? '音轨索引正在构建' : failure instanceof Error ? failure.message : '读取待核对项失败')
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }, indexing ? 1000 : 60_000, limit + ':' + attempt)
  return { data, busy, error, retry: () => setAttempt(value => value + 1), more: () => setLimit(value => value + 20) }
}

function useFormalReviewGroup() {
  const [rows, setRows] = useState<FormalReview[]>([])
  const [scanned, setScanned] = useState<number>()
  const [catalogTotal, setCatalogTotal] = useState<number>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController>(null)
  const page = useRef(0)

  useEffect(() => {
    const controller = new AbortController()
    active.current = controller
    void fetchPage(0, controller)
    return () => { active.current?.abort(); active.current = null }
  }, [])

  async function fetchPage(next: number, controller: AbortController) {
    const { signal } = controller
    setBusy(true)
    setError('')
    try {
      const result = await readFormalReviewPage(next, signal)
      if (signal.aborted) return
      page.current = result.nextPage
      setScanned(result.scanned)
      setCatalogTotal(result.catalogTotal)
      setRows(previous => {
        const checked = new Map((next ? previous : []).map(row => [row.document.id, row]))
        for (const row of result.rows) checked.set(row.document.id, row)
        return [...checked.values()]
      })
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : '读取正式资料差异失败')
    } finally {
      if (active.current === controller) active.current = null
      if (!signal.aborted) setBusy(false)
    }
  }

  function load(next: number) {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    void fetchPage(next, controller)
  }

  const more = scanned !== undefined && catalogTotal !== undefined && scanned < catalogTotal
  return { data: scanned === undefined ? undefined : { rows, total: rows.length, more }, scanned, catalogTotal, busy, error,
    retry: () => load(0), more: () => load(page.current) }
}

const displayPercent = (value: number) => Math.round(value * 100) + '%'
function describe(row: Review, tags: Map<string, string>) {
  if (row.kind === 'metadata') {
    const { item } = row
    const best = item.candidates?.[0]
    return {
      songId: item.songId, title: item.title || '待补齐歌名', source: [item.artists?.join(' / '), item.relativePath].filter(Boolean).join(' · '),
      label: best ? displayPercent(best.score) + ' 相似度' : '待匹配',
      suggestion: best ? providerNames[best.track.provider] + ' · ' + best.track.title : '未找到匹配候选',
      detail: best ? best.track.artists?.join(' / ') : item.error,
      action: '逐字段核对',
    }
  }
  if (row.kind === 'audio') {
    const { song } = row
    const summary = rolesSummary(song.audio)
    const analysis = latestAnalysis(song.audio)
    const scores = analysis?.evidence?.vocalScores?.at(0) ?? analysis?.evidence?.vocalRatio?.at(0)
    return {
      songId: song.id, title: song.title, source: [song.artists.join(' / '), song.sourceName, song.relativePath].filter(Boolean).join(' · '),
      label: (song.audio.streams?.length ?? 2) + ' 条音轨',
      suggestion: summary.title, detail: scores ? '首个采样片段 ' + scores.map(value => value.toFixed(2)).join(' / ') + ' · ' + summary.hint : summary.hint,
      action: '逐轨试听',
    }
  }
  if (row.kind === 'classification') {
    const { item } = row
    const names = Object.entries(item.suggestion?.dimensions ?? {}).map(([key, ids]) =>
      dimensionNames[key as Dimension] + ' · ' + ids.map(id => tags.get(id) ?? id).join(' / '))
    return {
      songId: item.songId, title: item.input.title, source: [item.input.artists.join(' / '), row.model].filter(Boolean).join(' · '),
      label: names.length + ' 个维度', suggestion: names.join(' · ') || '待检查分类',
      detail: Object.values(item.suggestion?.reasons ?? {}).join(' · '), action: '审核分类',
    }
  }
  return {
    songId: '', title: formalTitle(row.document), source: formalArtists(row.document),
    label: row.differences.length + ' 项差异', suggestion: [...new Set(row.differences.map(field => fieldNames[field.field_name] ?? field.field_name))].join(' · '),
    detail: '核对本机资料与共享来源', action: '对照差异',
  }
}

function InboxAudioReview({ review, onClose, onChanged }: { review: AudioReview; onClose: () => void; onChanged: () => void }) {
  const [node, setNode] = useState<Node>()
  const [error, setError] = useState('')
  const navigate = useNavigate()
  useEffect(() => {
    const request = new AbortController()
    void audioWorkbench.node(request.signal).then(result => {
      if (!request.signal.aborted) setNode(result)
    }, reason => {
      if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : '无法读取算力节点')
    })
    return () => request.abort()
  }, [])
  return <AudioRolesDialog song={review.song} readiness={readiness(node, error)} separation={node?.separation} backends={node?.backends ?? []}
    close={onClose} onChanged={onChanged} onSetup={() => void navigate('/system/compute#audio-models')} />
}

export function ReviewInbox() {
  const { setReviewCount } = useAdminSession()
  const [filter, setFilter] = useState<keyof typeof filters>('all')
  const [active, setActive] = useState<Review>()
  const [editing, setEditing] = useState<Review>()
  const [tags, setTags] = useState<Tag[]>([])
  const metadata = useReviewGroup(readMetadataReview)
  const audio = useReviewGroup(readAudioReview)
  const ai = useReviewGroup(readClassificationReview)
  const formal = useFormalReviewGroup()
  const groups = { metadata, audio, classification: ai, formal }
  const total = Object.values(groups).reduce((sum, group) => sum + (group.data?.total ?? 0), 0)
  const partial = Object.values(groups).some(group => !group.data || !!group.error) || !!formal.data?.more
  const tagsById = useMemo(() => new Map(tags.map(tag => [tag.id, tag.name])), [tags])
  const visible = filter === 'all' ? Object.entries(groups) : [[filter, groups[filter]]] as const
  const rows = visible.flatMap(([, group]) => group.data?.rows ?? [])
  useEffect(() => { setReviewCount({ total, partial }) }, [total, partial, setReviewCount])
  useVisiblePolling(async signal => {
    const items = await classification.tags(signal)
    if (!signal.aborted) setTags(items)
  }, 180_000, 'inbox')

  function rowKey(row: Review) {
    if (row.kind === 'metadata') return 'metadata:' + row.batchId + ':' + row.item.id
    if (row.kind === 'classification') return 'classification:' + row.taskId + ':' + row.item.id
    return row.kind === 'formal' ? 'formal:' + row.document.id : 'audio:' + row.song.id
  }

  function renderDialog(): ReactNode {
    if (editing?.kind === 'formal') return <FormalMetadataEditor document={editing.document} onClose={() => setEditing(undefined)}
      onReloaded={document => setEditing({ ...editing, document })}
      onSaved={() => { setEditing(undefined); formal.retry() }} />
    if (editing?.kind === 'classification') return <ClassificationEditor songIds={[editing.item.songId]} onClose={() => setEditing(undefined)} onChanged={ai.retry} />
    if (active?.kind === 'metadata') return <SongReviewDialog songId={active.item.songId} batchId={active.batchId} itemId={active.item.id}
      initialCandidates={active.item.candidates} autoSelectThreshold={active.threshold} presentation="drawer"
      onClose={() => setActive(undefined)} onApplied={metadata.retry} />
    if (active?.kind === 'classification') return <InboxClassificationReview review={active} tags={tags} onClose={() => setActive(undefined)} onChanged={ai.retry} />
    if (active?.kind === 'audio') return <InboxAudioReview review={active} onClose={() => setActive(undefined)} onChanged={audio.retry} />
    if (active?.kind === 'formal') return <FormalMetadataDifferences document={active.document} items={active.differences}
      onClose={() => setActive(undefined)} onEdit={() => { setEditing(active); setActive(undefined) }} />
  }

  return <AdminPage aria-label="待核对收件箱" className="sv-inbox">
    <header className="sv-inbox-head">
      <div role="group" aria-label="待核对类型" className="sv-library-quick-filters">
        {Object.entries(filters).map(([key, item]) => <button key={key} type="button" aria-pressed={filter === key}
          onClick={() => setFilter(key as keyof typeof filters)}>{item.label}
          {key !== 'all' && !!groups[key as keyof typeof groups].data?.total && <span className="sv-tab-count">{groups[key as keyof typeof groups].data?.total}</span>}
        </button>)}
      </div>
      <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => visible.forEach(([, group]) => group.retry())}><RefreshCw aria-hidden="true" />刷新{filter === 'all' ? '全部' : '此类'}</Button>
    </header>
    {visible.map(([key, group]) => group.error && <Alert key={key} variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2">
      {filters[key as keyof typeof filters].label} · {group.error}<Button type="button" variant="ghost" size="sm" onClick={group.retry}>重试</Button>
    </AlertDescription></Alert>)}
    {!rows.length && <p className="sv-inbox-empty" role="status">{visible.some(([, group]) => group.busy) ? '正在读取待核对项…'
      : visible.some(([, group]) => group.error) ? '部分待核对项暂不可用' : '目前没有待核对项'}</p>}
    {!!rows.length && <ul aria-label="待核对项" className="sv-inbox-list">
      {rows.map(row => {
        const { icon: Icon, label } = filters[row.kind]
        const info = describe(row, tagsById)
        return <li key={rowKey(row)} className="sv-inbox-row">
          <div className="sv-inbox-identity">
            {info.songId ? <SongCover songId={info.songId} title={info.title} className="size-11 rounded-lg" /> : <span className="sv-inbox-icon"><Icon aria-hidden="true" /></span>}
            <div className="min-w-0">
              <div className="sv-inbox-badges"><span>{label}</span><small>{info.label}</small></div>
              <strong title={info.title}>{info.title}</strong><small title={info.source}>{info.source || '曲库'}</small>
            </div>
          </div>
          <ArrowRight className="sv-inbox-arrow" aria-hidden="true" />
          <div className="sv-inbox-suggestion"><strong title={info.suggestion}>{info.suggestion}</strong>{info.detail && <small title={info.detail}>{info.detail}</small>}</div>
          <div className="sv-inbox-actions">
            <Button type="button" variant="secondary" size="sm" className="sv-inbox-primary-action" onClick={() => setActive(row)}>{info.action}</Button>
            {row.kind === 'classification' && <Button type="button" variant="ghost" size="sm" className="px-2" aria-label={'手动整理 ' + info.title} onClick={() => setEditing(row)}><Tags aria-hidden="true" /></Button>}
          </div>
        </li>
      })}
    </ul>}
    <footer className="flex flex-wrap items-center gap-2">
      {visible.map(([key, group]) => key !== 'formal' && group.data && group.data.total > group.data.rows.length && <Button key={key} variant="outline" size="sm" disabled={group.busy}
        onClick={group.more}>更多{filters[key as keyof typeof filters].label}</Button>)}
      {(filter === 'all' || filter === 'formal') && formal.data?.more && <>
        <Button type="button" variant="outline" size="sm" disabled={formal.busy} onClick={formal.more}>继续检查正式资料</Button>
        <small className="text-muted-foreground" role="status">已检查 {formal.scanned} / {formal.catalogTotal} 首</small>
      </>}
    </footer>
    {renderDialog()}
  </AdminPage>
}
