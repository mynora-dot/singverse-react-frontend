import { ArrowRight, Cable, Check, MessageSquare, Plus, RefreshCw, Search, Settings, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { AdminPage, DataPanel } from '@/components/admin'
import { Button } from '@/components/ui/button'
import { PageActions } from '@/components/ui/page-header'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { useConfirmation } from '@/components/use-confirmation'
import { ApiError } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { useAdminNavigationBlocker } from '../../navigation-blocker'
import { ai } from './api'
import { updateAssistantSettings } from './assistant-settings'
import { assistantPets, PetAppearance } from './pets'
import { initialServiceDraft, ServiceEditor } from './service-editor'
import { ServiceTest } from './service-test'
import { SettingNumberInput } from './setting-number-input'
import type { AiService, Feature, Provider, ServiceInput, ServiceKind } from './types'
import { fieldClass, WorkbenchForm } from '@/components/workbench/fields'

type Loaded = { providers: Provider[]; models: AiService[]; searches: AiService[]; features: Feature[] }
type Editing = { service?: AiService; kind: ServiceKind; trigger: HTMLButtonElement; baseline: ServiceInput; draft: ServiceInput; error: string; revisionConflict?: boolean }
type Testing = { service: AiService; trigger: HTMLButtonElement }

const emptyFeature: Feature = { id: 'classification', modelServiceId: null, searchServiceId: null, enabled: false, intervalSeconds: 3, revision: 0 }
const emptyAssistant: Feature = { ...emptyFeature, id: 'assistant', displayMode: 'PET', petId: 'music-sprite' }
const featureFields = ['modelServiceId', 'searchServiceId', 'enabled', 'intervalSeconds', 'displayMode', 'petId'] as const
const connectionFields: (keyof ServiceInput)[] = ['provider', 'protocol', 'endpoint', 'apiKey', 'clearKey', 'outputMode']
const staleServiceRevision = '配置已变化，请重新加载后编辑'
const configureAssistant = '/system/ai/features/assistant'
const aiTabs = [
  { path: '/system/ai/models', label: '模型服务', icon: Sparkles },
  { path: '/system/ai/search', label: '搜索服务', icon: Search },
  { path: '/system/ai/features', label: '功能配置', icon: Settings },
  { path: '/system/ai/features/assistant', label: 'AI 助手', icon: MessageSquare },
]

function preserveFeatureEdits(saved: Feature, draft: Feature, latest: Feature): Feature {
  const changes = Object.fromEntries(featureFields.filter(field => draft[field] !== saved[field]).map(field => [field, draft[field]]))
  return { ...latest, ...changes }
}

function preserveServiceEdits(saved: ServiceInput, draft: ServiceInput, latest: ServiceInput): ServiceInput {
  const connectionEdited = connectionFields.some(field => draft[field] !== saved[field])
  const fields = Object.keys(saved) as (keyof ServiceInput)[]
  const edits = fields.filter(field => field !== 'revision' && (draft[field] !== saved[field] || connectionEdited && connectionFields.includes(field)))
  return { ...latest, ...Object.fromEntries(edits.map(field => [field, draft[field]])) }
}

export function AiSettingsView() {
  const { pathname } = useLocation()
  const sectionPath = pathname.replace(/\/+$/, '')
  const assistantPage = sectionPath === configureAssistant
  const featurePage = sectionPath.startsWith('/system/ai/features')
  const kind: ServiceKind = sectionPath.endsWith('/search') ? 'SEARCH' : 'MODEL'
  const [data, setData] = useState<Loaded | null>(null)
  const [classification, setClassification] = useState<Feature>(emptyFeature)
  const [assistant, setAssistant] = useState<Feature>(emptyAssistant)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [testing, setTesting] = useState<Testing | null>(null)
  const [testingBusy, setTestingBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [featureConflict, setFeatureConflict] = useState<string>()
  const { confirm, dialog } = useConfirmation()
  const pendingMutation = useRef(false)
  const active = useRef(false)
  const configRead = useRef<AbortController>(null)
  const selected = data?.features.find(feature => feature.id === 'default-search')
  const savedClassification = data?.features.find(feature => feature.id === 'classification') ?? emptyFeature
  const savedAssistant = data?.features.find(feature => feature.id === 'assistant') ?? emptyAssistant
  const classificationDirty = !!data && JSON.stringify(classification) !== JSON.stringify(savedClassification)
  const assistantDirty = !!data && JSON.stringify(assistant) !== JSON.stringify(savedAssistant)
  const editorDirty = !!editing && (Object.keys(editing.baseline) as (keyof ServiceInput)[]).some(field => editing.baseline[field] !== editing.draft[field])
  const dirty = classificationDirty || assistantDirty || editorDirty
  const services = kind === 'MODEL' ? data?.models ?? [] : data?.searches ?? []
  const canAdd = data?.providers.some(item => item.kind === kind)
  const featureBusy = busy || loading
  const title = assistantPage ? 'AI 助手' : featurePage ? '功能配置' : kind === 'MODEL' ? '模型服务' : '搜索服务'

  function discard() {
    return confirm({ title: '有未保存的配置', text: '离开将放弃尚未保存的配置。', accept: '放弃修改', cancel: '继续编辑' })
  }

  useAdminNavigationBlocker(dirty || busy || testingBusy ? destination => {
    if (destination.path === pathname) return true
    if (busy || testingBusy) return false
    return !dirty || discard()
  } : undefined)

  useEffect(() => {
    active.current = true
    void loadConfiguration()
    return () => {
      active.current = false
      configRead.current?.abort()
    }
  }, [])

  async function loadConfiguration(preserveFeature?: string) {
    configRead.current?.abort()
    const controller = new AbortController()
    configRead.current = controller
    const { signal } = controller
    setLoading(true)
    setError('')
    try {
      const [providers, models, searches, features] = await Promise.all([
        ai.providers(signal), ai.services('MODEL', signal), ai.services('SEARCH', signal), ai.features(signal),
      ])
      if (signal.aborted) return
      const storedAssistant = features.find(item => item.id === 'assistant')
      const latestAssistant = storedAssistant ?? emptyAssistant
      const latestClassification = features.find(item => item.id === 'classification') ?? emptyFeature
      setData({ providers, models, searches, features })
      setClassification(preserveFeature === 'classification' ? preserveFeatureEdits(savedClassification, classification, latestClassification) : latestClassification)
      setAssistant(preserveFeature === 'assistant' ? preserveFeatureEdits(savedAssistant, assistant, latestAssistant) : latestAssistant)
      updateAssistantSettings(storedAssistant ?? null)
      setFeatureConflict(undefined)
      if (preserveFeature) setStatus(preserveFeature === 'default-search' ? '已读取最新配置，请重新选择默认搜索服务。' : '已读取最新配置，草稿已保留。请核对后保存。')
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : '读取 AI 配置失败')
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }

  function openEditor(trigger: HTMLButtonElement, service?: AiService) {
    const targetKind = service?.kind ?? kind
    const preset = data?.providers.find(item => item.kind === targetKind)
    if (!preset) return
    const draft = initialServiceDraft(preset, service)
    setEditing({ service, kind: targetKind, trigger, draft, baseline: draft, error: '' })
  }
  async function closeEditor() {
    if (busy || editorDirty && !await discard()) return
    setEditing(null)
  }

  async function mutate(action: () => Promise<void>, report: (message: string) => void = setError) {
    if (pendingMutation.current) return
    pendingMutation.current = true
    setBusy(true)
    setStatus('')
    report('')
    try { await action() }
    catch (reason) { if (active.current) report(reason instanceof Error ? reason.message : '请求失败，请重试') }
    finally {
      pendingMutation.current = false
      if (active.current) setBusy(false)
    }
  }

  function reportServiceError(message: string) {
    setEditing(current => current && { ...current, error: message })
  }

  function markServiceConflict() {
    setEditing(current => current && { ...current, revisionConflict: true })
  }

  async function reloadService() {
    const service = editing?.service
    const preset = data?.providers.find(item => item.kind === service?.kind)
    if (!editing || !service || !preset) return false

    let reloaded = false
    await mutate(async () => {
      const list = await ai.services(service.kind)
      if (!active.current) return
      const latest = list.find(item => item.id === service.id)
      const key = service.kind === 'MODEL' ? 'models' : 'searches'
      setData(current => current && ({ ...current, [key]: list }))
      if (!latest) throw new Error('此服务已被删除，编辑内容仍保留。')

      const baseline = initialServiceDraft(preset, latest)
      const draft = preserveServiceEdits(editing.baseline, editing.draft, baseline)
      setEditing({ ...editing, service: latest, baseline, draft, error: '', revisionConflict: false })
      reloaded = true
    }, reportServiceError)
    return reloaded
  }

  function saveService() {
    if (!editing || editing.revisionConflict) return
    const { draft, service } = editing
    const trim = { name: draft.name.trim(), endpoint: draft.endpoint.trim(), model: draft.model.trim() }
    if (!trim.endpoint || !trim.name || editing.kind === 'MODEL' && !trim.model) { reportServiceError('请填写名称、服务地址及模型 ID。'); return }
    void mutate(async () => {
      let saved: AiService
      try { saved = await ai.save(editing.kind, { ...draft, ...trim }, service?.id) }
      catch (cause) {
        if (active.current && service && cause instanceof ApiError && cause.status === 409 && cause.message === staleServiceRevision) markServiceConflict()
        throw cause
      }
      if (!active.current) return
      const key = saved.kind === 'MODEL' ? 'models' : 'searches'
      setData(current => {
        if (!current) return current
        const items = current[key]
        return { ...current, [key]: items.some(item => item.id === saved.id) ? items.map(item => item.id === saved.id ? saved : item) : [...items, saved] }
      })
      setEditing(null)
      setStatus('服务配置已保存')
      await loadConfiguration()
    }, reportServiceError)
  }

  async function deleteService(service: AiService) {
    if (!await confirm({ title: '删除服务配置', text: `删除“${service.name}”的服务配置？被功能引用时需要先解除绑定。`, accept: '删除', cancel: '取消', tone: 'destructive' })) return
    void mutate(async () => {
      await ai.remove(service.kind, service.id)
      if (!active.current) return
      const key = service.kind === 'MODEL' ? 'models' : 'searches'
      setData(current => current && ({ ...current, [key]: current[key].filter(item => item.id !== service.id) }))
      setStatus('服务配置已删除')
      await loadConfiguration()
    })
  }

  function saveFeature(feature: Feature) {
    if (featureBusy || featureConflict === feature.id) return
    void mutate(async () => {
      let saved: Feature
      try { saved = await ai.bind(feature) }
      catch (cause) {
        if (active.current && cause instanceof ApiError && cause.status === 409) setFeatureConflict(feature.id)
        throw cause
      }
      if (!active.current) return
      setData(current => current && ({ ...current, features: [...current.features.filter(item => item.id !== saved.id), saved] }))
      if (saved.id === 'assistant') {
        setAssistant(saved)
        updateAssistantSettings(saved)
        setStatus('助手配置已保存')
      } else if (saved.id === 'classification') {
        setClassification(saved)
        setStatus('功能配置已保存，活动分类任务已暂停')
      } else setStatus('默认搜索服务已更新')
    })
  }

  const enabledModels = data?.models.filter(item => item.enabled) ?? []
  const enabledSearches = data?.searches.filter(item => item.enabled) ?? []
  return (
    <AdminPage width="narrow" className="gap-3 sm:gap-3">
      <PageActions title={title} className="border-b border-border" context={<nav aria-label="AI 设置分区" className="flex min-w-0 flex-wrap gap-x-2 sm:gap-x-3">
        {aiTabs.map(({ path, label, icon: Icon }) => {
          const current = path === '/system/ai/features' ? sectionPath === path : sectionPath === path || sectionPath.startsWith(path + '/')
          return <Link key={path} to={path} aria-current={current ? 'page' : undefined}
            className={cn('inline-flex min-h-9 min-w-0 items-center justify-center gap-1.5 border-b-2 border-transparent px-1.5 text-sm hover:text-primary sm:gap-2 sm:px-3', current && 'border-primary font-semibold text-primary')}><Icon className="hidden size-4 shrink-0 sm:block" aria-hidden="true" />{label}</Link>
        })}
      </nav>}>
        {data && !featurePage && <Badge variant="secondary" aria-label={`共 ${services.length} 个服务`}>{services.length} 个</Badge>}
        {!featurePage && canAdd && <Button type="button" size="sm" disabled={busy || loading} onClick={event => openEditor(event.currentTarget)}><Plus aria-hidden="true" />添加{kind === 'MODEL' ? '模型' : '搜索'}服务</Button>}
        <Button type="button" variant="outline" size="icon" className="size-9" disabled={loading || busy || !!editing || classificationDirty || assistantDirty} aria-label="刷新配置" title="刷新配置" onClick={() => void loadConfiguration()}><RefreshCw aria-hidden="true" className={loading ? 'motion-safe:animate-spin' : ''} /></Button>
      </PageActions>
      {(error || featureConflict) && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2">{error && <span>{error}</span>}
        {featureConflict ? <Button type="button" variant="outline" size="sm" disabled={featureBusy}
          onClick={() => void loadConfiguration(featureConflict)}>{featureConflict === 'default-search' ? '加载最新配置' : '加载最新配置，保留草稿'}</Button>
          : !data && <Button type="button" variant="ghost" size="sm" onClick={() => void loadConfiguration()}>重新加载</Button>}
      </AlertDescription></Alert>}
      {status && <p role="status" className="text-sm text-muted-foreground">{status}</p>}
      {loading && !data && <DataPanel loading loadingVariant={featurePage ? 'form' : 'grid'} loadingCount={featurePage ? 4 : 2} loadingLabel="正在读取 AI 配置…" />}
      {data && !featurePage && (
        <>
          {kind === 'SEARCH' && <label className="flex flex-wrap items-center gap-2.5 text-sm">默认搜索服务
            <select className="min-h-9 min-w-0 max-w-full rounded-md border border-border bg-card px-2" value={selected?.searchServiceId ?? ''} disabled={featureBusy || !!featureConflict || !selected}
              onChange={event => { if (selected) saveFeature({ ...selected, searchServiceId: event.target.value || null, enabled: !!event.target.value }) }}>
              <option value="">尚未选择</option>{enabledSearches.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
            </select>
          </label>}
          {!services.length && <DataPanel empty={<>
            {kind === 'MODEL' ? <Sparkles className="size-7 text-primary" aria-hidden="true" /> : <Search className="size-7 text-primary" aria-hidden="true" />}
            <h2 className="font-semibold text-foreground">{kind === 'MODEL' ? '暂未添加模型服务' : '暂未添加搜索服务'}</h2>
          </>} />}
          <div className="sv-motion-stagger grid min-w-0 gap-3 md:grid-cols-2">
            {services.map(service => <Card key={service.id} className="sv-motion-card min-w-0 gap-2.5 rounded-2xl border-(--border-subtle) bg-card/88 py-3.5 shadow-(--shadow-sm)">
              <CardHeader className="flex flex-wrap items-start justify-between px-4">
                <div className="flex items-start gap-2.5"><span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary">{kind === 'MODEL' ? <Sparkles className="size-4" aria-hidden="true" /> : <Search className="size-4" aria-hidden="true" />}</span>
                  <div className="min-w-0"><CardTitle className="text-[15px] wrap-anywhere sm:text-base">{service.name}</CardTitle><small className="text-muted-foreground">{data.providers.find(item => item.id === service.provider)?.name ?? service.provider}</small></div>
                </div><Badge variant={service.enabled ? 'success' : 'secondary'}>{service.enabled ? '已启用' : '已停用'}</Badge>
              </CardHeader>
              <CardContent className="px-4">
                <dl className="grid grid-cols-[4.25rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">{kind === 'MODEL' ? '模型 ID' : '接口协议'}</dt><dd className="wrap-anywhere">{kind === 'MODEL' ? service.model : service.protocol}</dd>
                  <dt className="text-muted-foreground">服务地址</dt><dd className="wrap-anywhere">{service.endpoint}</dd>
                  <dt className="text-muted-foreground">凭据</dt><dd>{service.hasKey ? '密钥已保存' : '未配置密钥'} · {service.timeoutSeconds} 秒超时</dd>
                </dl>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2.5">
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={event => setTesting({ service, trigger: event.currentTarget })}><Cable aria-hidden="true" />{kind === 'MODEL' ? '测试服务' : '测试查询'}</Button>
                  <div className="flex gap-2"><Button type="button" variant="ghost" size="sm" disabled={busy} onClick={event => openEditor(event.currentTarget, service)}>编辑</Button>
                    <Button type="button" variant="ghost" size="sm" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" disabled={busy} onClick={() => deleteService(service)}>删除</Button></div>
                </div>
              </CardContent>
            </Card>)}
          </div>
        </>
      )}
      {data && featurePage && !assistantPage && (
        <>
          <Card className="sv-setting-group gap-3 py-4">
            <CardHeader className="px-3 sm:px-4"><CardTitle>歌曲分类</CardTitle></CardHeader>
            <CardContent className="min-w-0 px-3 sm:px-4">
              <WorkbenchForm className="grid min-w-0 gap-3" onSubmit={(event: FormEvent) => { event.preventDefault(); saveFeature(classification) }}>
                <label className="sv-setting-row flex cursor-pointer items-center gap-2.5"><Switch aria-label="启用歌曲 AI 分类" checked={classification.enabled} disabled={featureBusy} onChange={event => setClassification({ ...classification, enabled: event.target.checked })} />启用歌曲 AI 分类</label>
                <label className="sv-setting-row sv-setting-control text-sm">分类使用的模型服务<select className={fieldClass} aria-label="分类模型服务" value={classification.modelServiceId ?? ''} disabled={featureBusy}
                  onChange={event => setClassification({ ...classification, modelServiceId: event.target.value || null })}>
                  <option value="">选择已启用的模型服务</option>{enabledModels.map(item => <option key={item.id} value={item.id}>{item.name} · {item.model}</option>)}
                </select></label>
                <SettingNumberInput label="分类任务请求间隔（秒）" min={2} max={300} value={classification.intervalSeconds} disabled={featureBusy}
                  onChange={intervalSeconds => setClassification({ ...classification, intervalSeconds })} />
                <p className="text-sm text-muted-foreground">保存将暂停活动分类任务。</p>
                <div className="flex flex-wrap gap-2 border-t border-border pt-3"><Button type="submit" disabled={!classificationDirty || featureBusy || !!featureConflict}>保存功能配置</Button>
                  <Button asChild variant="ghost"><Link to="/library/classification">前往歌曲分类<ArrowRight aria-hidden="true" /></Link></Button></div>
              </WorkbenchForm>
            </CardContent>
          </Card>
          <Card className="rounded-[0.625rem] py-3 shadow-none">
            <CardContent className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 sm:px-4">
              <Button asChild size="sm" variant="outline"><Link to={configureAssistant}>配置 AI 助手<ArrowRight aria-hidden="true" /></Link></Button>
              <Badge variant={assistant.enabled ? 'success' : 'secondary'}>{assistant.enabled ? '已开启' : '未开启'}</Badge>
            </CardContent>
          </Card>
        </>
      )}
      {data && assistantPage && (
        <>
          <Card className="sv-setting-group gap-3 py-3">
            <CardContent className="min-w-0 px-3 sm:px-4">
              <WorkbenchForm className="grid min-w-0 gap-3" onSubmit={(event: FormEvent) => { event.preventDefault(); saveFeature(assistant) }}>
                <label className="sv-setting-row flex cursor-pointer items-center gap-2.5"><Switch aria-label="启用 AI 助手" checked={assistant.enabled} disabled={featureBusy} onChange={event => setAssistant({ ...assistant, enabled: event.target.checked })} />启用 AI 助手</label>
                <div className="grid min-w-0">
                <label className="sv-setting-row sv-setting-control text-sm">助手模型<select className={fieldClass} value={assistant.modelServiceId ?? ''} disabled={featureBusy}
                  onChange={event => setAssistant({ ...assistant, modelServiceId: event.target.value || null })}>
                  <option value="">选择支持工具调用的模型</option>{enabledModels.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select></label>
                <label className="sv-setting-row sv-setting-control text-sm">搜索服务（可选）<select className={fieldClass} aria-label="助手搜索服务" value={assistant.searchServiceId ?? ''} disabled={featureBusy}
                  onChange={event => setAssistant({ ...assistant, searchServiceId: event.target.value || null })}>
                  <option value="">不使用联网搜索</option>{enabledSearches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select></label>
                </div>
                <fieldset className="flex min-w-0 flex-wrap gap-2 border-t border-border/50 pt-3"><legend className="mb-2 text-sm font-semibold">助手展示形态</legend>{(['PET', 'CHAT'] as const).map(option => (
                  <label key={option} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-(--border-subtle) px-4 text-sm font-medium transition-colors hover:bg-muted/40 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary has-[:checked]:border-primary/45 has-[:checked]:bg-secondary has-[:checked]:text-primary">
                    <input type="radio" className="sr-only" name="display-mode" checked={(assistant.displayMode ?? 'PET') === option} disabled={featureBusy} onChange={() => setAssistant({ ...assistant, displayMode: option })} />
                    {option === 'PET' ? '宠物形态' : '聊天框形态'}
                  </label>
                ))}</fieldset>
                {(assistant.displayMode ?? 'PET') === 'PET' ? <fieldset className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"><legend className="mb-2 text-sm font-semibold">宠物形象</legend>
                  {assistantPets.map(pet => <label key={pet.id} className="sv-pet-card">
                    <input type="radio" className="sr-only" name="assistant-pet" checked={(assistant.petId ?? 'music-sprite') === pet.id} disabled={featureBusy} onChange={() => setAssistant({ ...assistant, petId: pet.id })} />
                    <span className="sv-pet-check" aria-hidden="true"><Check className="size-3 stroke-[2.75]" /></span>
                    <PetAppearance id={pet.id} className="max-w-full" />
                    <strong className="font-medium wrap-anywhere">{pet.name}</strong>
                  </label>)}
                </fieldset> : <div className="flex items-center gap-2 rounded-xl bg-muted/50 p-3 text-sm font-medium text-primary"><Cable className="size-4" aria-hidden="true" />AI 助手</div>}
                <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
                  <Button type="submit" disabled={!assistantDirty || featureBusy || !!featureConflict}>保存助手配置</Button><Button asChild variant="ghost"><Link to="/system/assistant">打开管理助手与工具目录</Link></Button>
                </div>
              </WorkbenchForm>
            </CardContent>
          </Card>
        </>
      )}
      {editing && data && <ServiceEditor service={editing.service} kind={editing.kind} trigger={editing.trigger} providers={data.providers.filter(item => item.kind === editing.kind)}
        draft={editing.draft} update={draft => setEditing(current => current && { ...current, draft, error: '' })} error={editing.error} busy={busy}
        revisionConflict={!!editing.revisionConflict} onConflict={markServiceConflict} onClose={closeEditor} onSubmit={saveService} onReload={reloadService} />}
      {testing && <ServiceTest service={testing.service} trigger={testing.trigger} onClose={() => setTesting(null)} onBusy={setTestingBusy} />}
      {dialog}
    </AdminPage>
  )
}
