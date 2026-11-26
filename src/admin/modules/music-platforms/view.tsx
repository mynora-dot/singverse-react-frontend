import { useEffect, useRef, useState } from 'react'
import { useBlocker, useLocation, useNavigate } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ApiError } from '@/lib/auth'
import { metadataDefaults, musicPlatformSettings, providerNames, type MetadataSettings, type MusicProvider } from './api'
import { providerIcons } from './icons'

const platforms = Object.keys(providerNames) as MusicProvider[]
type Draft = Omit<MetadataSettings, 'minIntervalSeconds' | 'maxIntervalSeconds'> & {
  thresholdPercent?: string
  minIntervalSeconds: string
  maxIntervalSeconds: string
}
type Confirmation = 'RUNNING' | 'UNKNOWN'
const input = 'min-h-11 w-20 rounded-md border border-input bg-card px-2 tabular-nums'
const errorClass = 'text-sm text-destructive'
const returnFallback = '/library/songs/metadata'

function safeReturnPath(values: string[]) {
  const [value] = values
  if (values.length !== 1 || !value?.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return undefined
  const target = new URL(value, window.location.origin)
  if (target.origin !== window.location.origin || !/^\/(library|system\/tasks)(\/|$)/.test(target.pathname)) return undefined
  return target.pathname + target.search + target.hash
}

function toDraft(config: MetadataSettings): Draft {
  return {
    enabled: config.enabled, providers: [...config.providers], autoApply: config.autoApply,
    threshold: config.threshold,
    minIntervalSeconds: String(config.minIntervalSeconds ?? metadataDefaults.minIntervalSeconds),
    maxIntervalSeconds: String(config.maxIntervalSeconds ?? metadataDefaults.maxIntervalSeconds),
  }
}
function readNumber(value: string) {
  return value.trim() ? Number(value) : NaN
}
function displayPercent(threshold: number) {
  return String(Number(`${threshold}e2`))
}
function toSettings(draft: Draft) {
  const { threshold, thresholdPercent, minIntervalSeconds, maxIntervalSeconds, ...settings } = draft
  return {
    ...settings,
    threshold: thresholdPercent === undefined ? threshold : Number(`${readNumber(thresholdPercent)}e-2`),
    minIntervalSeconds: readNumber(minIntervalSeconds),
    maxIntervalSeconds: readNumber(maxIntervalSeconds),
  }
}
function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}
function Switch({ id, checked, name, onChange }: { id: string; checked: boolean; name: string; onChange: (checked: boolean) => void }) {
  return <div className="relative inline-flex items-center">
    <input id={id} type="checkbox" role="switch" name={name} className="peer absolute size-full cursor-pointer opacity-0" checked={checked} onChange={event => onChange(event.target.checked)} />
    <span aria-hidden="true" className="pointer-events-none grid h-7 w-12 items-center rounded-full border border-border bg-muted px-1 peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2"><span className={`size-5 rounded-full bg-card shadow-sm transition-transform ${checked ? 'translate-x-4' : ''}`} /></span>
  </div>
}

