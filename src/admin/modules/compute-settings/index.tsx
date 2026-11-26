import { ArrowRight, Check, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ApiError } from '@/lib/auth'
import { useAdminNavigationBlocker } from '../../navigation-blocker'
import { useWorkbenchConfirmation } from '../filename-parser/workbench-dialog'
import { computeNode } from './api'
import { ComputeDrawer, field } from './compute-drawer'
import { ComputeOverview, type ComputeOverviewHandle } from './compute-overview'
import type { DiscoveredNode, NodeCheck, NodeDiscoveryInput, NodeInput, NodeMode, NodeSettings } from './types'

const initial: NodeInput = { mode:'AUTO', endpoint:'', token:'', clearToken:false, mappings:[], revision:0 }
const message = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback
const normalized = (value: string) => value.trim().replace(/\/$/, '')
const displayed = (settings: NodeSettings) => settings.mode === 'AUTO' ? settings.automaticEndpoint : settings.endpoint || settings.automaticEndpoint
const effective = (settings: NodeSettings) => settings.mode === 'AUTO' ? settings.automaticEndpoint : settings.endpoint
type PairingConflict = 'settings' | 'discovery'
const draftFrom = (settings: NodeSettings): NodeInput => {
  const { mode, mappings, revision } = settings
  return { mode, endpoint: displayed(settings), token: '', clearToken: false, mappings: mappings.map(mapping => ({ ...mapping })), revision }
}

function parseDiscovery(network: string, port: string): NodeDiscoveryInput {
  const value = network.trim()
  if (value) {
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{2})$/.exec(value)
    const octets = match?.slice(1, 5).map(Number) ?? []
    const prefix = Number(match?.[5])
    const [first, second, , last] = octets
    const isPrivate = first === 10 || first === 172 && second! >= 16 && second! <= 31 || first === 192 && second === 168
    if (!match || octets.some(octet => octet > 255) || prefix < 24 || prefix > 32 || !isPrivate || last! % 2 ** (32 - prefix)) {
      throw new Error('请填写局域网 IPv4 网段（/24～/32），例如 192.168.1.0/24。')
    }
  }
  const numeric = Number(port)
  if (port !== '' && (!Number.isInteger(numeric) || numeric < 1 || numeric > 65535)) throw new Error('扫描端口应为 1～65535 的整数。')
  return { ...(value ? { network: value } : {}), ...(port !== '' ? { port: numeric } : {}) }
}

