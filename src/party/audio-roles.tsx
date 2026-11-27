import { useEffect, useRef, useState } from 'react'
import { requestId, type Roles } from './api'
import { PartyIcon } from './icon'
import type { PartySession } from './session'

function streamLabel(stream: NonNullable<Roles['streams']>[number], index: number) {
  return [
    stream.title || `音轨 ${index + 1}`, stream.language !== 'und' ? stream.language : '',
    stream.channels ? `${stream.channels} 声道` : '', stream.id,
  ].filter(Boolean).join(' · ')
}

export function AudioRolesEditor({ songId, session }: { songId: string; session: PartySession }) {
  const path = `audio-roles/songs/${encodeURIComponent(songId)}`
  const { call, command, get, state } = session
  const previousApplication = [state.pending, state.lastCommand].find(
    candidate => candidate?.action === 'APPLY_AUDIO_ROLES' && candidate.songId === songId,
  )
  const [detail, setDetail] = useState<Roles>()
  const [original, setOriginal] = useState('')
  const [backing, setBacking] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(!!previousApplication)
  const [resultId, setResultId] = useState(previousApplication?.requestId ?? '')
  const [applyError, setApplyError] = useState('')
  const [retries, setRetries] = useState(0)
  const applying = useRef(false)
  const playback = state.snapshot?.playback
  const current = playback?.songId === songId && !['ENDED', 'IDLE'].includes(playback.state)
  const result = state.snapshot?.commandResults?.find(value => value.requestId === resultId)
  const pending = state.pending?.requestId === resultId
  const awaiting = pending || result?.status === 'SENT' || !result && state.lastCommand?.requestId === resultId
  const canSave = !!detail && !!original && !!backing && original !== backing && !busy && !awaiting

  useEffect(() => {
    let active = true
    setBusy(true)
    setError('')
    queueMicrotask(async () => {
      if (!active) return
      try {
        const value = await call<Roles>(path)
        if (!active) return
        setDetail(value)
        setOriginal(value.originalId ?? '')
        setBacking(value.backingId ?? '')
      } catch (error) {
        if (active) setError(error instanceof Error ? error.message : '音轨读取失败')
      } finally {
        if (active) setBusy(false)
      }
    })
    return () => { active = false }
  }, [call, path, retries])

  async function apply(attemptId = get().snapshot?.playback?.attemptId) {
    const id = requestId()
    setResultId(id)
    setApplyError('')
    try {
      await command('APPLY_AUDIO_ROLES', { songId, attemptId, requestId: id })
    } catch (error) { setApplyError(error instanceof Error ? error.message : '应用失败') }
  }

  async function save(swap = false) {
    if (!detail || !canSave || applying.current) return
    applying.current = true
    const originalId = swap ? backing : original
    const backingId = swap ? original : backing
    setOriginal(originalId)
    setBacking(backingId)
    setBusy(true)
    setError('')
    setSaved(false)
    setResultId('')
    setApplyError('')
    const attemptId = current ? playback?.attemptId : undefined
    try {
      const value = await call<Roles>(path, 'PUT', { originalId, backingId, revision: detail.revision })
      setDetail({ ...detail, ...value })
      setSaved(true)
      if (attemptId) await apply(attemptId)
    } catch (error) {
      setError(error instanceof Error ? error.message : '保存失败，原标记保持不变')
    } finally {
      applying.current = false
      setBusy(false)
    }
  }

  const streams = detail?.streams ?? []
  const applicationFailure = result?.status === 'FAILED' ? result.detail || '电视未能应用音轨标记'
    : !result && !awaiting ? applyError : ''
  return <div className="stack">
    <p className="muted">标记保存在本 NAS，所有亲友共享。当前歌曲会立即应用，并保留播放位置和暂停状态。</p>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {busy && !detail ? <p role="status">正在读取音轨…</p> : streams.length < 2 && <div className="empty-state compact">
      <PartyIcon name="filter" />
      <h3>还没有可订正的音轨</h3>
      <p>请先在电视或管理后台完成媒体探测。单音轨歌曲可在电视音轨设置中试听左右声道。</p>
      <button className="btn-glass" disabled={busy} onClick={() => setRetries(value => value + 1)}>重新读取</button>
    </div>}
    {detail && streams.length >= 2 && <>
      {streams.length === 2 && original && backing && <div className="swap-panel">
        <div><strong>原唱和伴奏反了？</strong><p className="muted">两条音轨一键对调并保存</p></div>
        <button className="subtle" disabled={!canSave} onClick={() => { void save(true) }}><PartyIcon name="shuffle" />一键对调</button>
      </div>}
      <label className="field">原唱<select value={original} disabled={busy} onChange={event => setOriginal(event.currentTarget.value)}>
        <option value="">选择有人声的音轨</option>
        {streams.map((stream, index) => <option key={stream.id} value={stream.id}>{streamLabel(stream, index)}</option>)}
      </select></label>
      <label className="field">伴奏<select value={backing} disabled={busy} onChange={event => setBacking(event.currentTarget.value)}>
        <option value="">选择无人声的音轨</option>
        {streams.map((stream, index) => <option key={stream.id} value={stream.id}>{streamLabel(stream, index)}</option>)}
      </select></label>
      {original && original === backing && <p className="inline-error">原唱和伴奏需要选择不同音轨。</p>}
      <button className="primary full" disabled={!canSave} onClick={() => { void save() }}>{busy ? '正在保存…' : '保存原伴标记'}</button>
    </>}
    {saved && <div className="save-result" role="status">
      <strong>{result?.status === 'EXECUTED' ? '标记已保存，电视已应用' : applicationFailure ? '标记已保存，电视尚未应用'
        : awaiting ? '标记已保存，等待电视应用' : '原伴标记已保存到本 NAS'}</strong>
      {applicationFailure && <p className="muted">{applicationFailure}。保存的标记会保留。</p>}
      {current && applicationFailure && <button className="btn-glass" disabled={busy || state.busy || pending} onClick={() => { void apply() }}>重新应用到电视</button>}
    </div>}
  </div>
}
