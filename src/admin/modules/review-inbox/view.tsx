import { Info, RefreshCw, Tags, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { AdminPage } from '@/components/admin'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SongCover } from '@/components/song-cover'
import { ApiError } from '@/lib/auth'
import { useAdminSession } from '../../admin-shell'
import { useVisiblePolling } from '../../use-visible-polling'
import type { Node } from '../audio-processing/api'
import { latestAnalysis, readiness } from '../audio-processing/presentation'
import { AudioRolesDialog } from '../audio-processing/roles-dialog'
import { audioWorkbench } from '../audio-processing/workbench-api'
import { classification } from '../classification/api'
import { ClassificationEditor } from '../classification/classification-editor'
import type { Tag } from '../classification/types'
import { formalArtists, formalTitle } from '../formal-library/api'
import { FormalMetadataDifferences } from '../formal-library/metadata-differences'
import { FormalMetadataEditor } from '../formal-library/metadata-editor'
import { Artwork } from '../formal-library/shared'
import { SongReviewDialog } from '../song-review'
import { fieldNames, providerNames } from '../song-review/types'
import { InboxClassificationReview } from './classification-review'
import { readAudioReview, readClassificationReview, readFormalReviewPage, readMetadataReview, type AudioReview, type FormalReview, type Review, type ReviewGroup } from './data'
import './review-inbox.css'

const filters = {
  all: '全部',
  metadata: '待匹配',
  audio: '音轨待定',
  classification: '分类建议',
  formal: '信息差异',
}
type Filter = keyof typeof filters
const audioSetupPath = '/system/compute#audio-models'

const differenceNames: Record<string, string> = {
  ...fieldNames,
  name: '歌名', credits: '歌手', referenceDurationMs: '时长', releaseId: '发行信息',
  workId: '关联作品', tagIds: '分类', externalIds: '平台信息',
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
      setError(indexing ? '正在准备音轨，请稍候' : failure instanceof Error ? failure.message : '读取待核对项失败')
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
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : '读取信息差异失败')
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