export function ComputeSettingsView() {
  const { pathname } = useLocation()
  const [settings, setSettings] = useState<NodeSettings>()
  const [draft, setDraft] = useState(initial)
  const [currentCheck, setCurrentCheck] = useState<NodeCheck>()
  const [draftCheck, setDraftCheck] = useState<NodeCheck>()
  const [loading, setLoading] = useState(true)
  const [checking, setChecking] = useState(false)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(false)
  const [help, setHelp] = useState(false)
  const [error, setError] = useState('')
  const [currentError, setCurrentError] = useState<{ message: string; configurationChanged: boolean }>()
  const [formError, setFormError] = useState('')
  const [saved, setSaved] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [pairing, setPairing] = useState(false)
  const [scanCompleted, setScanCompleted] = useState(false)
  const [discoveryConflict, setDiscoveryConflict] = useState<PairingConflict>()
  const [scanError, setScanError] = useState('')
  const [scanMessage, setScanMessage] = useState('')
  const [pairingError, setPairingError] = useState('')
  const [discovered, setDiscovered] = useState<DiscoveredNode[]>([])
  const [network, setNetwork] = useState('')
  const [port, setPort] = useState('')
  const [revealed, setRevealed] = useState(false)
  const [overviewGuard, setOverviewGuard] = useState(false)
  const current = useRef(true)
  const turns = useRef({ load: 0, current: 0, draft: 0, scan: 0 })
  const operation = useRef(false)
  const scanLock = useRef(false)
  const lastEnabled = useRef<NodeMode>('AUTO')
  const opener = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const checkButton = useRef<HTMLButtonElement>(null)
  const helpButton = useRef<HTMLButtonElement>(null)
  const helpOpen = useRef(false)
  const overview = useRef<ComputeOverviewHandle>(null)
  const { confirm, dialog } = useWorkbenchConfirmation()

  const busy = testing || saving || pairing
  const enabled = draft.mode !== 'DISABLED'
  const usesDeployment = draft.mode === 'AUTO'
  const endpointChanged = !!settings && normalized(draft.endpoint) !== settings.endpoint
  const canKeepToken = !!settings?.hasToken && !endpointChanged
  const hasDeploymentToken = usesDeployment && !!settings?.automaticHasToken
  const connected = currentCheck?.status === 'AVAILABLE'
  const recheckLabel = currentError?.configurationChanged ? '重新读取连接配置' : '重新检查连接'
  const endpoint = settings ? effective(settings) : ''
  const dirty = !!settings && (draft.mode !== settings.mode || draft.endpoint !== displayed(settings) || !!draft.token
    || draft.clearToken || JSON.stringify(draft.mappings) !== JSON.stringify(settings.mappings))
  const headline = settings?.mode === 'DISABLED' ? '暂未启用计算服务' : checking ? '正在检查连接…'
    : connected ? '计算服务已连接' : settings?.mode === 'AUTO' && !settings.automaticEndpoint ? '还没有连接计算服务'
      : currentCheck?.status === 'MISSING_TOKEN' ? '需要连接密钥' : currentCheck?.status === 'AUTH_FAILED' ? '连接密钥不匹配'
        : currentCheck?.status === 'INCOMPATIBLE' ? '服务版本不兼容' : '计算服务暂不可用'
  const next = settings?.mode === 'DISABLED' ? '启用计算服务' : connected ? '编辑连接' : endpoint ? '检查连接设置' : '连接其他设备'

  useEffect(() => {
    current.current = true
    let mounted = true
    queueMicrotask(() => { if (mounted) void load() })
    return () => {
      mounted = false
      current.current = false
      for (const key of Object.keys(turns.current) as (keyof typeof turns.current)[]) turns.current[key]++
    }
  }, [])

  useAdminNavigationBlocker((editing && dirty) || busy || overviewGuard ? async destination => {
    const keepDraft = destination.path === pathname
    if (operation.current || !(await overview.current?.canLeave(keepDraft) ?? true)) return false
    return keepDraft || !editing || !dirty || confirm({ title:'有未保存的设置', text:'离开后将放弃尚未保存的连接设置。', accept:'放弃修改', cancel:'继续编辑' })
  } : undefined)

  function clearDraftResult() {
    turns.current.draft++
    setDraftCheck(undefined)
    setFormError('')
  }
  function patch(values: Partial<NodeInput>, updateMode = true) {
    if (!settings || operation.current) return
    clearDraftResult()
    const next = { ...draft, ...values }
    if (updateMode) {
      lastEnabled.current = settings.mode !== 'MANUAL' && !!settings.automaticEndpoint &&
        normalized(next.endpoint) === settings.automaticEndpoint && !next.token.trim() && !next.clearToken &&
        JSON.stringify(next.mappings) === JSON.stringify(settings.mappings) ? 'AUTO' : 'MANUAL'
      if (next.mode !== 'DISABLED') next.mode = lastEnabled.current
    }
    setDraft(next)
  }
  function populate(value: NodeSettings, edit = false) {
    lastEnabled.current = value.mode === 'DISABLED' ? !value.endpoint && value.automaticEndpoint ? 'AUTO' : 'MANUAL' : value.mode
    const next = draftFrom(value)
    if (edit) next.mode = value.mode === 'DISABLED' ? lastEnabled.current : !effective(value) ? 'MANUAL' : value.mode
    clearDraftResult()
    setDraft(next)
  }
  function resetDiscovery() {
    turns.current.scan++
    scanLock.current = false
    setScanning(false)
    setScanCompleted(false)
    setScanError('')
    setScanMessage('')
    setPairingError('')
    setDiscovered([])
    setDiscoveryConflict(undefined)
  }

  async function load() {
    const turn = ++turns.current.load
    setLoading(true)
    setError('')
    try {
      const value = await computeNode.get()
      if (!current.current || turn !== turns.current.load) return
      setSettings(value)
      setSaved(false)
      populate(value)
      resetDiscovery()
      void checkCurrent(value)
    } catch (cause) {
      if (current.current && turn === turns.current.load) setError(message(cause, '读取配置失败，请重试。'))
    } finally { if (current.current && turn === turns.current.load) setLoading(false) }
  }

  async function checkCurrent(value: NodeSettings) {
    const turn = ++turns.current.current
    setCurrentError(undefined)
    if (value.mode === 'DISABLED') { setCurrentCheck(undefined); setChecking(false); return }
    if (value.mode === 'MANUAL' && !value.hasToken) {
      setCurrentCheck({ status:'MISSING_TOKEN', message:'请填写计算服务的连接密钥后再使用。', capabilities:[], elapsedMs:0 })
      setChecking(false)
      return
    }
    setChecking(true)
    try {
      const result = await computeNode.test(draftFrom(value))
      if (current.current && turn === turns.current.current) setCurrentCheck(result)
    } catch (cause) {
      if (current.current && turn === turns.current.current) {
        setCurrentCheck(undefined)
        setCurrentError({
          message: message(cause, '连接检查失败，请重试。'),
          configurationChanged: cause instanceof ApiError && cause.status === 409,
        })
      }
    } finally { if (current.current && turn === turns.current.current) setChecking(false) }
  }
  function setConnectionHelp(open: boolean) {
    helpOpen.current = open
    setHelp(open)
  }

  function openEditor() {
    if (!settings || loading || operation.current) return
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    populate(settings, true)
    resetDiscovery()
    setRevealed(false)
    setConnectionHelp(false)
    setEditing(true)
    setSaved(false)
    requestAnimationFrame(() => heading.current?.focus())
  }
  function closeEditor() {
    // Escape can reach the drawer before the help dialog registers its dismissal layer.
    if (helpOpen.current) {
      setConnectionHelp(false)
      return
    }
    if (operation.current) return
    resetDiscovery()
    if (settings) populate(settings)
    setEditing(false)
  }
  async function discover() {
    if (operation.current || scanLock.current || !enabled) return
    let input: NodeDiscoveryInput
    try { input = parseDiscovery(network, port) }
    catch (cause) { setScanError(message(cause, '范围无效')); return }
    const turn = ++turns.current.scan
    scanLock.current = true
    setScanning(true)
    setScanCompleted(false)
    setScanError('')
    setScanMessage('')
    setDiscovered([])
    if (discoveryConflict !== 'settings') setPairingError('')
    try {
      const result = await computeNode.discover(input)
      if (!current.current || turn !== turns.current.scan) return
      setDiscovered(result.items)
      setScanMessage(result.message)
      setScanCompleted(true)
      setDiscoveryConflict(previous => previous === 'settings' ? previous : undefined)
    } catch (cause) {
      if (current.current && turn === turns.current.scan) setScanError(message(cause, '扫描失败，请重试或手动填写地址。'))
    } finally {
      if (current.current && turn === turns.current.scan) { scanLock.current = false; setScanning(false) }
    }
  }
  function cancelScan() {
    turns.current.scan++
    scanLock.current = false
    setScanning(false)
    setScanMessage('已取消等待扫描结果，可重新扫描或手动连接。')
  }
  function accept(value: NodeSettings) {
    setSettings(value)
    populate(value)
    resetDiscovery()
    setCurrentCheck(undefined)
    setEditing(false)
    setSaved(true)
    void checkCurrent(value)
  }
  async function pair(node: DiscoveredNode) {
    if (operation.current || scanLock.current || loading || discoveryConflict || !node.pairingAvailable || !settings) return
    const scanTurn = turns.current.scan
    if (dirty && !await confirm({ title:'连接此节点？', text:'连接此节点会替换当前连接，并放弃尚未保存的手动设置。配对失败时保留原连接与草稿。',
      accept:'连接此节点', cancel:'继续编辑' })) return
    if (!current.current || operation.current || scanTurn !== turns.current.scan) return
    operation.current = true
    setPairing(true)
    setPairingError('')
    try {
      const result = await computeNode.pair(node.id, settings.revision)
      if (current.current) accept(result)
    } catch (cause) {
      if (current.current) {
        setPairingError(message(cause, '连接此节点失败，当前连接保持不变。'))
        if (cause instanceof ApiError && [404, 409].includes(cause.status)) {
          setDiscoveryConflict(cause.status === 409 && cause.message.includes('配置已被修改') ? 'settings' : 'discovery')
        }
      }
    } finally { operation.current = false; if (current.current) setPairing(false) }
  }
  function valid() {
    if (!enabled || usesDeployment) return true
    if (!draft.endpoint.trim()) { setFormError('请填写计算服务地址。'); return false }
    if (!draft.clearToken && !draft.token.trim() && !canKeepToken) {
      setFormError('请填写连接密钥，可从计算服务的 token 文件获取。')
      return false
    }
    return true
  }
  async function testDraft() {
    const turn = ++turns.current.draft
    setDraftCheck(undefined)
    setTesting(true)
    try {
      const value = await computeNode.test(draft)
      if (current.current && turn === turns.current.draft) { setDraftCheck(value); return value }
    } catch (cause) {
      if (current.current && turn === turns.current.draft) setFormError(message(cause, '连接测试失败，请重试。'))
    } finally { if (current.current) setTesting(false) }
  }
  async function submit(testOnly = false, offline = false) {
    if (operation.current || !valid()) return
    operation.current = true
    setFormError('')
    try {
      if (testOnly || (!offline && enabled && !draft.clearToken)) {
        const result = await testDraft()
        if (testOnly || result?.status !== 'AVAILABLE') return
      }
      if (!current.current) return
      setSaving(true)
      const value = await computeNode.save(draft)
      if (current.current) accept(value)
    } catch (cause) { if (current.current) setFormError(message(cause, '保存失败，请重试。')) }
    finally { operation.current = false; if (current.current) setSaving(false) }
  }

  return <section className="mx-auto grid w-full max-w-7xl gap-5">
    <h1 className="text-3xl font-semibold tracking-tight">计算服务</h1>
    {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle><AlertDescription>
      <Button variant="outline" size="sm" disabled={loading} onClick={() => { void load() }}>重新读取</Button>
    </AlertDescription></Alert>}
    {loading && !settings && <p role="status" className="text-sm text-muted-foreground">正在读取连接配置…</p>}
    {settings && <>
      <Card className="sv-panel" aria-label="当前计算服务"><CardContent className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`size-2 shrink-0 rounded-full ${connected ? 'bg-green-500' : checking ? 'bg-primary' : 'bg-amber-500'}`} aria-hidden="true" />
            <h2 className="font-semibold" aria-live="polite">{headline}</h2>
            {connected && !checking && <Badge variant="outline">{currentCheck.elapsedMs} ms</Badge>}
          </div>
          {!connected && !checking && (endpoint || currentError) && settings.mode !== 'DISABLED' && <p className="wrap-anywhere text-sm text-muted-foreground" role="status">
            {currentError?.message || currentCheck?.message || '请检查服务是否已启动。'}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button ref={checkButton} variant={connected ? 'outline' : 'default'} disabled={checking || editing || loading} onClick={openEditor}>
            {!connected && <ArrowRight aria-hidden="true" />}{next}
          </Button>
          {settings.mode !== 'DISABLED' && <Button variant="ghost" aria-label={recheckLabel} disabled={checking || loading || busy}
            onClick={() => { if (currentError?.configurationChanged) void load(); else void checkCurrent(settings) }}>
            <RefreshCw aria-hidden="true" />{currentError?.configurationChanged ? recheckLabel : '重新检查'}
          </Button>}
          {saved && <span className="inline-flex items-center gap-1 text-sm text-muted-foreground" role="status"><Check className="size-4" aria-hidden="true" />配置已保存</span>}
        </div>
      </CardContent></Card>
      <ComputeOverview key={`${settings.mode}:${settings.revision}:${connected}:${currentCheck?.capabilities.join(',')}`}
        connected={connected} capabilities={currentCheck?.capabilities ?? []} onConnect={openEditor} onGuard={setOverviewGuard} ref={overview} />
    </>}
    {editing && <ComputeDrawer title="连接设置" titleRef={heading} busy={busy} onClose={closeEditor} opener={opener.current ?? checkButton.current}
      footer={<footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
        {enabled && !draft.clearToken && <Button type="button" variant="ghost" disabled={busy} onClick={() => { void submit(true) }}>仅测试连接</Button>}
        <Button type="button" variant="outline" disabled={busy} onClick={closeEditor}>取消</Button>
        <Button type="submit" form="compute-connection-form" disabled={!dirty || busy || loading}>{saving ? '正在保存…' : '保存设置'}</Button>
      </footer>}>
      {dirty && <p className="text-sm text-muted-foreground" role="status">尚未保存</p>}
      <label className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-border p-3">
        启用计算服务<input type="checkbox" role="switch" className="size-5 accent-[var(--primary)]" aria-label="启用计算服务" checked={enabled} disabled={busy}
          onChange={event => patch({ mode: event.currentTarget.checked ? lastEnabled.current : 'DISABLED' }, false)} />
      </label>
      {enabled && <section aria-label="局域网计算节点" className="grid gap-3 border-b border-border pb-4">
        <h3 className="font-semibold">局域网节点</h3>
        <details className="rounded-lg border border-border p-3"><summary>指定扫描范围</summary>
          <div className="mt-2 grid gap-2">
            <label className="grid gap-2 text-sm">IPv4 网段（/24～/32）<input className={field} aria-label="扫描网段" value={network} placeholder="留空使用当前网段"
              maxLength={32} disabled={busy || scanning} onChange={event => { setNetwork(event.currentTarget.value); setScanError('') }}
              onKeyDown={event => { if (event.key === 'Enter') void discover() }} /></label>
            <label className="grid gap-2 text-sm">端口（1～65535）<input className={field} aria-label="扫描端口" inputMode="numeric" value={port} placeholder="默认 18090 / 8090"
              maxLength={5} disabled={busy || scanning} onChange={event => { setPort(event.currentTarget.value); setScanError('') }}
              onKeyDown={event => { if (event.key === 'Enter') void discover() }} /></label>
          </div>
        </details>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy || scanning} onClick={() => { void discover() }}>扫描局域网内计算节点</Button>
          {scanning && <Button variant="ghost" onClick={cancelScan}>取消扫描</Button>}
        </div>
        {(scanning || scanMessage || scanCompleted && !discovered.length) && <p role="status" className="text-sm text-muted-foreground">
          {scanning ? '正在扫描…' : scanMessage || '未发现计算节点'}</p>}
        {scanError && <Alert variant="destructive"><AlertTitle>{scanError}</AlertTitle></Alert>}
        {!!discovered.length && <ul className="grid gap-2" aria-label="扫描到的计算节点">{discovered.map(node => <li key={node.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-muted p-3">
          <div className="grid min-w-0 flex-1 gap-1 wrap-anywhere"><strong>{node.name || '计算节点'}</strong><code className="text-xs">{node.endpoint}</code>
            {node.message && <p className="text-sm text-muted-foreground">{node.message}</p>}</div>
          <Button variant="outline" disabled={busy || loading || scanning || !node.pairingAvailable || !!discoveryConflict} aria-label={`连接${node.name || '计算节点'}（${node.endpoint}）`}
            onClick={() => { void pair(node) }}>连接此节点</Button>
        </li>)}</ul>}
        {pairing && <p role="status" className="text-sm text-muted-foreground">正在配对并验证连接…</p>}
        {pairingError && <Alert variant="destructive"><AlertTitle>{pairingError}</AlertTitle>{discoveryConflict === 'settings' && <AlertDescription>
          <Button variant="outline" size="sm" disabled={busy || loading} onClick={() => { void load() }}>放弃草稿，读取最新配置</Button>
        </AlertDescription>}</Alert>}
      </section>}
      <form className="grid gap-4" id="compute-connection-form" onSubmit={event => { event.preventDefault(); void submit() }}>
        {enabled ? <section className="grid gap-3">
          <h3 className="font-semibold">手动连接</h3>
          <label className="grid gap-2 text-sm">计算服务地址<input className={field} aria-label="计算服务地址" value={draft.endpoint}
            placeholder="例如 http://192.168.1.20:18090" maxLength={512} disabled={busy} onChange={event => patch({ endpoint: event.currentTarget.value })} /></label>
          <label className="grid gap-2 text-sm"><span>连接密钥 {(canKeepToken || hasDeploymentToken) && <Badge variant="outline">已配置</Badge>}</span>
            <input className={field} aria-label="计算节点认证凭据" type={revealed ? 'text' : 'password'} autoComplete="new-password" maxLength={256}
              value={draft.token} disabled={busy || draft.clearToken} placeholder={hasDeploymentToken ? '已使用部署密钥，留空保留'
                : canKeepToken ? '留空保留已保存密钥' : '填写计算服务的连接密钥'} onChange={event => patch({ token: event.currentTarget.value })} />
            {!hasDeploymentToken && !canKeepToken && endpointChanged && endpoint && <span className="text-destructive">服务地址已改变，需重新填写密钥。</span>}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button ref={helpButton} type="button" variant="ghost" size="sm" onClick={() => setConnectionHelp(true)}>如何获取连接信息？</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setRevealed(value => !value)}>{revealed ? '隐藏连接密钥' : '显示连接密钥'}</Button>
          </div>
          {canKeepToken && !usesDeployment && <label className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" checked={draft.clearToken} disabled={busy} onChange={event => patch({ clearToken: event.currentTarget.checked, token: '' })} />
            清除已保存密钥，暂停使用此连接</label>}
        </section> : <p className="text-sm text-muted-foreground">保存后停用计算服务，已有歌曲和生成成果保留。</p>}
        {formError && <Alert variant="destructive"><AlertTitle>{formError}</AlertTitle>
          {formError.includes('配置已被修改') && <AlertDescription><Button variant="outline" size="sm" type="button" disabled={busy}
            onClick={() => { void load() }}>放弃草稿，读取最新配置</Button></AlertDescription>}
        </Alert>}
        {draftCheck && <Alert role="status"><AlertTitle>{draftCheck.status === 'AVAILABLE' ? '连接测试通过' : '连接尚未成功，当前连接保持不变'}</AlertTitle>
          <AlertDescription>
            <p>{draftCheck.message}{draftCheck.status === 'AVAILABLE' && ` · ${draftCheck.elapsedMs} ms`}</p>
            {draftCheck.status !== 'AVAILABLE' && enabled && !draft.clearToken && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { void submit(false, true) }}>
              仅保存配置，稍后连接</Button>}
          </AlertDescription>
        </Alert>}
      </form>
    </ComputeDrawer>}
    {help && <Dialog open onOpenChange={setConnectionHelp}>
      <DialogContent aria-describedby={undefined} onPointerDownOutside={event => event.preventDefault()} onCloseAutoFocus={event => {
        if (!helpButton.current?.isConnected) return
        event.preventDefault()
        helpButton.current.focus({ preventScroll: true })
      }}>
        <DialogHeader><DialogTitle>获取连接信息</DialogTitle></DialogHeader>
        <p className="text-sm">填写主服务可访问的计算设备地址。内网可用 HTTP，公网需用 HTTPS。独立部署默认端口为 18090。</p>
        <p className="text-sm">在计算设备上执行以下命令获取密钥。</p>
        <code className="rounded-md bg-muted p-3 text-xs wrap-anywhere">docker compose --project-directory . -f infra/docker/compose/compose.compute.yaml exec -T singverse-compute cat /run/singverse-compute/token</code>
        <Button variant="outline" className="justify-self-end" onClick={() => setConnectionHelp(false)}>关闭</Button>
      </DialogContent>
    </Dialog>}
    {dialog}
  </section>
}
