import { ChevronDown, Settings2 } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AdminPage, StatusDot } from '@/components/admin'
import { PageActions } from '@/components/ui/page-header'
import type { Batch, Node } from './api'
import { BatchConfirmation } from './batch-dialogs'
import { BatchesTab } from './batches-tab'
import { backendName, failure, isRecognition, nodeWorking, profileName, profileReady, readiness } from './presentation'
import { SongsTab } from './songs-tab'
import { audioWorkbench, type BatchPage, type Tab } from './workbench-api'
import { ErrorNotice, group, muted } from './workbench-ui'

const routePath = '/library/audio-processing'
const setupPath = '/system/compute#audio-models'
const tabs = [{ id: 'songs', name: '曲目音轨列表' }, { id: 'tasks', name: '批处理记录' }] as const
const activeCount = (batch?: BatchPage) => batch?.items.filter(item => ['PREPARING', 'QUEUED'].includes(item.state)).length ?? 0

function bookmarkValue(query: URLSearchParams, key: 'tab' | 'song' | 'batch') {
  const values = query.getAll(key)
  return values.length === 1 ? values[0] ?? '' : ''
}

function Environment({ node, nodeError }: { node?: Node; nodeError: string }) {
  const panel = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    function dismiss(event: MouseEvent) {
      const details = panel.current
      if (details?.open && !event.composedPath().includes(details)) details.open = false
    }
    document.addEventListener('click', dismiss, true)
    return () => document.removeEventListener('click', dismiss, true)
  }, [])
  const value = readiness(node, nodeError)
  const ready = !nodeError && (value.ready || node?.separation?.profiles.some(item => item.ready))
  const ffmpeg = node && Object.entries(node.environment.versions).find(([name]) => name.toLowerCase() === 'ffmpeg')?.[1]
  const label = nodeError ? node ? '节点状态待确认' : '节点暂不可用' : ready ? '生成环境已就绪' : node ? '生成环境待准备' : '正在连接计算节点'
  return <details ref={panel} className="relative">
    <summary className="flex min-h-9 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-sm"><StatusDot tone={ready ? 'success' : 'warning'}>{label}</StatusDot>{node && <><span className="sv-media-spec">{ffmpeg ? 'FFmpeg' : 'FFmpeg 待检查'}</span>
      <span className="sv-media-spec">{value.modelInstalled ? '模型已安装' : '模型待准备'}</span></>}<ChevronDown className="size-4" aria-hidden="true" /></summary>
    <div className="z-20 mt-2 grid max-w-[85vw] gap-3 rounded-[0.625rem] border border-border bg-card p-3 shadow-lg sm:absolute sm:right-0 sm:w-80">
      <h2 className="font-semibold">音轨处理环境</h2>
      {nodeError && <p role="status" className={muted}>{nodeError}{node && '，下方显示上次读取的环境信息。'}</p>}
      <p>{value.title}</p>
      {value.hint && value.hint !== nodeError && <p className={muted}>{value.hint}</p>}
      {node && <dl className="grid gap-2 text-sm">
        <div className={group + ' justify-between'}><dt className={muted}>设备</dt><dd>{node.selected ? backendName(node.selected) : '尚未选定'}</dd></div>
        <div className={group + ' justify-between'}><dt className={muted}>快速识别</dt><dd>{node.fastClassifier?.ready ? '模型已就绪' : '按可用音轨标签判断'}</dd></div>
        {node.separation?.profiles.map(item => <div key={item.id} className={group + ' justify-between'}><dt className={muted}>{profileName(item.id)}</dt><dd>{item.ready ? '已就绪' : '待准备'}</dd></div>)}
      </dl>}
      <Button asChild variant="outline"><Link to={setupPath}><Settings2 aria-hidden="true" />管理模型与设备</Link></Button>
    </div>
  </details>
}

