import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { lx, message, platforms, qualities, type LxSource } from './api'
import { ConfirmAction, DownloadError, field, group, muted } from './ui'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'

const capabilityLabels = (source: LxSource) => Object.entries(source.capabilities).map(([code, formats]) => `${platforms[code] || code}：${formats.map(format => qualities[format] || format).join('、')}`).join('；')
export function SourcesDialog({ open, close, restoreFocus, onChanged }: {
  open: boolean; close: () => void; restoreFocus: (event: Event) => void; onChanged: () => void
}) {
  const [sources, setSources] = useState<LxSource[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [mode, setMode] = useState<'file' | 'url'>('file')
  const [script, setScript] = useState('')
  const [filename, setFilename] = useState('')
  const [fileKey, setFileKey] = useState(0)
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [environment, setEnvironment] = useState<'mobile' | 'desktop'>('mobile')
  const [compatibilityOpen, setCompatibilityOpen] = useState(false)
  const [removing, setRemoving] = useState<LxSource>()
  const active = useRef(false)
  const changing = useRef(false)
  const fileGeneration = useRef(0)
  const sourceRequest = useRef<AbortController>(null)
  useEffect(() => {
    active.current = true
    return () => { active.current = false; fileGeneration.current++ }
  }, [])
  useEffect(() => {
    if (!open) return
    void loadSources()
    return () => sourceRequest.current?.abort()
  }, [open])

  async function loadSources() {
    sourceRequest.current?.abort()
    const controller = new AbortController()
    sourceRequest.current = controller
    const { signal } = controller
    setLoading(true)
    setError('')
    try {
      const result = await lx.sources(signal)
      if (!signal.aborted) setSources(result)
    } catch (error) {
      if (!signal.aborted) setError(message(error))
    } finally {
      if (sourceRequest.current === controller) sourceRequest.current = null
      if (!signal.aborted) setLoading(false)
    }
  }

  function closeDialog() {
    if (changing.current || removing) return
    fileGeneration.current++
    setScript('')
    setFilename('')
    setFileKey(value => value + 1)
    setUrl('')
    setError('')
    setNotice('')
    close()
  }

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const generation = ++fileGeneration.current
    setScript('')
    setFilename('')
    setError('')
    const input = event.currentTarget
    const file = input.files?.[0]
    if (!file) return
    if (!/\.js$/i.test(file.name) || file.size > 9_000_000) {
      setError('请选择不超过 9 MB 的 .js 音源文件')
      input.value = ''
      return
    }
    try {
      const script = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      if (active.current && generation === fileGeneration.current) { setScript(script); setFilename(file.name) }
    } catch {
      if (active.current && generation === fileGeneration.current) setError('文件需采用 UTF-8 编码')
    }
  }
  async function execute(label: string, action: () => Promise<string | void>) {
    if (changing.current) return
    changing.current = true
    setBusy(label)
    setError('')
    setNotice('')
    try {
      const result = await action()
      if (active.current) {
        if (result) setNotice(result)
        onChanged()
        await loadSources()
      }
    } catch (error) {
      if (active.current) setError(message(error))
    } finally {
      changing.current = false
      if (active.current) setBusy('')
    }
  }
  async function add() {
    await execute('import', async () => {
      const imported = await lx.importSource({ name: name.trim(), environment, ...(mode === 'file' ? { script } : { url: url.trim() }) })
      await lx.activate(imported.id)
      if (active.current) { setScript(''); setUrl(''); setFilename(''); setName(''); setFileKey(value => value + 1) }
      return '音源已导入并启用'
    })
  }

  return <Dialog open={open} onOpenChange={next => { if (!next) closeDialog() }}>
    <DialogContent className="sm:max-w-[760px]" onInteractOutside={event => event.preventDefault()} onCloseAutoFocus={restoreFocus} showCloseButton={!busy && !removing} aria-describedby={undefined}
      header={<DialogHeader><DialogTitle>管理音源</DialogTitle></DialogHeader>}
      footer={<>
        <Button type="button" variant="outline" disabled={!!busy} onClick={closeDialog}>完成</Button>
        <Button type="submit" form="add-download-source" disabled={!!busy || (mode === 'file' ? !script : !url.trim())}>导入并启用</Button>
      </>}>
      <DownloadError error={error} retry={sources.length || busy ? undefined : () => void loadSources()} />
      {notice && <p role="status" className={muted}>{notice}</p>}
      <section className="divide-y divide-border" aria-label="已保存音源" aria-busy={loading}>
        {loading ? <p className={muted} role="status">正在读取音源…</p> : !sources.length && !error && <p className={muted}>暂无音源</p>}
        {sources.map(source => <article key={source.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
          <div className="min-w-0 wrap-anywhere"><div className={group}><strong>{source.name}</strong>{source.active && <Badge variant="secondary">使用中</Badge>}</div><p className={muted}>{source.version} · {source.environment} 兼容模式</p><p className={muted}>{capabilityLabels(source)}</p></div>
          <div className={group}>
            {!source.active && <Button type="button" variant="outline" disabled={!!busy} onClick={() => void execute(source.id, async () => {
              await lx.activate(source.id)
            })}>启用</Button>}
            <Button type="button" variant="outline" disabled={!!busy} onClick={() => void execute(source.id, async () => (await lx.test(source.id)).message)}>测试</Button>
            <Button type="button" variant="ghost" size="sm" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" disabled={!!busy} onClick={() => setRemoving(source)}>移除</Button>
          </div>
        </article>)}
      </section>
      <h3 className="font-semibold">添加音源</h3>
      <div className={group}><Button type="button" variant={mode === 'file' ? 'secondary' : 'outline'} disabled={!!busy} onClick={() => setMode('file')}>上传 .js 文件</Button><Button type="button" variant={mode === 'url' ? 'secondary' : 'outline'} disabled={!!busy} onClick={() => setMode('url')}>HTTPS 链接</Button></div>
      <WorkbenchForm id="add-download-source" className="grid min-w-0 gap-3" onSubmit={event => { event.preventDefault(); void add() }}>
        {mode === 'file' ? (
          <label className="grid gap-2 text-sm">LX 2.0 音源文件（.js，UTF-8，≤9 MB）<input key={fileKey} type="file" className={field + ' py-1.5 file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary hover:file:bg-secondary/80'} accept=".js" disabled={!!busy} onChange={event => void readFile(event)} />{filename && <span className={muted}>{filename}</span>}</label>
        ) : <label className="grid gap-2 text-sm">音源公网 HTTPS 地址<TextInput type="url" className={field} autoComplete="off" placeholder="https://example.com/source.js" maxLength={4096} disabled={!!busy} value={url} onChange={event => setUrl(event.target.value)} /></label>}
        <label className="grid gap-2 text-sm">名称（可选）<TextInput className={field} maxLength={100} placeholder="留空使用脚本名称" disabled={!!busy} value={name} onChange={event => setName(event.target.value)} /></label>
        <details open={compatibilityOpen} onToggle={event => setCompatibilityOpen(event.currentTarget.open)}><summary className="py-2 text-sm">兼容性设置</summary><label className="grid gap-2 text-sm">运行模式<select className={field} aria-label="音源兼容模式" disabled={!!busy} value={environment} onChange={event => setEnvironment(event.target.value as 'mobile' | 'desktop')}><option value="mobile">Mobile（默认）</option><option value="desktop">Desktop</option></select></label></details>
      </WorkbenchForm>
      {removing && <ConfirmAction title="移除音源" message={`移除“${removing.name}”？下载记录会保留。`} confirmLabel="移除" cancelLabel="保留" onCancel={() => setRemoving(undefined)}
        onConfirm={() => { const id = removing.id; setRemoving(undefined); void execute(id, () => lx.remove(id)) }} />}
    </DialogContent>
  </Dialog>
}