export function MusicPlatformsView() {
  const { search } = useLocation()
  const navigate = useNavigate()
  const [draft, setDraft] = useState<Draft>()
  const [baseline, setBaseline] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const runningRequest = useRef<AbortController>(null)
  const answerSave = useRef<((confirmed: boolean) => void) | null>(null)
  const saveButton = useRef<HTMLButtonElement>(null)
  const returnButton = useRef<HTMLButtonElement>(null)
  const returnOpener = useRef<HTMLElement | null>(null)
  const restoreSaveFocus = useRef(false)
  const returnPaths = new URLSearchParams(search).getAll('returnTo')
  const returnTo = safeReturnPath(returnPaths) ?? returnFallback
  const settings = draft && toSettings(draft)
  const dirty = !!settings && JSON.stringify(settings) !== baseline
  const threshold = settings?.threshold ?? NaN
  const minIntervalSeconds = settings?.minIntervalSeconds ?? NaN
  const maxIntervalSeconds = settings?.maxIntervalSeconds ?? NaN
  const invalidProviders = !!draft?.enabled && !draft.providers.length
  const invalidThreshold = !Number.isFinite(threshold) || threshold < .8 || threshold > 1
  const invalidInterval = !Number.isInteger(minIntervalSeconds) || !Number.isInteger(maxIntervalSeconds) || minIntervalSeconds < 0 || maxIntervalSeconds > 300 || minIntervalSeconds > maxIntervalSeconds
  const invalid = invalidProviders || invalidThreshold || invalidInterval
  const blocker = useBlocker(({ currentLocation, nextLocation }) => (dirty || busy) && currentLocation.pathname !== nextLocation.pathname)

  useEffect(() => {
    if (blocker.state === 'blocked' && busy) {
      setNotice('正在保存设置，请稍候')
      blocker.reset()
    }
  }, [blocker, busy])
  useEffect(() => {
    if (!dirty && !busy) return
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty, busy])
  useEffect(() => () => {
    runningRequest.current?.abort()
    answerSave.current?.(false)
    answerSave.current = null
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    void musicPlatformSettings.get(controller.signal).then(settings => {
      if (!controller.signal.aborted) applySaved(settings)
    }).catch(error => {
      if (!controller.signal.aborted) setError(errorMessage(error, '音乐平台读取失败，请重试。'))
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [attempt])

  function applySaved(settings: MetadataSettings) {
    const value = toDraft(settings)
    setDraft(value)
    setBaseline(JSON.stringify(toSettings(value)))
  }
  function change(patch: Partial<Draft>) {
    setDraft(current => current && ({ ...current, ...patch }))
    setNotice('')
  }
  function finishConfirmation(confirmed: boolean) {
    const resolve = answerSave.current
    if (!resolve) return
    answerSave.current = null
    restoreSaveFocus.current = !confirmed
    setConfirmation(undefined)
    resolve(confirmed)
  }
  function restoreFocus(event: Event, target: HTMLElement | null) {
    if (!target?.isConnected) return
    event.preventDefault()
    target.focus({ preventScroll: true })
  }
  async function save() {
    if (!settings || !dirty || invalid || runningRequest.current || loading) return
    const controller = new AbortController()
    const { signal } = controller
    runningRequest.current = controller
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const status = await musicPlatformSettings.hasRunningBatch(signal).then(running => running ? 'RUNNING' : undefined, () => 'UNKNOWN')
      if (signal.aborted) return
      if (status === 'RUNNING' || status === 'UNKNOWN') {
        const confirmed = await new Promise<boolean>(resolve => {
          answerSave.current = resolve
          setConfirmation(status)
        })
        if (!confirmed || signal.aborted) return
      }
      const saved = await musicPlatformSettings.save(settings, signal).catch(async failure => {
        if (signal.aborted || (failure instanceof ApiError && failure.status < 500)) throw failure
        const persisted = await musicPlatformSettings.get(signal).catch(() => undefined)
        if (!persisted || JSON.stringify(toSettings(toDraft(persisted))) !== JSON.stringify(settings)) throw failure
        return persisted
      })
      if (signal.aborted) return
      applySaved(saved)
      setNotice('音乐平台设置已保存')
    } catch (error) {
      if (!signal.aborted) setError(errorMessage(error, '保存失败，修改已保留，可重试。'))
    } finally {
      runningRequest.current = null
      if (!signal.aborted) {
        setBusy(false)
        setNotice(current => current === '正在保存设置，请稍候' ? '' : current)
      }
    }
  }

  return (
    <section className="grid max-w-6xl gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-3xl font-semibold tracking-tight">音乐平台</h1><Button ref={returnButton} type="button" variant="outline" disabled={busy} onClick={() => void navigate(returnTo)}>{returnPaths.length ? '返回原页面' : '查看歌曲信息'}</Button></header>
      {loading && <p role="status" className="rounded-xl border border-border bg-card p-6 text-muted-foreground">正在读取音乐平台设置</p>}
      {!draft && error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle><AlertDescription><Button type="button" variant="outline" size="sm" onClick={() => setAttempt(value => value + 1)}>重新读取</Button></AlertDescription></Alert>}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {draft && (
        <form className="sv-panel overflow-hidden rounded-xl border border-border shadow-sm" aria-label="音乐平台设置" aria-busy={busy} onSubmit={event => { event.preventDefault(); void save() }}>
          <fieldset className="grid min-w-0 md:grid-cols-2" disabled={busy || loading}>
            <section className="grid content-start gap-4 p-4 sm:p-6" aria-labelledby="platform-query-title">
              <div className="flex items-center justify-between gap-2"><h2 id="platform-query-title" className="text-lg font-semibold"><label htmlFor="platform-query">平台查询</label></h2><Switch id="platform-query" name="enabled" checked={draft.enabled} onChange={enabled => change({ enabled })} /></div>
              <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="查询平台" aria-describedby={invalidProviders ? 'platform-provider-error' : undefined}>
                {platforms.map(provider => (
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm" key={provider}>
                    <img src={providerIcons[provider]} width={18} height={18} alt="" className="rounded-sm" /><span className="grow">{providerNames[provider]}</span>
                    <input className="size-4 accent-primary" type="checkbox" name="providers" value={provider} checked={draft.providers.includes(provider)} onChange={event => change({ providers: event.target.checked ? [...draft.providers, provider] : draft.providers.filter(value => value !== provider) })} />
                  </label>
                ))}
              </div>
              {invalidProviders && <p id="platform-provider-error" className={errorClass} role="alert">请至少选择一个平台，或关闭平台查询。</p>}
              <Button type="button" variant="ghost" className="justify-self-start text-primary" disabled={draft.enabled && draft.providers.length === platforms.length} onClick={() => change({ enabled: true, providers: [...platforms] })}>启用全部平台</Button>
            </section>
            <section className="grid content-start gap-4 border-t border-border p-4 sm:p-6 md:border-t-0 md:border-l" aria-labelledby="platform-batch-title">
              <h2 id="platform-batch-title" className="text-lg font-semibold">批量匹配</h2>
              <div className="flex items-center justify-between gap-3"><label htmlFor="platform-auto-apply">自动应用高相似度候选</label><Switch id="platform-auto-apply" name="autoApply" checked={draft.autoApply} onChange={autoApply => change({ autoApply })} /></div>
              <div className="flex flex-wrap items-center justify-between gap-2"><label htmlFor="platform-threshold">匹配阈值<span className="sr-only">（百分比）</span></label><div className="flex items-center gap-2"><input id="platform-threshold" name="threshold" className={input} type="number" min={80} max={100} step="any" required inputMode="decimal" aria-invalid={invalidThreshold} aria-describedby={invalidThreshold ? 'platform-threshold-error' : undefined} value={draft.thresholdPercent ?? displayPercent(draft.threshold)} onChange={event => change({ thresholdPercent: event.target.value })} /><span aria-hidden="true">%</span></div>
                {invalidThreshold && <p id="platform-threshold-error" className={errorClass + ' w-full'} role="alert">阈值需要在 80%～100% 之间。</p>}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2" role="group" aria-labelledby="platform-interval-label">
                <span id="platform-interval-label">每首歌后等待</span><div className="flex flex-wrap items-center gap-2">
                  <input className={input} name="minIntervalSeconds" aria-label="最短请求间隔（秒）" type="number" inputMode="numeric" min={0} max={300} step={1} required aria-invalid={invalidInterval} aria-describedby={invalidInterval ? 'platform-interval-error' : undefined} value={draft.minIntervalSeconds} onChange={event => change({ minIntervalSeconds: event.target.value })} />
                  <span aria-hidden="true">至</span>
                  <input className={input} name="maxIntervalSeconds" aria-label="最长请求间隔（秒）" type="number" inputMode="numeric" min={0} max={300} step={1} required aria-invalid={invalidInterval} aria-describedby={invalidInterval ? 'platform-interval-error' : undefined} value={draft.maxIntervalSeconds} onChange={event => change({ maxIntervalSeconds: event.target.value })} /><span aria-hidden="true">秒</span>
                </div>
                {invalidInterval && <p id="platform-interval-error" className={errorClass + ' w-full'} role="alert">请求间隔需要在 0～300 秒之间，最大值不能小于最小值。</p>}
                <p className="w-full text-sm text-muted-foreground">此间隔用于批量匹配。单曲和批量匹配查询同一平台时，共用该平台的限速。</p>
              </div>
            </section>
          </fieldset>
          <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-border px-4 py-3 sm:px-6"><Button ref={saveButton} type="submit" disabled={busy || loading || !dirty || invalid}>{busy ? '正在保存…' : '保存设置'}</Button>{error && <p className={errorClass + ' order-first mr-auto'} role="alert">{error}</p>}</footer>
        </form>
      )}
      <Dialog open={!!confirmation} onOpenChange={open => { if (!open) finishConfirmation(false) }}>
        <DialogContent onCloseAutoFocus={event => {
          if (restoreSaveFocus.current) restoreFocus(event, saveButton.current)
          restoreSaveFocus.current = false
        }}>
          <DialogHeader>
            <DialogTitle>{confirmation === 'RUNNING' ? '保存并暂停批次' : '确认保存设置'}</DialogTitle>
            <DialogDescription>{confirmation === 'RUNNING' ? '保存会暂停当前匹配批次。已写入的结果会保留，可在歌曲信息页继续。'
              : '暂时无法读取匹配任务状态。保存会暂停正在运行的匹配批次，可在歌曲信息页继续。'}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => finishConfirmation(false)}>继续编辑</Button>
            <Button type="button" onClick={() => finishConfirmation(true)}>{confirmation === 'RUNNING' ? '保存并暂停' : '保存设置'}</Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={blocker.state === 'blocked' && !busy} onOpenChange={open => { if (!open && blocker.state === 'blocked') blocker.reset() }}>
        <DialogContent onOpenAutoFocus={() => {
          const focused = document.activeElement
          returnOpener.current = focused instanceof HTMLElement && focused !== document.body ? focused : returnButton.current
        }} onCloseAutoFocus={event => {
          restoreFocus(event, returnOpener.current)
          returnOpener.current = null
        }}>
          <DialogHeader><DialogTitle>有未保存的设置</DialogTitle><DialogDescription>离开会放弃尚未保存的音乐平台设置。</DialogDescription></DialogHeader>
          <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" onClick={() => blocker.state === 'blocked' && blocker.reset()}>继续编辑</Button><Button type="button" onClick={() => {
            returnOpener.current = null
            if (blocker.state === 'blocked') blocker.proceed()
          }}>放弃修改</Button></div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
