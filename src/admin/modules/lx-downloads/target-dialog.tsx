import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { authRequest } from '@/lib/auth'
import { message, type Status } from './api'
import { DownloadError, field, muted } from './ui'
import { WorkbenchForm } from '@/components/workbench/fields'

interface LocalSource { id: string; name: string; location: string; parserProfileId: string; scanEnabled?: boolean; scanCron?: string | null }
interface Page { items: LocalSource[]; page: number; size: number; totalElements: number }
const base = '/api/v1/media-sources'
export function TargetDialog({ target, close, restoreFocus, onSaved }: {
  target: Status['target'] | undefined; close: () => void; restoreFocus: (event: Event) => void; onSaved: () => void
}) {
  const [selectedId, setSelectedId] = useState(target?.id || '')
  const [sources, setSources] = useState<LocalSource[]>([])
  const [request, setRequest] = useState({ page: 0 })
  const [pagination, setPagination] = useState({ page: 0, hasMore: false })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [loadFailed, setLoadFailed] = useState(false)
  const pendingSave = useRef<AbortController>(null)
  const selected = sources.find(source => source.id === selectedId)
  useEffect(() => () => pendingSave.current?.abort(), [])
  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ type: 'LOCAL', page: String(request.page), size: '100' })
    setLoading(true)
    setError('')
    setLoadFailed(false)
    void authRequest<Page>(base + '?' + params, 'GET', undefined, 10000, controller.signal).then(data => {
      if (controller.signal.aborted) return
      setSources(current => request.page === 0 ? data.items : [...new Map([...current, ...data.items].map(source => [source.id, source])).values()])
      setPagination({ page: data.page, hasMore: (data.page + 1) * data.size < data.totalElements })
    }).catch(error => {
      if (!controller.signal.aborted) { setError(message(error)); setLoadFailed(true) }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [request])

  async function save() {
    if (!selected || pendingSave.current) return
    const controller = new AbortController()
    pendingSave.current = controller
    setSaving(true)
    setError('')
    try {
      const { id, name, location, parserProfileId, scanEnabled, scanCron } = selected
      await authRequest(base + '/' + encodeURIComponent(id), 'PUT', { name, type: 'LOCAL', location, parserProfileId, scanEnabled, scanCron: scanCron || undefined, useForLxDownloads: true }, 10000, controller.signal)
      if (!controller.signal.aborted) onSaved()
    } catch (error) {
      if (!controller.signal.aborted) setError(message(error))
    } finally {
      if (pendingSave.current === controller) pendingSave.current = null
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !saving) close() }}>
    <DialogContent className="sm:max-w-[600px]" showCloseButton={!saving} onInteractOutside={event => event.preventDefault()} onCloseAutoFocus={restoreFocus} aria-describedby={undefined}
      header={<DialogHeader><DialogTitle>选择下载保存位置</DialogTitle></DialogHeader>}
      footer={<>
        <Button type="button" variant="outline" disabled={saving} onClick={close}>返回</Button>
        <Button type="submit" form="download-save-location" disabled={!selected || loading || saving}>保存位置</Button>
      </>}>
      <p className={muted}>原保存位置：{target?.path || '尚未设置'}</p>
      <DownloadError error={error} retry={loadFailed ? () => setRequest({ ...request }) : undefined} />
      <WorkbenchForm id="download-save-location" className="grid min-w-0 gap-3" onSubmit={event => { event.preventDefault(); void save() }}>
        <label className="grid gap-2 text-sm">本地歌曲来源<select className={field} aria-label="下载保存来源" value={selectedId} disabled={saving || loading} onChange={event => setSelectedId(event.target.value)}>
          <option value="" disabled>选择本地歌曲来源</option>{selectedId && !selected && <option value={selectedId}>{target?.name || '当前保存位置'}</option>}{sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
        </select></label>
        {selected && <p className={muted}>新保存位置：{selected.location}</p>}
        {loading && <p role="status" className={muted}>正在读取本地歌曲来源…</p>}
        {pagination.hasMore && <Button type="button" variant="outline" disabled={loading || saving} className="justify-self-start" onClick={() => setRequest({ page: pagination.page + 1 })}>读取更多来源</Button>}
        <p className={muted}>保存前会检查实际写入能力。若原位置仍有未完成任务，请先完成或取消任务，再更换位置。</p>
        {!saving && <Link className="inline-flex min-h-11 items-center justify-self-start text-sm text-primary hover:underline" to="/library/media?add=LOCAL&download=1" onClick={close}>添加本地歌曲来源 ↗</Link>}
      </WorkbenchForm>
    </DialogContent>
  </Dialog>
}
