import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { classification } from './api'
import { Confirm, ErrorAlert, Modal, problem } from './controls'
import type { Tag } from './types'

export function tagCoverUrl(tag: Tag) {
  const path = tag.coverPath
  if (!path?.startsWith('/api/v1/')) return ''
  return `${path}${path.includes('?') ? '&' : '?'}v=${encodeURIComponent(tag.coverVersion ?? '')}`
}

export function TagCoverEditor({ tag, onClose, onChanged }: { tag: Tag; onClose: () => void; onChanged: (tag: Tag) => void }) {
  const [selection, setSelection] = useState<{ file: File; url: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState(false)
  const request = useRef<AbortController | null>(null)
  const preview = selection?.url || tagCoverUrl(tag)

  useEffect(() => () => { if (selection?.url) URL.revokeObjectURL(selection.url) }, [selection])
  useEffect(() => () => request.current?.abort(), [])

  function choose(file?: File) {
    if (!file || request.current) return
    setError('')
    setNote('')
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 2_000_000 || !file.size) {
      setError('请选择 2MB 以内的 JPEG 或 PNG 图片')
      return
    }
    setSelection({ file, url: URL.createObjectURL(file) })
  }
  async function write(remove: boolean) {
    if (request.current || (remove && !tag.coverVersion) || (!remove && !selection)) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    setNote('')
    try {
      const updated = remove
        ? await classification.removeCover(tag.id, tag.coverVersion!)
        : await classification.uploadCover(tag.id, tag.coverVersion || '', selection!.file, controller.signal)
      if (controller.signal.aborted) return
      setSelection(null)
      onChanged(updated)
      setNote(remove ? '封面已移除' : '分类封面已保存，电视刷新分类后可见')
    } catch (reason) { if (!controller.signal.aborted) setError(problem(reason)) }
    finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <>
    <Modal title={`${tag.name} · 分类封面`} description="选择和预览分类封面。" busy={busy} onClose={onClose}
      footer={<>
        {tag.coverVersion && <Button variant="ghost" className="text-destructive" disabled={busy} onClick={() => setConfirm(true)}>移除封面</Button>}
        <Button variant="outline" disabled={busy} onClick={onClose}>完成</Button>
        <Button disabled={busy || !selection} onClick={() => void write(false)}>保存封面</Button>
      </>}>
      <div className="relative grid aspect-video place-items-center overflow-hidden rounded-xl bg-secondary">
        {preview ? <img src={preview} alt={`${tag.name}封面预览`} className="size-full object-cover" /> : <span className="text-5xl font-semibold text-muted-foreground">{tag.name.slice(0, 2)}</span>}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 grid gap-1 bg-linear-to-t from-black/90 to-transparent p-4 pt-12 text-white"><small>分类封面预览</small><strong className="truncate text-xl">{tag.name}</strong></div>
      </div>
      <p className="text-sm text-muted-foreground">JPEG / PNG · ≤ 2 MB · ≤ 4096 × 4096 px</p>
      <label className="grid gap-2 text-sm">
        {selection ? '重新选择图片' : '选择封面图片'}
        <input type="file" aria-label="选择分类封面图片" accept="image/jpeg,image/png" disabled={busy}
          className="min-h-11 w-full rounded-lg border border-border p-1.5 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary hover:file:bg-secondary/80" onChange={event => {
            choose(event.currentTarget.files?.[0])
            event.currentTarget.value = ''
          }} />
      </label>
      {selection && <p className="text-sm text-muted-foreground wrap-anywhere">{selection.file.name} · {Math.ceil(selection.file.size / 1024)} KB · 尚未保存</p>}
      {note && <p className="text-sm text-primary" role="status">{note}</p>}
      <ErrorAlert error={error} />
    </Modal>
    {confirm && <Confirm value={{ title: '移除分类封面', description: '移除后电视将显示默认分类卡片，歌曲分类不受影响。', label: '移除封面', run: () => void write(true) }} onClose={() => setConfirm(false)} />}
  </>
}