export function AudioProcessingView() {
  const { search } = useLocation()
  const navigate = useNavigate()
  const query = new URLSearchParams(search)
  const requestedTab = bookmarkValue(query, 'tab')
  const tab: Tab = requestedTab === 'recognition' || requestedTab === 'tasks' ? requestedTab : 'songs'
  const recordTab = tab !== 'songs'
  const songId = bookmarkValue(query, 'song')
  const focus = bookmarkValue(query, 'batch')
  const selectedSongIds = [...new Set((query.get('songIds') ?? '').split(',').filter(Boolean))]
  const [node, setNode] = useState<Node>()
  const [nodeError, setNodeError] = useState('')
  const [error, setError] = useState('')
  const [generation, setGeneration] = useState<BatchPage>()
  const [generationPage, setGenerationPage] = useState(0)
  const [recognition, setRecognition] = useState<BatchPage>()
  const [recognitionPage, setRecognitionPage] = useState(0)
  const [preview, setPreview] = useState<Batch>()
  const [previewError, setPreviewError] = useState('')
  const [starting, setStarting] = useState(false)
  const [revision, setRevision] = useState(0)
  const [refreshRevision, setRefreshRevision] = useState(0)
  const [selectionRevision, setSelectionRevision] = useState(0)
  const mutation = useRef<AbortController>(null)
  const previewGeneration = useRef(0)
  const tabButtons = useRef(new Map<Tab, HTMLButtonElement>())
  const modelReadiness = readiness(node, nodeError)
  const activeBatches = activeCount(generation)
  const activeRecognitions = activeCount(recognition)
  const previewReady = preview?.kind === 'FAST' ? modelReadiness.connected : preview?.kind === 'ANALYZE' ? modelReadiness.ready : profileReady(node?.separation, preview?.separationProfile || 'LEGACY_DEMUCS', modelReadiness.ready)

  useEffect(() => () => mutation.current?.abort(), [])
  const read = useEffectEvent(async (signal: AbortSignal, first: boolean) => {
    const batch = preview
    const previewVersion = previewGeneration.current
    function publish<T>(request: Promise<T>, update: (value: T) => void) {
      return request.then(value => {
        if (!signal.aborted) update(value)
        return value
      })
    }
    if (!first) setRefreshRevision(value => value + 1)
    const requests = [
      publish(audioWorkbench.node(signal), value => { setNode(value); setNodeError('') }).catch(error => {
        if (!signal.aborted) setNodeError(failure(error, '无法连接计算节点'))
        throw error
      }),
      publish(audioWorkbench.batches('SEPARATE', generationPage, signal), setGeneration),
      publish(audioWorkbench.batches('RECOGNIZE', recognitionPage, signal), setRecognition),
      batch?.state === 'PREPARING' && !mutation.current
        ? publish(audioWorkbench.batch(batch.id, 0, signal), value => {
          if (previewVersion === previewGeneration.current && !mutation.current) setPreview(value)
        })
        : Promise.resolve(undefined),
    ] as const
    const [device, generated, recognized, candidate] = await Promise.allSettled(requests)
    if (signal.aborted) return 0
    const fail = [generated, recognized, candidate].find(result => result.status === 'rejected')
    setError(fail?.status === 'rejected' ? failure(fail.reason, '读取失败') : '')
    const working = nodeWorking(device.status === 'fulfilled' ? device.value : node)
    const active = activeCount(generated.status === 'fulfilled' ? generated.value : generation) || activeCount(recognized.status === 'fulfilled' ? recognized.value : recognition)
    const previewStatus = candidate.status === 'fulfilled' ? candidate.value?.state || batch?.state : batch?.state
    return active || previewStatus === 'PREPARING' || working ? 4000 : fail || device.status === 'rejected' ? 10000 : 30000
  })
  useEffect(() => {
    if (requestedTab === 'setup') return
    let timer: ReturnType<typeof setTimeout> | undefined
    let controller: AbortController | undefined
    let disposed = false
    async function refresh(first = false) {
      if (disposed || document.hidden || (controller && !controller.signal.aborted)) return
      const request = new AbortController()
      controller = request
      const timeout = await read(request.signal, first)
      if (disposed || request.signal.aborted) return
      controller = undefined
      if (!document.hidden && timeout) timer = setTimeout(() => void refresh(), timeout)
    }
    function visibility() {
      if (document.hidden) { clearTimeout(timer); controller?.abort() }
      else void refresh()
    }
    void refresh(true)
    document.addEventListener('visibilitychange', visibility)
    return () => { disposed = true; controller?.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', visibility) }
  }, [generationPage, recognitionPage, requestedTab === 'setup', revision])

  function switchTab(next: Tab, extras?: Record<string, string>) {
    const params = new URLSearchParams(extras)
    const returnTo = query.get('returnTo')
    if (returnTo) params.set('returnTo', returnTo)
    if (next !== 'songs') params.set('tab', next)
    void navigate({ pathname: routePath, search: params.toString() }, { replace: true })
  }
  function handleKey(event: KeyboardEvent, index: number) {
    const shift = { ArrowRight: 1, ArrowLeft: -1, Home: -index, End: tabs.length - 1 - index }[event.key]
    if (shift === undefined) return
    event.preventDefault()
    const target = tabs[(index + shift + tabs.length) % tabs.length]
    if (target) { switchTab(target.id); tabButtons.current.get(target.id)?.focus() }
  }
  function setup() { void navigate(setupPath) }
  function reload() { setRevision(value => value + 1) }
  function batchChanged(batch?: Batch) {
    if (batch) {
      const setPage = isRecognition(batch) ? setRecognition : setGeneration
      setPage(page => page && { ...page, items: page.items.map(item => item.id === batch.id ? batch : item) })
    }
    reload()
  }
  function showPreview(batch: Batch) {
    previewGeneration.current++
    setPreviewError('')
    setPreview(batch)
    reload()
  }
  async function changePreview(kind: 'submit' | 'cancel') {
    if (!preview || mutation.current || (kind === 'submit' && preview.state !== 'PREVIEW')) return
    const controller = new AbortController()
    mutation.current = controller
    ++previewGeneration.current
    setStarting(true)
    setPreviewError('')
    try {
      const value = await audioWorkbench[kind](preview.id, controller.signal)
      if (controller.signal.aborted) return
      if (kind === 'cancel') setPreview(value)
      else {
        setPreview(undefined)
        setSelectionRevision(previous => previous + 1)
        const recognizing = isRecognition(value)
        if (recognizing) setRecognitionPage(0)
        else setGenerationPage(0)
        switchTab(recognizing ? 'recognition' : 'tasks', { batch: value.id })
      }
      reload()
    } catch (error) {
      if (!controller.signal.aborted) setPreviewError(failure(error, kind === 'cancel' ? '取消准备失败' : isRecognition(preview) ? '无法开始识别' : '无法开始生成'))
    } finally {
      if (mutation.current === controller) mutation.current = null
      if (!controller.signal.aborted) setStarting(false)
    }
  }
  function closePreview() {
    if (starting) return
    ++previewGeneration.current
    setPreview(undefined)
    reload()
  }

  if (requestedTab === 'setup') return <Navigate to={setupPath} replace />
  const backends = node?.backends ?? []
  return <AdminPage>
    <PageActions title="原唱与伴奏" context={<div role="tablist" aria-label="原唱与伴奏功能" className="flex min-w-0 flex-wrap gap-1 rounded-lg bg-muted p-1">
      {tabs.map((item, index) => {
        const selected = recordTab ? item.id === 'tasks' : item.id === 'songs'
        const count = item.id === 'tasks' ? activeBatches + activeRecognitions : 0
        return <button key={item.id} ref={element => { if (element) tabButtons.current.set(item.id, element); else tabButtons.current.delete(item.id) }}
          type="button" role="tab" id={'audio-tab-' + item.id} aria-selected={selected} aria-controls={'audio-panel-' + item.id} tabIndex={selected ? 0 : -1}
          className={group + ' min-h-8 rounded-md px-2 text-sm text-muted-foreground aria-selected:bg-card aria-selected:font-semibold aria-selected:text-primary'}
          onKeyDown={event => handleKey(event, index)} onClick={() => { if (!selected) switchTab(item.id) }}>{item.name}{count > 0 && <Badge variant="secondary">{count}</Badge>}</button>
      })}
    </div>}>
      <Environment node={node} nodeError={nodeError} />
    </PageActions>
    {!preview && <ErrorNotice error={error} retry={reload} />}
    <div id="audio-panel-songs" role="tabpanel" hidden={recordTab} aria-labelledby="audio-tab-songs">
      <SongsTab visible={!recordTab} songId={songId || (selectedSongIds.length === 1 ? selectedSongIds[0] : '')} initialSelection={selectedSongIds.join(',')}
        readiness={modelReadiness} backends={backends} separation={node?.separation} fastReady={node?.fastClassifier?.ready}
        refreshRevision={refreshRevision} selectionRevision={selectionRevision} onPreview={showPreview} onSetup={setup} onShowAll={() => switchTab('songs')} />
    </div>
    <div id="audio-panel-tasks" role="tabpanel" hidden={!recordTab} aria-labelledby="audio-tab-tasks">
      <div role="group" aria-label="批处理类型" className="mb-2 flex flex-wrap gap-1">
        <Button type="button" size="sm" variant={tab === 'recognition' ? 'secondary' : 'ghost'} aria-pressed={tab === 'recognition'} onClick={() => switchTab('recognition')}>音轨识别</Button>
        <Button type="button" size="sm" variant={tab === 'tasks' ? 'secondary' : 'ghost'} aria-pressed={tab === 'tasks'} onClick={() => switchTab('tasks')}>伴奏生成</Button>
      </div>
      <div hidden={tab !== 'recognition'}>
        <BatchesTab visible={tab === 'recognition'} recognizing canAnalyze={modelReadiness.ready} result={recognition} batchPage={recognitionPage} focus={tab === 'recognition' ? focus : ''} refreshRevision={refreshRevision}
          onPage={setRecognitionPage} onPreview={showPreview} onChanged={batchChanged} onSongs={() => switchTab('songs')} onSong={song => switchTab('songs', { song })} />
      </div>
      <div hidden={tab !== 'tasks'}>
        <BatchesTab visible={tab === 'tasks'} canAnalyze={modelReadiness.ready} result={generation} batchPage={generationPage} focus={tab === 'tasks' ? focus : ''} refreshRevision={refreshRevision}
          onPage={setGenerationPage} onPreview={showPreview} onChanged={batchChanged} onSongs={() => switchTab('songs')} onSong={song => switchTab('songs', { song })} />
      </div>
    </div>
    {preview && <BatchConfirmation key={preview.id} batch={preview} ready={previewReady} busy={starting} error={previewError || error} onStart={() => void changePreview('submit')} onClose={closePreview} onCancel={() => void changePreview('cancel')} />}
  </AdminPage>
}
