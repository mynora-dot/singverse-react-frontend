import { useEffect, useRef, useState } from 'react'
import { CircleAlert, Copy, Download, Info, LoaderCircle, PackageOpen, RefreshCw, ShieldCheck, Smartphone, Tv } from 'lucide-react'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { StatusStrip } from '@/components/admin'
import { readRelease, reachableOrigin, type AvailableClientRelease, type ClientRelease, type Platform } from './api'

const platforms = [
  {
    id: 'mobile',
    title: '手机端',
    description: '连接家庭曲库，在手机上练唱、录音和管理作品。',
    minimum: 'Android 7.0 / API 24',
    icon: Smartphone,
  },
  {
    id: 'tv',
    title: '电视端',
    description: '安装到 Android 电视，连接 NAS 后点歌和播放。',
    minimum: 'Android 5.0 / API 21',
    icon: Tv,
  },
] as const

const abiNames: Record<string, string> = {
  'arm64-v8a': 'ARM64（64 位）',
  'armeabi-v7a': 'ARMv7（32 位）',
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
        className={showing ? 'grid items-center gap-3 min-[460px]:grid-cols-[11rem_minmax(0,1fr)]' : undefined}>
        <img key={attempt}
          className="h-auto w-44 max-w-full rounded-lg border border-border bg-white"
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
        <figcaption className="text-sm leading-relaxed text-muted-foreground">使用手机扫码打开下载页，电视也可通过 U 盘安装。</figcaption>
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
    try {
      await navigator.clipboard.writeText(value)
      setResult({ value, message: '已复制' })
    } catch {
      setResult({ value, message: '请选中校验码手动复制' })
    }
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
  const [abi, setAbi] = useState(() => release.variants?.find(variant => variant.abi === release.abis[0])?.abi ?? release.variants?.[0]?.abi ?? '')
  const variant = release.variants?.find(item => item.abi === abi)
  const selected = variant ?? release
  const arches = variant ? variant.abi : release.abis.join(' / ')
  const rows = [
    ['版本', `${release.versionName}（${release.versionCode}）`],
    ['安装包', `${(selected.size / 1024 / 1024).toFixed(1)} MB · ${arches}`],
    ['最低系统', `Android API ${release.minSdk}`],
  ]

  return (
    <div className="grid gap-3">
      {release.variants && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm font-medium" htmlFor={`${id}-abi`}>处理器架构</label>
          <select
            id={`${id}-abi`}
            aria-label={`${title}处理器架构`}
            className="min-h-9 min-w-0 flex-1 rounded-md border border-border bg-card px-2 text-sm sm:max-w-64"
            value={abi}
            onChange={event => setAbi(event.target.value)}
          >
            {release.variants.map(item => <option key={item.abi} value={item.abi}>{abiNames[item.abi] ?? item.abi}</option>)}
          </select>
        </div>
      )}

      <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-sm">
        {rows.map(([label, value]) => (
          <div className="contents" key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="wrap-anywhere font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      {release.notes && <p className="wrap-anywhere text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">{release.notes}</p>}

      <Button asChild className="min-h-11 justify-self-start">
        <a href={selected.url} download><Download aria-hidden="true" />下载{title} APK</a>
      </Button>

      {origin && <DownloadQr id={id} title={title} origin={origin} />}

      <details className="rounded-md border border-border px-3">
        <summary className="cursor-pointer rounded-sm py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">查看安装包校验信息</summary>
        <dl className="grid gap-2 divide-y divide-border border-t border-border py-2 text-sm [&>div+div]:pt-2">
          <Checksum label="SHA-256" value={selected.sha256} />
          <Checksum label="签名证书 SHA-256" value={release.certificateSha256} />
        </dl>
      </details>
    </div>
  )
}

function DownloadCard({ platform, origin }: { platform: typeof platforms[number]; origin?: string }) {
  const { id, title, description, minimum, icon: Icon } = platform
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
    <article id={id} aria-labelledby={`${id}-title`} className="min-w-0 scroll-mt-24 rounded-[0.625rem] border border-border bg-card p-3 sm:p-4">
      <header className="flex flex-wrap items-center gap-2.5">
          <div className="grid size-9 shrink-0 place-items-center rounded-md bg-secondary text-primary">
            <Icon className="size-5" aria-hidden="true" />
          </div>
          <h2 id={`${id}-title`} className="text-base font-semibold sm:text-lg">{title}</h2>
          <Badge variant="secondary">{minimum}</Badge>
      </header>
      <p className="my-2 text-sm text-muted-foreground">{description}</p>
      <div className="min-w-0 border-t border-border pt-3">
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
              <span>当前管理平台尚未提供{title}安装包，请联系管理员更新平台镜像。</span>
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
      <div className="grid items-stretch gap-3 sm:gap-4 md:grid-cols-2">
        {platforms.map(platform => <DownloadCard key={platform.id} platform={platform} origin={canShare ? origin : undefined} />)}
      </div>
      {!canShare && (
        <StatusStrip role="status" className="[&>div:first-child]:flex-nowrap [&>div:first-child]:gap-x-2">
          <Info className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 text-muted-foreground">当前使用本机地址，其他设备无法通过此地址访问。请使用 NAS 局域网地址扫码。</span>
        </StatusStrip>
      )}
      <p className="flex max-w-3xl items-start gap-2 text-sm leading-relaxed text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>安装包由当前 NAS 提供。首次安装时，按 Android 系统提示允许安装应用。安装和更新由你确认。微信内无法下载安装时，请在系统浏览器中打开。</span>
      </p>
    </div>
  )
}
