import { useId, useState } from 'react'
import type { Item, Song } from './api'
import { SongArtwork } from './artwork'
import { PartyIcon } from './icon'
import type { PartySession } from './session'

const songVersionLabels: Record<string, string> = {
  LIVE: '现场',
  COVER: '翻唱',
  ACCOMPANIMENT: '伴奏',
  MV: 'MV',
}

function formatSongVersion(version?: string) {
  if (!version) return ''
  const upper = version.trim().toUpperCase()
  if (!upper || upper === 'UNKNOWN' || upper === 'ORIGINAL') return ''
  return songVersionLabels[upper] || version
}

export function SongRow({
  song, token, rank, playing = false, waiting = [], actorId, favorite, favoriteDisabled, addDisabled, queueDisabled = false,
  onDetail, onFavorite, onAdd, onPriority,
}: {
  song: Song
  token?: string
  rank?: number
  playing?: boolean
  waiting?: Item[]
  actorId?: string
  favorite: boolean
  favoriteDisabled: boolean
  addDisabled: boolean
  queueDisabled?: boolean
  onDetail: (song: Song) => void
  onFavorite: (song: Song) => void
  onAdd: (song: Song) => void
  onPriority?: (item: Item) => void
}) {
  const creditsId = useId()
  const versionLabel = formatSongVersion(song.version)
  const myIndex = actorId ? waiting.findIndex(item => item.songId === song.id && item.ownerId === actorId) : -1
  const myItem = myIndex >= 0 ? waiting[myIndex] : undefined
  const otherIndex = myItem ? -1 : waiting.findIndex(item => item.songId === song.id)
  const otherItem = otherIndex >= 0 ? waiting[otherIndex] : undefined

  return (
    <article className={song.available === false ? 'song-row glass-card unavailable' : 'song-row glass-card'}>
      {rank !== undefined && (
        <span className={`song-rank ${rank <= 3 ? 'lg-accent-text' : 'lg-muted'}`} aria-hidden="true">
          {rank}
        </span>
      )}
      <button type="button" className="song-open" aria-label={`${song.title}，歌曲详情`} aria-describedby={creditsId} onClick={() => onDetail(song)}>
        <SongArtwork song={song} token={token} playing={playing} />
        <span className="song-meta">
          <span className="song-title-line">
            <span className="song-title">{song.title}</span>
            {versionLabel && <span className="song-badge glass-pill lg-muted">{versionLabel}</span>}
          </span>
          <span id={creditsId} className="song-artist">
            {song.artists?.join(' / ') || '歌手未知'}
            {song.album && ` · ${song.album}`}
            {otherItem && <> · <span className="lg-accent-text">{otherItem.ownerName}已点 #{otherIndex + 1}</span></>}
          </span>
          {song.available === false && <span className="unavailable-note">来源不可用，暂时无法点唱</span>}
        </span>
      </button>

      <button
        type="button"
        className={favorite ? 'icon-btn favorite saved' : 'icon-btn favorite'}
        aria-label={`${favorite ? '取消家庭收藏' : '加入家庭收藏'} ${song.title}`}
        aria-describedby={creditsId}
        aria-pressed={favorite}
        disabled={favoriteDisabled}
        onClick={() => onFavorite(song)}
      >
        <PartyIcon name="heart" />
      </button>

      {myItem ? (
        <span className="queued-pill-group">
          <span className="queued-badge lg-accent-soft">已点 #{myIndex + 1}</span>
          {onPriority && (
            <button
              type="button"
              className={`prio-icon-btn ${myItem.priority ? 'lg-accent-bg' : 'glass-pill lg-muted'}`}
              aria-label={`${myItem.priority ? '取消置顶' : '置顶'} ${song.title}`}
              title={myItem.priority ? '取消置顶' : '置顶'}
              disabled={queueDisabled}
              onClick={() => onPriority(myItem)}
            >
              <PartyIcon name="top" />
            </button>
          )}
        </span>
      ) : (
        <button
          type="button"
          className="add-song glass-pill"
          aria-label={`点歌 ${song.title}`}
          aria-describedby={creditsId}
          disabled={addDisabled || song.available === false}
          onClick={() => onAdd(song)}
        >
          <PartyIcon name="plus" />点歌
        </button>
      )}

      <button type="button" className="more-icon-btn" aria-label={`更多操作 ${song.title}`} onClick={() => onDetail(song)}>
        <PartyIcon name="more" />
      </button>
    </article>
  )
}

export function PartyQueue({
  session, compact = false, onPriority, onRemove, onShuffle, onDetail, onOpenStage,
}: {
  session: PartySession
  compact?: boolean
  onPriority: (item: Item) => void
  onRemove: (item: Item) => void
  onShuffle: () => void
  onDetail: (item: Item) => void
  onOpenStage?: () => void
}) {
  const [mine, setMine] = useState(false)
  const { state, current, waiting } = session
  const { snapshot, credential } = state
  const items = waiting.map((item, index) => ({ ...item, position: index + 1 })).filter(item => !mine || item.ownerId === snapshot?.actorId)
  const disabled = state.busy || !state.online || !!state.pending || snapshot?.status !== 'ACTIVE'
  const active = !!current && !['ENDED', 'IDLE', 'ERROR'].includes(snapshot?.playback?.state ?? 'IDLE') && !snapshot?.manualStopped
  const playing = active && snapshot?.playback?.state === 'PLAYING'

  const rotationOwners: { id: string; name: string; isMe: boolean }[] = []
  const seenOwners = new Set<string>()
  for (const item of waiting) {
    if (!seenOwners.has(item.ownerId)) {
      seenOwners.add(item.ownerId)
      rotationOwners.push({ id: item.ownerId, name: item.ownerName, isMe: item.ownerId === snapshot?.actorId })
    }
  }

  function open(item: Item, isCurrent = false) {
    return (
      <button type="button" className="song-open" onClick={() => onDetail(item)}>
        <SongArtwork song={item.song} token={credential?.token} playing={isCurrent && playing} />
        <span className="song-meta">
          <strong className="song-title">{item.song.title}</strong>
          <span className="song-artist">
            {item.ownerName}点的
            {item.priority && <> · <span className="lg-accent-text">下一首优先</span></>}
          </span>
        </span>
      </button>
    )
  }

  return (
    <section className="queue-section" aria-label="已点队列">
      {!compact && active && current && (
        <div className="current-queue-card glass-card">
          <SongArtwork song={current.song} token={credential?.token} playing={playing} />
          <div className="song-meta">
            <span className="lg-accent-text" style={{ fontSize: 12, fontWeight: 650 }}>
              {snapshot?.playback?.state === 'PAUSED' ? '已暂停' : '正在演唱'}
            </span>
            <strong className="song-title">{current.song.title}</strong>
            <span className="song-artist">
              {current.ownerName}点的{current.song.artists?.length ? ` · ${current.song.artists.join(' / ')}` : ''}
            </span>
          </div>
          {onOpenStage && (
            <button type="button" className="glass-pill chip" onClick={onOpenStage}>
              遥控
            </button>
          )}
        </div>
      )}

      <div className="rotation-card glass-card">
        <div className="rotation-head">
          <span className="helper">
            {snapshot?.queuePolicy !== 'FAIR' ? '电视升级后启用按人轮流' : '公平轮唱接力（每人一首）'}
          </span>
          <button
            type="button"
            className="text-button shuffle"
            disabled={disabled || snapshot?.queuePolicy !== 'FAIR' || waiting.length < 2}
            onClick={onShuffle}
          >
            <PartyIcon name="shuffle" />公平打乱
          </button>
        </div>
        {(current || rotationOwners.length > 0) && (
          <div className="rotation-strip no-scrollbar">
            {current && (
              <span className="rotation-chip lg-accent-soft">唱: {current.ownerName}</span>
            )}
            {rotationOwners.map((owner, index) => (
              <span key={owner.id} className="inline-flex items-center gap-1.5 shrink-0">
                {(current || index > 0) && <PartyIcon name="chevron" className="rotation-sep" />}
                <span className={`rotation-chip glass-pill ${owner.isMe ? 'lg-accent-text' : ''}`}>
                  {owner.name}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="queue-tools">
        <h1>待唱列表 ({waiting.length})</h1>
        <div className="segmented glass-card">
          <button type="button" className={!mine ? 'active' : undefined} onClick={() => setMine(false)}>全部</button>
          <button type="button" className={mine ? 'active' : undefined} onClick={() => setMine(true)}>我点的</button>
        </div>
      </div>

      {!items.length ? (
        <div className="empty-state glass-card">
          <PartyIcon name="queue" />
          <h3>{mine ? '还没有你点的待唱歌曲' : '下一首，等你来点'}</h3>
          <p>去点歌台挑一首想唱的歌吧。</p>
        </div>
      ) : (
        <div className="song-list" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {items.map(item => (
            <article key={item.id} className={item.priority ? 'queue-row glass-card prioritized' : 'queue-row glass-card'}>
              <span className="queue-number">{item.position}</span>
              {open(item)}
              <div className="queue-actions">
                <button
                  type="button"
                  className={`queue-prio-btn ${item.priority ? 'lg-accent-soft' : 'glass-pill'}`}
                  disabled={disabled || snapshot?.queuePolicy !== 'FAIR'}
                  onClick={() => onPriority(item)}
                >
                  {item.priority ? '取消置顶' : '置顶'}
                </button>
                {(snapshot?.host || item.ownerId === snapshot?.actorId) && (
                  <button
                    type="button"
                    className="queue-remove-btn glass-pill"
                    aria-label="撤歌"
                    title="撤歌"
                    disabled={disabled}
                    onClick={() => onRemove(item)}
                  >
                    <PartyIcon name="trash" />
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
