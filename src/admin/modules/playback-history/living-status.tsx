import { ArrowUpRight, Download, Mic, Monitor } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { authRequest } from '@/lib/auth'
import { useVisiblePolling } from '../../use-visible-polling'
import './living.css'

type Television = { deviceId: string; deviceName: string; acceptingRequests: boolean }

export function LivingTelevisionStatus() {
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
  }, 15_000, String(attempt))
  const label = failed ? '电视状态暂不可用' : !devices ? '正在读取客厅状态…' : devices.length === 0
    ? '暂无开场电视' : devices.length === 1 ? devices[0].deviceName + ' 在线' : devices.length + ' 台电视在线'
  return <div className="sv-living-status" role="status">
    <Monitor size={16} aria-hidden="true" />
    {!!devices?.length && !failed && <i aria-hidden="true" />}
    <span title={label}>{label}</span>
    {failed && <button type="button" onClick={() => setAttempt(value => value + 1)}>重试</button>}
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
