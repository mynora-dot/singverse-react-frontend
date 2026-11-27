import { Settings2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { AdminPage, DataToolbar, StatusDot, StatusStrip } from '@/components/admin'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { ApiError } from '@/lib/auth'
import { requestId } from '@/lib/request-id'
import { classification } from './api'
import { ClassificationEditor } from './classification-editor'
import { Check, Confirm, ErrorAlert, aiDimensions, problem, toggle, type Confirmation } from './controls'
import { ClassificationSongPicker } from './song-picker'
import { TagCoverEditor } from './tag-cover-editor'
import { dimensionNames, type ClassState, type Dimension, type Item, type Preview, type Settings, type Start, type Tag, type Task } from './types'
import { PreviewDialog, ReviewDialog, TagEditor, TaskHeading, TaskHistory, TaskResults, Vocabulary, type EditableTag } from './views'

type Tab = 'start' | 'history' | 'tags'
const tabs: { id: Tab; label: string }[] = [
  { id: 'start', label: '开始分类' }, { id: 'history', label: '分类记录' }, { id: 'tags', label: '分类词表' },
]
const initialResults = { id: '', page: 1, filter: '' }
const staleReviewMessages = ['分类已变化，请刷新后审核', '当前条目不是待审核状态', '该维度已锁定，请在人工编辑中解锁后审核']

function mayReview(item: Item, dim: Dimension) {
  return !!item.suggestion?.dimensions[dim]?.length && !item.current.dimensions[dim]?.locked
}

export function ClassificationView() {
  const location = useLocation()
  const navigate = useNavigate()
  const query = new URLSearchParams(location.search)
  const [songIds, ...repeatedSongIds] = query.getAll('songIds')
  const selectedIds = songIds && !repeatedSongIds.length ? songIds.split(',').filter(Boolean) : []
  const taskValues = query.getAll('task')
  const taskId = taskValues.length === 1 ? taskValues[0] : ''
  const historyRequested = !!taskId || taskValues.length > 1
  const [tab, setTab] = useState<Tab>(historyRequested ? 'history' : 'start')
  const [error, setError] = useState('')
  const [settingsError, setSettingsError] = useState('')
  const [vocabularyError, setVocabularyError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [readTaskId, setReadTaskId] = useState('')
  const [tags, setTags] = useState<Tag[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)
  const [tasks, setTasks] = useState<Task[]>([])
  const [currentTask, setCurrentTask] = useState<Task | null>(null)
  const [taskPage, setTaskPage] = useState(0)
  const [results, setResults] = useState(initialResults)
  const [confirmedResults, setConfirmedResults] = useState<typeof initialResults>()
  const [loadedAt, setLoadedAt] = useState('')
  const [generation, setGeneration] = useState<Dimension[]>(aiDimensions)
  const [automatic, setAutomatic] = useState<Dimension[]>([])
  const [auto, setAuto] = useState(false)
  const [all, setAll] = useState(false)
  const [preview, setPreview] = useState<{ data: Preview; input: Start } | null>(null)
  const [reviewing, setReviewing] = useState<Item | null>(null)
  const [reviewDims, setReviewDims] = useState<Dimension[]>([])
  const [reviewNeedsReload, setReviewNeedsReload] = useState(false)
  const [reviewReloaded, setReviewReloaded] = useState(false)
  const [picker, setPicker] = useState(false)
  const [editing, setEditing] = useState<string[]>([])
  const [tagEdit, setTagEdit] = useState<EditableTag | null>(null)
  const [coverTag, setCoverTag] = useState<Tag | null>(null)
  const [tagSearch, setTagSearch] = useState('')
  const [tagDimension, setTagDimension] = useState('')
  const [confirm, setConfirm] = useState<Confirmation | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [historyAttempt, setHistoryAttempt] = useState(0)
  const locked = useRef(false)
  const active = useRef(false)
  const historyRequest = useRef<AbortController>(null)
  const reviewRequest = useRef<AbortController>(null)
  const requests = useRef(new Map<string, string>())

  const resultPage = results.id === taskId ? results.page : 1
  const resultFilter = results.id === taskId ? results.filter : ''
  const task = currentTask?.id === taskId ? currentTask : null
  const openingTask = !!taskId && !task && (loading || readTaskId !== taskId)
  const hasResultPage = confirmedResults?.id === taskId && confirmedResults.page === resultPage && confirmedResults.filter === resultFilter
  const enabled = !!settings?.enabled
  const eligibleAuto = automatic.filter(dim => generation.includes(dim))
  const canPreview = !busy && enabled && !!generation.length && (all || !!selectedIds.length) && (!auto || !!eligibleAuto.length)
  const readError = [settingsError, vocabularyError, tab === 'history' ? historyError : ''].filter(Boolean).join('；')

  const readTags = useCallback(async (signal?: AbortSignal) => {
    try {
      const list = await classification.tags(signal)
      if (!active.current || signal?.aborted) return
      setTags(list)
      setVocabularyError('')
    } catch (reason) {
      if (active.current && !signal?.aborted) setVocabularyError(problem(reason))
    }
  }, [])

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    void classification.settings(signal)
      .then(config => {
        if (signal.aborted) return
        setSettings(config)
        setSettingsError('')
      })
      .catch(reason => { if (!signal.aborted) setSettingsError(problem(reason)) })
    void readTags(signal)
    return () => request.abort()
  }, [loadAttempt, readTags])

  useEffect(() => {
    setResults({ ...initialResults, id: taskId })
    setReviewing(null)
    if (historyRequested) setTab('history')
    return () => reviewRequest.current?.abort()
  }, [taskId, historyRequested])

  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    historyRequest.current = request
    setLoading(true)
    void Promise.allSettled([
      classification.tasks(taskPage, signal),
      taskId ? classification.task(taskId, resultPage - 1, resultFilter, signal) : Promise.resolve(null),
    ]).then(([history, details]) => {
      if (signal.aborted) return
      setReadTaskId(taskId)
      if (history.status === 'fulfilled') setTasks(history.value)
      if (details.status === 'fulfilled') {
        const record = details.value
        const lastPage = Math.max(1, Math.ceil((record?.totalElements ?? 0) / 20))
        if (record && resultPage > lastPage) setResults({ id: taskId, filter: resultFilter, page: lastPage })
        else {
          setCurrentTask(record)
          setConfirmedResults(record ? { id: taskId, page: resultPage, filter: resultFilter } : undefined)
        }
        setLoadedAt(new Date().toLocaleTimeString('zh-CN'))
      }
      setHistoryError([history, details].flatMap(value => value.status === 'rejected' ? [problem(value.reason)] : []).join('；'))
    })
      .finally(() => { if (!signal.aborted) setLoading(false) })
    return () => request.abort()
  }, [taskId, taskPage, resultPage, resultFilter, historyAttempt])

  const poll = task?.status === 'RUNNING' || (task?.status === 'PAUSED' && !!task.counts.PROCESSING) ||
    (tab === 'history' && !taskId && tasks.some(item => item.status === 'RUNNING'))
  useEffect(() => {
    if (!poll || loading) return
    const timer = setInterval(() => {
      if (!document.hidden && !locked.current) setHistoryAttempt(value => value + 1)
    }, 4000)
    return () => clearInterval(timer)
  }, [loading, poll])

  function refreshHistory() {
    historyRequest.current?.abort()
    setHistoryAttempt(value => value + 1)
  }
  function reload() { setError(''); setLoadAttempt(value => value + 1); refreshHistory() }
  async function perform(action: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try { await action() }
    catch (reason) { if (active.current) setError(problem(reason)) }
    finally {
      locked.current = false
      if (active.current) setBusy(false)
    }
  }

  function changeQuery(key: string, value?: string) {
    const next = new URLSearchParams(location.search)
    if (value) next.set(key, value)
    else next.delete(key)
    return navigate({ search: next.toString(), hash: location.hash }, { replace: true })
  }
  function showHistory(id?: string) {
    setTab('history')
    setReviewing(null)
    if (id === taskId) {
      setResults({ ...initialResults, id: taskId })
      refreshHistory()
    }
    void changeQuery('task', id)
  }
  function choose(ids: string[]) {
    setAll(false)
    setPicker(false)
    void changeQuery('songIds', ids.join(','))
  }
  function selectResults(page: number, filter: string) {
    if (resultPage === page && resultFilter === filter) refreshHistory()
    else {
      historyRequest.current?.abort()
      if (task) setCurrentTask({ ...task, items: [] })
      setConfirmedResults(undefined)
    }
    setLoading(true)
    setResults({ id: taskId, filter, page })
  }

  function prepare() {
    if (!canPreview) return
    const input: Start = { songIds: selectedIds, all, dimensions: [...generation], autoDimensions: auto ? eligibleAuto : [] }
    void perform(async () => {
      const data = await classification.preview(input)
      if (active.current) setPreview({ input, data })
    })
  }
  function launch() {
    if (!preview) return
    void perform(async () => {
      const result = await classification.start(preview.input)
      if (!active.current) return
      setPreview(null)
      setCurrentTask(result)
      setConfirmedResults({ ...initialResults, id: result.id })
      showHistory(result.id)
      setNotice('已开始整理歌曲，完成后可查看分类建议')
    })
  }
  function acceptTaskChange(updated: Task, retried?: Item) {
    const totalElements = resultFilter ? updated.counts[resultFilter] ?? 0 : updated.totalElements
    const emptyFilter = !!resultFilter && totalElements === 0
    if (emptyFilter) {
      // The mutation returns the first unfiltered page, but its counts cover every page.
      const emptyResults = { id: updated.id, page: 1, filter: resultFilter }
      setResults(current => current.id === updated.id && current.filter === resultFilter ? emptyResults : current)
      setConfirmedResults(current => !current || (current.id === updated.id && current.filter === resultFilter) ? emptyResults : current)
    }
    setTasks(current => current.map(record => record.id === updated.id ? {
      ...record, status: updated.status, counts: updated.counts, completed: updated.completed, updatedAt: updated.updatedAt,
    } : record))
    setCurrentTask(current => {
      if (current?.id !== updated.id) return current
      if (!resultFilter && resultPage === 1) return updated
      if (emptyFilter) return { ...updated, page: 0, items: [], totalElements: 0 }
      const acknowledged = new Map(updated.items.map(item => [item.id, item]))
      if (retried && !acknowledged.has(retried.id)) {
        acknowledged.set(retried.id, { ...retried, status: 'PENDING', suggestion: null, error: null })
      }
      const items = current.items.map(item => acknowledged.get(item.id) ?? item)
      return {
        ...updated, page: current.page, size: current.size,
        items: resultFilter ? items.filter(item => item.status === resultFilter) : items,
        totalElements,
      }
    })
    refreshHistory()
  }
  function control(action: 'pause' | 'resume' | 'cancel') {
    const id = taskId
    const run = () => void perform(async () => {
      const updated = await classification.control(id, action)
      if (!active.current) return
      acceptTaskChange(updated)
      setNotice('任务状态已更新')
    })
    if (action === 'cancel') setConfirm({
      title: '终止分类任务', description: '停止剩余歌曲的分类，保留已有建议及已应用结果。已经写入的分类不会自动撤销；终止后不能继续此任务。', label: '终止任务', run,
    })
    else run()
  }
  function retry(item: Item) {
    const id = taskId
    setConfirm({
      title: '重新生成分类', description: '将以当前歌曲信息重新生成，仍使用本任务模型、词表和自动应用规则。已应用及人工确认分类会受保护。词表已变化时请新建任务。', label: '重新生成',
      run: () => void perform(async () => {
        const updated = await classification.retry(id, item.id)
        if (!active.current) return
        acceptTaskChange(updated, item)
        setNotice('已加入重新生成队列')
      }),
    })
  }
  function review(item: Item) {
    setError('')
    setReviewing(item)
    setReviewNeedsReload(false)
    setReviewReloaded(false)
    const candidateDimensions = Object.keys(item.suggestion?.dimensions ?? {}) as Dimension[]
    setReviewDims(candidateDimensions.filter(dim => mayReview(item, dim)))
  }
  function reloadReview() {
    if (!reviewing || !task || !reviewNeedsReload) return
    const { id } = task
    const itemId = reviewing.id
    void perform(async () => {
      historyRequest.current?.abort()
      setLoading(false)
      const request = new AbortController()
      reviewRequest.current = request
      try {
        const latest = await classification.task(id, resultPage - 1, resultFilter, request.signal)
        if (request.signal.aborted) return
        const latestItem = latest.items.find(item => item.id === itemId)
        setCurrentTask(latest)
        setConfirmedResults({ id, page: resultPage, filter: resultFilter })
        setHistoryError('')
        setLoadedAt(new Date().toLocaleTimeString('zh-CN'))
        setReviewNeedsReload(false)
        if (latestItem?.status === 'REVIEW') {
          setReviewing(latestItem)
          setReviewDims(selected => selected.filter(dim => mayReview(latestItem, dim)))
          setReviewReloaded(true)
          return
        }
        setReviewing(null)
        const lastPage = Math.max(1, Math.ceil(latest.totalElements / latest.size))
        if (resultPage > lastPage) setResults({ id, filter: resultFilter, page: lastPage })
        setNotice('这条建议已离开当前待审核列表，分类结果已更新。')
      } catch (reason) {
        if (!request.signal.aborted) throw reason
      }
    })
  }
  function saveReview() {
    if (!reviewing || !task || reviewNeedsReload || !reviewDims.length) return
    const item = reviewing
    const id = task.id
    const chosen = [...reviewDims]
    const run = () => void perform(async () => {
      const key = JSON.stringify([id, item.id, item.current.revision, chosen])
      const attempt = requests.current.get(key) ?? requestId()
      requests.current.set(key, attempt)
      let applied: ClassState
      try {
        applied = await classification.apply(id, item.id, attempt, item.current.revision, chosen)
      } catch (reason) {
        if (active.current && reason instanceof ApiError && reason.status === 409 && staleReviewMessages.includes(reason.message)) {
          requests.current.delete(key)
          setReviewNeedsReload(true)
          setReviewReloaded(false)
        }
        throw reason
      }
      if (!active.current) return
      requests.current.delete(key)
      setReviewing(null)
      setCurrentTask(current => {
        if (current?.id !== id || !current.items.some(row => row.id === item.id && row.status === 'REVIEW')) return current
        const reviewOnly = resultFilter === 'REVIEW'
        return {
          ...current,
          counts: { ...current.counts, REVIEW: Math.max(0, (current.counts.REVIEW ?? 0) - 1), APPLIED: (current.counts.APPLIED ?? 0) + 1 },
          items: reviewOnly ? current.items.filter(row => row.id !== item.id) : current.items.map(row => row.id === item.id
            ? { ...row, status: 'APPLIED', revision: applied.revision, current: applied, error: null } : row),
          totalElements: reviewOnly ? Math.max(0, current.totalElements - 1) : current.totalElements,
        }
      })
      refreshHistory()
      setNotice('所选分类已确认，未选维度保留')
    })
    if (chosen.some(dim => item.current.dimensions[dim]?.confirmed)) setConfirm({
      title: '确认修改分类', description: '所选维度包含人工确认分类，确认后将替换这些维度。锁定维度不能覆盖。', label: '确认替换', run,
    })
    else run()
  }

  function applyTag(tag: Tag) {
    setTags(current => current.some(item => item.id === tag.id) ? current.map(item => item.id === tag.id ? tag : item) : [...current, tag])
  }
  function editTag(tag?: Tag) {
    setError('')
    setTagEdit(tag
      ? { id: tag.id, dimension: tag.dimension, name: tag.name, aliases: tag.aliases.join('、'), active: tag.active, revision: tag.revision }
      : { dimension: 'CUSTOM', name: '', aliases: '', active: true, revision: 0 })
  }
  function saveTag() {
    if (!tagEdit) return
    const { id, aliases, ...tag } = tagEdit
    void perform(async () => {
      const result = await classification.saveTag({ ...tag, aliases: aliases.split(/[、,\n]/).map(value => value.trim()).filter(Boolean) }, id)
      if (!active.current) return
      applyTag(result)
      setTagEdit(null)
      setNotice('词表已保存。已有任务采用原词表快照，受影响建议需新建任务。')
      await readTags()
    })
  }
  function refreshVocabulary() { void readTags(); refreshHistory() }
  function onClassificationChange(states: ClassState[]) {
    const next = new Map(states.map(state => [state.songId, state]))
    setCurrentTask(current => current && ({ ...current, items: current.items.map(item => {
      const result = next.get(item.songId)
      return result ? { ...item, current: result } : item
    }) }))
    refreshVocabulary()
  }

  return (
    <AdminPage aria-label="歌曲分类" className="gap-2.5 sm:gap-3">
      <PageHeader title="歌曲分类" actions={<>
        <Button variant="ghost" size="sm" asChild><Link to="/library/songs">返回曲库</Link></Button>
        <Button variant="outline" size="sm" asChild><Link to="/system/ai/features"><Settings2 aria-hidden="true" />模型设置</Link></Button>
      </>} />
      {tab === 'start' && <StatusStrip aria-label="当前分类模型">
        <StatusDot tone={enabled ? 'success' : settings ? 'warning' : 'neutral'}>{!settings ? '正在检查分类服务…' : enabled ? '分类服务已启用' : '分类服务未启用'}</StatusDot>
        <span className="text-muted-foreground wrap-anywhere">{settings?.serviceName && settings.serviceName !== settings.model ? `${settings.serviceName} · ` : ''}{settings ? settings.model || '尚未配置' : '检查中…'}</span>
        {enabled && <span className="text-muted-foreground">间隔 {settings?.intervalSeconds} 秒</span>}
      </StatusStrip>}
      <div className="grid min-w-0 gap-1.5">
        <nav className="flex flex-wrap gap-3 border-b border-border sm:gap-4" aria-label="歌曲分类分区">
          {tabs.map(entry => <Button key={entry.id} variant="ghost" size="sm" className="rounded-none border-b-2 border-transparent px-1 aria-current:border-primary aria-current:text-primary"
            aria-current={tab === entry.id ? 'page' : undefined} onClick={() => setTab(entry.id)}>{entry.label}</Button>)}
        </nav>
        {!(preview || reviewing || tagEdit) && <ErrorAlert error={error || readError}>
          <Button variant="outline" size="sm" disabled={busy} onClick={reload}>重新加载</Button>
        </ErrorAlert>}
        {notice && <p className="text-sm text-primary" role="status">{notice}</p>}
        {tab === 'start' && (
          <div className="grid min-w-0 rounded-[0.625rem] border border-border bg-card sm:grid-cols-2">
            <section className="grid content-start gap-2 px-3 py-3 sm:px-4">
              <h2 className="font-semibold" id="classification-scope-title">歌曲范围</h2>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby="classification-scope-title">
                <Button variant={!all ? 'secondary' : 'outline'} aria-pressed={!all} disabled={busy} onClick={() => { setAll(false); if (!selectedIds.length) setPicker(true) }}>选择歌曲</Button>
                <Button variant={all ? 'secondary' : 'outline'} aria-pressed={all} disabled={busy} onClick={() => setAll(true)}>整个曲库</Button>
                {!all && selectedIds.length > 0 && <>
                  <span className="ml-2 text-sm text-muted-foreground" aria-live="polite">{selectedIds.length} 首歌曲</span>
                  <Button variant="ghost" disabled={busy} onClick={() => setPicker(true)}>重新选择歌曲</Button>
                </>}
              </div>
            </section>
            <section className="grid content-start gap-1 border-t border-border px-3 py-3 sm:border-t-0 sm:border-l sm:px-4">
              <h2 className="font-semibold" id="classification-dimensions-title">分类内容</h2>
              <div className="flex flex-wrap gap-x-5" role="group" aria-labelledby="classification-dimensions-title">
                {aiDimensions.map(dim => <Check key={dim} checked={generation.includes(dim)} disabled={busy} onChange={event => {
                  const checked = event.target.checked
                  setGeneration(value => toggle(value, dim, checked))
                  if (!checked) setAutomatic(value => toggle(value, dim, false))
                }}>{dimensionNames[dim]}</Check>)}
              </div>
              {!generation.length && <p className="text-sm text-destructive" role="alert">至少选择一项分类</p>}
            </section>
            <section className="grid gap-1 border-t border-border px-3 py-2.5 sm:col-span-2 sm:px-4">
              <h2 className="sr-only" id="classification-save-title">生成后自动保存</h2>
              <Check role="switch" checked={auto} disabled={busy} onChange={event => setAuto(event.target.checked)}>生成后自动保存</Check>
              <div className="flex flex-wrap gap-x-5" role="group" aria-labelledby="classification-save-title">
                {aiDimensions.map(dim => <Check key={dim} checked={automatic.includes(dim)} disabled={busy || !auto || !generation.includes(dim)}
                  onChange={event => setAutomatic(value => toggle(value, dim, event.target.checked))}>{dimensionNames[dim]}</Check>)}
              </div>
              {auto && !eligibleAuto.length && <p className="text-sm text-destructive" role="alert">请选择自动保存分类</p>}
            </section>
            <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-3 py-2.5 sm:col-span-2 sm:px-4">
              {!all && !selectedIds.length && enabled
                ? <Button disabled={busy} onClick={() => setPicker(true)}>选择歌曲</Button>
                : <Button disabled={!canPreview} onClick={prepare}>确认分类</Button>}
            </footer>
          </div>
        )}
        {tab === 'history' && <>
          <DataToolbar actions={<>
            {taskId && <Button variant="ghost" size="sm" onClick={() => showHistory()}>全部记录</Button>}
            <Button variant="outline" size="sm" disabled={loading} onClick={refreshHistory}>刷新</Button>
            {!task && !openingTask && <Button size="sm" onClick={() => setTab('start')}>开始新的分类</Button>}
          </>}><TaskHeading task={task} /></DataToolbar>
          {task ? <TaskResults task={task} enabled={enabled} tags={tags} loading={loading} busy={busy} hasResultPage={hasResultPage}
            filter={resultFilter} page={resultPage} loadedAt={loadedAt} onControl={control} onFilter={filter => selectResults(1, filter)}
            onPage={page => selectResults(page, resultFilter)} onReview={review} onRetry={retry} onEdit={id => setEditing([id])} />
            : openingTask ? <p role="status" className="text-muted-foreground">正在读取分类记录…</p>
              : <TaskHistory tasks={tasks} page={taskPage} loading={loading} onSelect={showHistory} onPage={setTaskPage} onNew={() => setTab('start')} />}
        </>}
        {tab === 'tags' && <Vocabulary tags={tags} search={tagSearch} dimension={tagDimension} onSearch={setTagSearch} onDimension={setTagDimension}
          onRefresh={refreshVocabulary} onTag={editTag} onCover={setCoverTag} onSongs={tag => { void navigate('/library/songs?' + new URLSearchParams({ tagIds: tag.id })) }} />}
      </div>
      {preview && <PreviewDialog preview={preview.data} input={preview.input} busy={busy} error={error} onClose={() => setPreview(null)} onConfirm={launch} />}
      {reviewing && task && <ReviewDialog item={reviewing} tags={tags} visible={task.dimensions} selected={reviewDims} busy={busy} error={error}
        reload={reviewNeedsReload ? reloadReview : undefined} reloaded={reviewReloaded}
        onToggle={(dim, checked) => setReviewDims(value => toggle(value, dim, checked))} onClose={() => setReviewing(null)} onSave={saveReview} />}
      {tagEdit && <TagEditor value={tagEdit} busy={busy} error={error} onChange={patch => setTagEdit(value => value && ({ ...value, ...patch }))}
        onSave={saveTag} onClose={() => setTagEdit(null)} />}
      {coverTag && <TagCoverEditor tag={coverTag} onClose={() => setCoverTag(null)} onChanged={tag => { applyTag(tag); setCoverTag(tag) }} />}
      {picker && <ClassificationSongPicker selectedIds={selectedIds} onClose={() => setPicker(false)} onConfirm={choose} />}
      {!!editing.length && <ClassificationEditor songIds={editing} onClose={() => setEditing([])} onChanged={onClassificationChange} />}
      {confirm && <Confirm value={confirm} onClose={() => setConfirm(null)} />}
    </AdminPage>
  )
}
