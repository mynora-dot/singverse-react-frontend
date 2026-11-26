import { useRef, useState, type FormEvent } from 'react'
import { PartyHttpError, requestId } from './api'
import type { PartySession } from './session'

interface Feedback { requestId: string; title: string; artist: string; versionLabel: string; description: string }

export function MissingSongForm({ keyword, session }: { keyword: string; session: PartySession }) {
  const [title, setTitle] = useState(keyword)
  const [artist, setArtist] = useState('')
  const [version, setVersion] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')
  const [frozen, setFrozen] = useState(false)
  const pending = useRef<Feedback | null>(null)
  const sending = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current || done || !title.trim()) return
    pending.current ??= { requestId: requestId(), title: title.trim(), artist: artist.trim(), versionLabel: version.trim(), description: description.trim() }
    sending.current = true
    setBusy(true)
    setFrozen(true)
    setError('')
    try {
      await session.call('missing-song-feedback', 'POST', pending.current)
      setDone(true)
    } catch (error) {
      setError(error instanceof Error ? error.message : '发送失败，内容已保留')
      if (error instanceof PartyHttpError && error.status >= 400 && error.status < 500) {
        pending.current = null
        setFrozen(false)
      }
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  if (done) return <div className="empty-state compact" role="status"><h3>缺歌反馈已记录</h3><p>已进入本 NAS 的处理列表，管理员补齐后就能点唱。</p></div>
  return <form className="stack" onSubmit={submit}>
    <p className="muted">没找到想唱的歌？留下歌名，交给家里的管理员补齐。</p>
    <label className="field"><span className="field-label">歌名<span className="required">必填</span></span>
      <input value={title} onChange={event => setTitle(event.currentTarget.value)} required maxLength={200} disabled={frozen} autoComplete="off" placeholder="想唱哪一首？" />
    </label>
    <label className="field"><span className="field-label">歌手<span className="muted">选填</span></span>
      <input value={artist} onChange={event => setArtist(event.currentTarget.value)} maxLength={200} disabled={frozen} autoComplete="off" placeholder="例如：周杰伦" />
    </label>
    <label className="field"><span className="field-label">想要的版本<span className="muted">选填</span></span>
      <input value={version} onChange={event => setVersion(event.currentTarget.value)} maxLength={100} disabled={frozen} placeholder="例如：MV、演唱会、伴奏" />
    </label>
    <label className="field"><span className="field-label">补充说明<span className="muted">选填</span></span>
      <textarea value={description} onChange={event => setDescription(event.currentTarget.value)} maxLength={2000} disabled={frozen} rows={3} placeholder="也可以留空" />
    </label>
    {error && <p className="inline-error" role="alert">{error}{frozen && '，可重试同一条反馈，不会重复登记。'}</p>}
    <button className="primary full" disabled={busy || !title.trim()}>{busy ? '正在提交…' : frozen ? '重试这条反馈' : '提交缺歌反馈'}</button>
  </form>
}
