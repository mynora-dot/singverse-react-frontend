import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PartyHttpError, type Credential, type Item, type QueueCommand, type Song } from './api'
import { SongArtwork } from './artwork'
import { AudioRolesEditor } from './audio-roles'
import { PartyIcon, type IconName } from './icon'
import { usePartyLibrary } from './library'
import { MissingSongForm } from './missing-song'
import { PartyDialog } from './party-dialog'
import { PhonePreview } from './phone-preview'
import { PartyRemote, type RemoteActions } from './remote'
import { playbackActions, usePartySession } from './session'
import { SongLibrary } from './song-library'
import { PartyQueue } from './song-rows'
import { TelevisionPicker } from './television-picker'

type Tab = 'songs' | 'queue' | 'stage'
type Sheet = 'detail' | 'correction' | 'missing' | 'confirm' | 'remote' | 'info'
type Confirmation = { action: string; expectedRevision: number; itemId?: string; attemptId?: string; next?: Item }

const navigation: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'songs', label: '点歌', icon: 'grid' }, { id: 'queue', label: '已点', icon: 'queue' }, { id: 'stage', label: '现场', icon: 'tv' },
]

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
  const [sheet, setSheet] = useState<Sheet>()
  const [detail, setDetail] = useState<Song>()
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 800)
  const scrollPane = useRef<HTMLDivElement>(null)
  const joinPage = useRef<HTMLElement>(null)
  const controlPage = useRef<HTMLElement>(null)
  const focusTarget = useRef<'join' | 'control'>(undefined)
  const scrolls = useRef(new Map<Tab, number>())
  const selectedTV = credential?.deviceName
  const previewEnabled = !!selectedTV && !!snapshot && !narrow
  const onStage = nav === 'stage'
  const roomName = selectedTV || '本场电视'
  const roomStatus = onStage || (state.online && snapshot?.tvOnline) ? roomName : state.online ? '电视离线' : '正在重连'
  const activeCurrent = current && !['ENDED', 'IDLE', 'ERROR'].includes(snapshot?.playback?.state ?? 'IDLE')
  const nowCredits = current
    ? [current.song.artists?.join(' / '), current.ownerName && `${current.ownerName}点的`].filter(Boolean).join(' · ')
    : '打开遥控'
  const canAdd = state.online && !state.busy && !state.pending && snapshot?.status === 'ACTIVE' && snapshot.acceptingRequests
  const retryAvailable = !!state.pending && !state.busy
  const last = state.lastCommand
  const remoteCommand = !!last && playbackActions.includes(last.action)
  const receipt = sheet === 'correction' && last?.action === 'APPLY_AUDIO_ROLES' && last.songId === detail?.id
    ? undefined : execution
  const remoteFailure = receipt?.status === 'FAILED' ? receipt.detail || '电视未能执行，请检查播放状态' : ''
  const feedback = state.error || state.syncError || remoteFailure
    || (onStage ? '' : !last ? state.notice : execution || last.action === 'ADD' || remoteCommand ? '' : '队列已更新')
  const confirmCopy = confirmationCopy(confirmation?.action, confirmation?.next)
  const sheetTitle = sheet ? ({
    detail: '歌曲详情', correction: '纠正原唱 / 伴奏', missing: '反馈缺失歌曲', confirm: confirmCopy.title, remote: '电视遥控', info: '本场信息',
  })[sheet] : ''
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
      const next = window.innerWidth <= 800
      if (next === narrow) return
      successNavigation.current = pageScroll.position()
      setNarrow(next)
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [narrow, previewEnabled])

  useLayoutEffect(() => {
    document.body.classList.toggle('party-compact', narrow || !!selectedTV)
    return () => document.body.classList.remove('party-compact')
  }, [narrow, selectedTV])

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

  async function executeConfirmed() {
    if (!confirmation) return
    const { action, itemId, attemptId, expectedRevision } = confirmation
    try {
      // A priority replacement targets the chosen item even if other requests changed the queue.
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
    return <aside className={`feedback${retryAvailable ? ' has-pending' : ''}${inSheet ? ' in-sheet' : ''}`} role="status">
      <div>
        {feedback && <p>{feedback}</p>}
        {retryAvailable && <>
          <p>结果尚未确认，重试将沿用同一请求。</p>
          <button onClick={retryCommand}>重试原请求</button>
          <button onClick={session.dismissPending}>已核对，关闭请求</button>
        </>}
      </div>
      {!state.pending && <button className="icon-btn" aria-label="关闭提示" onClick={session.dismissFeedback}><PartyIcon name="close" /></button>}
    </aside>
  }

  const remoteActions: RemoteActions = {
    command, confirm: confirmAction, correct: () => correct(), reaction: kind => { void safely(() => session.react(kind)) },
  }

  function navigationButtons(label: string, className: string) {
    return <nav className={className} aria-label={label}>
      {navigation.map(item => <button key={item.id} className={nav === item.id ? 'active' : undefined}
        aria-current={nav === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}>
        <PartyIcon name={item.icon} />{item.label}{item.id === 'queue' && <span className="count">{waiting.length}</span>}
      </button>)}
    </nav>
  }

  return <PhonePreview enabled={previewEnabled} dialogOpen={!!sheet}>
    <div className={onStage ? 'party-app stage-active' : 'party-app'}>
      <div ref={scrollPane} className="party-scroll">
        <header className="app-header"><div className="header-inner">
          <a className="brand" href="/party/" aria-label="SingVerse 亲友点歌"><img src="/assets/brand/logo-mark.svg" width="36" height="36" alt="" /><span>SingVerse</span></a>
          {snapshot && <>
            {selectedTV ? <button className="header-room change-television" type="button" aria-label={`切换电视，当前${roomName}`}
              disabled={state.busy || !!state.pending} onClick={chooseAnotherTelevision}>
              <i className={state.online && snapshot.tvOnline ? 'dot' : 'dot offline'} /><span title={roomStatus}>{roomStatus}</span><PartyIcon name="chevron" />
            </button> : <span className="header-room"><i className={state.online && snapshot.tvOnline ? 'dot' : 'dot offline'} />{roomStatus}</span>}
            {navigationButtons('聚会导航', 'header-nav')}
            <button className="icon-btn menu-button" aria-label="本场信息" onClick={() => setSheet('info')}><PartyIcon name="more" /></button>
          </>}
        </div></header>
        {!snapshot ? <main ref={joinPage} className="join-layout" tabIndex={-1}><section className="join-panel stack">
          {state.preview ? <>
            <h1>加入点歌台</h1>
            <form className="stack" onSubmit={event => { event.preventDefault(); void session.join(state.nickname) }}>
              <div className="join-room"><PartyIcon name="tv" /><div><strong>{state.preview.deviceName}</strong><p className="muted">{location.host}</p></div></div>
              <label className="field">昵称<input value={state.nickname} required maxLength={30} autoComplete="nickname"
                onChange={event => session.setNickname(event.currentTarget.value)} /></label>
              <button className="primary full" disabled={state.loading || !state.nickname.trim()}>{state.loading ? '正在加入…' : '加入点歌'}</button>
            </form>
          </> : !state.initialized || state.loading ? <p className="join-empty" role="status">正在连接…</p>
            : credential || state.invitation ? <>
              <h1>亲友点歌</h1>
              {!credential && (state.canRetryInvitation
                ? <button className="outline full" onClick={() => { void session.initialize() }}>重新读取邀请</button>
                : <div className="join-room"><PartyIcon name="tv" /><p>扫描电视上的二维码加入点歌。</p></div>)}
            </> : <TelevisionPicker nickname={state.nickname} busy={state.loading} onJoined={enterTelevision} />}
          {credential && !state.loading && <button className="outline full" onClick={() => { void session.refresh() }}>重新连接</button>}
          {selectedTV && !state.loading && <button className="text-button" onClick={chooseAnotherTelevision}>切换电视</button>}
        </section></main> : <main ref={controlPage} className="layout" tabIndex={-1}>
          <div className="main-content">
            {snapshot.status === 'ENDED' ? <div className="banner">{selectedTV ? '本场聚会已结束，请重新选择电视。' : '本场聚会已结束。重新扫描电视二维码，加入下一场。'}</div>
              : !snapshot.acceptingRequests && <div className="banner">电视暂时关闭了点歌，已有歌曲仍可继续演唱。</div>}
            {snapshot.queuePolicy !== 'FAIR' && !onStage && <div className="banner">更新 TV 版本后，启用按人轮流、自动开唱和全员遥控。</div>}
            <SongLibrary hidden={nav !== 'songs'} session={session} library={library} scroll={pageScroll} canAdd={canAdd}
              onDetail={openDetail} onFavorite={favorite} onAdd={add} onMissing={() => setSheet('missing')} />
            {nav === 'queue' && <PartyQueue session={session} onPriority={priority} onRemove={item => command('REMOVE', { itemId: item.id })}
              onShuffle={() => command('SHUFFLE')} onDetail={item => openDetail(item.song)} />}
            {onStage && <section className="stage" aria-labelledby="stage-title">
              <h1 id="stage-title">现场遥控</h1>
              <PartyRemote session={session} {...remoteActions} />
            </section>}
          </div>
          <aside className="sidebar">
            {!onStage && <div className="side-section">
              <div className="side-heading"><h2>电视播放</h2><button className="text-button" onClick={() => setSheet('remote')}>完整遥控</button></div>
              <PartyRemote session={session} compact {...remoteActions} />
            </div>}
            <section className="side-next" aria-label="接下来的歌曲">
              <div className="side-heading"><h2>接下来</h2>
                {!onStage || waiting.length ? <button className="text-button" onClick={() => navigate('queue')}>
                  全部 {waiting.length} 首{onStage && <PartyIcon name="chevron" />}
                </button> : state.online && snapshot.status === 'ACTIVE' && snapshot.acceptingRequests ?
                  <button className="text-button" onClick={() => navigate('songs')}>去点歌<PartyIcon name="chevron" /></button> : null}
              </div>
              {waiting.length ? <ol className="upcoming-list">{waiting.slice(0, 3).map((item, index) => <li className="next-row" key={item.id}>
                <span className="queue-number" aria-hidden="true">{index + 1}</span>
                <SongArtwork song={item.song} token={credential?.token} alt="" />
                <div className="song-meta"><strong className="song-title">{item.song.title}</strong>
                  <span className="song-artist">{onStage && item.song.artists?.length ? `${item.song.artists.join(' / ')} · ` : ''}
                    {item.ownerName}点的{item.priority && ' · 下一首优先'}</span></div>
              </li>)}</ol> : onStage && <p className="empty-queue">还没有待唱歌曲。</p>}
              {!onStage && <p className="helper side-footnote">好歌轮流唱，每人一首。<br />临时插队唱完后，继续正常轮流。</p>}
            </section>
          </aside>
        </main>}
      </div>
      {snapshot && <div className="mobile-dock">
        {!onStage && <div className="mobile-tvbar">
          <button className="now-open" aria-label={`打开${roomName}遥控，${session.playbackStatus}${current ? '，' + current.song.title : ''}`}
            onClick={() => setSheet('remote')}>
            <SongArtwork song={current?.song} token={credential?.token} />
            <span className="song-meta"><strong className="song-title">{current?.song.title || roomName}</strong>
              <span className="bar-byline"><span className="bar-status">{session.playbackStatus}</span>
                {nowCredits && <span className="bar-owner">{nowCredits}</span>}</span></span>
          </button>
          <button className="icon-btn" aria-label={snapshot.playback?.state === 'PAUSED' ? '继续电视播放' : '暂停电视播放'}
            disabled={!state.online || !snapshot.tvOnline || !activeCurrent || state.busy || !!state.pending || snapshot.queuePolicy !== 'FAIR'}
            onClick={() => command(snapshot.playback?.state === 'PAUSED' ? 'RESUME' : 'PAUSE')}>
            <PartyIcon name={snapshot.playback?.state === 'PAUSED' ? 'play' : 'pause'} />
          </button>
        </div>}
        {navigationButtons('手机聚会导航', 'bottom-nav')}
      </div>}
      {!sheet && renderFeedback()}
      {sheet && <PartyDialog title={sheetTitle} locked={state.busy} scrollContainer={previewEnabled ? scrollPane.current : undefined} onClose={() => setSheet(undefined)}>
        {renderFeedback(true)}
        {sheet === 'detail' && detail ? <>
          <div className="detail-song"><SongArtwork song={detail} token={credential?.token} />
            <div className="song-meta"><h3>{detail.title}</h3><p className="muted">{detail.artists?.join(' / ') || '歌手未知'}{detail.album && ` · ${detail.album}`}</p></div>
          </div>
          <div className="detail-actions">
            <button className="primary" disabled={!canAdd || detail.available === false} onClick={() => add(detail)}>点这首歌</button>
            <button className="outline" disabled={!state.favoritesReady || state.favoriteBusy.includes(detail.id)} onClick={() => favorite(detail)}>
              <PartyIcon name="heart" />{state.favoriteIds.includes(detail.id) ? '已收藏' : '家庭收藏'}
            </button>
          </div>
          <button className="correction-entry outline full" onClick={() => correct(detail)}>
            <PartyIcon name="shuffle" />原唱和伴奏不对？纠正标记<PartyIcon name="chevron" />
          </button>
        </> : sheet === 'correction' && detail ? <AudioRolesEditor key={detail.id} songId={detail.id} session={session} />
          : sheet === 'missing' ? <MissingSongForm keyword={library.state.query} session={session} />
          : sheet === 'confirm' ? <>
            <p className="confirm-copy">{confirmCopy.body}</p>
            <div className="confirm-actions"><button className="outline" onClick={() => setSheet(undefined)}>先不操作</button>
              <button className="primary" disabled={state.busy || !!state.pending} onClick={executeConfirmed}>{confirmCopy.button}</button></div>
          </> : sheet === 'remote' ? <PartyRemote session={session} {...remoteActions} />
          : <div className="stack">
            <p><strong>{credential?.name}</strong>，欢迎来到客厅。</p>
            <p className="muted">{snapshot?.host ? '你是本场主持人，可撤回所有待唱歌曲。' : '可撤回自己点的待唱歌曲。'} 所有在场亲友都可以遥控电视。</p>
            <p className="muted">散场、清空队列与人员授权在电视端管理。离开本页面不会撤回歌曲。</p>
            <button className="outline full" onClick={chooseAnotherTelevision}>离开本场</button>
          </div>}
      </PartyDialog>}
    </div>
  </PhonePreview>
}
