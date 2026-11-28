import { useEffect, useRef, useState } from 'react'
import { detailsApi } from '../modules/song-detail/api'
import { toPlayerSong, useAdminPlayer } from './admin-player'

/** Play a history or catalog item whose lightweight response omits the media path. */
export function usePlaySongById() {
  const { play } = useAdminPlayer()
  const request = useRef<AbortController>(null)
  const [loadingId, setLoadingId] = useState('')
  const [error, setError] = useState('')
  useEffect(() => () => request.current?.abort(), [])

  async function playById(id: string) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    setLoadingId(id)
    setError('')
    try {
      const { song } = await detailsApi.load(id, signal)
      if (!signal.aborted) play(toPlayerSong(song))
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : '歌曲暂时无法播放')
    } finally {
      if (request.current === controller) request.current = null
      if (!signal.aborted) setLoadingId('')
    }
  }
  return { playById, loadingId, error }
}
