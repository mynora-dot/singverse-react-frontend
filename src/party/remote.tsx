import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { QueueCommand } from './api'
import { SongArtwork } from './artwork'
import { PartyIcon } from './icon'
import type { PartySession, Reaction } from './session'

const audioRoles = [{ id: 'original', label: '原唱' }, { id: 'backing', label: '伴奏' }] as const
const reactions = [
  { kind: 'LIKE', icon: 'like', label: '点赞' },
  { kind: 'CLAP', icon: 'clap', label: '鼓掌' },
  { kind: 'CHEER', icon: 'cheer', label: '喝彩' },
] as const

export interface RemoteActions {
  command: (action: string, fields?: Partial<QueueCommand>) => void
  confirm: (action: string) => void
  correct: () => void
  reaction: (kind: Reaction) => void
}

export function formatPlaybackTime(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function usePlaybackProgress(session: PartySession, activeTimer = true) {
  const { state, current, playbackStatus } = session
  const { snapshot, online } = state
  const playback = snapshot?.playback
  const connected = online && !!snapshot?.tvOnline
  const live = connected && snapshot?.status === 'ACTIVE'
  const remoteAvailable = live && snapshot?.queuePolicy === 'FAIR'
  const enabled = remoteAvailable && !state.busy && !state.pending
  const active = !!playback && !['ENDED', 'IDLE', 'ERROR'].includes(playback.state) && !snapshot?.manualStopped
  const playing = live && active && playback.state === 'PLAYING'
  const canSwitchRole = !!(remoteAvailable && active && snapshot?.capabilities?.includes('AUDIO_ROLE'))
  const roleName = audioRoles.find(role => role.id === playback?.audioRole)?.label
  const canReact = !!(live && snapshot?.capabilities?.includes('REACTIONS'))
  const primary = !active ? { action: 'START', label: '开始', icon: 'play' } as const
    : playback.state === 'PAUSED' ? { action: 'RESUME', label: '继续', icon: 'play' } as const
    : { action: 'PAUSE', label: '暂停', icon: 'pause' } as const
  const status = snapshot?.status === 'ENDED' ? '本场已结束' : !online ? '正在重连'
    : snapshot?.tvOnline && snapshot.manualStopped ? '已停止' : playbackStatus
  const hint = snapshot?.status !== 'ACTIVE' ? '' : !online ? '连接恢复后，将同步电视的播放进度。'
    : !snapshot.tvOnline ? '电视上线后即可遥控和互动。' : snapshot.queuePolicy !== 'FAIR' ? '更新电视端后可使用全员遥控。' : ''

  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!playing || !activeTimer) return
    setNow(Date.now())
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [playing, activeTimer])

  const duration = playback?.durationMs ?? 0
  const age = playback?.sampledAt && snapshot?.sampledAt ? Date.parse(snapshot.sampledAt) - Date.parse(playback.sampledAt) : 0
  const elapsed = playing ? Math.max(0, now - state.receivedAt) + Math.max(0, age || 0) : 0
  const position = playback ? Math.min(duration || Number.MAX_SAFE_INTEGER, Math.max(0, (playback.positionMs ?? 0) + elapsed)) : 0
  const percent = duration > 0 ? Math.min(100, Math.round((position / duration) * 100)) : 0
  const canSeek = !!(enabled && active && duration > 0 && snapshot?.capabilities?.includes('SEEK')
    && !['PREPARING', 'BUFFERING'].includes(playback.state))

  return {
    playback, current, connected, live, remoteAvailable, enabled, active, playing,
    canSwitchRole, roleName, canReact, primary, status, hint,
    duration, position, percent, canSeek,
  }
}

