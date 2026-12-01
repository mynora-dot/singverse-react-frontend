import { useState, type RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { ErrorAlert, Modal } from './shared'
import { artistTypes, type Artist } from './types'

interface MergeArtistsDialogProps {
  selected: Artist[]
  busy: boolean
  error: { message: string; stale: boolean } | null
  resultButton: RefObject<HTMLButtonElement | null>
  usableImage: (artist: Artist) => string
  onImageError: (url: string) => void
  onClose: () => void
  onMerge: (target: Artist) => void
}

const description = '保留所选歌手的名称、分类和图片。其他歌手的曲目将归入该档案，原名会成为可搜索的别名。'

export function MergeArtistsDialog({ selected, busy, error, resultButton, usableImage, onImageError, onClose, onMerge }: MergeArtistsDialogProps) {
  const [targetId, setTargetId] = useState('')
  const target = selected.find(artist => artist.id === targetId)

  return <Modal title="合并歌手" description={description} busy={busy} fallbackFocus={resultButton} onClose={onClose} footer={<>
    <Button variant="outline" disabled={busy} onClick={onClose}>取消</Button>
    <Button variant="destructive-outline" disabled={!target || busy || error?.stale}
      onClick={() => { if (target) onMerge(target) }}>{busy ? '正在合并…' : '确认合并'}</Button>
  </>}>
    <p className="text-sm text-muted-foreground">{description}</p>
    <ErrorAlert error={error?.message || ''} />
    <fieldset className="grid min-w-0 gap-2" disabled={busy || error?.stale}>
      <legend className="mb-2 text-sm font-semibold">选择要保留的歌手</legend>
      {selected.map(artist => {
        const image = usableImage(artist)
        return <label key={artist.id} className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-lg border border-border p-2 has-[:checked]:border-primary has-[:checked]:bg-secondary">
          <input type="radio" name="artist-merge-target" className="size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" checked={targetId === artist.id}
            onChange={() => setTargetId(artist.id)} />
          <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-sm font-semibold" aria-hidden="true">
            {image ? <img src={image} loading="lazy" alt="" className="size-full object-cover" onError={() => onImageError(image)} /> : artist.name.slice(0, 2)}
          </span>
          <span className="grid min-w-0 gap-0.5 text-sm">
            <span className="font-semibold wrap-anywhere">{artist.name}</span>
            <span className="text-muted-foreground">{artistTypes[artist.type]} · {artist.count ?? 0} 首</span>
          </span>
        </label>
      })}
    </fieldset>
  </Modal>
}
