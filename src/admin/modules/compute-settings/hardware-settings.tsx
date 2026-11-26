import { useEffect, useRef, useState } from 'react'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ApiError, authRequest } from '@/lib/auth'
import { field } from './compute-drawer'
import { currentVideoBackend, videoChoices, videoBackendName, type EncoderCapability, type HardwareSettingsValue, type HardwareTestResult } from './hardware'

const endpoint = '/api/v1/transcoding/hardware-settings'
const tests = (item: EncoderCapability) => [
  { label: '硬解', verified: item.decodeAcceleration }, { label: '零拷贝', verified: item.zeroCopy },
  { label: 'GPU 色调映射', verified: item.toneMappingAcceleration },
]
const codecs = (item: EncoderCapability) => Object.entries(item.codecs).filter(([,codec]) => codec.samplePassed).map(([name]) => name.toUpperCase())

export function HardwareSettings({ hideFallback, onBusy, onChanged }: {
  hideFallback?: boolean; onBusy: (value: boolean) => void; onChanged: (value: HardwareSettingsValue, refreshAudio: boolean) => void
}) {
  const [settings, setSettings] = useState<HardwareSettingsValue>()
  const [backend, setBackend] = useState('deployment')
  const [cpuFallback, setFallback] = useState(true)
  const [result, setResult] = useState<HardwareTestResult>()
  const [capabilities, setCapabilities] = useState<EncoderCapability[]>()
  const [settingsStale, setSettingsStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const active = useRef(true)
  const pending = useRef(false)
  const detected = settings?.detectedBackends
  const choices = videoChoices.filter(item => ['deployment','auto'].includes(item.value) || (item.value === 'software' ? !detected?.length : detected?.includes(item.value)))
  const unavailable = !choices.some(item => item.value === backend)
  const observed = capabilities?.filter(item => item.backend !== 'software' && codecs(item).length).map(item => item.backend) ?? []
  const available = capabilities?.filter(item => item.backend === 'software'
    ? !detected?.length && !observed.length && (item.installed || codecs(item).length > 0)
    : detected?.includes(item.backend) || observed.includes(item.backend))
    .sort((a,b) => Number(b.backend === settings?.effectiveBackend) - Number(a.backend === settings?.effectiveBackend))

  useEffect(() => {
    active.current = true
    let mounted = true
    queueMicrotask(() => { if (mounted) load() })
    return () => { mounted = false; active.current = false; if (pending.current) onBusy(false) }
  }, [])

  async function run(task: () => Promise<void>, fallback: string) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    onBusy(true)
    setError('')
    try { await task() }
    catch (cause) { if (active.current) setError(cause instanceof Error ? cause.message : fallback) }
    finally {
      pending.current = false
      if (active.current) { setBusy(false); onBusy(false) }
    }
  }
  function accept(value: HardwareSettingsValue) {
    setSettings(value)
    setFallback(value.cpuFallback !== false)
    setSettingsStale(false)
  }
  async function readSettings(keepSelection = false) {
    const value = await authRequest<HardwareSettingsValue>(endpoint)
    if (!active.current) return
    if (!keepSelection) setBackend(value.backend)
    accept(value)
    onChanged(value, keepSelection)
  }
  function load(keepSelection = false) {
    setResult(undefined)
    setSaved(false)
    void run(() => readSettings(keepSelection), '读取硬件设置失败')
  }
  function test() {
    setResult(undefined)
    setSaved(false)
    void run(async () => {
      const value = await authRequest<HardwareTestResult>(endpoint + '/test','POST',{backend},45000)
      if (active.current) setResult(value)
    }, '测试失败')
  }
  function inspect() {
    void run(async () => {
      const value = await authRequest<{ backends: EncoderCapability[] }>('/api/v1/transcoding/capabilities','GET',undefined,60000)
      if (!active.current) return
      setCapabilities(value.backends)
      setSettingsStale(true)
      await readSettings(true)
    }, '探测失败')
  }
  function save() {
    if (!settings || settingsStale) return
    setSaved(false)
    void run(async () => {
      try {
        const value = await authRequest<HardwareSettingsValue>(endpoint,'POST',{ backend, revision:settings.revision, cpuFallback },45000)
        if (active.current) { setBackend(value.backend); accept(value); setSaved(true); onChanged(value, true) }
      } catch (cause) {
        if (active.current && cause instanceof ApiError && cause.status === 409) setSettingsStale(true)
        throw cause
      }
    }, '保存失败')
  }

  return <section className="grid min-w-0 gap-4" aria-label="转码与硬件加速" aria-busy={busy}>
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
      <h2 className="font-semibold">转码与硬件加速</h2>
      {settings && <Button size="sm" variant="ghost" disabled={busy} onClick={() => load(settingsStale)}>{settingsStale ? '重试读取硬件设置' : '重新读取设置'}</Button>}
    </header>
    {!settings ? <Button variant="outline" className="justify-self-start" disabled={busy} onClick={() => load()}>读取硬件加速设置</Button> : <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-2 text-sm">硬件加速方式<select className={field} aria-label="硬件加速方式" value={backend} disabled={busy}
          onChange={event => { setBackend(event.currentTarget.value); setResult(undefined); setSaved(false) }}>
          {unavailable && <option value={backend} disabled>{backend === 'software' ? '原 CPU 设置（请重新选择）' : '已配置方式未检测到'}</option>}
          {choices.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
        </select></label>
        <aside className="grid min-w-0 gap-1 rounded-lg bg-muted p-3 text-sm">
          <span className="text-muted-foreground">当前生效</span><strong>{currentVideoBackend(settings)}</strong>
          <small className="text-muted-foreground">{!detected ? '尚未确认硬件，请展开编码能力详情检测'
            : detected.length ? `检测到：${detected.map(videoBackendName).join('、')}` : '未检测到加速硬件'}</small>
        </aside>
      </div>
      {!hideFallback && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cpuFallback} disabled={busy || !settings.writable}
        onChange={event => { setFallback(event.currentTarget.checked); setSaved(false) }} />视频与伴奏加速不可用时使用 CPU</label>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || settingsStale || !settings.writable || unavailable} onClick={save}>保存硬件加速设置</Button>
        <Button variant="outline" disabled={busy || unavailable} onClick={test}>测试所选方式</Button>
      </div>
      {!settings.writable && <Alert><AlertTitle>计算服务尚未配置转码缓存目录，请先完成部署配置。</AlertTitle></Alert>}
      {result && <p className="rounded-lg bg-muted p-3 text-sm" role="status">{result.passed ? `测试通过：${videoBackendName(result.backend)}` : '测试未通过，请检查驱动、系统支持及设备权限'}
        {result.passed && !result.hardware && ' · 当前使用 CPU 软件编码'} · {result.elapsedMs} ms</p>}
      {saved && <p role="status" className="text-sm">硬件加速设置已保存。</p>}
      <details className="border-t border-border pt-3" aria-label="节点编码能力"><summary className="min-h-9">编码能力详情</summary>
        <div className="grid gap-4">
          <Button variant="outline" className="justify-self-start" disabled={busy} onClick={inspect}>检测当前硬件</Button>
          {available && (available.length ? <div className="overflow-x-auto">
            <table className="w-full min-w-[30rem] text-left text-sm">
              <thead><tr className="bg-muted">{['加速方式','编码测试通过','素材验证'].map(title => <th key={title} scope="col" className="p-2 font-medium">{title}</th>)}</tr></thead>
              <tbody>{available.map(item => <tr key={item.backend} className="border-b border-border">
                <th scope="row" className="p-2 text-left align-top"><span>{videoBackendName(item.backend)}</span>
                  {item.backend === settings.effectiveBackend && <Badge variant="outline">当前使用</Badge>}
                  <p className="text-xs font-normal text-muted-foreground">{codecs(item).length ? '可用' : item.installed ? '已安装 · 测试未通过' : '已检测到设备 · 编码器未安装'}</p></th>
                <td className="p-2 align-top">{codecs(item).length ? codecs(item).join('、') : '暂无通过的编码'}</td>
                <td className="p-2 align-top">{item.backend === 'software' ? 'CPU 软件处理' : tests(item).map(stage => <p key={stage.label}>{stage.label} · {stage.verified ? '已验证' : '待验证'}</p>)}</td>
              </tr>)}</tbody>
            </table>
          </div> : <p className="text-sm text-muted-foreground">当前节点没有通过安装检查的编码方式，请检查媒体工具与驱动。</p>)}
        </div>
      </details>
    </>}
    {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
  </section>
}
