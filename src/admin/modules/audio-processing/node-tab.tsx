import { useEffect, useRef, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { authRequest } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { base, importModel, type Model, type Node } from './api'
import { applicableModels, isDetectedBackend, isRelevantBackend } from './node-hardware'
import { backendName, backendStates, bytes, failure, operationStates, type Readiness } from './presentation'

const preparationNames: Record<string, string> = {
  htdemucs: '通用版', 'htdemucs-openvino': 'Intel 显卡版', 'uvr-mdxnet-9482-rknn': '瑞芯微版',
  'uvr-mdxnet-9482': '轻量版', 'panns-cnn6': '通用版',
}
const preparationName = (model: Model) => preparationNames[model.id] || '其他设备'
const actionName = (model: Model) => model.id === 'panns-cnn6' ? '原唱与伴奏识别' : `伴奏${preparationName(model)}`
const modelState = (model: Model) => model.installed ? '已安装' : !model.writable ? '安装目录不可写' : '未安装'
const autoInstall = (model: Model) => !model.downloadSourceRequired && model.id !== 'uvr-mdxnet-9482-rknn'
const call = (action: string, body?: unknown, suffix = '') => authRequest(`${base}/model/${action}${suffix}`, 'POST', body, 60000)
const canTest = (state: string) => ['UNVERIFIED', 'FAILED', 'AVAILABLE'].includes(state)

export function NodeTab({ node, nodeError, readiness, reload, modelsOnly, onBusyChange }: {
  node?: Node
  nodeError: string
  readiness: Readiness
  reload: (refresh?: boolean) => Promise<void>
  modelsOnly?: boolean
  onBusyChange?: (value: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(true)
  const pending = useRef(false)
  const detected = node?.backends.filter(item => !['cpu','xpu'].includes(item.id) && isDetectedBackend(item)) ?? []
  const visible = node?.backends.filter(item => item.id === 'cpu' || detected.some(found => found.id === item.id)) ?? []
  const catalog = node ? [
    ...(node.fastClassifier ? [node.fastClassifier] : []),
    ...applicableModels(node).filter(model => !modelsOnly || model.id !== 'uvr-mdxnet-9482'),
  ] : []
  const groups = modelsOnly ? [
    { title: '生成伴奏', models: catalog.filter(model => model.id !== 'panns-cnn6') },
    { title: '识别原唱与伴奏', models: catalog.filter(model => model.id === 'panns-cnn6') },
  ].filter(group => group.models.length) : [{ title: '准备项目', models: catalog }]
  const modelBusy = ['DOWNLOADING', 'IMPORTING', 'VERIFYING', 'TESTING'].includes(node?.operation.state || '')
  const locked = busy || modelBusy || !!nodeError
  const operationError = error || (node?.operation.state === 'FAILED' && !locked ? '上次准备失败，请检查节点的网络、存储和安装权限。' : '')
  const auto = node?.selection === 'auto'

  useEffect(() => {
    active.current = true
    return () => { active.current = false; if (pending.current) onBusyChange?.(false) }
  }, [onBusyChange])

  async function run(task: () => Promise<unknown>, refresh = false, errorMessage?: string) {
    if (pending.current || !active.current) return
    pending.current = true
    setBusy(true)
    onBusyChange?.(true)
    setError('')
    try { await task(); if (active.current) await reload(refresh) }
    catch (cause) { if (active.current) setError(errorMessage || failure(cause)) }
    finally {
      pending.current = false
      if (active.current) { setBusy(false); onBusyChange?.(false) }
    }
  }

  function setFallback(enabled: boolean) {
    return run(async () => {
      const current = await authRequest<{ backend:string; revision:number }>('/api/v1/transcoding/hardware-settings')
      await authRequest('/api/v1/transcoding/hardware-settings', 'POST', { backend: current.backend, revision: current.revision, cpuFallback: enabled }, 45000)
    })
  }

  function download(model: Model) {
    if (locked || !model.writable || !autoInstall(model)) return
    const query = model.id === 'htdemucs' ? '' : '?model=' + encodeURIComponent(model.id)
    void run(() => call('download', undefined, query), false, '自动安装未能开始，请检查计算节点后重试，或下载后离线导入。')
  }

  function upload(model: Model, file?: File) {
    if (!file || locked || !model.writable) return
    if (file.size > model.maxBytes) { setError('文件超过大小限制，请选择发布页中对应的下载文件。'); return }
    void run(() => importModel(file, model.id), false, '离线导入失败，请核对文件对应的功能和设备后重试。')
  }

  function verify(backend: string, separationProfile?: 'AI_CLEAN') {
    void run(() => call('test', { backend, ...(separationProfile ? { separationProfile } : {}) }))
  }

  function select(backend: string) { void run(() => call('select', { backend })) }

  const recheck = () => { void run(async () => undefined, true) }
  return <div className="grid gap-4" aria-busy={busy}>
    {!modelsOnly && <section className="flex flex-wrap items-center gap-3 border-b border-border pb-3" aria-label="准备情况">
      <div className="min-w-0 flex-1"><h2 className="font-semibold">{readiness.title}</h2>{!readiness.ready && <p className="text-sm text-muted-foreground">{readiness.hint}</p>}</div>
      <Button variant="outline" disabled={busy} onClick={recheck}>重新检测</Button>
    </section>}
    {operationError && <Alert variant="destructive"><AlertTitle>{operationError}</AlertTitle></Alert>}
    {node && nodeError && <Alert variant="destructive"><AlertTitle>{nodeError}</AlertTitle><AlertDescription>
      <Button size="sm" variant="outline" disabled={busy} onClick={recheck}>重新读取</Button>
    </AlertDescription></Alert>}
    {!node ? <p className="text-sm text-muted-foreground">{nodeError || '正在读取计算节点…'}</p> : <>
      <section className="grid gap-3">
        {!modelsOnly && <h3 className="font-semibold">准备模型 <Badge variant="outline">{readiness.modelInstalled ? '已安装' : '未安装'}</Badge></h3>}
        {modelBusy && <div className="flex items-center justify-between gap-2 rounded-md bg-muted p-3">
          <span role="status">{operationStates[node.operation.state]}</span>
          <Button variant="ghost" size="sm" disabled={busy} aria-label="取消当前操作"
            onClick={() => { void run(() => call('cancel'), false, '暂时无法取消，请稍后重试。') }}>取消</Button>
        </div>}
        {!catalog.length && <p className="text-sm text-muted-foreground">当前节点暂无可安装项目。</p>}
        {groups.map(group => <section key={group.title} className="grid gap-2" aria-label={group.title}>
          {modelsOnly && <h3 className="font-semibold">{group.title}</h3>}
          {group.models.map(model => <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3" key={model.id} data-model={model.id}>
            <div className="grid min-w-0 gap-1"><strong>{modelsOnly ? preparationName(model) : actionName(model)}</strong>
              <span className="text-sm text-muted-foreground">{modelState(model)}</span></div>
            {!model.installed && <div className="flex flex-wrap gap-2">
              {autoInstall(model) && <Button variant="outline" aria-label={'自动安装' + actionName(model)} disabled={locked || !model.writable} onClick={() => download(model)}>自动安装</Button>}
              <label className={cn(buttonVariants({ variant:'outline' }), 'relative focus-within:ring-2 focus-within:ring-ring', (locked || !model.writable) && 'opacity-50')}>
                <input type="file" className="absolute inset-0 opacity-0" accept={model.id === 'htdemucs' ? '.th' : '.zip'} aria-label={'离线导入' + actionName(model)}
                  disabled={locked || !model.writable} onChange={event => {
                    const file = event.currentTarget.files?.[0]
                    event.currentTarget.value = ''
                    upload(model, file)
                  }} />离线导入
              </label>
            </div>}
          </div>)}
        </section>)}
      </section>
      {!modelsOnly && <section className="grid gap-3 border-t border-border pt-3">
        <h3 className="font-semibold">处理设备 <Badge variant="outline">{readiness.backendSelected ? `正在使用 ${backendName(node.selected)}` : '尚未通过试跑'}</Badge></h3>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={node.cpuFallback !== false} disabled={busy || modelBusy}
          onChange={event => { void setFallback(event.currentTarget.checked) }} />加速不可用时自动降级到 CPU</label>
        <p className="text-sm text-muted-foreground">{node.cpuFallback !== false ? '允许自动使用 CPU，处理可能较慢。关闭后，加速不可用的任务会失败。'
          : '已关闭 CPU 降级，加速不可用时停止处理。'}此设置也用于视频转码。</p>
        <details className="text-sm"><summary className="min-h-9">内存与存储</summary>
          <p>{node.environment.processor || node.environment.system} · {node.environment.architecture}</p>
          <p>可用内存 {bytes(node.memoryAvailableBytes)} · 工作目录剩余 {bytes(node.diskFreeBytes)}</p>
        </details>
        {visible.map(backend => <article className="grid gap-2 rounded-lg border border-border p-3" key={backend.id}>
          <div className="flex flex-wrap items-center justify-between gap-2"><strong>{backend.id === 'cpu' ? 'CPU 自动降级' : backendName(backend.id)}</strong>
            <Badge variant="outline">{node.selected === backend.id ? '使用中' : backendStates[backend.state] || backend.state}</Badge></div>
          <p className="text-sm text-muted-foreground wrap-anywhere">{backend.device?.name || '设备信息未提供'}{backend.reason && ` · ${backend.reason}`}{backend.elapsedMs && ` · 试跑 ${backend.elapsedMs} ms`}</p>
          <div className="flex flex-wrap gap-2">
            {canTest(backend.state) && <Button size="sm" variant="outline" disabled={busy || modelBusy} onClick={() => verify(backend.id)}>
              {backend.id === 'cpu' ? '验证自动降级' : backend.state === 'AVAILABLE' ? '重新试跑' : '试跑'}</Button>}
            {backend.id !== 'cpu' && backend.state === 'AVAILABLE' && node.selection !== backend.id && <Button size="sm" variant="outline" disabled={busy || modelBusy}
              onClick={() => select(backend.id)}>选用此设备</Button>}
          </div>
        </article>)}
        {!!detected.length && node.selected === 'cpu' && <p className="text-sm text-muted-foreground">加速设备暂不可用，已自动降级到 CPU。</p>}
        <p className="flex flex-wrap items-center gap-2 text-sm">{auto ? '自动选择可用设备' : '当前使用固定设备设置'}
          {!auto && <Button size="sm" variant="ghost" disabled={busy} onClick={() => select('auto')}>改为自动选择</Button>}</p>
      </section>}
      {!modelsOnly && node.separation && <section aria-label="极速与轻量伴奏" className="grid gap-3 border-t border-border pt-3">
        <h3 className="font-semibold">极速与轻量伴奏</h3>
        {['TESTING','WAITING'].includes(node.separation.operation?.state || '') && <p role="status" className="text-sm text-muted-foreground">轻量模型正在等待或进行试跑…</p>}
        {node.separation.operation?.error && <p className="text-sm text-destructive">{node.separation.operation.error}</p>}
        {node.separation.backends.filter(isRelevantBackend).map(backend => <article className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3" key={backend.id}>
          <div className="grid min-w-0 flex-1 gap-1"><strong>{backendName(backend.id)}</strong><p className="text-sm text-muted-foreground">{backend.reason}</p></div>
          <Badge variant="outline">{backendStates[backend.state] || backend.state}</Badge>
          {canTest(backend.state) && <Button size="sm" variant="outline" disabled={busy || modelBusy || ['TESTING','WAITING'].includes(node.separation?.operation?.state || '')}
            onClick={() => verify(backend.id,'AI_CLEAN')}>试跑轻量模型</Button>}
        </article>)}
      </section>}
    </>}
  </div>
}
