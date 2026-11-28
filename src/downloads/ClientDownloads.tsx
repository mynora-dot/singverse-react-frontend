import { useEffect, useRef, useState } from 'react'
import { CircleAlert, Copy, Download, Info, LoaderCircle, PackageOpen, RefreshCw, Smartphone, Tv } from 'lucide-react'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { StatusStrip } from '@/components/admin'
import { FormField } from '@/components/workbench/fields'
import { copyText } from '@/lib/copy-text'
import { readRelease, reachableOrigin, type AvailableClientRelease, type ClientRelease, type Platform } from './api'
import './downloads.css'

const platforms = [
  { id: 'tv', title: '电视大屏端', minimum: 'Android TV · API 21+', icon: Tv },
  { id: 'mobile', title: '手机点歌端', minimum: 'Android 手机 · API 24+', icon: Smartphone },
] as const

const abiNames: Record<string, string> = {
  'arm64-v8a': 'arm64-v8a（推荐）',
  'armeabi-v7a': 'armeabi-v7a（32 位）',
  x86: 'x86（32 位）',
  x86_64: 'x86_64（64 位）',
}

type DownloadState = { status: 'loading' } | { status: 'resolved'; release: ClientRelease } | { status: 'error'; message: string }

function DownloadQr({ id, title, origin }: { id: Platform; title: string; origin: string }) {
  const [status, setStatus] = useState<'showing' | 'unavailable' | 'retrying'>('showing')
  const [attempt, setAttempt] = useState(0)
  const figure = useRef<HTMLElement>(null)
  const retry = useRef<HTMLButtonElement>(null)
  const showing = status === 'showing'

  return (
    <div>
      <figure ref={figure} tabIndex={-1} hidden={!showing}
        className={showing ? 'sv-download-qr' : undefined}>
        <img key={attempt}
          className="h-auto w-28 max-w-full rounded-md border border-border bg-white"
          src={`/api/v1/client-releases/${id}/qr?origin=${encodeURIComponent(origin)}`}
          alt={`${title}下载页二维码`}
          width={176}
          height={176}
          onError={() => setStatus('unavailable')}
          onLoad={() => {
            const restoreFocus = document.activeElement === retry.current
            setStatus('showing')
            if (restoreFocus) requestAnimationFrame(() => figure.current?.focus({ preventScroll: true }))
          }}
        />
        <figcaption>扫码打开下载页</figcaption>
      </figure>
      {!showing && <div className="grid justify-items-start gap-2">
        <p role="status" className="text-sm text-muted-foreground">{status === 'retrying' ? '正在读取二维码…' : '二维码暂不可用，可直接下载 APK。'}</p>
        <Button ref={retry} type="button" variant="outline" className="min-h-11" aria-disabled={status === 'retrying'} onClick={() => {
          if (status !== 'unavailable') return
          setStatus('retrying')
          setAttempt(value => value + 1)
        }}>重新读取{title}二维码</Button>
      </div>}
    </div>
  )
}

function Checksum({ label, value }: { label: string; value: string }) {
  const [result, setResult] = useState<{ value: string; message: string }>()
  async function copy() {
    setResult({ value, message: await copyText(value) ? '已复制' : '请选中校验码手动复制' })
  }
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1">
    <dt className="self-center font-medium">{label}</dt>
    <dd>
      <Button type="button" variant="ghost" size="icon" className="size-9" onClick={() => void copy()} aria-label={`复制 ${label}`} title={`复制 ${label}`}><Copy aria-hidden="true" /></Button>
    </dd>
    <dd className="col-span-full min-w-0 text-muted-foreground"><code className="font-mono text-xs wrap-anywhere">{value}</code>
      {result?.value === value && <span className="block text-xs" role="status">{result.message}</span>}
    </dd>
  </div>
}

