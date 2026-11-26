import { Fragment, useCallback, useEffect, useId, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import { SongCover } from '@/components/song-cover'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ApiError, authRequest } from '@/lib/auth'
import { accompanimentUrl, songRoles, type AudioJob, type AudioRoles, type AudioRow, type AudioVersion, type Backend, type Node, type SeparationCapabilities, type SeparationProfile } from '../api'
import { SeparationControls } from '../batch-dialogs'
import { analysisReason, audioFailureMessage, backendName, failure, jobKinds, jobStates, latestAnalysis, latestJob, originLabel, profileBackends, profileName, profileReady, rolesSummary, streamLabel } from '../presentation'
import { ErrorNotice, field, muted, StatusBadge } from '../workbench-ui'
import { AccompanimentPreview, AudioTrackPreview, type AccompanimentPreviewHandle } from './track-previews'

export interface AudioRolesPanelProps {
  songId: string
  song?: AudioRow
  canProcess?: boolean
  separation?: SeparationCapabilities
  backends?: Backend[]
  workbench?: boolean
  onChanged?: () => void
  onSetup?: () => void
}

const inFlight = (job?: AudioJob) => !!job && ['QUEUED', 'RUNNING'].includes(job.state)
const emptyDevices: Backend[] = []
const actionRow = 'flex flex-wrap items-center gap-2'
const sectionBox = 'grid gap-3 rounded-lg border border-border p-3 sm:p-4'
const dateFormatter = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const versionTitle = (version: AudioVersion) => `${profileName(version.separationProfile)} · ${version.preview ? '12 秒试听' : '整曲'} · ${version.outputFormat === 'flac' ? 'FLAC' : 'AAC'}`
const versionDate = (version: AudioVersion) => version.createdAt ? dateFormatter.format(version.createdAt) : ''

function Options({ title, children, label }: { title: ReactNode; label?: string; children: ReactNode }) {
  return <details className="min-w-0 rounded-lg border border-border px-3" aria-label={label}>
    <summary className="min-h-11 py-2.5 text-sm font-semibold">{title}</summary>
    <div className="grid min-w-0 gap-3 pb-3">{children}</div>
  </details>
}

export function AudioRolesPanel(props: AudioRolesPanelProps) {
  return <Panel key={props.songId} {...props} />
}