function describe(row: Review, tags: Map<string, string>) {
  if (row.kind === 'metadata') {
    const { item } = row
    const track = item.candidates?.[0]?.track
    const matchedArtists = track?.artists?.join('、')
    return {
      songId: item.songId, title: item.title, artists: item.artists?.join('、'), action: '核对',
      summary: track ? <>
        {providerNames[track.provider] || '音乐平台'} · <strong>{track.title || '待补齐'}</strong>{matchedArtists && ` · ${matchedArtists}`}
      </> : '未找到匹配结果',
    }
  }
  if (row.kind === 'audio') {
    const { song } = row
    const count = song.audio.streams?.length
    const state = latestAnalysis(song.audio)?.state
    const label = state === 'RUNNING' ? '正在识别原唱' : state === 'QUEUED' ? '等待识别原唱' : '待指定原唱'
    return {
      songId: song.id, title: song.title, artists: song.artists.join('、'), action: '试听并指定',
      summary: count ? `${count} 条音轨 · ${label}` : label,
    }
  }
  if (row.kind === 'classification') {
    const { item } = row
    const names = new Set(Object.values(item.suggestion?.dimensions ?? {}).flatMap(ids => ids.map(id => tags.get(id)).filter(Boolean)))
    return {
      songId: item.songId, title: item.input.title, artists: item.input.artists.join('、'), action: '查看建议',
      summary: [...names].join(' · ') || '待确认分类',
    }
  }
  const names = new Set(row.differences.map(({ field_name: field }) => Object.hasOwn(differenceNames, field) ? differenceNames[field] : '其他信息'))
  return {
    songId: '', title: row.document.fields.title || row.document.fields.name ? formalTitle(row.document) : '',
    artists: formalArtists(row.document), action: '对比处理',
    summary: <div className="sv-inbox-fields">{[...names].map(name => <Badge key={name} variant="outline">{name}</Badge>)}</div>,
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
    close={onClose} onChanged={onChanged} onSetup={() => void navigate(audioSetupPath)} />
}

export function ReviewInbox() {
  const { setReviewCount } = useAdminSession()
  const [selectedFilter, setFilter] = useState<Filter>('all')
  const [audioNoticeDismissed, setAudioNoticeDismissed] = useState(false)
  const filterButton = useRef<HTMLButtonElement>(null)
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
  const showClassification = (ai.data?.total ?? 0) > 0
  const filter = selectedFilter === 'classification' && !showClassification ? 'all' : selectedFilter
  const visible = filter === 'all' ? Object.entries(groups) : [[filter, groups[filter]]] as const
  const rows = visible.flatMap(([, group]) => group.data?.rows ?? [])
  const showAudioNotice = filter === 'audio' && !audioNoticeDismissed && rows.some(row =>
    row.kind === 'audio' && latestAnalysis(row.song.audio)?.reason === 'FAST_MODEL_MISSING')
  useEffect(() => {
    if (filter === selectedFilter) return
    setFilter(filter)
    if (document.activeElement === document.body) filterButton.current?.focus()
  }, [filter, selectedFilter])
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

  return <AdminPage aria-label="资料核对" className="sv-inbox">
    <header className="sv-inbox-head">
      <div role="group" aria-label="待核对类型" className="sv-library-quick-filters">
        {(Object.keys(filters) as Filter[]).map(key => {
          if (key === 'classification' && !showClassification) return null
          const count = key === 'all' ? 0 : groups[key].data?.total ?? 0
          return <button key={key} type="button" ref={filter === key ? filterButton : undefined} aria-pressed={filter === key}
            onClick={() => setFilter(key)}>{filters[key]}
            {count > 0 && <span className="sv-tab-count">{count}</span>}
          </button>
        })}
      </div>
      <Button type="button" variant="outline" size="sm" onClick={() => visible.forEach(([, group]) => group.retry())}><RefreshCw aria-hidden="true" />刷新</Button>
    </header>
    {showAudioNotice && <Alert role="note" className="flex items-center gap-3 bg-secondary/50 px-3 py-1 [&>svg]:translate-y-0">
      <Info aria-hidden="true" className="shrink-0 text-primary" />
      <AlertDescription className="min-w-0 grow">
        部分歌曲未能自动识别原唱，可以试听后手动指定。<Link to={audioSetupPath} className="inline-block font-medium text-primary underline underline-offset-2">识别设置</Link>
      </AlertDescription>
      <Button type="button" variant="ghost" size="icon" aria-label="关闭音轨提示" onClick={() => {
        setAudioNoticeDismissed(true)
        filterButton.current?.focus()
      }}><X aria-hidden="true" /></Button>
    </Alert>}
    {visible.map(([key, group]) => group.error && <Alert key={key} variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2">
      {filters[key as Filter]} · {group.error}<Button type="button" variant="ghost" size="sm" onClick={group.retry}>重试</Button>
    </AlertDescription></Alert>)}
    {!rows.length && <p className="sv-inbox-empty" role="status">{visible.some(([, group]) => group.busy) ? '读取中…'
      : visible.some(([, group]) => group.error) ? '部分待核对项暂不可用' : '—'}</p>}
    {!!rows.length && <ul aria-label="待核对项" className="sv-inbox-list">
      {rows.map((row, idx) => {
        const info = describe(row, tagsById)
        const title = info.title?.trim() || '待补齐'
        return <li key={rowKey(row)} className="sv-inbox-row sv-motion-stagger" style={{ '--stagger-index': Math.min(idx, 10) } as CSSProperties}>
          <div className="sv-inbox-identity">
            {row.kind === 'formal' ? <Artwork cover={row.document.fields.cover} className="size-12 rounded-[10px]" />
              : <SongCover songId={info.songId} title={title} artist={info.artists} className="size-12 rounded-[10px]" />}
            <div className="min-w-0">
              <strong title={title}>{title}</strong>
              {info.artists && <small title={info.artists}>{info.artists}</small>}
            </div>
          </div>
          <div className="sv-inbox-summary">
            {filter === 'all' && <span className="sv-inbox-type">{filters[row.kind]}</span>}
            <div className="sv-inbox-summary-content">{info.summary}</div>
          </div>
          <div className="sv-inbox-actions">
            <Button type="button" variant="secondary" size="sm" className="sv-inbox-primary-action" onClick={() => setActive(row)}>{info.action}</Button>
            {row.kind === 'classification' && <Button type="button" variant="ghost" size="icon" aria-label={'手动整理 ' + title} title="手动整理" onClick={() => setEditing(row)}><Tags aria-hidden="true" /></Button>}
          </div>
        </li>
      })}
    </ul>}
    <footer className="flex flex-wrap items-center gap-2">
      {visible.map(([key, group]) => key !== 'formal' && group.data && group.data.total > group.data.rows.length && <Button key={key} variant="outline" size="sm" disabled={group.busy}
        onClick={group.more}>更多{filters[key as Filter]}</Button>)}
      {(filter === 'all' || filter === 'formal') && formal.data?.more && <>
        <Button type="button" variant="outline" size="sm" disabled={formal.busy} onClick={formal.more}>检查更多歌曲</Button>
        <small className="text-muted-foreground" role="status">已检查 {formal.scanned} / {formal.catalogTotal} 首</small>
      </>}
    </footer>
    {renderDialog()}
  </AdminPage>
}
