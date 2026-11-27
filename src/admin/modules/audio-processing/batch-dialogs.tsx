import { useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { Backend, Batch, BatchItem, SeparationCapabilities, SeparationProfile } from './api'
import { audioFailureMessage, backendName, failure, generationProfileNames, generationProfiles, isRecognition, itemStates, profileName, recognitionName, type Readiness } from './presentation'
import { audioWorkbench } from './workbench-api'
import { ErrorNotice, field, group, muted, PageNav, StatusBadge } from './workbench-ui'

type Recognition = 'FAST' | 'ANALYZE'
type Mode = 'recognize' | 'generate'
export function SeparationControls({ profile, backend, backends, busy, cards, onProfile, onBackend }: {
  profile: SeparationProfile; backend: string; backends: Backend[]; busy?: boolean; cards?: boolean; onProfile: (value: SeparationProfile) => void; onBackend: (value: string) => void
}) {
  const groupId = useId()
  const devices = backends.filter(device => !['cpu', 'openvino-cpu'].includes(device.id))
  return <div className="grid gap-3">
    {cards ? <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy}><legend className="sr-only">伴奏方案</legend>{generationProfiles.map(value => <label className={`flex min-h-11 items-center gap-2 rounded-md border p-3 ${profile === value ? 'border-primary bg-secondary' : 'border-border'}`} key={value}>
      <input type="radio" name={groupId} checked={profile === value} onChange={() => onProfile(value)} className="accent-primary" />{generationProfileNames[value]}
    </label>)}</fieldset> : <label className="grid gap-2 text-sm">伴奏方案<select className={field} value={profile} disabled={busy} onChange={event => onProfile(event.target.value as SeparationProfile)}>{generationProfiles.map(id => <option value={id} key={id}>{generationProfileNames[id]}</option>)}</select></label>}
    {profile !== 'DSP_FAST' && <label className="grid gap-2 text-sm">使用设备<select className={field} aria-label="生成伴奏使用的设备" value={backend} disabled={busy} onChange={event => onBackend(event.target.value)}><option value="">自动选择</option>{devices.map(item => <option key={item.id} value={item.id}>{backendName(item.id)}</option>)}</select></label>}
    {profile === 'DSP_FAST' && <p className={muted}>无需 AI 模型。居中的鼓、贝斯也可能减弱，混响和和声可能残留；请先试听。单声道或左右相同的素材不适用。</p>}
  </div>
}

export function BatchOptions({ mode, count, busy, error, profile, backend, devices, separation, readiness, ready, recognitionKind, recognitionReady, fastReady,
  onProfile, onBackend, onRecognition, close, confirm, setup }: {
  mode: Mode; count: number; busy: boolean; error: string; profile: SeparationProfile; backend: string;
  devices: Backend[]; separation?: SeparationCapabilities; readiness: Readiness; ready: boolean; recognitionKind: Recognition; recognitionReady: boolean; fastReady?: boolean;
  onProfile: (value: SeparationProfile) => void; onBackend: (value: string) => void; onRecognition: (value: Recognition) => void;
  close: () => void; confirm: () => void; setup: () => void
}) {
  const recognizing = mode === 'recognize'
  const accelerators = devices.filter(device => !['cpu', 'openvino-cpu'].includes(device.id))
  const available = recognizing ? recognitionReady : ready
  const generationHint = separation?.profiles.find(item => item.id === profile)?.reason || [readiness.title, readiness.hint].filter(Boolean).join('。')
  return <Dialog open onOpenChange={open => { if (!open && !busy) close() }}>
    <DialogContent className="sm:max-w-[600px]" showCloseButton={!busy} onInteractOutside={event => { if (busy) event.preventDefault() }} aria-describedby={undefined}
      header={<DialogHeader><DialogTitle>{recognizing ? '识别已有音轨' : '生成独立伴奏'}</DialogTitle></DialogHeader>}
      footer={<>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
        <Button type="button" disabled={busy || !available || !count} onClick={confirm}>预览处理范围</Button>
      </>}>
      <p>已选 <strong>{count}</strong> 首歌曲</p>
      {recognizing ? (
        <>
          <fieldset className="grid gap-2" disabled={busy}><legend className="mb-2 text-sm font-semibold">选择识别方式</legend>
            {([['FAST', '快速识别'], ['ANALYZE', '深度识别']] as const).map(([kind, label]) => <label className={`flex min-h-11 items-center gap-2 rounded-md border p-3 ${recognitionKind === kind ? 'border-primary bg-secondary' : 'border-border'}`} key={kind}><input type="radio" name="recognition-kind" value={kind} className="accent-primary" checked={recognitionKind === kind} onChange={() => onRecognition(kind)} />{label}</label>)}
          </fieldset>
          {recognitionKind === 'FAST' && fastReady === false && <p className={muted}>快速识别模型未就绪，本次仅按音轨标签判断；无明确标签的歌曲会保留待人工确认。</p>}
        </>
      ) : separation ? <SeparationControls cards profile={profile} backend={backend} backends={devices} busy={busy} onProfile={onProfile} onBackend={onBackend} />
        : accelerators.length > 1 && <label className="grid gap-2 text-sm">使用设备<select className={field} aria-label="生成伴奏使用的设备" value={backend} disabled={busy} onChange={event => onBackend(event.target.value)}><option value="">自动选择</option>{accelerators.map(device => <option key={device.id} value={device.id}>{backendName(device.id)}</option>)}</select></label>}
      {!available && <div className="grid gap-2 rounded-lg bg-muted p-3 text-sm"><strong>所选处理方式尚未就绪</strong><p>{recognizing ? recognitionKind === 'ANALYZE' ? '深度识别需要先准备好分离环境。' : '请先连接可用的计算节点。' : generationHint}</p><Button type="button" variant="outline" className="justify-self-start" disabled={busy} onClick={setup}>去准备环境</Button></div>}
      <ErrorNotice error={error} />
    </DialogContent>
  </Dialog>
}