function ReleaseDetails({ id, title, origin, release }: { id: Platform; title: string; origin?: string; release: AvailableClientRelease }) {
  const [abi, setAbi] = useState(() => release.variants?.find(variant => variant.abi === 'arm64-v8a')?.abi ?? release.variants?.[0]?.abi ?? '')
  const variant = release.variants?.find(item => item.abi === abi)
  const selected = variant ?? release
  const arches = variant ? variant.abi : release.abis.join(' / ')
  const rows = [
    ['安装包', `${(selected.size / 1024 / 1024).toFixed(1)} MB · ${arches}`],
    ['最低系统', `Android API ${release.minSdk}`],
  ]

  return (
    <div className="grid min-w-0 gap-3">
      <div className="sv-download-release">
        <dl className="grid min-w-0 content-start gap-1.5 text-sm">
          <div><dt className="text-xs text-muted-foreground">当前版本</dt><dd className="font-semibold tabular-nums">{release.versionName} <small className="text-muted-foreground">({release.versionCode})</small></dd></div>
          {rows.map(([label, value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="wrap-anywhere tabular-nums">{value}</dd></div>)}
        </dl>
        {origin && <DownloadQr id={id} title={title} origin={origin} />}
      </div>
      {release.variants && (
        <FormField label="处理器架构" htmlFor={`${id}-abi`} className="sv-workbench-form max-w-64">
          <select
            id={`${id}-abi`}
            aria-label={`${title}处理器架构`}
            className="sv-field w-full"
            value={abi}
            onChange={event => setAbi(event.target.value)}
          >
            {release.variants.map(item => <option key={item.abi} value={item.abi}>{abiNames[item.abi] ?? item.abi}</option>)}
          </select>
        </FormField>
      )}

      <Button asChild className="min-h-11 justify-self-start">
        <a href={selected.url} download><Download aria-hidden="true" />下载{title} APK</a>
      </Button>
      {release.notes && <details className="sv-download-disclosure"><summary>更新日志</summary>
        <p className="pb-2 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground wrap-anywhere">{release.notes}</p>
      </details>}

      <details className="sv-download-disclosure">
        <summary>安装包校验信息</summary>
        <dl className="grid gap-2 divide-y divide-border border-t border-border py-2 text-sm [&>div+div]:pt-2">
          <Checksum label="SHA-256" value={selected.sha256} />
          <Checksum label="签名证书 SHA-256" value={release.certificateSha256} />
        </dl>
      </details>
    </div>
  )
}

function DownloadCard({ platform, origin }: { platform: typeof platforms[number]; origin?: string }) {
  const { id, title, minimum, icon: Icon } = platform
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<DownloadState>({ status: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    void readRelease(id, controller.signal).then(
      release => {
        if (!controller.signal.aborted) setState({ status: 'resolved', release })
      },
      error => {
        if (!controller.signal.aborted) setState({ status: 'error', message: error instanceof Error ? error.message : '安装包信息读取失败' })
      },
    )
    return () => controller.abort()
  }, [id, attempt])

  function retry() {
    setState({ status: 'loading' })
    setAttempt(current => current + 1)
  }

  return (
    <article id={id} aria-labelledby={id + '-title'} className="sv-download-card">
      <header data-platform={id}>
        <div className="sv-download-device"><Icon aria-hidden="true" /></div>
        <div className="min-w-0">
          <h2 id={id + '-title'}>{title}</h2>
          <Badge variant="secondary">{minimum}</Badge>
        </div>
      </header>
      <div className="min-w-0 p-4 sm:p-5">
          {state.status === 'loading' && (
            <p role="status" className="flex items-center gap-2 rounded-lg bg-muted p-4 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" />正在读取安装包…
            </p>
          )}
          {state.status === 'error' && (
            <div className="grid gap-3">
              <Alert variant="destructive" className="wrap-anywhere">
                <CircleAlert aria-hidden="true" />
                <AlertTitle>{state.message}</AlertTitle>
              </Alert>
              <Button type="button" variant="outline" onClick={retry} className="min-h-11 justify-self-start">
                <RefreshCw aria-hidden="true" />重新读取{title}安装包
              </Button>
            </div>
          )}
          {state.status === 'resolved' && (state.release.available ? (
            <ReleaseDetails id={id} title={title} origin={origin} release={state.release} />
          ) : (
            <p role="status" className="flex items-start gap-3 rounded-lg bg-muted p-4 text-sm leading-relaxed text-muted-foreground">
              <PackageOpen className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>当前 NAS 尚未提供{title}安装包。</span>
            </p>
          ))}
      </div>
    </article>
  )
}

export function ClientDownloads() {
  const origin = window.location.origin
  const canShare = reachableOrigin(origin)

  return (
    <div className="grid gap-3">
      <div className="sv-download-grid">
        {platforms.map(platform => <DownloadCard key={platform.id} platform={platform} origin={canShare ? origin : undefined} />)}
      </div>
      {!canShare && (
        <StatusStrip role="status" className="[&>div:first-child]:flex-nowrap [&>div:first-child]:gap-x-2">
          <Info className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 text-muted-foreground">当前使用本机地址，其他设备无法通过此地址访问。请使用 NAS 局域网地址扫码。</span>
        </StatusStrip>
      )}
      <p className="text-sm text-muted-foreground">首次安装时按 Android 提示授权。微信内无法下载时，请用系统浏览器打开。</p>
    </div>
  )
}
