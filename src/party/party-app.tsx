import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { PartyHttpError, type Credential, type Item, type QueueCommand, type Song } from './api'
import { SongArtwork } from './artwork'
import { AudioRolesEditor } from './audio-roles'
import { PartyIcon, type IconName } from './icon'
import { usePartyLibrary } from './library'
import { MissingSongForm } from './missing-song'
import { PartyDialog } from './party-dialog'
import { PhonePreview } from './phone-preview'
import { PartyRemote, formatPlaybackTime, usePlaybackProgress, type RemoteActions } from './remote'
import { playbackActions, usePartySession, type Reaction } from './session'
import { SongLibrary } from './song-library'
import { PartyQueue } from './song-rows'
import { TelevisionPicker } from './television-picker'

type Tab = 'songs' | 'queue' | 'stage'
type Sheet = 'detail' | 'correction' | 'missing' | 'confirm' | 'remote' | 'info'
type Skin = 'pearl' | 'dark'
type Confirmation = { action: string; expectedRevision: number; itemId?: string; attemptId?: string; next?: Item }
type FloatingBubble = { id: number; label: string; left: number }

const skinStorageKey = 'singverse-party:skin'
const navigation: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'songs', label: '点歌', icon: 'music' },
  { id: 'queue', label: '已点', icon: 'queue' },
  { id: 'stage', label: '控台', icon: 'console' },
]
const reactionLabels: Record<Reaction, string> = {
  LIKE: '点赞 +1',
  CLAP: '全场鼓掌',
  CHEER: '欢呼喝彩',
}

function readSkin(): Skin {
  try {
    return sessionStorage.getItem(skinStorageKey) === 'dark' ? 'dark' : 'pearl'
  } catch {
    return 'pearl'
  }
}

function confirmationCopy(action: string | undefined, next?: Item) {
  if (action === 'TOP') return { title: '替换下一首优先位？', body: '新的歌曲会优先唱，原来插队的歌曲恢复正常轮流。', button: '替换插队位' }
  if (action === 'RESTART') return { title: '从头重唱这首歌？', body: '电视会从 0:00 重新开始。', button: '确认重唱' }
  return {
    title: '切到下一首？',
    body: next ? `下一首是《${next.song.title}》，由${next.ownerName}点唱。` : '当前没有下一首，切歌后会等待大家点歌。',
    button: '确认切歌',
  }
}

