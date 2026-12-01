import { Check, FolderOpen, LoaderCircle, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { media, type MediaSource } from '../media-library/api'
import { AcquireMenu } from './acquire-menu'
import { message } from './api'
import { useAcquireWorkspace } from './workspace-context'

export function TargetMenu({ onError }: { onError: (error: string) => void }) {
  const { popup, status, refreshStatus } = useAcquireWorkspace()
  const open = popup === 'directory'
  const target = status?.target
  const [sources, setSources] = useState<MediaSource[]>([])
  const [page, setPage] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState('')
  const pendingSave = useRef<AbortController>(null)

  useEffect(() => () => { pendingSave.current?.abort(); pendingSave.current = null }, [])
  useEffect(() => {
    if (!open) return
    const request = new AbortController()
    setLoading(true)
    setLoadError('')
    void media.list(page, 100, { q: '', type: 'LOCAL', profileId: '' }, request.signal).then(result => {
      if (request.signal.aborted) return
      setSources(current => page === 0 ? result.items : [...new Map([...current, ...result.items].map(item => [item.id, item])).values()])
      setHasMore((result.page + 1) * result.size < result.totalElements)
    }).catch(error => {
      if (!request.signal.aborted) setLoadError(message(error))
    }).finally(() => { if (!request.signal.aborted) setLoading(false) })
    return () => request.abort()
  }, [attempt, open, page])
  useEffect(() => { if (!open) setPage(0) }, [open])

  async function select(source: MediaSource, close: () => void) {
    if (pendingSave.current) return
    if (source.id === target?.id && target.ready) { close(); return }
    const request = new AbortController()
    pendingSave.current = request
    setSaving(source.id)
    onError('')
    try {
      const { id, name, type, location, parserProfileId, scanEnabled, scanCron } = await media.get(source.id, request.signal)
      if (type !== 'LOCAL') throw new Error('仅支持本地目录')
      await media.save({ name, type, location, parserProfileId, scanEnabled, scanCron: scanCron || undefined, useForLxDownloads: true }, id, request.signal)
      if (!request.signal.aborted) {
        await refreshStatus(true)
        if (!request.signal.aborted) close()
      }
    } catch (error) {
      if (!request.signal.aborted) onError(message(error))
    } finally {
      if (pendingSave.current === request) pendingSave.current = null
      if (!request.signal.aborted) setSaving('')
    }
  }

  return <AcquireMenu kind="directory" label={target?.name ? `下载目录：${target.name}` : '下载目录'} title={target?.path ?? undefined} loading={loading || !!saving}
    value={<><FolderOpen className="size-4 text-muted-foreground" aria-hidden="true" /><span className="truncate">{target?.name || '下载目录'}</span></>}>
    {close => <>
      {sources.map(source => <button key={source.id} type="button" role="menuitemradio" tabIndex={-1} title={source.location}
        aria-checked={source.id === target?.id} disabled={!!saving} onClick={() => void select(source, close)}>
        <FolderOpen className="size-4" aria-hidden="true" />
        <span className="sv-acquire-directory-copy"><strong>{source.name}</strong><small>{source.location}</small></span>
        {source.id === saving ? <LoaderCircle className="size-4 motion-safe:animate-spin" aria-label="保存中" />
          : source.id === target?.id && <Check className="size-4" aria-hidden="true" />}
      </button>)}
      {loading && <p role="status">读取中…</p>}
      {loadError && <><p role="alert" className="text-destructive">{loadError}</p><button type="button" role="menuitem" tabIndex={-1}
        disabled={!!saving} onClick={() => setAttempt(value => value + 1)}>重试</button></>}
      {!loading && !loadError && !sources.length && <p>暂无目录</p>}
      {hasMore && !loadError && <button type="button" role="menuitem" tabIndex={-1} disabled={loading || !!saving} onClick={() => setPage(value => value + 1)}>更多目录</button>}
      <Link to="/library/media?add=LOCAL&download=1" role="menuitem" tabIndex={-1} onClick={close}><Plus className="size-4" aria-hidden="true" />添加目录</Link>
    </>}
  </AcquireMenu>
}
