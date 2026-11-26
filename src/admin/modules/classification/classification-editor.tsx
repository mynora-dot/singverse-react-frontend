import { useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { requestId } from '@/lib/request-id'
import { classification } from './api'
import { Check, Confirm, ErrorAlert, Modal, dimensions, problem, tagNames, toggle, type Confirmation } from './controls'
import { dimensionNames, originNames, type ClassState, type Dimension, type History, type Tag } from './types'

export interface ClassificationEditorProps {
  songIds: string[]
  onClose: () => void
  onChanged: (states: ClassState[]) => void
}

export function ClassificationEditor({ songIds, onClose, onChanged }: ClassificationEditorProps) {
  const identity = JSON.stringify(songIds)
  const [states, setStates] = useState<ClassState[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [history, setHistory] = useState<History[]>([])
  const [historyPage, setHistoryPage] = useState(0)
  const [selected, setSelected] = useState<Dimension[]>([])
  const [values, setValues] = useState<Partial<Record<Dimension, string[]>>>({})
  const [locked, setLocked] = useState<Dimension[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [notice, setNotice] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [historyAttempt, setHistoryAttempt] = useState(0)
  const [confirm, setConfirm] = useState<Confirmation | null>(null)
  const mutating = useRef(false)
  const mounted = useRef(false)
  const requestIds = useRef(new Map<string, { body: string; id: string }>())
  const undoAttempt = useRef<{ itemId: string; revision: number; requestId: string }>(null)
  const historyRequest = useRef<AbortController>(null)
  const singleId = songIds.length === 1 ? songIds[0] : undefined

  useEffect(() => {
    const controller = new AbortController()
    mounted.current = true
    const ids: string[] = JSON.parse(identity)
    setLoading(true)
    setError('')
    void Promise.all([classification.tags(controller.signal), Promise.all(ids.map(id => classification.state(id, controller.signal)))])
      .then(([vocabulary, records]) => {
        if (controller.signal.aborted) return
        setTags(vocabulary)
        setStates(records)
        const entries = records.length === 1 ? Object.entries(records[0]!.dimensions) : []
        setValues(Object.fromEntries(entries.map(([dim, entry]) => [dim, [...entry.tagIds]])))
        setLocked(entries.filter(([, entry]) => entry.locked).map(([dim]) => dim as Dimension))
      })
      .catch(reason => { if (!controller.signal.aborted) setError(problem(reason)) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => { mounted.current = false; controller.abort() }
  }, [identity, attempt])

  useEffect(() => {
    if (!singleId) return
    const controller = new AbortController()
    historyRequest.current = controller
    setHistoryError('')
    void classification.history(singleId, historyPage, controller.signal)
      .then(items => { if (!controller.signal.aborted) setHistory(items) })
      .catch(reason => { if (!controller.signal.aborted) setHistoryError(`历史记录读取失败：${problem(reason)}`) })
    return () => controller.abort()
  }, [singleId, historyPage, historyAttempt])

  function refreshHistory() {
    historyRequest.current?.abort()
    setHistoryAttempt(value => value + 1)
  }

  function startWrite() {
    mutating.current = true
    setBusy(true)
    setError('')
    setNotice('')
  }
  function finishWrite() {
    mutating.current = false
    if (mounted.current) setBusy(false)
  }

  async function save() {
    if (mutating.current || !selected.length || states.length !== songIds.length) return
    startWrite()
    const changes = Object.fromEntries(selected.map(dim => [dim, values[dim] ?? []]))
    const lockedDimensions = locked.filter(dim => selected.includes(dim))
    const next = [...states]
    const errors: string[] = []
    let succeeded = 0
    try {
      for (const [index, record] of states.entries()) {
        const payload = { revision: record.revision, dimensions: changes, lockedDimensions }
        const body = JSON.stringify(payload)
        let attempt = requestIds.current.get(record.songId)
        if (!attempt || attempt.body !== body) {
          attempt = { id: requestId(), body }
          requestIds.current.set(record.songId, attempt)
        }
        try {
          next[index] = await classification.change(record.songId, { ...payload, requestId: attempt.id })
          succeeded++
        } catch (reason) { errors.push(`${record.songId}：${problem(reason)}`) }
      }
      if (!mounted.current) return
      setError(errors.join('；'))
      if (succeeded) {
        setStates(next)
        setNotice(`已保存 ${succeeded} 首歌曲的分类`)
        onChanged(next)
      }
      if (singleId) refreshHistory()
    } finally { finishWrite() }
  }

  function confirmSave() {
    if (selected.some(dim => !(values[dim]?.length))) {
      setConfirm({ title: '确认清除分类', description: '选中维度中存在空标签，将明确清除这些维度的现有标签。未选中维度保留。', label: '确认清除', run: () => void save() })
    } else void save()
  }

  async function undo(item: History) {
    const current = states[0]
    if (!current || mutating.current) return
    const { revision } = current
    const previous = undoAttempt.current
    const attempt = previous?.itemId === item.id && previous.revision === revision
      ? previous : { itemId: item.id, revision, requestId: requestId() }
    undoAttempt.current = attempt
    startWrite()
    try {
      const result = await classification.undo(item.id, attempt.requestId, revision)
      if (!mounted.current) return
      undoAttempt.current = null
      setStates([result])
      setHistory(records => records.map(record => record.id === item.id ? { ...record, reverted: true } : record))
      const nextValues: typeof values = {}
      const nextLocked: Dimension[] = []
      for (const dim of dimensions) {
        const before = current.dimensions[dim]
        const after = result.dimensions[dim]
        const draftTags = values[dim] ?? []
        const beforeTags = before?.tagIds ?? []
        const tagsEdited = draftTags.length !== beforeTags.length || beforeTags.some(id => !draftTags.includes(id))
        if (tagsEdited) nextValues[dim] = draftTags
        else if (after) nextValues[dim] = after.tagIds

        const draftLocked = locked.includes(dim)
        const lockEdited = draftLocked !== !!before?.locked
        if (lockEdited ? draftLocked : after?.locked) nextLocked.push(dim)
      }
      setValues(nextValues)
      setLocked(nextLocked)
      onChanged([result])
      setNotice('分类已撤回')
      refreshHistory()
    } catch (reason) { if (mounted.current) setError(problem(reason)) }
    finally { finishWrite() }
  }

  return <>
    <Modal title={`手动整理分类（${songIds.length} 首）`} description="选择要修改的维度和标签。" onClose={onClose} busy={busy} wide>
      <ErrorAlert error={error}>{!states.length && !loading && <Button size="sm" variant="outline" onClick={() => { setAttempt(value => value + 1); refreshHistory() }}>重新读取</Button>}</ErrorAlert>
      {notice && <p role="status" className="text-sm text-primary">{notice}</p>}
      {loading ? <p role="status" className="text-muted-foreground">正在读取当前分类…</p> : !!states.length && (
        <div className="divide-y divide-border">
          {dimensions.map(dim => {
            const current = states.length === 1 ? states[0]?.dimensions[dim] : undefined
            return <section className="space-y-2 py-3" key={dim}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Check checked={selected.includes(dim)} disabled={busy} onChange={event => setSelected(value => toggle(value, dim, event.target.checked))}>修改{dimensionNames[dim]}</Check>
                <Check checked={locked.includes(dim)} disabled={busy || !selected.includes(dim)} title="锁定后，AI 自动保存和建议确认都不能覆盖这项分类"
                  onChange={event => setLocked(value => toggle(value, dim, event.target.checked))}>锁定</Check>
              </div>
              {states.length === 1 && <p className="text-sm text-muted-foreground">当前：{tagNames(tags, current?.tagIds)} · {originNames[current?.origin ?? ''] || '尚未分类'}{current?.locked ? ' · 已锁定' : ''}</p>}
              {selected.includes(dim) && <div className="flex flex-wrap gap-x-4 rounded-lg bg-muted p-2">
                {tags.filter(tag => tag.active && tag.dimension === dim).map(tag =>
                  <Check key={tag.id} checked={values[dim]?.includes(tag.id) ?? false} disabled={busy}
                    onChange={event => setValues(value => ({ ...value, [dim]: toggle(value[dim] ?? [], tag.id, event.target.checked) }))}>{tag.name}</Check>
                )}
              </div>}
            </section>
          })}
        </div>
      )}
      {!!singleId && <details className="space-y-2 rounded-lg border border-border px-3">
        <summary className="py-3 text-sm font-medium">查看变更历史与撤回</summary>
        <ErrorAlert error={historyError}><Button size="sm" variant="outline" onClick={refreshHistory}>重试</Button></ErrorAlert>
        {history.map(item => (
          <article key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2">
            <div className="grid min-w-0 gap-1 text-sm">
              <p><Badge variant="outline">{originNames[item.origin] || item.origin}</Badge> {new Date(item.createdAt).toLocaleString()}</p>
              {dimensions.filter(dim => JSON.stringify(item.before[dim]) !== JSON.stringify(item.after[dim])).map(dim => <p key={dim} className="wrap-anywhere">{dimensionNames[dim]}：{tagNames(tags, item.before[dim]?.tagIds)} → {tagNames(tags, item.after[dim]?.tagIds)}</p>)}
            </div>
            <Button variant="outline" size="sm" disabled={busy || item.reverted || item.origin === 'UNDO' || item.afterRevision !== states[0]?.revision}
              onClick={() => setConfirm({ title: '撤回此次分类', description: '仅在分类和锁定状态没有后续变化时撤回。原媒体和刮削信息不会修改。', label: '撤回分类', run: () => void undo(item) })}>
              {item.reverted ? '已撤回' : '撤回'}
            </Button>
          </article>
        ))}
        <div className="flex gap-2 py-2">
          <Button variant="outline" size="sm" disabled={busy || historyPage === 0} onClick={() => setHistoryPage(value => value - 1)}>上一页</Button>
          <Button variant="outline" size="sm" disabled={busy || history.length < 20} onClick={() => setHistoryPage(value => value + 1)}>下一页</Button>
        </div>
      </details>}
      <footer className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={onClose}>关闭</Button>
        <Button disabled={busy || loading || !selected.length || states.length !== songIds.length} onClick={confirmSave}>保存分类修改</Button>
      </footer>
    </Modal>
    {confirm && <Confirm value={confirm} onClose={() => setConfirm(null)} />}
  </>
}
