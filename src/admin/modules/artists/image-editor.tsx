import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { artists } from './api'
import { Confirm, ErrorAlert, Modal, imageUrl, problem } from './shared'
import type { Artist, ImageKind } from './types'

export function ArtistImageEditor({ artist, kind, onChanged, onClose }: {
  artist: Artist; kind: ImageKind; onChanged: (artist: Artist) => void; onClose: () => void
}) {
  const [selection, setSelection] = useState<{ file: File; url: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [reloaded, setReloaded] = useState(false)
  const request = useRef<AbortController | null>(null)
  const name = kind === 'portrait' ? '头像' : '背景图'
  const version = artist[`${kind}Version`]
  const savedUrl = imageUrl(artist, kind)
  const url = selection?.url || savedUrl
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => () => { if (selection?.url) URL.revokeObjectURL(selection.url) }, [selection])

  function choose(file?: File) {
    if (!file || request.current) return
    setNotice('')
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 2_000_000 || !file.size) {
      setError('请选择 2MB 以内的 JPEG 或 PNG 图片')
      return
    }
    setError('')
    setSelection({ file, url: URL.createObjectURL(file) })
  }
  async function perform(action: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setNotice('')
    setError('')
    try { await action(controller.signal) }
    catch (reason) {
      if (!controller.signal.aborted) {
        setError(problem(reason))
        if (reason instanceof ApiError && reason.status === 409 && reason.message === '图片已变化，请刷新歌手资料后重试') {
          setConflict(true)
          setReloaded(false)
        }
      }
    }
    finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  function write(remove: boolean) {
    if (conflict || (remove && !version) || (!remove && !selection)) return
    void perform(async signal => {
      const result = remove ? await artists.removeImage(artist.id, kind, version!) : await artists.upload(artist.id, kind, version ?? '', selection!.file, signal)
      if (signal.aborted) return
      setSelection(null)
      onChanged(result)
      setReloaded(false)
      setNotice(remove ? '图片已移除' : '歌手图片已保存，电视刷新歌手页后可见')
    })
  }
  function reload() {
    void perform(async signal => {
      const latest = await artists.get(artist.id, signal)
      if (signal.aborted) return
      onChanged(latest)
      setConflict(false)
      setReloaded(true)
    })
  }

  return <>
    <Modal title={`${artist.name} · ${name}`} description="选择和预览歌手图片。" busy={busy} onClose={onClose} className="sm:max-w-[600px]" footer={<>
        {version && <Button variant="destructive-outline" disabled={busy || conflict} onClick={() => setConfirm(true)}>移除图片</Button>}
        {conflict && <Button variant="outline" disabled={busy} onClick={reload}>读取当前图片</Button>}
        <Button variant="outline" disabled={busy} onClick={onClose}>完成</Button>
        <Button disabled={busy || conflict || !selection} onClick={() => write(false)}>保存图片</Button>
      </>}>
      <div className={cn('relative grid w-full place-items-center overflow-hidden rounded-xl bg-secondary', kind === 'portrait' ? 'mx-auto aspect-square max-w-80' : 'aspect-video')}>
        {url ? <img src={url} alt={`${artist.name}图片预览`} className="size-full object-cover" /> : <span className="text-5xl font-semibold text-muted-foreground">{artist.name.slice(0, 2)}</span>}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 grid gap-1 bg-linear-to-t from-black/90 to-transparent p-4 pt-12 text-white"><small>{name}预览</small><strong className="truncate text-xl">{artist.name}</strong></div>
      </div>
      <p className="text-sm text-muted-foreground">JPEG / PNG · ≤ 2 MB · ≤ 4096 × 4096 px</p>
      <label className="grid gap-2 text-sm">
        {selection ? '重新选择图片' : '选择图片'}
        <input type="file" aria-label="选择歌手图片" accept="image/jpeg,image/png" disabled={busy}
          className="min-h-11 w-full rounded-lg border border-border p-1.5 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary hover:file:bg-secondary/80" onChange={event => {
            choose(event.currentTarget.files?.[0])
            event.currentTarget.value = ''
          }} />
      </label>
      {selection && <p className="text-sm text-muted-foreground wrap-anywhere">{selection.file.name} · {Math.ceil(selection.file.size / 1024)} KB · 尚未保存</p>}
      {reloaded && <div className="grid gap-2 rounded-md border border-border p-3 text-sm">
        <p role="status">已读取当前{name}，请核对后操作。</p>
        {selection && (savedUrl ? <img src={savedUrl} alt={`当前保存的${name}`} className="max-h-32 rounded-sm object-contain" /> : <p>当前没有{name}</p>)}
      </div>}
      {notice && <p className="text-sm text-primary" role="status">{notice}</p>}
      <ErrorAlert error={error} />
    </Modal>
    {confirm && <Confirm value={{ title: '移除歌手图片', text: '移除后电视将显示默认歌手样式，歌曲关联不受影响。', approve: '移除图片', cancel: '保留', action: () => write(true) }} onClose={() => setConfirm(false)} />}
  </>
}