function Panel({ songId, song, canProcess = true, separation, backends, workbench, onChanged, onSetup }: AudioRolesPanelProps) {
  const [detail, setDetail] = useState<AudioRoles>()
  const [original, setOriginal] = useState('')
  const [error, setError] = useState('')
  const [readError, setReadError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [node, setNode] = useState<Node>()
  const [profile, setProfile] = useState<SeparationProfile>('DSP_FAST')
  const [preferred, setPreferred] = useState('')
  const [sourceAudio, setSourceAudio] = useState('')
  const [sourceConfirmed, setSourceConfirmed] = useState(false)
  const [deleting, setDeleting] = useState<AudioVersion>()
  const preview = useRef<AccompanimentPreviewHandle>(null)
  const root = useRef<HTMLElement>(null)
  const lifetime = useRef<AbortController | null>(null)
  const pendingRead = useRef<AbortController | null>(null)
  const latest = useRef<AudioRoles | undefined>(undefined)
  const writing = useRef(false)
  const radioGroup = useId()

  const base = songRoles(songId)
  const capabilities = separation || node?.separation
  const devices = profileBackends(capabilities, profile, backends ?? node?.backends ?? emptyDevices)
  const selectedDevice = devices.some(device => device.id === preferred) ? preferred : ''
  const reusingSource = !!sourceAudio || (detail?.state === 'CONFIRMED' && !!detail.backingId)
  const ready = profileReady(capabilities, reusingSource ? 'DSP_FAST' : profile, canProcess)
  const summary = rolesSummary(detail)
  const streams = detail?.streams ?? []
  const uniqueOriginal = detail?.state === 'CONFIRMED' && detail.originalSelection?.kind === 'UNIQUE_AUDIO'
  const canGenerate = streams.length === 1 || uniqueOriginal || reusingSource
  const separate = latestJob(detail, 'SEPARATE')
  const deepAnalyze = latestJob(detail, 'ANALYZE')
  const analyze = latestAnalysis(detail)
  const quick = latestJob(detail, 'FAST')
  const running = detail?.jobs.filter(inFlight) ?? []
  const history = detail?.jobs.filter(job => !inFlight(job)) ?? []
  const versions = detail?.versions ?? []
  const reading = running.some(job => job.kind !== 'SEPARATE')
  const canAnalyze = !deepAnalyze || ['FAILED', 'CANCELLED'].includes(deepAnalyze.state) ||
    (deepAnalyze.state === 'SUCCEEDED' && detail?.state !== 'CONFIRMED' && deepAnalyze.resultState !== 'CONFIDENT')
  const backing = original ? streams.find(stream => stream.id !== original)?.id || '' : ''
  const confirmed = detail?.state === 'CONFIRMED' && original === detail.originalId
  const needsNode = !detail?.streams || (streams.length === 1 && !detail.backingResource) || (streams.length === 2 && canAnalyze)
  const generationDisabled = busy || !ready || !canGenerate || inFlight(separate) || (!!sourceAudio && !sourceConfirmed)
  const extension = song?.relativePath?.split('.').pop()?.toUpperCase()
  const duration = detail?.duration || detail?.backingResource?.duration
  const durationLabel = duration ? `${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, '0')}` : ''
  const isCurrent = (version: AudioVersion) => version.jobId === detail?.backingResource?.jobId || !!versions.find(item => item.jobId === version.jobId)?.active

  const accept = useCallback((value: AudioRoles | undefined) => {
    if (!value?.state) return
    if (!latest.current || latest.current.revision !== value.revision) setOriginal(value.state === 'CONFIRMED' ? value.originalId ?? '' : '')
    latest.current = value
    setDetail(value)
  }, [])

  const load = useCallback(async (owner: AbortController) => {
    if (owner.signal.aborted) return
    pendingRead.current?.abort()
    const request = new AbortController()
    pendingRead.current = request
    const { signal } = request
    const cancel = () => request.abort(owner.signal.reason)
    owner.signal.addEventListener('abort', cancel, { once: true })
    try {
      const value = await authRequest<AudioRoles>(`${base}/audio-roles`, 'GET', undefined, 10000, signal)
      if (signal.aborted) return
      accept(value)
      setReadError('')
    } catch (reason) {
      if (!signal.aborted) setReadError(failure(reason, '读取失败'))
    } finally {
      owner.signal.removeEventListener('abort', cancel)
      if (pendingRead.current === request) pendingRead.current = null
    }
  }, [accept, base])

  useEffect(() => {
    const owner = new AbortController()
    lifetime.current = owner
    let timer: ReturnType<typeof setTimeout> | undefined
    async function poll() {
      if (owner.signal.aborted) return
      if (!writing.current) await load(owner)
      if (!owner.signal.aborted) timer = setTimeout(() => void poll(), 4000)
    }
    void poll()
    return () => { owner.abort(); clearTimeout(timer) }
  }, [load])

  useEffect(() => {
    if (separation) return
    const request = new AbortController()
    void authRequest<Node>('/api/v1/audio-processing/node', 'GET', undefined, 60000, request.signal)
      .then(value => { if (!request.signal.aborted) setNode(value) })
      .catch(() => { /* Older nodes keep the legacy controls. */ })
    return () => request.abort()
  }, [separation])

  useEffect(() => {
    if (preferred && !selectedDevice) setPreferred('')
  }, [preferred, selectedDevice])

  async function action<T>(run: () => Promise<T>, message: string, receive?: (value: T) => void) {
    const owner = lifetime.current
    if (!owner || owner.signal.aborted || writing.current) return false
    writing.current = true
    setBusy(true)
    setError('')
    setNotice('')
    pendingRead.current?.abort()
    try {
      const result = await run()
      if (owner.signal.aborted) return false
      receive?.(result)
      setNotice(message)
      onChanged?.()
      await load(owner)
      return !owner.signal.aborted
    } catch (reason) {
      if (!owner.signal.aborted) {
        setError(failure(reason))
        if (reason instanceof ApiError && reason.status === 409) await load(owner)
      }
      return false
    } finally {
      writing.current = false
      if (!owner.signal.aborted) setBusy(false)
    }
  }
  function acceptQueuedJob(job: AudioJob) {
    const value = latest.current
    if (!value || !job?.id || !inFlight(job)) return
    const prior = value.jobs.find(item => item.id === job.id)
    accept({ ...value, jobs: [{ ...prior, ...job }, ...value.jobs.filter(item => item.id !== job.id)] })
  }
  function submit(kind: string, message: string) {
    void action(() => authRequest<AudioJob>(`${base}/audio-jobs`, 'POST', { kind }), message, acceptQueuedJob)
  }
  function generate(preview: boolean, outputFormat: 'aac' | 'flac' = 'aac') {
    if (generationDisabled) return
    void action(() => authRequest<AudioJob>(`${base}/audio-jobs`, 'POST', {
      kind: 'SEPARATE', separationProfile: reusingSource ? 'DSP_FAST' : profile, backend: reusingSource ? '' : selectedDevice, preview, outputFormat,
      ...(sourceAudio ? { sourceAudioId: sourceAudio, sourceConfirmed: true } : {}),
    }), preview ? '已加入 12 秒试听队列，完成后可在伴奏版本中播放' : outputFormat === 'flac'
      ? '已加入 FLAC 导出队列，将从源文件重新按所选配方生成' : '已加入整曲生成队列。已有伴奏会保留，可试听后切换', acceptQueuedJob)
  }
  function save() {
    void action(() => authRequest<AudioRoles>(`${base}/audio-roles`, 'PUT', { originalId: original, backingId: backing, revision: detail?.revision }), '已保存，下次点这首歌时生效', accept)
  }
  async function deleteVersion() {
    if (!deleting || isCurrent(deleting)) return
    const id = deleting.jobId
    const success = await action(() => authRequest(accompanimentUrl(songId, id), 'DELETE'), '已删除伴奏版本', () => {
      const value = latest.current
      if (value) accept({ ...value, versions: value.versions?.filter(version => version.jobId !== id) })
      preview.current?.stopVersion(id)
    })
    if (success) setDeleting(undefined)
  }
  function retryRead() {
    if (lifetime.current && !writing.current) void load(lifetime.current)
  }
  function pauseOther(event: SyntheticEvent<HTMLElement>) {
    if (!(event.target instanceof HTMLAudioElement)) return
    root.current?.querySelectorAll('audio').forEach(audio => { if (audio !== event.target && !audio.paused) audio.pause() })
  }

  return <section ref={root} className="grid min-w-0 gap-4" aria-label="原唱与伴奏" onPlayCapture={pauseOther}>
    {song && <header className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-border p-3">
      <SongCover songId={songId} title={song.title} fallbackOnly={!song.coverAvailable} variant="original" className="size-14" />
      <div className="min-w-0 grow"><h2 className="font-semibold wrap-anywhere">{song.title}</h2><p className="text-sm text-muted-foreground wrap-anywhere">{song.artists?.join(' / ') || '未知歌手'}</p></div>
      <div className="flex flex-wrap gap-1">{[song.sourceName, extension, durationLabel].filter(Boolean).map((item, index) => <Badge key={index} variant="outline">{item}</Badge>)}</div>
    </header>}
    {!deleting && <ErrorNotice error={error} />}
    {!deleting && <ErrorNotice error={readError} retryLabel="重试读取音轨" retry={retryRead} />}
    {notice && <p className="text-sm text-primary" role="status">{notice}</p>}
    {detail?.backingResource && <AccompanimentPreview ref={preview} songId={songId} version={detail.backingResource} originalDuration={detail.duration} />}
    {(!detail?.backingResource || detail.packageRoleHint) && <div className={sectionBox}>
      <StatusBadge tone={summary.tone}>{summary.tag}</StatusBadge>
      <div className="grid gap-1"><h3 className="font-semibold">{summary.title}</h3>{summary.hint && <p className={muted}>{summary.hint}</p>}</div>
    </div>}
    {detail?.state === 'CONFIRMED' && detail.origin && <dl className="flex flex-wrap gap-2 text-sm"><dt className={muted}>标记来源</dt><dd>{originLabel(detail.origin)}</dd></dl>}
    {detail && !detail.streams && !uniqueOriginal && <div className={actionRow}>
      <Button type="button" disabled={busy || reading} onClick={() => submit('PROBE', '已开始读取音轨')}>读取音轨</Button>
    </div>}

    {streams.length === 2 ? <fieldset disabled={busy} className={sectionBox}>
      <legend className="px-1 font-semibold">哪一条是原唱？</legend>
      {streams.map((stream, index) => <label key={stream.id} className="flex min-h-11 min-w-0 items-center gap-2 rounded-md border border-border p-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-secondary">
        <input type="radio" className="size-4 shrink-0 accent-primary" name={radioGroup} value={stream.id} checked={original === stream.id} onChange={() => setOriginal(stream.id)} />
        <span className="min-w-0 grow wrap-anywhere">{streamLabel(stream, index)}</span>{original && <Badge variant={original === stream.id ? 'secondary' : 'outline'}>{original === stream.id ? '原唱' : '伴奏'}</Badge>}
      </label>)}
      <AudioTrackPreview songId={songId} streams={streams} />
      <div className={actionRow}>
        <Button type="button" disabled={busy || !backing || (confirmed && detail?.origin !== 'AUTO')} onClick={save}>{confirmed && detail?.origin === 'AUTO' ? '确认自动标记' : '保存标记'}</Button>
        {detail?.state !== 'CONFIRMED' && <Button type="button" variant="outline" disabled={busy || reading} onClick={() => submit('FAST', '已开始快速识别。不确定时保留人工确认。')}>
          {quick ? '重新快速识别' : '快速识别'}
        </Button>}
        {canAnalyze && <Button type="button" variant="outline" disabled={busy || !canProcess || reading} onClick={() => submit('ANALYZE', '已开始深度识别，将分离多个片段的人声，耗时较长')}>深度识别</Button>}
      </div>
    </fieldset> : streams.length > 2 && <section className={sectionBox} aria-label="逐轨试听"><h3 className="font-semibold">逐轨试听</h3><AudioTrackPreview songId={songId} streams={streams} /></section>}

    {capabilities && (streams.length > 0 || uniqueOriginal) ? <section className={sectionBox} aria-label="生成与试听伴奏">
      <h3 className="font-semibold">{reusingSource ? '提取已确认的伴奏' : '生成新伴奏'}</h3>
      {!reusingSource && canGenerate && <SeparationControls profile={profile} backend={selectedDevice} backends={devices} busy={busy || inFlight(separate)} cards={workbench}
        onProfile={setProfile}
        onBackend={setPreferred} />}
      {!canGenerate && <p className={muted}>请先试听并标记原唱与伴奏，或选择已确认的源伴奏音轨。</p>}
      {!ready && <p className={muted}>所选方案尚未通过节点试跑。{onSetup && <Button type="button" variant="ghost" size="sm" onClick={onSetup}>准备环境</Button>}</p>}
      <div className={actionRow}>
        <Button type="button" variant="outline" disabled={generationDisabled} onClick={() => generate(true)}>生成 12 秒试听</Button>
        <Button type="button" disabled={generationDisabled} onClick={() => generate(false)}>生成整曲伴奏</Button>
      </div>
    </section> : (streams.length === 1 || uniqueOriginal) && !detail?.backingResource && !inFlight(separate) && <div className={actionRow}>
      <Button type="button" disabled={busy || !canProcess} onClick={() => submit('SEPARATE', '已加入生成队列，可以关闭此窗口，完成后自动可用')}>
        {separate?.state === 'FAILED' ? '重新生成伴奏' : '生成独立伴奏'}
      </Button>
    </div>}

    {!!running.length && <ul className="divide-y divide-border rounded-lg border border-border px-3 text-sm" aria-label="进行中的任务">
      {running.map(job => <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span>{jobKinds[job.kind] || job.kind} · {jobStates[job.state]}{job.error ? ` · ${audioFailureMessage(job.error)}` : ''}</span>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void action(() => authRequest(`${base}/audio-jobs/${encodeURIComponent(job.id)}/cancel`, 'POST'), '已取消任务')}>取消任务</Button>
      </li>)}
    </ul>}

    {capabilities && streams.length > 0 && <Options title="从已有音轨提取伴奏">
      {streams.length === 1 && <AudioTrackPreview songId={songId} streams={streams} />}
      <label className="grid gap-2 text-sm">已确认的源伴奏
        <select className={field} aria-label="已确认的源伴奏" value={sourceAudio} disabled={busy || inFlight(separate)}
          onChange={event => { setSourceAudio(event.target.value); setSourceConfirmed(false) }}>
          <option value="">{detail?.backingId ? '使用已标记的伴奏音轨' : '没有源伴奏，按方案生成'}</option>
          {streams.map((stream, index) => <Fragment key={stream.id}>
            <option value={stream.id}>{streamLabel(stream, index)} · 整条</option>
            {stream.channels === 2 && <>
              <option value={stream.id + ':LEFT'}>音轨 {index + 1} · 左声道</option><option value={stream.id + ':RIGHT'}>音轨 {index + 1} · 右声道</option>
            </>}
          </Fragment>)}
        </select>
      </label>
      {sourceAudio && <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={sourceConfirmed} disabled={busy || inFlight(separate)} onChange={event => setSourceConfirmed(event.target.checked)} />
        我已试听，确认所选音轨或声道是伴奏
      </label>}
    </Options>}

    {!!versions.length && <Options title={<>伴奏版本与删除 <Badge variant="outline">{versions.length}</Badge></>} label="伴奏版本">
      {versions.map(version => {
        const current = isCurrent(version)
        const url = accompanimentUrl(songId, version.jobId)
        return <article className={sectionBox} key={version.jobId}>
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div><h4 className="font-semibold">{versionTitle(version)}</h4>{versionDate(version) && <time className={muted}>{versionDate(version)} 生成</time>}</div>
            {current && <Badge variant="secondary">当前使用</Badge>}
          </header>
          <audio className="w-full" src={url} controls preload="none" aria-label={versionTitle(version) + '试听'} />
          <div className={actionRow}>
            <Button variant="outline" size="sm" asChild><a href={url} download={`${songId}-${version.jobId}.${version.outputFormat === 'flac' ? 'flac' : 'm4a'}`}>下载{version.outputFormat === 'flac' ? ' FLAC' : ''}</a></Button>
            {!version.preview && version.outputFormat !== 'flac' && !current && <Button type="button" variant="outline" size="sm" disabled={busy}
              onClick={() => void action(() => authRequest<AudioRoles>(`${url}/activate`, 'POST'), '已切换当前伴奏，下次播放生效', accept)}>设为当前伴奏</Button>}
            <Button type="button" variant="ghost" size="sm" className="text-destructive" aria-label={current ? '当前伴奏不能删除' : '删除 ' + versionTitle(version)} disabled={busy || current}
              onClick={() => { setError(''); setDeleting(version) }}>删除</Button>
          </div>
        </article>
      })}
    </Options>}
    {capabilities && (streams.length > 0 || uniqueOriginal) && <Options title="从源文件导出 FLAC"><Button type="button" variant="outline" className="justify-self-start" disabled={generationDisabled} onClick={() => generate(false, 'flac')}>生成 FLAC 导出</Button></Options>}
    {analyze?.evidence && <Options title="识别依据" label="识别依据">
      <p className={muted}>{analyze.evidence.analysisVersion || '旧版分析'} · {analyze.evidence.method === 'LABELS' ? '音轨标签' : `${analyze.evidence.vocalScores?.length || analyze.evidence.vocalRatio?.length || 0} 个片段`}。
        {analyze.evidence.vocalScores ? '数值为人声分类分数' : '数值为人声与输入的能量比'}，不是准确率。</p>
      {analyze.reason && <p className={muted}>{analysisReason(analyze.reason)}</p>}
      <ul className={muted}>{(analyze.evidence.vocalScores || analyze.evidence.vocalRatio)?.map((pair, index) => {
        const window = analyze.evidence?.windows?.[index]
        return <li key={index}>片段 {index + 1}{window ? `（${Math.round(window.start)} 秒起）` : ''} · 音轨 1：{pair[0].toFixed(3)} · 音轨 2：{pair[1].toFixed(3)}</li>
      })}</ul>
    </Options>}
    {!!history.length && <Options title={<>处理记录 <Badge variant="outline">{history.length}</Badge></>}>
      <ul className="space-y-2 text-sm">{history.map(job => <li key={job.id} className="wrap-anywhere">
        {job.createdAt ? `${new Date(job.createdAt).toLocaleString('zh-CN')} · ` : ''}{jobKinds[job.kind] || job.kind} · {jobStates[job.state] || job.state}
        {job.backend ? ` · ${backendName(job.backend)}` : ''}{job.error && <span className="text-destructive"> · {audioFailureMessage(job.error)}</span>}
      </li>)}</ul>
    </Options>}
    {!canProcess && needsNode && !capabilities && <p className={muted}>分离环境未就绪。{onSetup && <Button type="button" variant="ghost" size="sm" onClick={onSetup}>去准备环境</Button>}</p>}
    {detail?.jobs.some(job => job.cleanupState === 'PENDING') && <Options title="临时采样文件待清理，不影响已保存的伴奏">
      <p className={muted}>音轨处理结果已保留。后台会单独重试清理，不会重新识别。</p>
    </Options>}

    {deleting && <Dialog open onOpenChange={open => { if (!open && !busy) setDeleting(undefined) }}>
      <DialogContent showCloseButton={!busy} onPointerDownOutside={event => { if (busy) event.preventDefault() }}>
        <DialogHeader>
          <DialogTitle>删除这个伴奏版本？</DialogTitle>
          <DialogDescription>该伴奏版本将被永久删除。源歌曲和当前使用的伴奏会保留。</DialogDescription>
        </DialogHeader>
        <p className="font-semibold">{versionTitle(deleting)}</p>
        {versionDate(deleting) && <p className={muted}>{versionDate(deleting)} 生成</p>}
        <ErrorNotice error={error} />
        <ErrorNotice error={readError} retryLabel="重试读取音轨" retry={retryRead} />
        {isCurrent(deleting) && <p className="text-sm text-destructive">此版本已成为当前伴奏，请先切换其他版本。</p>}
        <div className={actionRow + ' justify-end'}>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setDeleting(undefined)}>保留版本</Button>
          <Button type="button" variant="outline" className="text-destructive" disabled={busy || isCurrent(deleting)} onClick={() => void deleteVersion()}>确认删除</Button>
        </div>
      </DialogContent>
    </Dialog>}
  </section>
}
