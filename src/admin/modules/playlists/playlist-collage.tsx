import { LibraryBig } from 'lucide-react'
import { SongCover } from '@/components/song-cover'
import { cn } from '@/lib/utils'
import type { Song } from './api'

type ArtworkSong = Pick<Song, 'id' | 'title' | 'coverPath' | 'coverVersion'>

export function PlaylistCollage({ songs, className }: { songs: ArtworkSong[]; className?: string }) {
  const tiles = songs.slice(0, 4)
  if (tiles.length > 1) while (tiles.length < 4) tiles.push(songs[tiles.length % songs.length])
  return <div className={cn('sv-playlist-collage', tiles.length > 1 && 'is-mosaic', className)} aria-hidden="true">
    {tiles.map((song, index) => <SongCover key={song.id + '-' + index} songId={song.id} title={song.title} coverVersion={song.coverVersion}
      fallbackOnly={!song.coverPath} className="size-full rounded-none" />)}
    {!tiles.length && <LibraryBig aria-hidden="true" />}
  </div>
}
