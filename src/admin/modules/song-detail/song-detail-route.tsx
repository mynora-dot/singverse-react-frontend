import { lazy, Suspense, useEffect, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { toPlayerSong, useAdminPlayer } from '../../player/admin-player'
import { listSongTags, type MediaSong, type SongTag } from '../../songs-api'
import { detailsApi } from './api'
import { SongDetailDialog } from './song-detail-dialog'

const ClassificationEditor = lazy(async () => ({ default: (await import('../classification')).ClassificationEditor }))

export function SongDetailRoute({ songId, listed, opener, initialTab, onClose, onApplied }: {
  songId: string; listed?: MediaSong; opener?: HTMLElement; initialTab?: string
  onClose: () => void; onApplied?: (song: MediaSong) => void
}) {
  return <SongDetails key={songId} songId={songId} listed={listed} opener={opener} initialTab={initialTab} onClose={onClose} onApplied={onApplied} />
}

function SongDetails({ songId, listed, opener, initialTab, onClose, onApplied }: Parameters<typeof SongDetailRoute>[0]) {
  const { play } = useAdminPlayer()
  const [song, setSong] = useState<MediaSong | undefined>(listed)
  const [tags, setTags] = useState<SongTag[]>([])
  const [loadError, setLoadError] = useState('')
  const [classifying, setClassifying] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLoadError('')
    void detailsApi.load(songId, signal).then(result => {
      if (!signal.aborted) setSong(result.song)
    }, reason => { if (!signal.aborted) setLoadError(reason instanceof Error ? reason.message : '读取歌曲失败') })
    void listSongTags(signal).then(items => { if (!signal.aborted) setTags(items) }, () => {})
    return () => controller.abort()
  }, [songId, attempt])

  if (!song) return loadError ? <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2">
    {loadError}<Button type="button" variant="ghost" size="sm" onClick={() => setAttempt(value => value + 1)}>重试</Button>
    <Button type="button" variant="ghost" size="sm" onClick={onClose}>关闭</Button>
  </AlertDescription></Alert> : <p role="status" className="text-sm text-muted-foreground">正在读取歌曲详情…</p>

  function apply(updated: MediaSong) {
    setSong(updated)
    onApplied?.(updated)
  }

  return <>
    <SongDetailDialog song={song} tags={tags} opener={opener} initialTab={initialTab} onClose={onClose} onPlay={() => play(toPlayerSong(song))}
      onClassify={() => setClassifying(true)} onApplied={apply} />
    {classifying && <Suspense fallback={null}>
      <ClassificationEditor songIds={[song.id]} onClose={() => setClassifying(false)} onChanged={states => {
        const updated = states.find(item => item.songId === song.id)
        if (updated) apply({ ...song, classification: updated })
      }} />
    </Suspense>}
  </>
}
