import { useEffect, useMemo, useRef } from 'react'
import { useAdminPlayerClock } from '../../player/admin-player'
import { lyricPreview } from '../song-review/lyrics'
import type { Lyrics } from './api'

type Line = { time: number; text: string }
const scrollbox = 'relative max-h-48 overflow-auto rounded-md bg-muted p-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere'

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

export function SongLyrics({ songId, lyrics, warning }: { songId: string; lyrics?: Lyrics | null; warning?: boolean }) {
  const lines = useMemo(() => lyrics ? timedLines(lyrics) : [], [lyrics])
  const text = lyrics && lyricPreview({ ...lyrics, timing: lyrics.timing ?? 'none' })
  return <section className="grid min-w-0 gap-2 border-t border-border pt-2.5" aria-label="歌曲歌词">
    <div className="flex items-baseline gap-2"><h3 className="font-semibold">歌词</h3>
      {(lines.length > 0 || text && lyrics?.timing === 'mpeg-frames') && <span className="text-xs text-muted-foreground">同步歌词</span>}
    </div>
    {lines.length > 0 ? <TimedLyrics songId={songId} lines={lines} /> : text ?
      <p className={scrollbox} tabIndex={0} aria-label="歌词内容">{text}</p> :
      <p className="text-sm text-muted-foreground">{warning ? '本机歌词资源暂时无法读取' : '暂无可显示的歌词'}</p>}
  </section>
}
