import { ArrowRight, Check, ChevronDown, Copy, Cpu, ExternalLink, HardDrive, Headphones, LoaderCircle, MemoryStick, Monitor, RefreshCw, Server, Sparkles, Terminal, Zap } from 'lucide-react'
import { useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { useLocation } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { StatusStrip } from '@/components/admin'
import { Switch } from '@/components/ui/switch'
import { authRequest } from '@/lib/auth'
import { base, type Node } from '../audio-processing/api'
import { detectedAudioBackends } from '../audio-processing/node-hardware'
import { NodeTab } from '../audio-processing/node-tab'
import { backendName, bytes, generationProfileNames, readiness, type GenerationProfile } from '../audio-processing/presentation'
import { useWorkbenchConfirmation } from '../filename-parser/workbench-dialog'
import { ComputeDrawer } from './compute-drawer'
import { currentVideoBackend, videoBackendName, type HardwareSettingsValue } from './hardware'
import { HardwareSettings } from './hardware-settings'
import { audioPlans, audioPlanStatus, backendReason, backendStatus, canVerify } from './presentation'
import { useComputeResources } from './use-resources'

const modelRelease = 'https://github.com/mynora-dot/singverse-model/releases/latest'
type Drawer = 'video' | 'audio' | 'models' | 'environment'
export type ComputeOverviewHandle = { canLeave: (keepDraft: boolean) => Promise<boolean> }
const working = (node?: Node) => ['DOWNLOADING','IMPORTING','VERIFYING','TESTING'].includes(node?.operation.state ?? '')

function resourceLimitsLabel(limits: NonNullable<Node['limits']>) {
  const startup = limits.audioStartupMemoryBytes ?? limits.audioProcessBudgetBytes
  return `高级伴奏启动门槛 ${bytes(startup)} · 音频进程内存上限 ${bytes(limits.audioProcessBudgetBytes)} · 磁盘预留 ${bytes(limits.minimumFreeBytes)}`
}

function AudioDevices({ node, profile, busy, verify, select, models, environment, refresh }: {
  node: Node
  profile: GenerationProfile
  busy: boolean
  verify: (backend: string) => void
  select: (backend: string) => void
  models: () => void
  environment: () => void
  refresh: () => void
}) {
  const status = audioPlanStatus(node, profile)
  const locked = busy || working(node) || status.running
  return <section className="grid min-w-0 gap-4" aria-label={generationProfileNames[profile] + '伴奏'}>
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-(--border-subtle) bg-card/86 px-4 py-3 shadow-(--shadow-xs)" role="status">
      <div className="flex min-w-0 items-center gap-2.5">
        {status.running ? (
          <LoaderCircle className="size-4 shrink-0 text-primary motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          <span className={`size-2 shrink-0 rounded-full ${status.ready ? 'sv-status-breathe bg-success' : 'bg-warning'}`} aria-hidden="true" />
        )}
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{status.tag}</h3>
          {status.running && <p className="text-xs text-muted-foreground">正在验证设备，请稍候…</p>}
        </div>
      </div>
      {profile === 'DSP_FAST' && (
        <div className="flex shrink-0 items-center gap-1.5">
          <Button size="sm" variant="outline" disabled={busy} onClick={refresh}>重新检测</Button>
          {!status.ready && <Button size="sm" onClick={environment}>处理方法</Button>}
        </div>
      )}
    </div>

    {profile !== 'DSP_FAST' && <>
      {status.operation?.state === 'FAILED' && <Alert variant="destructive"><AlertTitle>上次操作未完成，请检查运行环境后重试。</AlertTitle></Alert>}
      <div className="grid min-w-0 gap-2.5">
        {status.entries.map(backend => {
          const isSelected = status.selected === backend.id && backend.state === 'AVAILABLE'
          const isGpu = backend.id.toLowerCase() !== 'cpu'
          const badgeVariant = isSelected || backend.state === 'AVAILABLE' ? 'success' : backend.state === 'FAILED' ? 'destructive' : 'secondary'
          const reason = backendReason(backend)
          return <article key={backend.id}
            className="grid min-w-0 gap-3 rounded-2xl border border-(--border-subtle) bg-card/88 p-4 shadow-(--shadow-xs)">
            <div className="flex min-w-0 items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
                {isGpu ? <Zap className="size-4" aria-hidden="true" /> : <Cpu className="size-4" aria-hidden="true" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm font-semibold">{backendName(backend.id)}</strong>
                  <div className="flex items-center gap-1.5">
                    {backend.elapsedMs ? <span className="text-xs text-muted-foreground tabular-nums">{backend.elapsedMs} ms</span> : null}
                    <Badge variant={badgeVariant}>{isSelected ? '使用中' : backendStatus(backend)}</Badge>
                  </div>
                </div>
                {backend.device?.name && <p className="mt-0.5 truncate text-xs text-muted-foreground" title={backend.device.name}>{backend.device.name}</p>}
                {reason && <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">{reason}</p>}
              </div>
            </div>
            {(canVerify(backend) || (profile === 'LEGACY_DEMUCS' && backend.state === 'AVAILABLE' && node.selection !== backend.id) || ['IMAGE_MISSING', 'RUNTIME_MISSING', 'MODEL_UNSUPPORTED', 'MODEL_MISSING'].includes(backend.state)) && (
              <div className="flex flex-wrap items-center gap-2 border-t border-(--border-subtle) pt-3">
                {canVerify(backend) && <Button size="sm" variant={backend.state === 'AVAILABLE' ? 'ghost' : 'outline'} disabled={locked} aria-label={'验证' + backendName(backend.id)} onClick={() => verify(backend.id)}>
                  {backend.state === 'AVAILABLE' ? '重新验证' : backend.state === 'FAILED' ? '重试验证' : '验证此设备'}
                </Button>}
                {profile === 'LEGACY_DEMUCS' && backend.state === 'AVAILABLE' && node.selection !== backend.id &&
                  <Button size="sm" variant="outline" disabled={locked} onClick={() => select(backend.id)}>选用此设备</Button>}
                {['IMAGE_MISSING', 'RUNTIME_MISSING', 'MODEL_UNSUPPORTED'].includes(backend.state) &&
                  <Button size="sm" variant="ghost" disabled={busy} onClick={environment}>查看处理方法</Button>}
                {backend.state === 'MODEL_MISSING' && <Button size="sm" variant="ghost" disabled={busy} onClick={models}>准备伴奏</Button>}
              </div>
            )}
          </article>
        })}
        {!status.entries.length && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-(--border-subtle) bg-card/70 px-4 py-3 text-sm text-muted-foreground">
            <span>暂未检测到可用设备</span>
            <Button variant="outline" size="sm" disabled={busy} onClick={refresh}>重新检测</Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/45 px-3.5 py-2.5 text-xs">
        <span className="flex items-center gap-2 font-medium text-foreground">
          <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
          {node.selection === 'auto' ? '调度策略：自动选择设备' : '固定设备：' + backendName(node.selection)}
        </span>
        {node.selection !== 'auto' && <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={locked} onClick={() => select('auto')}>恢复自动</Button>}
      </div>
    </>}

    <details className="group min-w-0 overflow-hidden rounded-xl border border-(--border-subtle) bg-muted/35">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2"><Server className="size-3.5" aria-hidden="true" />内存、存储与节点信息</span>
        <ChevronDown className="size-3.5 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="grid gap-3 border-t border-(--border-subtle) px-3.5 py-3 text-xs">
        <div className="grid grid-cols-2 gap-2">
          <div className="flex items-center gap-2 rounded-lg bg-card/85 px-3 py-2 shadow-(--shadow-xs)">
            <MemoryStick className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0">
              <strong className="block truncate font-semibold tabular-nums">{bytes(node.memoryAvailableBytes)}</strong>
              <span className="text-[11px] text-muted-foreground">可用内存</span>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-lg bg-card/85 px-3 py-2 shadow-(--shadow-xs)">
            <HardDrive className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0">
              <strong className="block truncate font-semibold tabular-nums">{bytes(node.diskFreeBytes)}</strong>
              <span className="text-[11px] text-muted-foreground">剩余空间</span>
            </div>
          </div>
        </div>
        <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-muted-foreground">
          <dt>运行平台</dt><dd className="text-foreground">{node.environment.system} / {node.environment.architecture}</dd>
          {node.environment.processor && <><dt>处理器</dt><dd className="truncate text-foreground" title={node.environment.processor}>{node.environment.processor}</dd></>}
          {node.limits && <><dt>资源预算</dt><dd className="tabular-nums">{resourceLimitsLabel(node.limits)}</dd></>}
        </dl>
        {node.environment.error && <p className="rounded-lg bg-destructive/10 px-2.5 py-1.5 font-mono text-[11px] text-destructive wrap-anywhere">{node.environment.error}</p>}
      </div>
    </details>
  </section>
}

function EnvironmentPanel({ node, plan, deployment, audio, busy, onRefresh, onModels, onDevices }: {
  node?: Node
  plan?: ReturnType<typeof audioPlanStatus>
  deployment: NonNullable<Node['deployment']>['profiles']
  audio: boolean
  busy: boolean
  onRefresh: () => void
  onModels: () => void
  onDevices: () => void
}) {
  const [copiedKey, setCopiedKey] = useState('')
  const timerRef = useRef<number>(0)
  useEffect(() => () => window.clearTimeout(timerRef.current), [])

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setCopiedKey(''), 1800)
    } catch { /* ignore clipboard errors */ }
  }

  const isRunning = busy || plan?.running
  const isReady = plan ? plan.ready : !!node
  const statusTitle = plan ? (plan.ready ? '运行环境就绪' : plan.tag) : '计算节点运行环境'
  const platformLabel = node ? `${node.environment.system} / ${node.environment.architecture}` : ''
  const resourceWarning = plan?.resourceWarning

  return <section className="grid min-w-0 gap-4" aria-label="运行环境">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-(--border-subtle) bg-card/86 px-4 py-3 shadow-(--shadow-xs)" role="status">
      <div className="flex min-w-0 items-center gap-2.5">
        {isRunning ? (
          <LoaderCircle className="size-4 shrink-0 text-primary motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          <span className={`size-2 shrink-0 rounded-full ${isReady ? 'sv-status-breathe bg-success' : 'bg-warning'}`} aria-hidden="true" />
        )}
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{statusTitle}</h3>
          {plan && !plan.ready && plan.action === 'environment' && (
            <p className="mt-0.5 text-xs text-muted-foreground wrap-anywhere">{plan.hint}</p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        {plan && !plan.ready && (plan.action === 'models' ? (
          <Button size="sm" disabled={busy || !node} onClick={onModels}>准备伴奏</Button>
        ) : !!plan.entries.length && (
          <Button size="sm" variant="outline" disabled={busy} onClick={onDevices}>处理设备</Button>
        ))}
        <Button size="sm" variant="outline" disabled={busy || !audio} aria-label="重新检测运行环境" onClick={onRefresh}>
          <RefreshCw className={`size-3.5 ${busy ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
          重新检测
        </Button>
      </div>
    </div>

    {node && (
      <article className="grid min-w-0 gap-3.5 rounded-2xl border border-(--border-subtle) bg-card/88 p-4 shadow-(--shadow-xs)">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
            <Server className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="truncate text-sm font-semibold" title={node.environment.processor || platformLabel}>
                {node.environment.processor || platformLabel}
              </strong>
              {node.environment.processor && <Badge variant="secondary" className="font-mono text-[11px]">{platformLabel}</Badge>}
            </div>
            {node.limits && (
              <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                {resourceLimitsLabel(node.limits)}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="flex items-center gap-2.5 rounded-xl bg-muted/45 px-3.5 py-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-card text-primary shadow-(--shadow-xs)">
              <MemoryStick className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <strong className="block truncate text-[15px] font-semibold tabular-nums">{bytes(node.memoryAvailableBytes)}</strong>
              <span className="text-[11px] text-muted-foreground">可用内存</span>
            </div>
          </div>
          <div className="flex items-center gap-2.5 rounded-xl bg-muted/45 px-3.5 py-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-card text-primary shadow-(--shadow-xs)">
              <HardDrive className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <strong className="block truncate text-[15px] font-semibold tabular-nums">{bytes(node.diskFreeBytes)}</strong>
              <span className="text-[11px] text-muted-foreground">剩余存储</span>
            </div>
          </div>
        </div>

        {!isRunning && resourceWarning && plan?.tag !== resourceWarning.title && (
          <Alert variant="warning" role="status">
            <AlertTitle>{resourceWarning.title}</AlertTitle>
            <AlertDescription>{resourceWarning.hint}</AlertDescription>
          </Alert>
        )}
        {node.environment.error && (
          <p className="rounded-xl bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive wrap-anywhere">{node.environment.error}</p>
        )}
      </article>
    )}

    {!!deployment.length && (
      <details open className="group min-w-0 overflow-hidden rounded-2xl border border-(--border-subtle) bg-card/88 shadow-(--shadow-xs)">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-sm font-medium transition-colors hover:bg-muted/35 [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-2">
            <Terminal className="size-4 text-primary" aria-hidden="true" />
            当前设备的部署信息
            <Badge variant="secondary" className="tabular-nums">{deployment.length}</Badge>
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="grid min-w-0 gap-3.5 border-t border-(--border-subtle) p-4">
          {deployment.map(item => {
            const isGpu = item.backend.toLowerCase() !== 'cpu'
            const cmdKey = `cmd:${item.backend}`
            const imgKey = `img:${item.backend}`
            return <div key={item.backend} className="grid min-w-0 gap-2.5 not-first:border-t not-first:border-(--border-subtle) not-first:pt-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-secondary text-primary">
                    {isGpu ? <Zap className="size-3.5" aria-hidden="true" /> : <Cpu className="size-3.5" aria-hidden="true" />}
                  </span>
                  <h4 className="truncate text-sm font-semibold">{backendName(item.backend)}</h4>
                </div>
                <Badge variant={item.included ? 'success' : 'secondary'}>
                  {item.included ? '当前环境已包含' : '当前环境未包含'}
                </Badge>
              </div>

              <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl bg-muted/45 px-3 py-2 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 text-muted-foreground">镜像</span>
                  <code className="truncate font-mono text-foreground" title={item.image}>{item.image}</code>
                </div>
                <button type="button" onClick={() => { void copyText(imgKey, item.image) }} aria-label="复制镜像名称"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-card hover:text-foreground">
                  {copiedKey === imgKey ? <><Check className="size-3 text-success" aria-hidden="true" />已复制</> : <Copy className="size-3" aria-hidden="true" />}
                </button>
              </div>

              <div className="min-w-0 overflow-hidden rounded-xl border border-(--border-subtle) bg-muted/55">
                <div className="flex items-center justify-between gap-2 border-b border-(--border-subtle) bg-muted/40 px-3 py-1.5">
                  <span className="font-mono text-[11px] text-muted-foreground">Docker Compose</span>
                  <button type="button" onClick={() => { void copyText(cmdKey, item.command) }} aria-label="复制部署命令"
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground">
                    {copiedKey === cmdKey ? <><Check className="size-3 text-success" aria-hidden="true" />已复制</> : <><Copy className="size-3" aria-hidden="true" />复制命令</>}
                  </button>
                </div>
                <pre className="m-0 overflow-x-auto px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all text-foreground">
                  <code>{item.command}</code>
                </pre>
              </div>
            </div>
          })}
        </div>
      </details>
    )}
  </section>
}

function ModelDownload({ primary = false }: { primary?: boolean }) {
  return <Button asChild variant={primary ? 'default' : 'secondary'}><a href={modelRelease} target="_blank" rel="noopener noreferrer" aria-label="模型下载（在新标签页打开）">
    模型下载<ExternalLink aria-hidden="true" /></a></Button>
}

export function ComputeOverview({ connected, capabilities, onConnect, onGuard, ref }: {
  connected: boolean
  capabilities: string[]
  onConnect: () => void
  onGuard: (guard: boolean) => void
  ref?: Ref<ComputeOverviewHandle>
}) {
  const video = connected && capabilities.some(item => ['transcode-hls','transcode-offline'].includes(item))
  const audio = connected && capabilities.some(item => ['media-probe','audio-role-fast','audio-separation'].includes(item))
  const state = useComputeResources(video, audio)
  const { node, hardware, nodeError, hardwareError, nodeLoading, hardwareLoading, busy, actionError, reloadNode, reloadHardware, run, saveFallback } = state
  const location = useLocation()
  const [profile, setProfile] = useState<GenerationProfile>('DSP_FAST')
  const [drawer, setDrawer] = useState<Drawer>()
  const [videoBusy, setVideoBusy] = useState(false)
  const [modelsBusy, setModelsBusy] = useState(false)
  const [policy, setPolicy] = useState<boolean>()
  const [savedPolicy, setSavedPolicy] = useState<boolean>()
  const opener = useRef<HTMLElement>(null)
  const { confirm, dialog } = useWorkbenchConfirmation()
  const drawerBusy = busy || videoBusy || modelsBusy
  const confirmedFallback = hardware?.cpuFallback !== false
  const policyValue = policy ?? confirmedFallback
  const dirty = !!hardware && policyValue !== confirmedFallback
  const guarded = drawerBusy || dirty
  const plan = node ? audioPlanStatus(node, profile) : undefined
  const backends = new Set(node ? detectedAudioBackends(node).map(item => item.id) : [])
  const deployment = node?.deployment?.profiles.filter(item => backends.has(item.backend)) ?? []
  const detectedVideo = hardware?.detectedBackends
  const currentDescription = !video ? connected ? '此服务未提供视频转码' : '连接后读取播放设置' :
    hardware ? currentVideoBackend(hardware) : hardwareLoading ? '正在读取播放设置…' : '暂时无法读取播放设置'
  const videoHint = hardwareError || (video && hardware ? !Array.isArray(detectedVideo) ? '硬件待检测'
    : detectedVideo.length && !detectedVideo.includes(hardware.effectiveBackend) ? detectedVideo.map(videoBackendName).join('、') : '' : '')
  const actionLabel = profile === 'DSP_FAST' && plan?.ready ? '重新检测' : plan?.ready ? '处理设备'
    : plan?.action === 'models' ? '准备伴奏' : plan?.action === 'environment' ? '检查环境' : '验证设备'
  const drawerTitle = drawer === 'video' ? '播放设置' : drawer === 'audio' ? generationProfileNames[profile] + ' · 处理设备'
    : drawer === 'models' ? '功能准备' : '运行环境'

  useEffect(() => { if (location.hash === '#audio-models' && audio) setDrawer('models') }, [location.hash, audio])
  useEffect(() => {
    if (!hardware) return
    if (policy === confirmedFallback) setPolicy(undefined)
    if (savedPolicy !== undefined && savedPolicy !== confirmedFallback) setSavedPolicy(undefined)
  }, [hardware, confirmedFallback, policy, savedPolicy])
  useEffect(() => {
    onGuard(guarded)
    return () => onGuard(false)
  }, [guarded, onGuard])
  useImperativeHandle(ref, () => ({
    async canLeave(keepDraft) {
      if (drawerBusy) return false
      return keepDraft || !dirty || confirm({ title:'有未保存的设置', text:'离开后将放弃尚未保存的共享 CPU 策略。', accept:'放弃修改', cancel:'继续编辑' })
    },
  }))

  function selectPlan(value: GenerationProfile) {
    if (!busy) { setProfile(value); state.clearActionError() }
  }
  function rotate(event: KeyboardEvent<HTMLDivElement>) {
    if (busy || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return
    event.preventDefault()
    const index = audioPlans.findIndex(item => item.id === profile)
    const count = audioPlans.length
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 :
      (index + (event.key === 'ArrowRight' ? 1 : -1) + count) % count
    const id = audioPlans[next]!.id
    selectPlan(id)
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-profile="${id}"]`)?.focus()
  }
  function show(value: Drawer) {
    if (!drawer) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setDrawer(value)
  }
  function refreshEnvironment() { void run(async () => undefined, true) }
  function openAudio() {
    if (!connected) { onConnect(); return }
    if (!node || nodeError) { void reloadNode(true); return }
    if (profile === 'DSP_FAST' && plan?.ready) { refreshEnvironment(); return }
    show(plan?.action === 'models' ? 'models' : plan?.action === 'environment' ? 'environment' : 'audio')
  }
  function verify(backend: string) {
    void run(() => authRequest(`${base}/model/test`, 'POST', { backend }, 60000),
      false, '暂时无法验证设备，请检查运行环境后重试。')
  }
  function select(backend: string) {
    void run(() => authRequest(`${base}/model/select`, 'POST', { backend }, 60000),
      false, '暂时无法切换设备，请重新检测后重试。')
  }
  function editPolicy(value: boolean) {
    setPolicy(value === confirmedFallback ? undefined : value)
    setSavedPolicy(undefined)
  }
  async function savePolicy() {
    if (await saveFallback(policyValue)) { setPolicy(undefined); setSavedPolicy(policyValue) }
  }
  function changed(value: HardwareSettingsValue, refreshAudio: boolean) {
    state.acceptHardware(value)
    if (refreshAudio) void reloadNode(false, true)
  }

  return <div className="grid min-w-0 gap-3">
    <div className="grid min-w-0 gap-3 md:grid-cols-2">
      <section className="grid min-w-0 content-start gap-2.5 rounded-2xl border border-(--border-subtle) bg-card/88 p-4 shadow-(--shadow-sm) sm:p-5">
        <header className="flex items-center gap-2"><Monitor className="size-4 text-primary" aria-hidden="true" /><h2 className="text-sm font-semibold">播放视频</h2></header>
        <h3 className="text-[15px] font-semibold wrap-anywhere sm:text-base">{currentDescription}</h3>
        {videoHint && <p className="text-sm text-muted-foreground wrap-anywhere" role="status">{videoHint}</p>}
        <Button variant="outline" size="sm" className="justify-self-start" disabled={busy} onClick={() => video ? show('video') : onConnect()}>
          {video ? '查看播放设置' : '查看连接设置'}</Button>
      </section>
      <section id="accompaniment-settings" className="grid min-w-0 content-start gap-2.5 rounded-2xl border border-(--border-subtle) bg-card/88 p-4 shadow-(--shadow-sm) sm:p-5">
        <header className="flex items-center gap-2"><Headphones className="size-4 text-primary" aria-hidden="true" /><h2 className="text-sm font-semibold">生成伴奏</h2></header>
        <div className="grid min-w-0 grid-cols-2 gap-1 rounded-xl bg-muted/70 p-0.5" role="tablist" aria-label="伴奏档位" onKeyDown={rotate}>
          {audioPlans.map(item => <Button size="sm" className="px-1.5 text-xs sm:text-sm" variant={profile === item.id ? 'outline' : 'ghost'} key={item.id} id={'plan-' + item.id}
            data-profile={item.id} type="button" role="tab" aria-selected={profile === item.id} tabIndex={profile === item.id ? 0 : -1}
            aria-controls="audio-plan-panel" disabled={busy} onClick={() => selectPlan(item.id)}>{item.label}</Button>)}
        </div>
        <div id="audio-plan-panel" className="grid min-w-0 gap-2" role="tabpanel" aria-labelledby={'plan-' + profile}>
          {!audio ? <><h3 className="font-semibold">{connected ? '此服务未提供伴奏处理' : '尚未连接'}</h3>
            <Button variant="outline" className="justify-self-start" onClick={onConnect}>查看连接设置</Button></>
            : nodeError ? <><h3 className="font-semibold">暂时无法读取准备情况</h3><p role="status" className="text-sm">{nodeError}</p>
              <Button disabled={nodeLoading} className="justify-self-start" onClick={() => { void reloadNode(true) }}>重新读取</Button></>
              : !node ? <p role="status" className="text-sm text-muted-foreground">正在读取伴奏准备情况…</p> : plan && <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p role="status" className="font-semibold">
                    {plan.tag !== plan.resourceWarning?.title && <span className="sr-only">{generationProfileNames[profile]}伴奏：</span>}
                    {plan.tag}
                  </p>
                  <Button variant={plan.ready ? 'outline' : 'default'} disabled={busy || working(node) || plan.running} onClick={openAudio}>{actionLabel}</Button>
                </div>
                {profile === 'LEGACY_DEMUCS' && plan.supported && <dl className="flex flex-wrap justify-between gap-2 border-t border-border pt-3 text-sm">
                  <dt>处理设备</dt><dd>{backendName(plan.selected || plan.candidate?.id) || '尚未确认'}</dd></dl>}
              </>}
        </div>
      </section>
    </div>
    {actionError && !drawer && <Alert variant="destructive"><AlertTitle>{actionError}</AlertTitle></Alert>}
    {(video || audio) && <StatusStrip role="region" aria-label="视频与伴奏共享的 CPU 策略">
      <div className="min-w-0"><h2 className="font-medium">加速不可用时使用 CPU</h2>
        {hardwareError && <p className="text-sm text-destructive wrap-anywhere" role="status">{hardwareError}</p>}</div>
      <div className="flex flex-wrap items-center gap-2">
        {dirty ? <><span className="text-sm text-muted-foreground">尚未保存</span>
          <Button disabled={busy} onClick={() => { void savePolicy() }}>保存策略</Button></>
          : savedPolicy === confirmedFallback && <span role="status" className="text-sm">已保存</span>}
        {(!hardware || hardwareError || actionError) && <Button variant="ghost" disabled={hardwareLoading} onClick={() => {
          state.clearActionError(); void reloadHardware()
        }}>重新读取</Button>}
        {hardware && <Switch aria-label="加速不可用时允许视频与伴奏使用 CPU"
          checked={policyValue} disabled={!!hardwareError || busy || !hardware.writable} onChange={event => editPolicy(event.currentTarget.checked)} />}
      </div>
    </StatusStrip>}
    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
      {audio && <Button variant="ghost" disabled={!node || !!nodeError || busy} onClick={() => show('models')}>功能准备<ArrowRight aria-hidden="true" /></Button>}
      <ModelDownload />
      {audio && <Button variant="ghost" disabled={busy} onClick={() => show('environment')}>运行环境<ArrowRight aria-hidden="true" /></Button>}
    </div>
    {drawer && <ComputeDrawer title={drawerTitle} busy={drawerBusy} onClose={() => setDrawer(undefined)} opener={opener.current}>
      {drawer === 'models' && <div className="flex flex-wrap items-center gap-2"><ModelDownload primary /><p className="text-sm">按用途和设备下载，再选择「离线导入」。</p></div>}
      {drawer === 'video' ? <HardwareSettings hideFallback onChanged={changed} onBusy={setVideoBusy} />
        : drawer === 'audio' && node && !nodeError ? <AudioDevices node={node} profile={profile} busy={busy} verify={verify} select={select}
          models={() => show('models')} environment={() => show('environment')} refresh={refreshEnvironment} />
          : drawer === 'models' && node ? <NodeTab modelsOnly node={node} nodeError={nodeError} readiness={readiness(node,nodeError)}
            reload={refresh => reloadNode(refresh,true)} onBusyChange={setModelsBusy} />
            : drawer === 'environment' ? <EnvironmentPanel node={node} plan={plan} deployment={deployment} audio={audio} busy={busy}
              onRefresh={refreshEnvironment} onModels={() => show('models')} onDevices={() => show('audio')} /> : <div className="grid gap-2"><p className="text-sm text-muted-foreground">{nodeError || '正在读取节点信息…'}</p>
              <Button variant="outline" className="justify-self-start" disabled={nodeLoading} onClick={() => { void reloadNode(true) }}>重新读取</Button></div>}
      {actionError && <Alert variant="destructive"><AlertTitle>{actionError}</AlertTitle></Alert>}
    </ComputeDrawer>}
    {dialog}
  </div>
}