export function PartyRemote({ session, compact = false, command, confirm, correct, reaction }: RemoteActions & {
  session: PartySession
  compact?: boolean
}) {
  const { state, waiting, get } = session
  const { snapshot, online, credential } = state
  const progress = usePlaybackProgress(session, !compact)
  const {
    playback, current, connected, live, remoteAvailable, enabled, active, playing,
    canSwitchRole, roleName, canReact, primary, status, hint,
    duration, position, canSeek,
  } = progress

  const [draft, setDraft] = useState<{ attempt: string; position: number } | null>(null)
  const draftRef = useRef<typeof draft>(null)
  const slider = useRef<HTMLInputElement>(null)
  const attempt = playback?.attemptId
  const shown = canSeek && draft?.attempt === attempt ? draft?.position ?? position : position

  useEffect(() => {
    draftRef.current = null
    setDraft(null)
  }, [attempt, canSeek])

  const commit = useRef(command)
  useEffect(() => { commit.current = command }, [command])
  useEffect(() => {
    const input = slider.current
    if (!input) return
    function seek() {
      const next = draftRef.current
      if (canSeek && next && next.attempt === attempt && get().snapshot?.playback?.attemptId === next.attempt) {
        commit.current('SEEK', { attemptId: next.attempt, positionMs: next.position })
      }
      draftRef.current = null
      setDraft(null)
    }
    input.addEventListener('change', seek)
    return () => input.removeEventListener('change', seek)
  }, [attempt, canSeek, duration, compact, get])

  return (
    <section className={compact ? 'remote-panel compact' : 'remote-panel'} aria-label="电视播放">
      <div className="tv-screen glass-card">
        <div className="playing-track">
          {current ? (
            <div className="record-sleeve">
              <SongArtwork song={current.song} token={credential?.token} alt="" playing={playing} />
            </div>
          ) : (
            <div className="empty-art glass-pill"><PartyIcon name="tv" /></div>
          )}
          <div className="track-info">
            {(current || status !== '等待开唱') && (
              <p className={`tv-status${connected ? '' : ' offline'}${playing ? ' playing' : ''}`} role="status">{status}</p>
            )}
            <h2 title={current?.song.title}>{current?.song.title || (snapshot?.status === 'ENDED' ? '暂无播放' : '等待开唱')}</h2>
            {current ? (
              <p className="track-credits">
                {current.song.artists?.join(' / ') || '歌手未知'}{current.ownerName && ` · ${current.ownerName}点的`}
              </p>
            ) : waiting.length > 0 ? (
              <p className="track-credits">队列里有 {waiting.length} 首待唱。</p>
            ) : live && snapshot?.acceptingRequests ? (
              <p className="track-credits">去点歌台挑一首想唱的歌。</p>
            ) : null}
          </div>

          {canSwitchRole ? (
            <div className="role-segmented glass-pill" role="group" aria-label="播放音轨">
              {audioRoles.map(role => (
                <button
                  key={role.id}
                  type="button"
                  className={playback?.audioRole === role.id ? 'active' : undefined}
                  aria-pressed={playback?.audioRole === role.id}
                  disabled={!enabled}
                  onClick={() => command('AUDIO_ROLE', { role: role.id })}
                >
                  {role.label}
                </button>
              ))}
            </div>
          ) : roleName ? (
            <span className="role-value glass-pill lg-muted">{roleName}</span>
          ) : null}
        </div>

        {!compact && playback && (
          <div className="player-timeline">
            {duration > 0 ? (
              <>
                <input
                  ref={slider}
                  key={attempt}
                  className="seek-range"
                  type="range"
                  min="0"
                  max={duration}
                  step="1000"
                  value={shown}
                  style={{ '--played': `${100 * shown / duration}%` } as CSSProperties}
                  aria-label="电视播放进度"
                  aria-valuetext={`${formatPlaybackTime(shown)} / ${formatPlaybackTime(duration)}`}
                  disabled={!canSeek}
                  onChange={event => {
                    if (!canSeek || !attempt) return
                    const next = { attempt, position: event.currentTarget.valueAsNumber }
                    draftRef.current = next
                    setDraft(next)
                  }}
                />
                <div className="timeline-times">
                  <span className="inline-flex items-center gap-1.5">
                    {!connected && <span>上次进度</span>}
                    <span>{formatPlaybackTime(shown)}</span>
                  </span>
                  <span>{formatPlaybackTime(duration)}</span>
                </div>
              </>
            ) : (
              <div className="timeline-times">
                <span className="inline-flex items-center gap-1.5">
                  {!connected && <span>上次进度</span>}
                  <span>{formatPlaybackTime(shown)}</span>
                </span>
                <span>总时长待同步</span>
              </div>
            )}
          </div>
        )}

        {hint ? (
          <p className="remote-hint">{hint}</p>
        ) : remoteAvailable && (active || waiting.length > 0) ? (
          <div className="remote-main-controls">
            <button type="button" className="secondary-control glass-pill" disabled={!enabled || !active} onClick={() => confirm('RESTART')}>
              <PartyIcon name="restart" />重唱
            </button>
            <button type="button" className="primary-control" disabled={!enabled} onClick={() => command(primary.action)}>
              <PartyIcon name={primary.icon} />{primary.label}
            </button>
            <button type="button" className="secondary-control glass-pill" disabled={!enabled || !active} onClick={() => confirm('NEXT')}>
              <PartyIcon name="next" />切歌
            </button>
          </div>
        ) : null}
      </div>

      {!compact && current && (
        <div className="role-correction-card glass-card">
          <div>
            <strong>原唱和伴奏反了？</strong>
            <p>一键对调音轨并同步本场电视</p>
          </div>
          <button type="button" className="correct-role-btn glass-pill lg-accent-soft" aria-label="原伴不对？纠正音轨" disabled={!online} onClick={correct}>
            <PartyIcon name="swap" />纠正音轨
          </button>
        </div>
      )}

      {canReact && (
        <section className="reactions-card glass-card" aria-label="现场互动">
          <div className="reactions-head">
            <h3>大屏气氛互动</h3>
            <span>电视同步飘屏</span>
          </div>
          <div className="reaction-row">
            {reactions.map(item => (
              <button type="button" className="reaction-btn glass-pill" key={item.kind} onClick={() => reaction(item.kind)}>
                <PartyIcon name={item.icon} />{item.label}
              </button>
            ))}
          </div>
        </section>
      )}
    </section>
  )
}
