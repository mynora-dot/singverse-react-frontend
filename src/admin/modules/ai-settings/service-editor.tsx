import { Check, ChevronDown, Eye, EyeOff, RefreshCw } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type Ref } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { FormField, TextInput, WorkbenchForm } from '@/components/workbench/fields'
import { ApiError } from '@/lib/auth'
import { ai } from './api'
import { modelBaseAddress, modelEndpoint } from './model-endpoint'
import { SettingNumberInput } from './setting-number-input'
import type { AiService, ModelDiscoveryResult, ModelOption, Provider, ServiceInput, ServiceKind } from './types'

export function initialServiceDraft(preset: Provider, service?: AiService): ServiceInput {
  return {
    name: service?.name ?? '', provider: service?.provider ?? preset.id, protocol: service?.protocol ?? preset.protocol,
    endpoint: service?.endpoint ?? preset.endpoint, model: service?.model ?? '', outputMode: service?.outputMode ?? preset.outputMode,
    apiKey: '', clearKey: false, enabled: service?.enabled ?? true, timeoutSeconds: service?.timeoutSeconds ?? 60,
    maxResults: service?.maxResults ?? 5, revision: service?.revision ?? 0,
  }
}

const protocols = [
  ['RESPONSES', 'OpenAI Responses'], ['CHAT_COMPLETIONS', 'Chat Completions 兼容'],
  ['ANTHROPIC', 'Anthropic Messages'], ['GEMINI', 'Gemini GenerateContent'],
]

function ModelBrowser({ items, selected, open, disabled, trigger, onOpenChange, onPick }: {
  items: ModelOption[]; selected: string; open: boolean; disabled: boolean; trigger: Ref<HTMLButtonElement>
  onOpenChange: (open: boolean) => void; onPick: (model: string) => void
}) {
  const panel = useId()
  return <div className="grid gap-2">
    <Button ref={trigger} type="button" variant="outline" className="justify-self-start" disabled={disabled}
      aria-expanded={open} aria-controls={panel} onClick={() => onOpenChange(!open)}>浏览模型<ChevronDown aria-hidden="true" /></Button>
    <div id={panel} hidden={!open} className="rounded-lg border border-border bg-card p-3">
      {open && <ModelChoices items={items} selected={selected} disabled={disabled} onPick={onPick} />}
    </div>
  </div>
}