export function PartyApp() {
  const session = usePartySession()
  const { state, current, waiting, execution } = session
  const { snapshot, credential } = state
  const library = usePartyLibrary(session)
  const [nav, setNav] = useState<Tab>('songs')
  const [skin, setSkin] = useState<Skin>(readSkin)
  const [sheet, setSheet] = useState<Sheet>()
  const [detail, setDetail] = useState<Song>()
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const [localNotice, setLocalNotice] = useState('')
  const [bubbles, setBubbles] = useState<FloatingBubble[]>([])
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 860)
  const scrollPane = useRef<HTMLDivElement>(null)
  const joinPage = useRef<HTMLElement>(null)
  const controlPage = useRef<HTMLElement>(null)
  const focusTarget = useRef<'join' | 'control'>(undefined)
  const scrolls = useRef(new Map<Tab, number>())
  const bubbleSeq = useRef(0)
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const selectedTV = credential?.deviceName
  const previewEnabled = !!selectedTV && !!snapshot && !narrow
  const compactMode = narrow || !!selectedTV
  const onStage = nav === 'stage'
  const roomName = selectedTV || '本场电视'
  const roomStatus = onStage || (state.online && snapshot?.tvOnline) ? roomName : state.online ? '电视离线' : '正在重连'

  const miniProgress = usePlaybackProgress(session, compactMode && !onStage)
  const {
    playback, active: activeCurrent, playing: miniPlaying,
    canSwitchRole, primary: miniPrimary, enabled: miniEnabled,
    position: miniPosition, percent: miniPercent,
  } = miniProgress

  const canAdd = state.online && !state.busy && !state.pending && snapshot?.status === 'ACTIVE' && snapshot.acceptingRequests
  const retryAvailable = !!state.pending && !state.busy
  const last = state.lastCommand
  const remoteCommand = !!last && playbackActions.includes(last.action)
  const receipt = sheet === 'correction' && last?.action === 'APPLY_AUDIO_ROLES' && last.songId === detail?.id
    ? undefined : execution
  const remoteFailure = receipt?.status === 'FAILED' ? receipt.detail || '电视未能执行，请检查播放状态' : ''
  const feedback = state.error || state.syncError || remoteFailure || localNotice
    || (onStage ? '' : !last ? state.notice : execution || last.action === 'ADD' || remoteCommand ? '' : '队列已更新')
  const confirmCopy = confirmationCopy(confirmation?.action, confirmation?.next)
  const sheetTitle = sheet ? ({
    detail: '歌曲详情',
    correction: '纠正原唱 / 伴奏',
    missing: '缺歌反馈',
    confirm: confirmCopy.title,
    remote: '电视遥控',
    info: '本场信息',
  })[sheet] : ''

  const myWaitIndex = snapshot?.actorId ? waiting.findIndex(item => item.ownerId === snapshot.actorId) : -1
  const turnText = !snapshot ? ''
    : current?.ownerId === snapshot.actorId && activeCurrent ? '正在唱你的歌'
    : myWaitIndex === 0 ? '下首轮到你'
    : myWaitIndex > 0 ? `还有 ${myWaitIndex} 首到你`
    : ''

  const successNavigation = useRef<number>(undefined)
  const pageScroll = {
    position: () => previewEnabled && scrollPane.current ? scrollPane.current.scrollTop : window.scrollY,
    move(top: number) {
      if (previewEnabled && scrollPane.current) scrollPane.current.scrollTop = top
      else window.scrollTo(0, top)
    },
  }

  useEffect(() => {
    function resize() {
      const next = window.innerWidth <= 860
      if (next === narrow) return
      successNavigation.current = pageScroll.position()
      setNarrow(next)
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [narrow, previewEnabled])

  useLayoutEffect(() => {
    document.body.classList.toggle('party-compact', compactMode)
    return () => document.body.classList.remove('party-compact')
  }, [compactMode])

  useLayoutEffect(() => {
    if (successNavigation.current === undefined) return
    pageScroll.move(successNavigation.current)
    successNavigation.current = undefined
  }, [nav, previewEnabled])

  useLayoutEffect(() => {
    if (focusTarget.current === 'join' && !snapshot) {
      focusTarget.current = undefined
      pageScroll.move(0)
      joinPage.current?.focus({ preventScroll: true })
    } else if (focusTarget.current === 'control' && snapshot) {
      focusTarget.current = undefined
      pageScroll.move(0)
      controlPage.current?.focus({ preventScroll: true })
    }
  }, [snapshot, credential?.token])

  useEffect(() => {
    setSheet(undefined)
    setNav('songs')
    scrolls.current.clear()
  }, [credential?.token])

  function toggleSkin() {
    const next: Skin = skin === 'pearl' ? 'dark' : 'pearl'
    setSkin(next)
    try { sessionStorage.setItem(skinStorageKey, next) }
    catch { /* Session storage is optional. */ }
  }

  function showNotice(message: string) {
    setLocalNotice(message)
    clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setLocalNotice(''), 2400)
  }

  async function safely(task: () => Promise<unknown>) {
    try { await task() }
    catch (error) { session.failure(error) }
  }

  function command(action: string, fields: Partial<QueueCommand> = {}) {
    void safely(() => session.command(action, { expectedRevision: snapshot?.revision, attemptId: snapshot?.playback?.attemptId, ...fields }))
  }

  function add(song: Song) { command('ADD', { songId: song.id }) }
  function favorite(song: Song) { void session.setFavorite(song.id, !state.favoriteIds.includes(song.id)) }
  function openDetail(song: Song) { setDetail(song); setSheet('detail') }

  function correct(song = current?.song) {
    if (song) {
      setDetail(song)
      setSheet('correction')
    }
  }

  function confirmAction(action: string, itemId?: string) {
    if (!snapshot) return
    setConfirmation({ action, itemId, expectedRevision: snapshot.revision, attemptId: snapshot.playback?.attemptId, next: waiting[0] })
    setSheet('confirm')
  }

  function priority(item: Item) {
    if (snapshot?.priorityItemId && !item.priority) confirmAction('TOP', item.id)
    else command(item.priority ? 'UNTOP' : 'TOP', { itemId: item.id })
  }

  async function prioritizeSong(song: Song) {
    if (!snapshot) return
    const existing = waiting.find(item => item.songId === song.id && item.ownerId === snapshot.actorId)
    if (existing) {
      priority(existing)
      return
    }
    try {
      const result = await session.command('ADD', { songId: song.id, expectedRevision: snapshot.revision })
      const updated = result?.snapshot
      if (!updated || updated.queuePolicy !== 'FAIR') return
      const added = [...updated.queue].reverse().find(
        item => item.status === 'WAITING' && item.songId === song.id && item.ownerId === updated.actorId,
      )
      if (!added) return
      if (updated.priorityItemId) {
        setConfirmation({
          action: 'TOP',
          itemId: added.id,
          expectedRevision: updated.revision,
          attemptId: updated.playback?.attemptId,
          next: updated.queue.find(item => item.status === 'WAITING'),
        })
        setSheet('confirm')
      } else {
        await session.command('TOP', { itemId: added.id, expectedRevision: updated.revision })
        setSheet(undefined)
      }
    } catch (error) {
      session.failure(error)
    }
  }

  async function executeConfirmed() {
    if (!confirmation) return
    const { action, itemId, attemptId, expectedRevision } = confirmation
    try {
      await session.command(action, { itemId, attemptId, expectedRevision: action === 'TOP' ? undefined : expectedRevision })
      setSheet(undefined)
    } catch (error) {
      session.failure(error)
      if (action !== 'NEXT' || !(error instanceof PartyHttpError) || error.status !== 409) return
      const { snapshot: latest, online } = session.get()
      if (online && latest?.status === 'ACTIVE' && latest.id === snapshot?.id
        && latest.playback?.attemptId === attemptId && latest.revision > expectedRevision) {
        const next = latest.queue.find(item => item.status === 'WAITING')
        setConfirmation(current => current === confirmation ? { ...confirmation, expectedRevision: latest.revision, next } : current)
      }
    }
  }

  function retryCommand() {
    void safely(async () => {
      if (await session.sendPending()) setSheet(current => current === 'confirm' ? undefined : current)
    })
  }

  function navigate(tab: Tab) {
    if (tab === nav) return
    scrolls.current.set(nav, pageScroll.position())
    successNavigation.current = scrolls.current.get(tab) ?? 0
    setNav(tab)
  }

  function triggerReaction(kind: Reaction) {
    const id = ++bubbleSeq.current
    const left = 18 + Math.round(Math.random() * 56)
    setBubbles(prev => [...prev.slice(-8), { id, label: reactionLabels[kind], left }])
    setTimeout(() => {
      setBubbles(prev => prev.filter(item => item.id !== id))
    }, 1450)
    void safely(() => session.react(kind))
  }

  const { connectTelevision } = session
  const enterTelevision = useCallback((value: Credential) => {
    focusTarget.current = 'control'
    void connectTelevision(value)
  }, [connectTelevision])

  function chooseAnotherTelevision() {
    focusTarget.current = 'join'
    session.leave()
  }

  function renderFeedback(inSheet = false) {
    if (!feedback && !retryAvailable) return null
    return (
      <aside className={`feedback glass-dock${retryAvailable ? ' has-pending' : ''}${inSheet ? ' in-sheet' : ''}`} role="status">
        <div>
          {feedback && <p>{feedback}</p>}
          {retryAvailable && (
            <>
              <p>结果尚未确认，重试将沿用同一请求。</p>
              <button type="button" onClick={retryCommand}>重试原请求</button>
              <button type="button" onClick={session.dismissPending}>已核对，关闭请求</button>
            </>
          )}
        </div>
        {!state.pending && (
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭提示"
            onClick={() => { setLocalNotice(''); session.dismissFeedback() }}
          >
            <PartyIcon name="close" />
          </button>
        )}
      </aside>
    )
  }

  const remoteActions: RemoteActions = {
    command, confirm: confirmAction, correct: () => correct(), reaction: triggerReaction,
  }

  function navigationButtons(label: string, className: string) {
    return (
      <nav className={className} aria-label={label}>
        {navigation.map(item => (
          <button
            key={item.id}
            type="button"
            className={nav === item.id ? 'active' : undefined}
            aria-current={nav === item.id ? 'page' : undefined}
            onClick={() => navigate(item.id)}
          >
            <PartyIcon name={item.icon} />
            <span>{item.label}</span>
            {item.id === 'queue' && <span className="count">{waiting.length}</span>}
          </button>
        ))}
      </nav>
    )
  }

  const detailQueuedItem = detail && snapshot ? waiting.find(item => item.songId === detail.id && item.ownerId === snapshot.actorId) : undefined

  return (
    <PhonePreview enabled={previewEnabled} dialogOpen={!!sheet}>
      <div className={`${skin === 'dark' ? 'lg-dark' : 'lg-pearl'} lg-canvas party-app${onStage ? ' stage-active' : ''}`}>
        <div ref={scrollPane} className="party-scroll">
          <header className="app-header">
            <div className="header-inner">
              <div className="header-left">
                <a className="brand-mark" href="/party/" aria-label="SingVerse 亲友点歌">
                  <img src="/assets/brand/logo-mark.svg" width="26" height="26" alt="" />
                  <span>SingVerse</span>
                </a>
                {snapshot && (
                  selectedTV ? (
                    <button
                      type="button"
                      className="header-room glass-pill change-television"
                      aria-label={`切换电视，当前${roomName}`}
                      disabled={state.busy || !!state.pending}
                      onClick={chooseAnotherTelevision}
                    >
                      <i className={state.online && snapshot.tvOnline ? 'dot' : 'dot offline'} />
                      <span title={roomStatus}>{roomStatus}</span>
                      <PartyIcon name="chevronDown" />
                    </button>
                  ) : (
                    <span className="header-room glass-pill">
                      <i className={state.online && snapshot.tvOnline ? 'dot' : 'dot offline'} />
                      <span>{roomStatus}</span>
                    </span>
                  )
                )}
              </div>

              <div className="header-right">
                {snapshot && turnText && <span className="turn-pill lg-accent-soft">{turnText}</span>}
                {snapshot && (
                  <button type="button" className="header-action-pill glass-pill" onClick={() => setSheet('missing')}>
                    缺歌登记
                  </button>
                )}
                <button
                  type="button"
                  className="header-icon-btn glass-pill"
                  aria-label={skin === 'pearl' ? '切换深空暗夜' : '切换冰透浅色'}
                  title={skin === 'pearl' ? '切换深空暗夜' : '切换冰透浅色'}
                  onClick={toggleSkin}
                >
                  <PartyIcon name={skin === 'pearl' ? 'moon' : 'sun'} />
                </button>
                {snapshot && (
                  <button type="button" className="header-icon-btn glass-pill" aria-label="本场信息" onClick={() => setSheet('info')}>
                    <PartyIcon name="more" />
                  </button>
                )}
              </div>
            </div>
          </header>

          {!snapshot ? (
            <main ref={joinPage} className="join-layout" tabIndex={-1}>
              <section className="join-panel glass-card stack">
                {state.preview ? (
                  <>
                    <h1>加入点歌台</h1>
                    <form className="stack" onSubmit={event => { event.preventDefault(); void session.join(state.nickname) }}>
                      <div className="join-room glass-pill">
                        <PartyIcon name="tv" />
                        <div><strong>{state.preview.deviceName}</strong><p className="muted">{location.host}</p></div>
                      </div>
                      <label className="field">
                        昵称
                        <input
                          value={state.nickname}
                          required
                          maxLength={30}
                          autoComplete="nickname"
                          onChange={event => session.setNickname(event.currentTarget.value)}
                        />
                      </label>
                      <button className="primary full" disabled={state.loading || !state.nickname.trim()}>
                        {state.loading ? '正在加入…' : '加入点歌'}
                      </button>
                    </form>
                  </>
                ) : !state.initialized || state.loading ? (
                  <p className="join-empty" role="status">正在连接…</p>
                ) : credential || state.invitation ? (
                  <>
                    <h1>亲友点歌</h1>
                    {!credential && (state.canRetryInvitation
                      ? <button type="button" className="btn-glass full" onClick={() => { void session.initialize() }}>重新读取邀请</button>
                      : <div className="join-room glass-pill"><PartyIcon name="tv" /><p>扫描电视上的二维码加入点歌。</p></div>)}
                  </>
                ) : (
                  <TelevisionPicker nickname={state.nickname} busy={state.loading} onJoined={enterTelevision} />
                )}
                {credential && !state.loading && <button type="button" className="btn-glass full" onClick={() => { void session.refresh() }}>重新连接</button>}
                {selectedTV && !state.loading && <button type="button" className="text-button" onClick={chooseAnotherTelevision}>切换电视</button>}
              </section>
            </main>
          ) : (
            <main ref={controlPage} className="layout" tabIndex={-1}>
              <div className="main-content">
                {snapshot.status === 'ENDED' ? (
                  <div className="banner">{selectedTV ? '本场聚会已结束，请重新选择电视。' : '本场聚会已结束。重新扫描电视二维码，加入下一场。'}</div>
                ) : !snapshot.acceptingRequests ? (
                  <div className="banner">电视暂时关闭了点歌，已有歌曲仍可继续演唱。</div>
                ) : null}
                {snapshot.queuePolicy !== 'FAIR' && !onStage && (
                  <div className="banner">更新 TV 版本后，启用按人轮流、自动开唱和全员遥控。</div>
                )}

                <SongLibrary
                  hidden={compactMode && nav !== 'songs'}
                  session={session}
                  library={library}
                  scroll={pageScroll}
                  canAdd={canAdd}
                  onDetail={openDetail}
                  onFavorite={favorite}
                  onAdd={add}
                  onPriority={priority}
                  onMissing={() => setSheet('missing')}
                  onNotice={showNotice}
                />

                {compactMode && nav === 'queue' && (
                  <PartyQueue
                    session={session}
                    onPriority={priority}
                    onRemove={item => command('REMOVE', { itemId: item.id })}
                    onShuffle={() => command('SHUFFLE')}
                    onDetail={item => openDetail(item.song)}
                    onOpenStage={() => navigate('stage')}
                  />
                )}

                {compactMode && onStage && (
                  <section className="stage" aria-labelledby="stage-title">
                    <div className="section-bar">
                      <h1 id="stage-title">现场控台</h1>
                    </div>
                    <PartyRemote session={session} {...remoteActions} />
                  </section>
                )}
              </div>

              {/* Wide / iPad Right Column (No Left Sidebar!) */}
              {!compactMode && (
                <div className="wide-console-column">
                  <PartyRemote session={session} compact {...remoteActions} />
                  <div className="wide-queue-card glass-card no-scrollbar">
                    <PartyQueue
                      session={session}
                      compact
                      onPriority={priority}
                      onRemove={item => command('REMOVE', { itemId: item.id })}
                      onShuffle={() => command('SHUFFLE')}
                      onDetail={item => openDetail(item.song)}
                    />
                  </div>
                </div>
              )}
            </main>
          )}
        </div>

        {/* Floating Reaction Bubbles */}
        {bubbles.length > 0 && (
          <div className="reaction-layer" aria-hidden="true">
            {bubbles.map(bubble => (
              <div key={bubble.id} className="reaction-float glass-dock chip" style={{ left: `${bubble.left}%` } as CSSProperties}>
                {bubble.label}
              </div>
            ))}
          </div>
        )}

        {/* Mobile Floating Liquid Glass Dock */}
        {snapshot && compactMode && (
          <div className="mobile-dock">
            {!onStage && (
              <div className="mobile-tvbar glass-dock">
                <button
                  type="button"
                  className="now-open"
                  aria-label={`打开${roomName}控台，${session.playbackStatus}${current ? '，' + current.song.title : ''}`}
                  onClick={() => navigate('stage')}
                >
                  <SongArtwork song={current?.song} token={credential?.token} playing={miniPlaying} />
                  <span className="song-meta">
                    <strong className="song-title">{current?.song.title || roomName}</strong>
                    <span className="bar-byline">
                      <span className="bar-status">{session.playbackStatus}</span>
                      {current?.ownerName && <span className="bar-owner">· {current.ownerName}点的</span>}
                      {activeCurrent && <span className="bar-time">· {formatPlaybackTime(miniPosition)}</span>}
                    </span>
                    <span className="mini-progress-track" aria-hidden="true">
                      <span className="mini-progress-fill" style={{ width: `${miniPercent}%`, display: 'block' } as CSSProperties} />
                    </span>
                  </span>
                </button>
                <div className="mini-controls">
                  {canSwitchRole && (
                    <button
                      type="button"
                      className="mini-role-btn glass-pill lg-accent-soft"
                      disabled={!miniEnabled}
                      onClick={() => command('AUDIO_ROLE', { role: playback?.audioRole === 'backing' ? 'original' : 'backing' })}
                    >
                      {playback?.audioRole === 'original' ? '原唱' : '伴奏'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="mini-icon-btn glass-pill"
                    aria-label={playback?.state === 'PAUSED' ? '继续电视播放' : '暂停电视播放'}
                    disabled={!miniEnabled || (!activeCurrent && !waiting.length)}
                    onClick={() => command(miniPrimary.action)}
                  >
                    <PartyIcon name={miniPrimary.icon} />
                  </button>
                  <button
                    type="button"
                    className="mini-icon-btn glass-pill"
                    aria-label="切歌"
                    disabled={!miniEnabled || !activeCurrent}
                    onClick={() => confirmAction('NEXT')}
                  >
                    <PartyIcon name="next" />
                  </button>
                </div>
              </div>
            )}
            {navigationButtons('手机聚会导航', 'bottom-nav glass-dock')}
          </div>
        )}

        {!sheet && renderFeedback()}

        {sheet && (
          <PartyDialog
            title={sheetTitle}
            locked={state.busy}
            skin={skin}
            scrollContainer={previewEnabled ? scrollPane.current : undefined}
            onClose={() => setSheet(undefined)}
          >
            {renderFeedback(true)}
            {sheet === 'detail' && detail ? (
              <>
                <div className="detail-song">
                  <SongArtwork song={detail} token={credential?.token} />
                  <div className="song-meta">
                    <h3>{detail.title}</h3>
                    <p className="muted">
                      {detail.artists?.join(' / ') || '歌手未知'}
                      {detail.album && ` · ${detail.album}`}
                      {detail.durationMs ? <span className="whitespace-nowrap"> · {formatPlaybackTime(detail.durationMs)}</span> : null}
                    </p>
                  </div>
                </div>
                <div className="detail-actions">
                  <button type="button" className="primary" disabled={!canAdd || detail.available === false} onClick={() => add(detail)}>
                    <PartyIcon name="plus" />点这首歌
                  </button>
                  <button
                    type="button"
                    className="btn-glass"
                    disabled={!canAdd || detail.available === false || snapshot?.queuePolicy !== 'FAIR'}
                    onClick={() => { void prioritizeSong(detail) }}
                  >
                    <PartyIcon name="top" />{detailQueuedItem?.priority ? '取消置顶' : '置顶点歌'}
                  </button>
                </div>
                <button
                  type="button"
                  className="btn-glass detail-fav-btn"
                  disabled={!state.favoritesReady || state.favoriteBusy.includes(detail.id)}
                  onClick={() => favorite(detail)}
                >
                  <PartyIcon name="heart" className={state.favoriteIds.includes(detail.id) ? 'saved' : undefined} />
                  {state.favoriteIds.includes(detail.id) ? '已收藏' : '家庭收藏'}
                </button>
                <div className="swap-panel glass-card">
                  <div>
                    <strong>原唱和伴奏反了？</strong>
                    <p className="muted">一键对调两条音轨并同步电视</p>
                  </div>
                  <button type="button" className="subtle" onClick={() => correct(detail)}>
                    <PartyIcon name="swap" />纠正标记
                  </button>
                </div>
              </>
            ) : sheet === 'correction' && detail ? (
              <AudioRolesEditor key={detail.id} songId={detail.id} session={session} />
            ) : sheet === 'missing' ? (
              <MissingSongForm keyword={library.state.query} session={session} />
            ) : sheet === 'confirm' ? (
              <>
                <p className="confirm-copy">{confirmCopy.body}</p>
                <div className="confirm-actions">
                  <button type="button" className="btn-glass" onClick={() => setSheet(undefined)}>先不操作</button>
                  <button type="button" className="primary" disabled={state.busy || !!state.pending} onClick={executeConfirmed}>{confirmCopy.button}</button>
                </div>
              </>
            ) : sheet === 'remote' ? (
              <PartyRemote session={session} {...remoteActions} />
            ) : (
              <div className="stack">
                <p><strong>{credential?.name}</strong>，欢迎来到客厅。</p>
                <p className="muted">
                  {snapshot?.host ? '你是本场主持人，可撤回所有待唱歌曲。' : '可撤回自己点的待唱歌曲。'} 所有在场亲友都可以遥控电视。
                </p>
                <p className="muted">散场、清空队列与人员授权在电视端管理。离开本页面不会撤回歌曲。</p>
                <button type="button" className="btn-glass full" onClick={chooseAnotherTelevision}>离开本场</button>
              </div>
            )}
          </PartyDialog>
        )}
      </div>
    </PhonePreview>
  )
}
