import { useEffect, type RefObject } from 'react'
import { useAdminPlayer } from './admin-player'
import type { PlayerSong, PlayerVolume } from './playback-controller'

/** Compatibility for callers that still request playback by mounting the former dialog. */
export function SongPlayerDialog({ song }: {
  song: PlayerSong; sound: RefObject<PlayerVolume | undefined>; opener?: HTMLElement; onClose: () => void
}) {
  const { play } = useAdminPlayer()
  useEffect(() => { play(song) }, [play, song])
  return null
}