function ModelChoices({ items, selected, disabled, onPick }: {
  items: ModelOption[]; selected: string; disabled: boolean; onPick: (model: string) => void
}) {
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(-1)
  const search = useRef<HTMLInputElement>(null)
  const list = useId()
  const term = query.trim().toLocaleLowerCase()
  const visible = items.filter(item => item.id.toLocaleLowerCase().includes(term) || item.name?.toLocaleLowerCase().includes(term))
  const activeId = highlight >= 0 && highlight < visible.length ? `${list}-${highlight}` : undefined

  useEffect(() => { search.current?.focus() }, [])
  useEffect(() => { if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' }) }, [activeId])

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!visible.length) return
      setHighlight(index => event.key === 'ArrowDown'
        ? Math.min(index + 1, visible.length - 1)
        : index < 0 ? visible.length - 1 : Math.max(0, index - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const model = visible[Math.max(0, highlight)]
      if (model) onPick(model.id)
    }
  }

  return <div className="grid gap-3">
    <label className="grid gap-1.5">搜索模型
      <TextInput ref={search} size="large" placeholder="按模型 ID 或名称搜索" value={query}
        role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls={list}
        aria-activedescendant={activeId} autoComplete="off" disabled={disabled}
        onChange={event => { setQuery(event.target.value); setHighlight(-1) }} onKeyDown={onKeyDown} />
    </label>
    <ul id={list} role="listbox" aria-label="已获取的模型" aria-disabled={disabled}
      className="max-h-52 overflow-y-auto overscroll-contain rounded-md border border-border">
      {visible.map((item, index) => <li key={item.id} id={`${list}-${index}`} role="option" aria-selected={selected === item.id}
        className={`flex min-h-11 items-center justify-between gap-2 border-b border-border px-3 py-2 last:border-b-0 ${index === highlight ? 'bg-accent' : 'hover:bg-muted'}`}
        onMouseDown={event => event.preventDefault()} onClick={() => { if (!disabled) onPick(item.id) }}>
        <span className="min-w-0 cursor-pointer wrap-anywhere"><strong className="font-medium">{item.id}</strong>
          {item.name && item.name !== item.id && <span className="block text-xs text-muted-foreground">{item.name}</span>}</span>
        {selected === item.id && <Check className="size-4 shrink-0 text-primary" aria-hidden="true" />}
      </li>)}
    </ul>
    {!visible.length && <p role="status" className="text-muted-foreground">没有匹配的模型</p>}
  </div>
}

export function ServiceEditor({ service, kind, trigger, providers, draft, update, busy, error, revisionConflict, onConflict, onClose, onSubmit, onReload }: {
  service?: AiService; kind: ServiceKind; trigger: HTMLButtonElement; providers: Provider[]; draft: ServiceInput; update: (value: ServiceInput) => void
  busy: boolean; error: string; revisionConflict: boolean; onConflict: () => void; onClose: () => void; onSubmit: () => void; onReload: () => Promise<boolean>
}) {
  const [showKey, setShowKey] = useState(false)
  const [discovering, setDiscovering] = useState(false)
  const [discoveryError, setDiscoveryError] = useState('')
  const [discovery, setDiscovery] = useState<ModelDiscoveryResult | null>(null)
  const [reloadNotice, setReloadNotice] = useState('')
  const [browsing, setBrowsing] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const inFlight = useRef<AbortController>(null)
  const browseButton = useRef<HTMLButtonElement>(null)
  const browseOpener = useRef<HTMLInputElement | HTMLButtonElement>(null)
  const latest = useRef(draft)
  const model = kind === 'MODEL'
  const hasModels = !!discovery?.items.length
  const endpoint = model ? modelEndpoint(draft.protocol, draft.endpoint) : ''
  const invalidName = submitted && !draft.name.trim()
  const invalidEndpoint = submitted && !draft.endpoint.trim()
  const invalidModel = submitted && model && !draft.model.trim()

  useEffect(() => { latest.current = draft }, [draft])
  useEffect(() => () => inFlight.current?.abort(), [])

  function edit(values: Partial<ServiceInput>, reset = false) {
    if (reset) {
      inFlight.current?.abort()
      inFlight.current = null
      setDiscovery(null)
      if (!revisionConflict) setDiscoveryError('')
      setDiscovering(false)
      setBrowsing(false)
      setReloadNotice('')
    }
    const next = { ...latest.current, ...values }
    latest.current = next
    update(next)
  }

  function changeProvider(value: string) {
    const preset = providers.find(item => item.id === value)
    if (!preset) return
    edit({ provider: preset.id, protocol: preset.protocol, endpoint: preset.endpoint, outputMode: preset.outputMode, apiKey: '', clearKey: false }, true)
  }

  async function discover() {
    if (inFlight.current || !draft.endpoint.trim() || busy || revisionConflict) return
    const controller = new AbortController()
    const { signal } = controller
    inFlight.current = controller
    setDiscovering(true)
    setDiscoveryError('')
    setDiscovery(null)
    setBrowsing(false)
    setReloadNotice('')
    try {
      const value = await ai.discoverModels({
        provider: draft.provider, protocol: draft.protocol, endpoint: draft.endpoint.trim(), apiKey: draft.apiKey,
        clearKey: draft.clearKey, timeoutSeconds: draft.timeoutSeconds, ...(service ? { serviceId: service.id, revision: draft.revision } : {}),
      }, signal)
      if (signal.aborted || inFlight.current !== controller) return
      setDiscovery(value)
      if (!latest.current.model && value.items.length === 1) edit({ model: value.items[0]!.id })
    } catch (reason) {
      if (!signal.aborted) {
        if (service && reason instanceof ApiError && reason.status === 409) onConflict()
        setDiscoveryError(reason instanceof Error ? reason.message : '读取模型列表失败')
      }
    } finally {
      if (inFlight.current === controller) inFlight.current = null
      if (!signal.aborted) setDiscovering(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || revisionConflict) return
    setSubmitted(true)
    const missing = !draft.name.trim() ? 'ai-service-name' : !draft.endpoint.trim() ? 'ai-service-address'
      : model && !draft.model.trim() ? 'ai-model-id' : undefined
    if (missing) document.getElementById(missing)?.focus()
    onSubmit()
  }

  async function reload() {
    setShowKey(false)
    inFlight.current?.abort()
    inFlight.current = null
    setDiscovering(false)
    setDiscovery(null)
    setBrowsing(false)
    if (!await onReload()) return
    setDiscoveryError('')
    setReloadNotice(model ? '已读取最新服务配置，草稿已保留。请核对连接地址后重新获取模型列表。' : '已读取最新服务配置，草稿已保留。请核对后保存。')
  }

  function closeBrowser() {
    setBrowsing(false)
    browseOpener.current?.focus({ preventScroll: true })
  }

  function modelKeydown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') event.preventDefault()
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && hasModels) {
      event.preventDefault()
      browseOpener.current = event.currentTarget
      setBrowsing(true)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
      <DialogContent className="max-w-2xl" showCloseButton={!busy} onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => {
        if (busy || browsing) event.preventDefault()
        if (browsing) closeBrowser()
      }} onCloseAutoFocus={event => {
        if (!trigger.isConnected || trigger.disabled) return
        event.preventDefault()
        trigger.focus({ preventScroll: true })
      }}
        header={<DialogHeader><DialogTitle>{service ? '编辑' : '添加'}{model ? '模型' : '搜索'}服务</DialogTitle><DialogDescription className="sr-only">配置服务、凭据和请求选项</DialogDescription></DialogHeader>}
        footer={<>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
          <Button type="submit" form="ai-service-editor" disabled={busy || revisionConflict}>{busy && !revisionConflict ? '保存中…' : '保存服务'}</Button>
        </>}>
        <WorkbenchForm id="ai-service-editor" className="grid min-w-0 gap-4" onSubmit={submit} aria-busy={busy}>
          <div className="sv-workbench-fields grid gap-4 md:grid-cols-2">
            <FormField label="配置名称" htmlFor="ai-service-name" error={invalidName ? '请输入配置名称' : undefined}>
              <TextInput id="ai-service-name" size="large" maxLength={100} value={draft.name} disabled={busy} aria-required="true" aria-invalid={invalidName}
                aria-describedby={invalidName ? 'ai-service-name-error' : undefined} onChange={event => edit({ name: event.target.value })} />
            </FormField>
            <FormField label="服务厂商" htmlFor="ai-service-provider">
              <select id="ai-service-provider" className="min-h-11 w-full rounded-md border border-border bg-card px-3 text-sm" value={draft.provider} disabled={busy} onChange={event => changeProvider(event.target.value)}>
              {providers.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
              </select>
            </FormField>
          </div>
          {model && <FormField label="接口协议" htmlFor="ai-service-protocol">
            <select id="ai-service-protocol" className="min-h-11 w-full rounded-md border border-border bg-card px-3 text-sm" value={draft.protocol} disabled={busy} onChange={event => {
              const protocol = event.target.value
              edit({ protocol, endpoint: modelBaseAddress(draft.endpoint), ...(protocol === 'ANTHROPIC' ? { outputMode: 'JSON_SCHEMA' } : {}) }, true)
            }}>{protocols.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          </FormField>}
          <FormField label={model ? 'API 基础地址或完整接口地址' : '完整服务接口地址'} htmlFor="ai-service-address"
            error={invalidEndpoint ? '请输入服务地址' : undefined} extra={endpoint && <span className="block wrap-anywhere">{draft.protocol === 'GEMINI' ? '请求基础地址' : '实际请求地址'} <code>{endpoint}</code></span>}>
            <TextInput id="ai-service-address" aria-label="服务地址" size="large" maxLength={2048} value={draft.endpoint} disabled={busy} aria-required="true"
              aria-invalid={invalidEndpoint} aria-describedby={invalidEndpoint ? 'ai-service-address-error' : undefined}
              placeholder="https://服务地址/接口路径" onChange={event => edit({ endpoint: event.target.value }, true)} />
          </FormField>
          <FormField label={service?.hasKey ? 'API 密钥（留空保留）' : 'API 密钥（本地无鉴权服务可留空）'} htmlFor="ai-api-key">
            <div className="relative">
              <TextInput id="ai-api-key" className="pr-12" size="large" maxLength={4096} type={showKey ? 'text' : 'password'}
                value={draft.apiKey} autoComplete="new-password" disabled={busy || draft.clearKey} onChange={event => edit({ apiKey: event.target.value }, true)} />
              <Button type="button" variant="ghost" size="icon" className="absolute top-0 right-0" disabled={busy || draft.clearKey}
                aria-label={showKey ? '隐藏密钥' : '显示密钥'} aria-pressed={showKey} onClick={() => setShowKey(!showKey)}>{showKey ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}</Button>
            </div>
          </FormField>
          {(service?.hasKey || draft.clearKey) && <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={draft.clearKey} disabled={busy} onChange={event => edit({ clearKey: event.target.checked, apiKey: '' }, true)} />清除已保存密钥</label>}
          <p className="text-sm text-muted-foreground">更换厂商、协议或地址时，需重填或清除密钥。</p>
          {model && <FormField label="模型 ID" htmlFor="ai-model-id" error={invalidModel ? '请输入或选择模型 ID' : undefined}>
            <div className="flex flex-wrap gap-2">
              <TextInput id="ai-model-id" size="large" className="min-w-32 flex-1 basis-48" placeholder="选择或输入模型 ID" value={draft.model}
                aria-keyshortcuts={hasModels ? 'ArrowDown ArrowUp' : undefined}
                aria-invalid={invalidModel} aria-describedby={invalidModel ? 'ai-model-id-error' : undefined}
                onChange={event => edit({ model: event.target.value })} onKeyDown={modelKeydown} aria-required="true" disabled={busy} />
              <Button type="button" variant="outline" disabled={busy || discovering || revisionConflict || !draft.endpoint.trim()} onClick={() => void discover()}><RefreshCw aria-hidden="true" className={discovering ? 'motion-safe:animate-spin' : ''} />获取模型列表</Button>
            </div>
            {hasModels && <ModelBrowser items={discovery.items} selected={draft.model} open={browsing} disabled={busy}
              trigger={browseButton} onOpenChange={open => {
                if (open) browseOpener.current = browseButton.current
                setBrowsing(open)
              }} onPick={id => { edit({ model: id }); closeBrowser() }} />}
            {discoveryError && <p role="alert" className="text-destructive">{discoveryError}{!revisionConflict && '。也可手动输入模型 ID。'}</p>}
            {discovery && <p role="status" className="text-muted-foreground">{discovery.items.length ? `已获取 ${discovery.items.length} 个模型，可搜索选择。` : '服务未返回可选模型，可手动输入模型 ID。'}{discovery.truncated && '列表尚有其他模型，也可手动输入。'}</p>}
          </FormField>}
          <details className="border-y border-border" onInvalid={event => { event.currentTarget.open = true }}>
            <summary className="py-2.5 text-sm font-medium">更多设置</summary>
            <div className="sv-workbench-fields grid gap-3 pb-3 md:grid-cols-2">
              <SettingNumberInput label="请求超时（秒）" min={5} max={180} value={draft.timeoutSeconds} disabled={busy}
                onChange={timeoutSeconds => edit({ timeoutSeconds }, true)} />
              {model ? <FormField label="分类结构化输出模式" htmlFor="ai-service-output-mode">
                <select id="ai-service-output-mode" className="min-h-11 w-full rounded-md border border-border bg-card px-3 text-sm" value={draft.outputMode} disabled={busy || draft.protocol === 'ANTHROPIC'} onChange={event => edit({ outputMode: event.target.value })}>
                  <option value="JSON_SCHEMA">JSON Schema</option><option value="JSON_OBJECT">JSON 模式 + 本地校验</option>
                </select>
              </FormField> : <SettingNumberInput label="最多返回结果" min={1} max={10} value={draft.maxResults} disabled={busy}
                onChange={maxResults => edit({ maxResults })} />}
            </div>
          </details>
          <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm"><Switch checked={draft.enabled} disabled={busy} onChange={event => edit({ enabled: event.target.checked })} />启用此服务</label>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          {revisionConflict && <Button type="button" variant="outline" className="justify-self-start" disabled={busy}
            onClick={() => void reload()}>{busy ? '正在读取最新服务配置…' : '加载最新服务配置，保留草稿'}</Button>}
          {reloadNotice && <p role="status" className="text-muted-foreground">{reloadNotice}</p>}
        </WorkbenchForm>
      </DialogContent>
    </Dialog>
  )
}
