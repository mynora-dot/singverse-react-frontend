import { ArrowRight, Music2 } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { useAdminPlayerClock } from '../../player/admin-player'
import { lyricPreview } from '../song-review/lyrics'
import type { Lyrics } from './api'

type Line = { time: number; text: string }
const scrollbox = 'relative max-h-56 overflow-auto rounded-xl bg-muted/40 px-4 py-3.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere'

function timedLines(lyrics: Lyrics): Line[] {
  if (lyrics.timing === 'milliseconds') {
    return (lyrics.lines ?? []).filter(line => Number.isFinite(line.time)).sort((a, b) => a.time - b.time)
  }
  if (lyrics.timing !== 'lrc' || !lyrics.text) return []
  const offset = Number(lyrics.text.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] ?? 0)
  const stamp = /\[(\d{1,3}):(\d{2})(?:[.,:](\d{1,3}))?\]/g
  return lyrics.text.split(/\r?\n/).flatMap(line => {
    const timestamps = [...line.matchAll(stamp)]
    const text = line.replace(stamp, '').trim()
    return timestamps.map(([, min, sec, fraction]) => ({
      time: Math.max(0, Number(min) * 60_000 + Number(sec) * 1000 + Number((fraction ?? '').padEnd(3, '0')) - offset),
      text,
    }))
  }).sort((a, b) => a.time - b.time)
}

function TimedLyrics({ songId, lines }: { songId: string; lines: Line[] }) {
  const clock = useAdminPlayerClock()
  let active = -1
  if (clock.songId === songId) {
    const elapsed = clock.seconds * 1000
    while (active + 1 < lines.length && lines[active + 1].time <= elapsed) active++
  }
  const list = useRef<HTMLOListElement>(null)
  const line = useRef<HTMLLIElement>(null)

  useEffect(() => {
    if (!list.current || !line.current || active < 0) return
    list.current.scrollTop = line.current.offsetTop - (list.current.clientHeight - line.current.offsetHeight) / 2
  }, [active])

  return <ol ref={list} className={scrollbox} tabIndex={0} aria-label="歌词内容">
    {lines.map(({ time, text }, index) => <li key={`${time}:${index}`} ref={index === active ? line : undefined}
      aria-current={active >= 0 && time === lines[active].time ? 'true' : undefined}
      className="min-h-[1lh] aria-[current=true]:font-semibold aria-[current=true]:text-primary">{text}</li>)}
  </ol>
}

export function SongLyrics({ songId, lyrics, warning, onMatch }: { songId: string; lyrics?: Lyrics | null; warning?: boolean; onMatch?: () => void }) {
  const lines = useMemo(() => lyrics ? timedLines(lyrics) : [], [lyrics])
  const text = lyrics && lyricPreview({ ...lyrics, timing: lyrics.timing ?? 'none' })
  const hasLyrics = lines.length > 0 || !!text

  if (!hasLyrics) {
    return (
      <section aria-label="歌曲歌词" className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-(--border-subtle) bg-card/80 px-4 py-3 shadow-(--shadow-xs)">
        <div className="flex min-w-0 items-center gap-2.5 text-sm text-muted-foreground">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-secondary text-primary">
            <Music2 className="size-4" aria-hidden="true" />
          </span>
          <span className="truncate">{warning ? '歌词资源暂不可读' : '暂无歌词'}</span>
        </div>
        {onMatch && (
          <Button type="button" size="sm" variant="ghost" className="shrink-0 text-primary" onClick={onMatch}>
            匹配歌词<ArrowRight className="size-3.5" aria-hidden="true" />
          </Button>
        )}
      </section>
    )
  }

  return (
    <section className="grid min-w-0 gap-2.5 rounded-2xl border border-(--border-subtle) bg-card/86 p-4 shadow-(--shadow-xs)" aria-label="歌曲歌词">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Music2 className="size-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold">歌词</h3>
        </div>
        {(lines.length > 0 || text && lyrics?.timing === 'mpeg-frames') && (
          <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-primary">同步歌词</span>
        )}
      </div>
      {lines.length > 0 ? <TimedLyrics songId={songId} lines={lines} /> : <p className={scrollbox} tabIndex={0} aria-label="歌词内容">{text}</p>}
    </section>
  )
}
