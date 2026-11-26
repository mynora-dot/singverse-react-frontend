import { useId, useState } from 'react'
import type { Item, Song } from './api'
import { SongArtwork } from './artwork'
import { PartyIcon } from './icon'
import type { PartySession } from './session'

export function SongRow({ song, token, favorite, favoriteDisabled, addDisabled, onDetail, onFavorite, onAdd }: {
  song: Song
  token?: string
  favorite: boolean
  favoriteDisabled: boolean
  addDisabled: boolean
  onDetail: (song: Song) => void
  onFavorite: (song: Song) => void
  onAdd: (song: Song) => void
}) {
  const creditsId = useId()
  return <article className={song.available === false ? 'song-row unavailable' : 'song-row'}>
    <button className="song-open" aria-label={`${song.title}，歌曲详情`} aria-describedby={creditsId} onClick={() => onDetail(song)}>
      <SongArtwork song={song} token={token} />
      <span className="song-meta">
        <span className="song-title">{song.title}</span>
        <span id={creditsId} className="song-artist">{song.artists?.join(' / ') || '歌手未知'}{song.album && ` · ${song.album}`}</span>
        {song.available === false && <span className="unavailable-note">来源不可用，暂时无法点唱</span>}
      </span>
    </button>
    <button className={favorite ? 'icon-btn favorite saved' : 'icon-btn favorite'}
      aria-label={`${favorite ? '取消家庭收藏' : '加入家庭收藏'} ${song.title}`}
      aria-describedby={creditsId} aria-pressed={favorite} disabled={favoriteDisabled} onClick={() => onFavorite(song)}>
      <PartyIcon name="heart" />
    </button>
    <button className="add-song" aria-label={`点歌 ${song.title}`} aria-describedby={creditsId} disabled={addDisabled || song.available === false}
      onClick={() => onAdd(song)}><span><PartyIcon name="plus" />点歌</span></button>
  </article>
}

export function PartyQueue({ session, onPriority, onRemove, onShuffle, onDetail }: {
  session: PartySession
  onPriority: (item: Item) => void
  onRemove: (item: Item) => void
  onShuffle: () => void
  onDetail: (item: Item) => void
}) {
  const [mine, setMine] = useState(false)
  const { state, current, waiting } = session
  const { snapshot, credential } = state
  const items = waiting.map((item, index) => ({ ...item, position: index + 1 })).filter(item => !mine || item.ownerId === snapshot?.actorId)
  const disabled = state.busy || !state.online || !!state.pending || snapshot?.status !== 'ACTIVE'
  const active = current && !['ENDED', 'IDLE', 'ERROR'].includes(snapshot?.playback?.state ?? 'IDLE')
  function open(item: Item) {
    return <button className="song-open" onClick={() => onDetail(item)}>
      <SongArtwork song={item.song} token={credential?.token} />
      <span className="song-meta">
        <strong className="song-title">{item.song.title}</strong>
        <span className="song-artist">{item.ownerName}点的 {item.priority && <span className="priority-label">下一首优先</span>}</span>
      </span>
    </button>
  }
  return <section>
    <div className="page-intro"><h1>大家的已点</h1><p>每人一首轮流唱，各自的歌按点歌顺序。</p></div>
    {active && <div className="current-queue">
      <span className="pill">{snapshot?.playback?.state === 'PAUSED' ? '已暂停' : '正在唱'}</span>
      {open(current)}
    </div>}
    <div className="queue-tools">
      <div className="segmented">
        <button className={!mine ? 'active' : undefined} onClick={() => setMine(false)}>全部 {waiting.length}</button>
        <button className={mine ? 'active' : undefined} onClick={() => setMine(true)}>我点的</button>
      </div>
      <button className="text-button shuffle" disabled={disabled || snapshot?.queuePolicy !== 'FAIR' || waiting.length < 2} onClick={onShuffle}>
        <PartyIcon name="shuffle" />公平打乱
      </button>
    </div>
    {snapshot?.queuePolicy !== 'FAIR' ? <p className="helper">电视升级后，启用按人轮流。</p>
      : <p className="helper queue-helper">公平打乱只调整亲友的轮转顺序；插队只占一个下一首优先位。</p>}
    <h2 className="next-title">接下来</h2>
    {!items.length && <div className="empty-state"><PartyIcon name="queue" />
      <h3>{mine ? '还没有你点的待唱歌曲' : '下一首，等你来点'}</h3><p>去曲库挑一首想唱的歌吧。</p>
    </div>}
    {items.map(item => <article key={item.id} className={item.priority ? 'queue-row prioritized' : 'queue-row'}>
      <span className="queue-number">{item.position}</span>{open(item)}
      <div className="queue-actions">
        <button disabled={disabled || snapshot?.queuePolicy !== 'FAIR'} onClick={() => onPriority(item)}>{item.priority ? '取消插队' : '插队'}</button>
        {(snapshot?.host || item.ownerId === snapshot?.actorId) && <button className="remove" disabled={disabled} onClick={() => onRemove(item)}>撤歌</button>}
      </div>
    </article>)}
  </section>
}