function itemReason(item: BatchItem, recognizing: boolean) {
  if (item.error) return audioFailureMessage(item.error)
  if (item.state === 'PENDING') return item.category === 'UNPROBED' ? '先读取音轨，确认适用后处理' : recognizing ? '识别已有音轨' : '生成独立伴奏'
  if (item.state === 'SKIPPED') return ({ READY: recognizing ? '已有确认标记，予以保留' : '已有伴奏', PROCESSING: '已有处理任务', INAPPLICABLE: recognizing ? '仅双音轨支持自动区分原唱与伴奏' : '音轨数量不适用分离，请先检查已有音轨' } as Record<string, string>)[item.category] || '当前状态无需处理'
  return itemStates[item.state] || item.state
}
export function BatchConfirmation({ batch, ready, busy, error, onStart, onClose, onCancel }: { batch: Batch; ready: boolean; busy: boolean; error: string; onStart: () => void; onClose: () => void; onCancel: () => void }) {
  const [items, setItems] = useState(batch.items ?? [])
  const [request, setRequest] = useState({ page: 0, retry: false })
  const [loading, setLoading] = useState(batch.state === 'PREVIEW' && !batch.items)
  const [itemsError, setItemsError] = useState('')
  const preview = batch.state === 'PREVIEW'
  const initialItems = batch.items
  const recognizing = isRecognition(batch)
  const pending = batch.counts.PENDING || 0
  const categories = batch.categories
  const skips = recognizing
    ? [['已有确认标记，予以保留', categories.READY], ['已有识别任务', categories.PROCESSING], ['不是双音轨，无需区分', categories.INAPPLICABLE]] as const
    : [['已有伴奏', categories.READY], ['正在生成', categories.PROCESSING], ['多音轨或无音轨，不需要生成', categories.INAPPLICABLE]] as const

  useEffect(() => {
    if (!preview) return
    if (!request.page && !request.retry && initialItems !== undefined) { setItems(initialItems); setItemsError(''); setLoading(false); return }
    const controller = new AbortController()
    setLoading(true)
    setItemsError('')
    void audioWorkbench.batch(batch.id, request.page, controller.signal).then(result => {
      if (!controller.signal.aborted) setItems(result.items ?? [])
    }).catch(error => {
      if (!controller.signal.aborted) setItemsError(failure(error, '无法读取歌曲明细'))
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [batch.id, initialItems, preview, request])

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
    <DialogContent showCloseButton={!busy} onInteractOutside={event => { if (busy) event.preventDefault() }} aria-describedby={undefined}
      header={<DialogHeader><DialogTitle>{recognizing ? '确认批量自动识别' : '确认生成伴奏'}</DialogTitle></DialogHeader>}
      footer={<>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>返回</Button>
        {batch.state === 'PREPARING' && <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>取消准备</Button>}
        <Button type="button" disabled={busy || loading || !!itemsError || !preview || !ready || !pending} onClick={onStart}>{recognizing ? '开始识别' : '开始生成'}</Button>
      </>}>
      <ErrorNotice error={error} />
      {batch.state === 'PREPARING' ? <p role="status">正在准备所选歌曲：{batch.prepared ?? 0} / {batch.selectionTotal ?? batch.total}。准备完成后请确认开始。</p>
        : batch.state === 'FAILED' ? <p role="alert">{audioFailureMessage(batch.error, '歌曲准备失败，请重新选择歌曲后重试。')}</p>
          : batch.state === 'CANCELLED' ? <p>已取消准备。</p> : <p>将为 <strong>{pending}</strong> 首歌曲{recognizing ? '重新识别原唱与伴奏' : '生成独立伴奏'}。</p>}
      {preview && <dl className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted p-3 sm:grid-cols-4">{[['本次选择', batch.total], ['可处理', pending], ['跳过', batch.counts.SKIPPED || 0], ...(batch.counts.FAILED ? [['准备失败', batch.counts.FAILED]] : [])].map(([label, value]) => <div key={label}><dt className={muted}>{label}</dt><dd className="text-xl font-semibold">{value}<small className="ml-1 text-xs">首</small></dd></div>)}</dl>}
      <p className={muted}>{recognizing ? '识别方式：' + recognitionName(batch.kind) : `方案：${profileName(batch.separationProfile)} · ${batch.outputFormat === 'flac' ? 'FLAC' : 'AAC 192k'}`}</p>
      {!recognizing && batch.separationProfile === 'DSP_FAST' && <p className={muted}>中心抵消也可能削弱鼓、贝斯和主奏，并留下混响。建议先对代表歌曲进行短片试听。</p>}
      {preview && <>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {recognizing && !!categories.UNCONFIRMED && <li>重新识别 {categories.UNCONFIRMED} 首（双音轨、尚未确认）</li>}{!recognizing && !!categories.ELIGIBLE && <li>直接生成 {categories.ELIGIBLE} 首（单音轨）</li>}
          {!!categories.UNPROBED && <li>先读取音轨 {categories.UNPROBED} 首，{recognizing ? '确认有两条音轨后再自动识别' : '确认只有一条音轨后才生成'}</li>}
          {skips.filter(([, count]) => !!count).map(([reason, count]) => <li key={reason}>跳过 {count} 首：{reason}</li>)}
        </ul>
        <section className="grid gap-2" aria-label="本次处理歌曲明细" aria-busy={loading}><h3 className="font-semibold">歌曲明细</h3>{loading && <p role="status" className={muted}>正在读取歌曲明细…</p>}
          {itemsError ? <ErrorNotice error={itemsError} retryLabel="重试明细" retry={() => setRequest({ ...request, retry: true })} /> : <ul className="max-h-60 divide-y divide-border overflow-y-auto">{items.map(item => <li key={item.song_id} className={group + ' justify-between border-t border-border py-2'}><div className="min-w-0 wrap-anywhere"><strong>{item.title}</strong><small className={muted + ' block'}>{itemReason(item, recognizing)}</small></div><StatusBadge tone={item.state === 'PENDING' ? 'primary' : undefined}>{item.state === 'PENDING' ? '可处理' : itemStates[item.state] || item.state}</StatusBadge></li>)}</ul>}
          <PageNav label="预览歌曲分页" page={request.page} total={batch.total} size={50} disabled={loading} onSelect={page => setRequest({ page, retry: false })} />
        </section>
      </>}
      {!recognizing && <p className={muted}>使用设备：{batch.backend ? backendName(batch.backend) : '自动选择'}</p>}
      {preview && !pending && <p className={muted}>{recognizing ? '所选歌曲中没有需要自动识别的双音轨或待读取歌曲。' : '所选歌曲都不需要生成。'}</p>}
    </DialogContent>
  </Dialog>
}
