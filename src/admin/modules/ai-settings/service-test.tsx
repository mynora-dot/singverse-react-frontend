import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ai } from './api'
import type { AiService, TestResult } from './types'
import { fieldClass, TextInput, WorkbenchForm } from '@/components/workbench/fields'

function httpLink(value: string) {
  try { return ['http:', 'https:'].includes(new URL(value).protocol) ? value : undefined }
  catch { return undefined }
}

const missingKeyword = '请输入测试关键词'

export function ServiceTest({ service, trigger, onClose, onBusy }: {
  service: AiService; trigger: HTMLButtonElement; onClose: () => void; onBusy: (busy: boolean) => void
}) {
  const [mode, setMode] = useState('generation')
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<TestResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController>(null)
  const queryInput = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const invalidQuery = error === missingKeyword
  useEffect(() => () => pending.current?.abort(), [])

  function reset() { setResult(null); setError('') }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return
    if (service.kind === 'SEARCH' && !query.trim()) {
      setError(missingKeyword)
      queryInput.current?.focus()
      return
    }
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    onBusy(true)
    reset()
    try {
      const response = await ai.test(service, mode, query.trim(), controller.signal)
      if (!controller.signal.aborted) setResult(response)
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '服务测试失败')
    } finally {
      if (pending.current === controller) pending.current = null
      if (!controller.signal.aborted) { setBusy(false); onBusy(false) }
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
      <DialogContent className="max-w-2xl" showCloseButton={!busy} onPointerDownOutside={event => event.preventDefault()}
        onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
        onCloseAutoFocus={event => {
          if (!trigger.isConnected) return
          event.preventDefault()
          trigger.focus({ preventScroll: true })
        }}
        header={<DialogHeader><DialogTitle>测试 · {service.name}</DialogTitle><DialogDescription>测试将调用服务，可能消耗额度。</DialogDescription></DialogHeader>}
        footer={<>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>关闭</Button>
          <Button type="submit" form="ai-service-test" disabled={busy}>{busy ? '正在测试' : '开始测试'}</Button>
        </>}>
        <WorkbenchForm id="ai-service-test" className="grid min-w-0 gap-3" onSubmit={event => void submit(event)} aria-busy={busy}>
          {service.kind === 'MODEL' ? <label className="grid gap-1.5 text-sm">验证类型
            <select className={fieldClass} value={mode} disabled={busy} onChange={event => { setMode(event.target.value); reset() }}>
              <option value="generation">普通生成连接</option><option value="tools">原生工具调用与回执（无业务变更）</option>
              <option value="classification">歌曲分类结构化输出</option>
            </select>
          </label> : <label className="grid gap-1.5 text-sm">查询关键词
            <TextInput ref={queryInput} className={fieldClass} value={query} maxLength={200} disabled={busy} placeholder="输入测试关键词"
              aria-required="true" aria-invalid={invalidQuery} aria-describedby={invalidQuery ? errorId : undefined}
              onChange={event => { setQuery(event.target.value); reset() }} />
          </label>}
          {error && <Alert id={errorId} variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          {result && <Alert variant={result.success ? 'success' : 'destructive'}><AlertDescription>{result.message} · {result.elapsedMs} ms</AlertDescription></Alert>}
          {!!result?.results?.length && <div className="divide-y divide-border">
            {result.results.map((hit, index) => <article className="grid min-w-0 gap-1 py-2.5 text-sm" key={hit.url + index}>
              {httpLink(hit.url) ? <a className="font-semibold text-primary wrap-anywhere" href={httpLink(hit.url)} target="_blank" rel="noopener noreferrer">{hit.title}</a> : <strong>{hit.title}</strong>}
              <small className="text-muted-foreground wrap-anywhere">{hit.url}</small><p className="wrap-anywhere">{hit.snippet}</p>
            </article>)}
          </div>}
        </WorkbenchForm>
      </DialogContent>
    </Dialog>
  )
}
