import { ArrowUpRight, Download, Mic, Monitor } from 'lucide-react'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { authRequest } from '@/lib/auth'
import { useVisiblePolling } from '../../use-visible-polling'
import './living.css'

type Television = { deviceId: string; deviceName: string; acceptingRequests: boolean }
const TelevisionContext = createContext<{ devices?: Television[]; failed: boolean; retry: () => void }>({ failed: false, retry: () => {} })

export function LivingTelevisionProvider({ scope, children }: { scope?: string; children: ReactNode }) {
  const [devices, setDevices] = useState<Television[]>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useVisiblePolling(async signal => {
    try {
      const { items } = await authRequest<{ items: Television[] }>('/api/v1/admin/party/televisions', 'GET', undefined, 10000, signal)
      if (!signal.aborted) {
        setDevices(items)
        setFailed(false)
      }
    } catch {
      if (!signal.aborted) setFailed(true)
    }
  }, 15_000, scope === undefined ? undefined : scope + ':' + attempt)
  return <TelevisionContext value={{ devices, failed, retry: () => setAttempt(value => value + 1) }}>{children}</TelevisionContext>
}

export function useLivingTelevisions() { return useContext(TelevisionContext) }

export function LivingTelevisionStatus({ detailed = false }: { detailed?: boolean }) {
  const { devices, failed, retry: reload } = useLivingTelevisions()
  const label = failed ? '电视状态暂不可用' : !devices ? '正在读取客厅状态…' : devices.length === 0
    ? '暂无开场电视' : devices.length === 1 ? devices[0].deviceName + ' 在线' : devices.length + ' 台电视在线'
  const retry = failed && <button type="button" onClick={reload}>重试</button>
  if (detailed) {
    const accepting = devices?.filter(device => device.acceptingRequests).length ?? 0
    const tone = failed || (devices?.length && !accepting) ? 'warning' : accepting ? 'success' : 'neutral'
    const hint = failed || !devices ? '' : devices.length === 0 ? '电视端开场后即可点歌'
      : accepting === 0 ? '点歌已暂停' : devices.length === 1 ? '可以点歌' : accepting + ' 台可点歌'
    return <div className="sv-living-status-detail" data-tone={tone}>
      <div role="status">
        <strong title={label}><i aria-hidden="true" />{label}</strong>
        {hint && <small>{hint}</small>}
      </div>
      {retry}
    </div>
  }
  return <div className="sv-living-status" role="status">
    <Monitor size={16} aria-hidden="true" />
    {!!devices?.length && !failed && <i aria-hidden="true" />}
    <span title={label}>{label}</span>
    {retry}
  </div>
}


export function LivingCenterBanner() {
  return <section className="sv-living-banner" aria-label="客厅连接状态">
    <div className="flex min-w-0 items-center gap-3">
      <span className="sv-living-mark"><Monitor aria-hidden="true" /></span>
      <div className="min-w-0"><h2>家庭客厅大屏</h2><LivingTelevisionStatus /></div>
    </div>
    <div className="flex flex-wrap gap-2">
      <Button asChild size="sm" variant="secondary"><a href="/party/" target="_blank" rel="noopener"><Mic aria-hidden="true" />亲友点歌<ArrowUpRight aria-hidden="true" /></a></Button>
      <Button asChild size="sm" variant="outline"><a href="/downloads/" target="_blank" rel="noopener"><Download aria-hidden="true" />家庭安装包<ArrowUpRight aria-hidden="true" /></a></Button>
    </div>
  </section>
}
