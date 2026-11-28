import { ArrowDown, ArrowUp, Copy, Plus, Settings2, X } from 'lucide-react'
import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AdminPage, DataPanel, DataToolbar } from '@/components/admin'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PageActions } from '@/components/ui/page-header'
import { Switch } from '@/components/ui/switch'
import { ApiError } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { parserProfiles } from './api'
import { readPreferredFilenameProfile, setPreferredFilenameProfile } from './profile-preference'
import { definitionsPath, profilesPath } from './filename-parser-view'
import { RuleEditor, type RuleEditorOptions } from './rule-editor'
import { PreviewDiagnostics, PreviewSummary } from './rule-preview'
import type { ParserProfile, ParserWorkspace, ProfileEntry, ProfileInput, RuleDefinition, RulePreview } from './types'
import { attemptFor, candidateEntries, errorMessage, expressionFor, formatItems } from './utils'
import { inputClass, WorkbenchNavigationGuard, useWorkbenchConfirmation, type WorkbenchHandle } from './workbench-dialog'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'

const initialDraft: ProfileInput = { name: '', entries: [] }
const profileField = cn(inputClass, 'min-h-9 px-2 max-sm:text-base')
const exampleIds = ['hyphen', 'reverse-hyphen', 'book', 'parentheses', 'underscore-version']
const formatRanks: Record<string, number> = { MATCHED: 0, PARTIAL: 1, AMBIGUOUS: 2, NO_MATCH: 3, DISABLED: 4 }
const exampleFields: Record<string, string> = { artist: '周杰伦', title: '晴天', code: '00128', language: '国语', version: '伴奏', quality: '1080P', extra: '流行' }
const profileInUse = '解析方案正被媒体来源使用，请先修改媒体来源的方案'
type MemberError = { ruleId?: unknown; ruleIndex?: unknown; message: string }
type Preview = { result: RulePreview; name: string; stale: boolean }

interface ProfilesViewProps {
  embedded?: boolean
  profileId?: string
  onUseProfile?: (id: string, receipt?: string) => void
  onRules?: (id: string) => void
  onGuard?: (guard: boolean) => void
  ref?: Ref<WorkbenchHandle>
}

function profileFromSearch(search: string) {
  const [profile, ...repeated] = new URLSearchParams(search).getAll('profile')
  return profile && !repeated.length ? profile : 'default'
}

export function FilenameProfilesView({ embedded, profileId, onUseProfile, onRules, onGuard, ref }: ProfilesViewProps = {}) {
  const location = useLocation()
  const navigate = useNavigate()
  const requested = embedded ? profileId ?? 'default' : profileFromSearch(location.search)
  const [workspace, setWorkspace] = useState<ParserWorkspace>()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<ProfileInput>(initialDraft)
  const [baseline, setBaseline] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [conflict, setConflict] = useState(false)
  const [memberError, setMemberError] = useState<MemberError>()
  const [filename, setFilename] = useState('周杰伦 - 晴天 [4K原伴双轨].mkv')
  const [preferred, setPreferred] = useState(readPreferredFilenameProfile)
  const [preview, setPreview] = useState<Preview>()
  const [parsing, setParsing] = useState(false)
  const [parseError, setParseError] = useState('')
  const [reverseHelp, setReverseHelp] = useState(false)
  const [catalog, setCatalog] = useState<'all' | 'suggestions'>()
  const [catalogQuery, setCatalogQuery] = useState('')
  const [detection, setDetection] = useState<RulePreview>()
  const [detecting, setDetecting] = useState(false)
  const [detectError, setDetectError] = useState('')
  const [detectionStale, setDetectionStale] = useState(false)
  const [manageOpener, setManageOpener] = useState<HTMLButtonElement>()
  const [editor, setEditor] = useState<RuleEditorOptions>()
  const [editorGuard, setEditorGuard] = useState(false)
  const [saveVisible, setSaveVisible] = useState(true)
  const [requestedError, setRequestedError] = useState('')
  const current = useRef(true)
  const action = useRef(false)
  const loadingCount = useRef(0)
  const parseRequest = useRef<AbortController>(null)
  const detectRequest = useRef<AbortController>(null)
  const latestRequested = useRef(requested)
  const selectedRoute = useRef(requested)
  const bypass = useRef<string>(undefined)
  const editorHandle = useRef<WorkbenchHandle>(null)
  const saveControls = useRef<HTMLDivElement>(null)
  const saveNameOnRelease = useRef(false)
  const catalogSearchInput = useRef<HTMLInputElement>(null)
  const catalogOpener = useRef<HTMLButtonElement>(null)
  const { confirm, dialog } = useWorkbenchConfirmation()

  const dirty = !!workspace && JSON.stringify(draft) !== baseline
  const guarded = dirty || busy || editorGuard
  const editable = !!workspace && !busy && !loading && !editor
  const definition = (id: string) => workspace?.definitions.find(item => item.id === id)
  const ruleName = (id: string) => definition(id)?.name ?? `失效引用：${id}`
  const reverse = workspace?.definitions.find(item => item.type === 'BUILTIN' && item.builtinId === 'reverse-hyphen')
  const hasRule = (id: string) => draft.entries.some(entry => entry.ruleId === id)

  function invalidateResult(clear = false) {
    parseRequest.current?.abort()
    parseRequest.current = null
    setParsing(false)
    setParseError('')
    setPreview(value => clear || !value ? undefined : { ...value, stale: true })
  }

  function invalidateDetection() {
    detectRequest.current?.abort()
    detectRequest.current = null
    setDetecting(false)
    setDetectError('')
    setDetectionStale(catalog === 'suggestions' || !!detection || detecting)
  }

  function select(profile: ParserProfile, keepResult = false) {
    if (!keepResult || JSON.stringify(profile.entries) !== JSON.stringify(draft.entries)) invalidateResult(true)
    setSelectedId(profile.id)
    const value = { name: profile.name, entries: profile.entries }
    setDraft(value)
    setBaseline(JSON.stringify(value))
    setError('')
    setMemberError(undefined)
    setReverseHelp(false)
  }

  function absorb(next: ParserWorkspace) {
    setWorkspace(next)
    setConflict(false)
    const saved = next.profiles.find(item => item.id === selectedId)
    if (!saved) setSelectedId(null)
    setBaseline(saved ? JSON.stringify({ name: saved.name, entries: saved.entries }) : '')
  }

  async function load(preserve: boolean, signal?: AbortSignal) {
    if (action.current) return
    const turn = ++loadingCount.current
    setLoading(true)
    setError('')
    setRequestedError('')
    invalidateResult()
    invalidateDetection()
    try {
      const result = await parserProfiles.load(signal)
      if (!current.current || signal?.aborted || turn !== loadingCount.current) return
      if (preserve) {
        absorb(result)
        setNotice('已加载最新配置，草稿已保留，请核对后重试或保存。')
      } else {
        const requested = latestRequested.current
        selectedRoute.current = requested
        setWorkspace(result)
        setConflict(false)
        const found = result.profiles.find(item => item.id === requested)
        const fallback = found ?? result.profiles.find(item => item.id === 'default') ?? result.profiles[0]
        if (fallback) select(fallback)
        if (!found) setRequestedError('指定方案不存在，已显示默认方案。')
      }
    } catch (cause) {
      if (current.current && !signal?.aborted && turn === loadingCount.current) {
        const issue = errorMessage(cause)
        setError(issue)
        return issue
      }
    } finally {
      if (current.current && turn === loadingCount.current) setLoading(false)
    }
  }

  useLayoutEffect(() => { latestRequested.current = requested }, [requested])
  useEffect(() => {
    current.current = true
    const controller = new AbortController()
    queueMicrotask(() => { if (!controller.signal.aborted) void load(false, controller.signal) })
    return () => {
      current.current = false
      controller.abort()
      parseRequest.current?.abort()
      detectRequest.current?.abort()
      loadingCount.current++
    }
  }, [])
  useEffect(() => {
    if (selectedRoute.current === requested || !workspace) return
    const fromSelection = bypass.current === requested
    selectedRoute.current = requested
    bypass.current = undefined
    const profile = workspace.profiles.find(item => item.id === requested)
    if (profile) {
      if (requested !== selectedId || (dirty && !fromSelection)) select(profile)
      setRequestedError('')
    } else setRequestedError('指定方案不存在，请选择其他方案或加载最新配置。')
  }, [requested, workspace, selectedId, dirty])
  useEffect(() => {
    if (!saveControls.current || !workspace || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(entries => setSaveVisible(entries[0]?.isIntersecting ?? false), { rootMargin: '-64px 0px 0px' })
    observer.observe(saveControls.current)
    return () => observer.disconnect()
  }, [!!workspace])
  useEffect(() => {
    onGuard?.(guarded)
    return () => onGuard?.(false)
  }, [onGuard, guarded])

  function discard() {
    return !dirty ? Promise.resolve(true) : confirm({
      title: '未保存草稿', text: '当前方案有未保存修改，是否放弃这些修改？', accept: '放弃修改', cancel: '继续编辑',
    })
  }
  async function canLeave() {
    if (action.current || loading) return false
    if (editorHandle.current && !await editorHandle.current.canLeave()) return false
    return discard()
  }
  useImperativeHandle(ref, () => ({ canLeave }))

  async function syncRoute(id: string) {
    if (embedded) return
    const query = new URLSearchParams(location.search)
    const previous = query.getAll('profile')
    if (previous.length === 1 && previous[0] === id) return
    query.set('profile', id)
    bypass.current = id
    await navigate({ pathname: profilesPath, search: query.toString(), hash: location.hash }, { replace: true })
  }
  async function choose(id: string) {
    if (!editable || !id || !workspace) return false
    if (id === selectedId) return true
    if (!await discard()) return false
    const saved = workspace.profiles.find(item => item.id === id)
    if (!saved) return false
    select(saved)
    setRequestedError('')
    setManageOpener(undefined)
    await syncRoute(id)
    return true
  }
  async function startDraft(copy: boolean) {
    if (!editable || !workspace || workspace.profiles.length >= 100) return
    const allowed = copy && dirty ? await confirm({ title: '复制当前草稿', text: '把当前草稿复制到新方案？原方案的未保存修改不会单独保存。',
      accept: '复制草稿', cancel: '继续编辑' }) : await discard()
    if (!allowed) return
    setSelectedId(null)
    setDraft(copy ? { name: (draft.name + '（副本）').slice(0, 100), entries: draft.entries } : initialDraft)
    setBaseline('')
    setError('')
    setMemberError(undefined)
    setReverseHelp(false)
    invalidateResult(true)
  }
  function changeEntries(value: ProfileEntry[]) {
    setDraft(current => ({ ...current, entries: value }))
    setMemberError(undefined)
    invalidateResult()
  }
  function add(id: string) {
    if (editable && definition(id) && !hasRule(id) && draft.entries.length < 100) changeEntries([...draft.entries, { ruleId: id, enabled: true }])
  }
  function move(index: number, step: number) {
    const target = index + step
    if (!editable || target < 0 || target >= draft.entries.length) return
    const entries = [...draft.entries]
    ;[entries[index], entries[target]] = [entries[target]!, entries[index]!]
    changeEntries(entries)
  }
  function preferReverse() {
    if (!editable || !reverse) return
    if (!hasRule(reverse.id) && draft.entries.length >= 100) { setError('方案最多包含 100 个格式，请先移除一个格式。'); return }
    changeEntries([{ ruleId: reverse.id, enabled: true }, ...draft.entries.filter(item => item.ruleId !== reverse.id)])
    setReverseHelp(false)
    setNotice('反向规则已移到最前')
  }
  function changeFilename(value: string) {
    if (filename === value) return
    setFilename(value)
    invalidateResult()
    invalidateDetection()
  }
  function handle(cause: unknown) {
    if (cause instanceof ApiError) {
      if (cause.status === 409 && cause.message !== profileInUse) {
        setConflict(true)
        invalidateResult()
        invalidateDetection()
      }
      if (cause.status === 400) setMemberError({ ruleId: cause.details?.ruleId, ruleIndex: cause.details?.ruleIndex, message: cause.message })
    }
    return errorMessage(cause)
  }
  async function execute(task: () => Promise<void>) {
    if (action.current) return
    action.current = true
    setBusy(true)
    setError('')
    try { await task() }
    catch (cause) { if (current.current) setError(handle(cause)) }
    finally {
      action.current = false
      if (current.current) setBusy(false)
    }
  }

  function save() {
    if (!workspace || !editable || conflict) return
    if (!dirty && selectedId) { if (embedded) onUseProfile?.(selectedId); return }
    if (!draft.name.trim()) { setError('请填写方案名称。'); return }
    void execute(async () => {
      const input = { ...draft, name: draft.name.trim() }
      const next = selectedId ? await parserProfiles.update(selectedId, workspace.revision, input) : await parserProfiles.create(workspace.revision, input)
      if (!current.current) return
      const saved = next.profiles.find(item => item.id === next.changedId)
      if (!saved) { setError('方案已保存，请加载最新配置后确认。'); return }
      setWorkspace(next)
      select(saved, true)
      const receipt = '解析方案已保存，不会自动重扫。'
      if (embedded && onUseProfile) onUseProfile(saved.id, receipt)
      else {
        setNotice(receipt)
        await syncRoute(saved.id)
      }
    })
  }

  async function remove(profile: ParserProfile) {
    if (!workspace || profile.id === 'default' || !editable || conflict) return
    if (profile.id === selectedId && !await discard()) return
    if (!await confirm({ title: '删除方案', text: `删除「${profile.name}」？共享格式会保留。正在被歌曲来源使用的方案不能删除。`, accept: '删除方案' })) return
    await execute(async () => {
      const next = await parserProfiles.remove(profile.id, workspace.revision)
      if (!current.current) return
      if (profile.id === selectedId) {
        setWorkspace(next)
        const fallback = next.profiles.find(item => item.id === 'default')
        if (fallback) { select(fallback); await syncRoute(fallback.id) }
      } else {
        absorb(next)
        invalidateResult()
        invalidateDetection()
      }
      if (preferred === profile.id && setPreferredFilenameProfile('default')) setPreferred('default')
      setNotice('方案已删除。')
    })
  }

  async function parse() {
    if (!workspace || parseRequest.current || !editable || conflict || !filename.trim()) return
    const controller = new AbortController()
    parseRequest.current = controller
    setParsing(true)
    setParseError('')
    setMemberError(undefined)
    try {
      const result = await parserProfiles.preview(filename, workspace.revision, draft.entries, controller.signal)
      if (!controller.signal.aborted) setPreview({ result: result.preview, name: draft.name || '未命名草稿', stale: false })
    } catch (cause) {
      if (!controller.signal.aborted) {
        setParseError(handle(cause))
        setPreview(value => value ? { ...value, stale: true } : value)
      }
    } finally {
      if (parseRequest.current === controller) { parseRequest.current = null; setParsing(false) }
    }
  }

  const parseCurrent = useEffectEvent(() => { void parse() })
  useEffect(() => {
    if (!editable || conflict || !filename.trim()) return
    const timer = window.setTimeout(parseCurrent, 350)
    return () => window.clearTimeout(timer)
  }, [editable, conflict, filename, workspace?.revision, draft.entries])

  async function detect() {
    if (!workspace || detectRequest.current || !editable || conflict || !filename.trim()) return
    const controller = new AbortController()
    detectRequest.current = controller
    setDetecting(true)
    setDetectError('')
    setDetection(undefined)
    setDetectionStale(false)
    try {
      const result = await parserProfiles.preview(filename, workspace.revision, candidateEntries(workspace), controller.signal)
      if (!controller.signal.aborted) setDetection(result.preview)
    } catch (cause) {
      if (!controller.signal.aborted) setDetectError(handle(cause))
    } finally {
      if (detectRequest.current === controller) { detectRequest.current = null; setDetecting(false) }
    }
  }

  function openCatalog(opener: HTMLButtonElement, mode: 'all' | 'suggestions' = 'all') {
    catalogOpener.current = opener
    setCatalogQuery('')
    setCatalog(mode)
    if (mode === 'suggestions') void detect()
  }
  function openFormat(opener: HTMLButtonElement, rule?: RuleDefinition) {
    if (!editable || rule?.type === 'BUILTIN') return
    const returnFocus = catalog ? catalogOpener.current ?? opener : opener
    catalogOpener.current = null
    setCatalog(undefined)
    setEditor({ rule, opener: returnFocus })
  }
  function formatSaved(next: ParserWorkspace, id: string) {
    absorb(next)
    invalidateResult()
    invalidateDetection()
    if (!hasRule(id) && draft.entries.length < 100) changeEntries([...draft.entries, { ruleId: id, enabled: true }])
    setEditor(undefined)
    setNotice(editor?.rule ? '共享格式已保存，请重新试解析。' : '格式已保存并加入方案草稿，请试解析后保存方案。')
  }
  async function rules() {
    if (embedded) {
      if (await canLeave()) onRules?.(selectedId ?? profileId ?? 'default')
    } else {
      const query = new URLSearchParams(location.search)
      if (selectedId) query.set('profile', selectedId)
      else query.delete('profile')
      await navigate({ pathname: definitionsPath, search: query.toString() })
    }
  }

  function exampleFor(rule: RuleDefinition | undefined, id: string) {
    const preset = workspace?.builtinRules.find(item => item.id === rule?.builtinId)
    if (preset) return preset.example
    if (rule?.type === 'REGEX') return '自定义正则，可在详情中查看表达式'
    if (!rule?.expression) return `格式已失效（${id}），请移除或重新选择`
    return rule.expression.replace(/\{(\w+)\}/g, (token, name: string) => exampleFields[name] ?? token) + '.mkv'
  }
  const examples = exampleIds.flatMap(id => {
    const preset = workspace?.builtinRules.find(item => item.id === id)
    return preset ? [{ filename: preset.example, label: preset.example.replace(/\.[^.]+$/, '') }] : []
  })
  const catalogItems = workspace?.definitions.map(item => ({ ...item, example: exampleFor(item, item.id), attempt: attemptFor(detection ?? null, item.id) }))
    .filter(item => (item.name + ' ' + item.example).toLowerCase().includes(catalogQuery.trim().toLowerCase()))
    .sort((a, b) => catalog === 'suggestions' && !detectionStale ? (formatRanks[a.attempt?.status ?? ''] ?? 9) - (formatRanks[b.attempt?.status ?? ''] ?? 9) : 0) ?? []
  const canAdd = editable && draft.entries.length < 100
  const canCreate = canAdd && !!workspace && workspace.definitions.length < 1000
  const saveLabel = embedded ? dirty ? '保存并使用' : '使用此方案并返回' : '保存方案'
  const savingDisabled = !editable || conflict || (!embedded ? !dirty : !dirty && !selectedId)
  const profileActions = workspace && <div ref={saveControls} className="flex min-w-0 flex-wrap items-center gap-1">
    <Badge className="hidden sm:inline-flex" variant={dirty ? 'warning' : 'secondary'} role="status">{dirty ? '未保存草稿' : '已保存方案'}</Badge>
    <Button size="sm" variant="outline" className="max-sm:size-9 max-sm:px-0" aria-label="新建" title="新建" disabled={!editable || workspace.profiles.length >= 100} onClick={() => { void startDraft(false) }}>
      <Plus aria-hidden="true" /><span className="hidden sm:inline">新建</span>
    </Button>
    <Button size="sm" variant="outline" className="max-sm:size-9 max-sm:px-0" aria-label="复制" title="复制" disabled={!editable || workspace.profiles.length >= 100} onClick={() => { void startDraft(true) }}>
      <Copy aria-hidden="true" /><span className="hidden sm:inline">复制</span>
    </Button>
    <Button size="sm" variant="ghost" className="max-sm:size-9 max-sm:px-0" aria-label="管理" title="管理" disabled={!editable} onClick={event => setManageOpener(event.currentTarget)}>
      <Settings2 aria-hidden="true" /><span className="hidden sm:inline">管理</span>
    </Button>
    <Button size="sm" disabled={savingDisabled} onClick={save}>{busy ? '保存中…' : saveLabel}</Button>
  </div>

  return <AdminPage width="narrow" className={embedded ? 'max-w-none gap-3' : undefined}>
    {!embedded && <WorkbenchNavigationGuard callback={guarded ? next => {
      if (next.path === profilesPath && profileFromSearch(next.search) === (bypass.current ?? requested)) return true
      return canLeave()
    } : undefined} />}
    {!embedded && <PageActions title="文件名识别" context={<nav aria-label="面包屑导航" className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <Link className="hover:text-primary" to="/library/media">歌曲来源</Link><span aria-hidden="true">/</span><span aria-current="page">文件名识别</span>
    </nav>}>{profileActions}</PageActions>}
    {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
    {(error || requestedError) && <Alert variant="destructive"><AlertTitle>{error || requestedError}</AlertTitle></Alert>}
    {(error || requestedError || conflict || parseError) && <Button type="button" variant="outline" className="justify-self-start" disabled={loading || busy}
      onClick={() => { void load(!!workspace) }}>{workspace ? '加载最新配置，保留草稿' : '重试加载'}</Button>}
    {loading && <p className="text-sm text-muted-foreground" role="status">正在读取解析方案…</p>}
    {workspace && <>
      <DataPanel>
        {embedded && <div className="border-b border-border px-3 py-2">{profileActions}</div>}
        <div className="grid min-w-0 items-end gap-1 px-3 py-1 sm:gap-2 sm:px-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 grid-cols-2 gap-2" aria-label="方案设置">
          <label className="grid min-w-0 gap-1 text-xs font-medium sm:text-sm">当前方案
            <select className={profileField} value={selectedId ?? ''} disabled={!editable} aria-label="当前方案" onChange={event => { void choose(event.currentTarget.value) }}>
              {!selectedId && <option value="">{draft.name || '未命名方案'}（未保存）</option>}
              {workspace.profiles.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-xs font-medium sm:text-sm">方案名称
            <TextInput className={profileField} value={draft.name} disabled={!editable} aria-label="方案名称" maxLength={100} placeholder="未命名方案"
              onChange={event => setDraft(value => ({ ...value, name: event.target.value }))}
              onKeyDown={event => {
                if (event.key !== 'Enter') return
                saveNameOnRelease.current = !event.nativeEvent.isComposing
                if (saveNameOnRelease.current) event.preventDefault()
              }}
              onKeyUp={event => {
                if (event.key !== 'Enter') return
                const shouldSave = saveNameOnRelease.current && !event.nativeEvent.isComposing
                saveNameOnRelease.current = false
                if (shouldSave) save()
              }} onBlur={() => { saveNameOnRelease.current = false }} />
          </label>
        </div>
        <WorkbenchForm aria-label="文件名试解析" className="grid min-w-0 gap-1.5" onSubmit={event => { event.preventDefault(); void parse() }}>
          <label htmlFor="parser-filename" className="sr-only text-sm font-medium md:not-sr-only">文件名实时试算</label>
          <div className="flex min-w-0 items-center gap-2">
            <TextInput id="parser-filename" className={profileField} value={filename} maxLength={1024} aria-label="文件名"
              placeholder="例如 周杰伦-晴天.mkv" disabled={busy} onChange={event => changeFilename(event.currentTarget.value)} />
            <Button type="submit" size="sm" className="[@media(pointer:coarse)]:h-9" disabled={!editable || !filename.trim() || conflict || parsing}>{parsing ? '解析中…' : '试解析'}</Button>
          </div>
          {!!examples.length && <div className="flex min-w-0 flex-wrap items-center gap-1 pt-0.5 text-xs" aria-label="文件名示例">
            <span className="text-muted-foreground">换个示例：</span>
            {examples.map(example => <Button type="button" variant={filename === example.filename ? 'secondary' : 'ghost'} key={example.filename}
              size="sm" className="h-7 px-2 text-xs [@media(pointer:coarse)]:h-8" disabled={!editable} onClick={() => changeFilename(example.filename)}>{example.label}</Button>)}
          </div>}
        </WorkbenchForm>
        </div>
        {(parseError || preview) && <section className="grid min-w-0 gap-2 border-t border-border px-3 py-2 sm:px-4" aria-label="试解析结果">
        {parseError && <Alert variant="destructive"><AlertTitle>{parseError}</AlertTitle></Alert>}
        {preview && <PreviewSummary value={preview.result} stale={preview.stale}>
          {preview.result.selectedRule ? <Button size="sm" variant="ghost" disabled={!editable} onClick={() => setReverseHelp(value => !value)}>歌名和歌手反了？</Button>
            : <Button size="sm" variant="ghost" disabled={!editable || !filename.trim() || conflict} onClick={event => openCatalog(event.currentTarget, 'suggestions')}>找其他适合的格式</Button>}
        </PreviewSummary>}
        {reverseHelp && <div className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
          <p>连字符两侧都可能是名称。若文件名是“歌名-歌手”，请启用反向格式并移到最前，再试解析。</p>
          <Button variant="outline" disabled={!editable || !reverse} onClick={preferReverse}>启用反向规则并移到最前</Button>
          <Button variant="ghost" onClick={() => setReverseHelp(false)}>收起</Button>
        </div>}
        </section>}
      </DataPanel>

      <section className="grid min-w-0 gap-1.5" aria-label="识别顺序">
        <DataToolbar className="gap-x-1.5" actions={<>
          <Button size="sm" variant="outline" className="px-2 [@media(pointer:coarse)]:h-9" disabled={!canAdd} onClick={event => openCatalog(event.currentTarget)}><Plus aria-hidden="true" />添加格式</Button>
          <Button size="sm" variant="ghost" className="px-2 [@media(pointer:coarse)]:h-9" disabled={!canCreate} onClick={event => openFormat(event.currentTarget)}>自定义格式</Button>
        </>}>
          <h2 className="text-sm font-semibold">识别顺序</h2>
          <p className="text-xs text-muted-foreground">{draft.entries.length} 项<span className="sr-only sm:not-sr-only"> · 已启用 {draft.entries.filter(entry => entry.enabled).length} 项</span></p>
        </DataToolbar>
        <DataPanel empty={!draft.entries.length && '这个方案还没有格式'}>
          <ol className="divide-y divide-border">{draft.entries.map((entry, index) => {
            const rule = definition(entry.ruleId)
            const name = ruleName(entry.ruleId)
            const matched = preview && !preview.stale && preview.result.selectedRule?.id === entry.ruleId
            const issue = memberError && (memberError.ruleId === entry.ruleId || memberError.ruleIndex === index) ? memberError.message : ''
            return <li key={entry.ruleId} className={`grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 px-3 py-2 hover:bg-muted/40 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:px-4 ${entry.enabled ? '' : 'bg-muted'}`}>
              <span className="w-5 self-start text-center text-xs font-medium text-muted-foreground tabular-nums">{index + 1}</span>
              <div className="grid min-w-0 gap-1"><div className="flex flex-wrap items-center gap-2"><strong className="wrap-anywhere">{name}</strong>
                {matched && <Badge variant="secondary">本次命中</Badge>}</div>
                <p className="text-sm text-muted-foreground wrap-anywhere">{exampleFor(rule, entry.ruleId)}</p>
                {!rule && <p className="text-sm text-destructive">引用已失效，请加载最新配置后移除此项或选择其他格式。</p>}
                {issue && <p className="text-sm text-destructive" role="alert">{issue}</p>}
              </div>
              <div className="col-start-2 flex min-w-0 flex-wrap items-center gap-1 sm:col-auto">
                <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"><Switch
                  aria-label={'启用 ' + name} checked={entry.enabled} disabled={!editable} onChange={event => {
                    const enabled = event.currentTarget.checked
                    changeEntries(draft.entries.map((item, position) => position === index ? { ...item, enabled } : item))
                  }} />{entry.enabled ? '启用' : '停用'}</label>
                {rule && rule.type !== 'BUILTIN' && <Button variant="ghost" size="sm" disabled={!editable} aria-label={'编辑 ' + name} onClick={event => openFormat(event.currentTarget, rule)}>编辑</Button>}
                <Button variant="ghost" size="sm" disabled={!editable || index === 0} aria-label={'上移 ' + name} onClick={() => move(index,-1)}><ArrowUp aria-hidden="true" /><span className="hidden lg:inline">上移</span></Button>
                <Button variant="ghost" size="sm" disabled={!editable || index === draft.entries.length - 1} aria-label={'下移 ' + name} onClick={() => move(index,1)}><ArrowDown aria-hidden="true" /><span className="hidden lg:inline">下移</span></Button>
                <Button variant="ghost" size="sm" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" disabled={!editable} aria-label={'移除 ' + name}
                  onClick={() => changeEntries(draft.entries.filter((_, position) => position !== index))}>移除</Button>
              </div>
            </li>
          })}</ol>
        </DataPanel>
        <details className="border-t border-border pt-2"><summary className="min-h-9">表达式与匹配诊断</summary>
          <div className="grid gap-3"><div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">格式表达式</h3><Button variant="ghost" size="sm" disabled={!editable} onClick={() => { void rules() }}>管理共享格式</Button></div>
            <ol className="grid gap-2 text-sm">{draft.entries.map(entry => <li className="grid gap-1 rounded-md bg-muted p-2" key={entry.ruleId}>
              <strong>{ruleName(entry.ruleId)}</strong><code className="wrap-anywhere">{expressionFor(definition(entry.ruleId), workspace) || '失效引用'}</code></li>)}</ol>
            <h3 className="font-semibold">逐项匹配记录</h3><PreviewDiagnostics value={preview?.result} stale={!!preview?.stale} profileName={preview?.name ?? ''} />
          </div>
        </details>
      </section>
      {dirty && !saveVisible && <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-2 rounded-[0.625rem] border border-border bg-card p-2.5 shadow-sm" role="region" aria-label="未保存方案">
        <p><strong>{draft.name || '未命名方案'}</strong> <span className="text-sm text-muted-foreground">未保存草稿</span></p>
        <Button disabled={savingDisabled} onClick={save}>{saveLabel}</Button>
      </div>}
      {catalog && <Dialog open onOpenChange={open => { if (!open) setCatalog(undefined) }}><DialogContent className="sm:max-w-2xl" aria-describedby={undefined}
        onCloseAutoFocus={event => {
          const opener = catalogOpener.current
          catalogOpener.current = null
          if (opener?.isConnected) {
            event.preventDefault()
            opener.focus({ preventScroll: true })
          }
        }}
        header={<DialogHeader><DialogTitle>添加格式</DialogTitle></DialogHeader>}
        footer={<>
          <Button variant="outline" disabled={!canCreate} onClick={event => openFormat(event.currentTarget)}>自定义格式</Button>
          <Button onClick={() => setCatalog(undefined)}>完成</Button>
        </>}>
        <div className="relative min-w-0">
          <TextInput ref={catalogSearchInput} type="search" className={inputClass + ' pr-11 [&::-webkit-search-cancel-button]:hidden'} aria-label="搜索格式"
            placeholder="搜索格式或文件名示例" value={catalogQuery} onChange={event => setCatalogQuery(event.currentTarget.value)} />
          {catalogQuery && <Button type="button" variant="ghost" size="icon" className="absolute top-0 right-0 size-11" aria-label="清除格式搜索"
            onClick={() => { setCatalogQuery(''); catalogSearchInput.current?.focus() }}><X aria-hidden="true" /></Button>}
        </div>
        <p className="text-sm text-muted-foreground">{formatItems(workspace).length} 种内置格式，{workspace.definitions.filter(item => item.type !== 'BUILTIN').length} 种自定义格式</p>
        {detecting && <p role="status" className="text-sm">正在试匹配内置格式…</p>}
        {detectError && <Alert variant="destructive"><AlertTitle>{detectError}</AlertTitle></Alert>}
        {catalog === 'suggestions' && detectionStale && <p className="text-sm">{detection ? '文件名或规则库已变化，以下候选已过期，请重新检测。' : '请重新检测内置格式。'}</p>}
        {catalog === 'suggestions' && conflict && <>
          {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
          <Button type="button" variant="outline" className="justify-self-start" disabled={loading || busy}
            onClick={() => { void load(true) }}>{loading ? '正在读取解析方案…' : '加载最新配置，保留草稿'}</Button>
        </>}
        {catalog === 'suggestions' && !conflict && (detectError || detectionStale) && <Button variant="outline" className="justify-self-start" disabled={!editable || detecting}
          onClick={() => { void detect() }}>重新检测</Button>}
        <ul className="divide-y divide-border">{catalogItems.map(item => <li key={item.id} data-catalog-id={item.id} className="flex items-center justify-between gap-2 py-2.5">
          <div className="min-w-0 wrap-anywhere"><strong>{item.name}</strong><p className="text-sm text-muted-foreground">{item.example}</p>
            {catalog === 'suggestions' && !detectionStale && item.attempt && <p className="text-sm">
              {item.attempt.status === 'MATCHED' ? '可完整提取，仍需核对字段方向' : item.attempt.status === 'AMBIGUOUS' ? '存在多种读法'
                : item.attempt.status === 'PARTIAL' ? '只提取到部分字段' : '未完整匹配'}
              {item.attempt.captures.artist && item.attempt.captures.title && `：歌名 ${item.attempt.captures.title}，歌手 ${item.attempt.captures.artist}`}
            </p>}</div>
          <Button variant="outline" disabled={!canAdd || hasRule(item.id)} onClick={() => add(item.id)}>{hasRule(item.id) ? '已添加' : '添加'}</Button>
        </li>)}</ul>
        {!catalogItems.length && <p className="text-sm text-muted-foreground">没有找到格式</p>}
      </DialogContent></Dialog>}
      {manageOpener && <Dialog open onOpenChange={open => { if (!open && !busy) setManageOpener(undefined) }}><DialogContent className="sm:max-w-xl" aria-describedby={undefined}
        onCloseAutoFocus={event => {
          if (manageOpener.isConnected) {
            event.preventDefault()
            manageOpener.focus({ preventScroll: true })
          }
        }}
        header={<DialogHeader><DialogTitle>方案管理</DialogTitle></DialogHeader>}
        footer={<Button variant="outline" disabled={busy} onClick={() => setManageOpener(undefined)}>完成</Button>}>
        {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
        {conflict && <Button type="button" variant="outline" className="justify-self-start" disabled={loading || busy}
          onClick={() => { void load(true) }}>{loading ? '正在读取解析方案…' : '加载最新配置，保留草稿'}</Button>}
        <ul className="divide-y divide-border">{workspace.profiles.map(item => <li key={item.id} className="flex flex-wrap items-center gap-2 py-2.5">
          <div className="min-w-0 flex-1"><strong className="wrap-anywhere">{item.name}</strong>
            <p className="text-sm text-muted-foreground">{item.entries.length} 个格式{item.id === preferred && ' · 新来源默认'}{item.id === selectedId && ' · 当前方案'}</p></div>
          <Button variant="ghost" size="sm" disabled={!editable || preferred === item.id} onClick={() => {
            if (setPreferredFilenameProfile(item.id)) setPreferred(item.id)
            else setError('此浏览器无法保存首选方案')
          }}>设为新来源默认</Button>
          <Button variant="outline" size="sm" disabled={!editable} onClick={async () => {
            if (!await choose(item.id)) return
            setManageOpener(undefined)
            requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[aria-label="方案名称"]')?.focus())
          }}>重命名</Button>
          <Button variant="destructive-outline" disabled={!editable || conflict || item.id === 'default'} aria-label={'删除方案 ' + item.name}
            onClick={() => { void remove(item) }}>{item.id === 'default' ? '不可删除' : '删除方案'}</Button>
        </li>)}</ul>
      </DialogContent></Dialog>}
      {editor && <RuleEditor ref={editorHandle} options={editor} workspace={workspace} format disabled={loading || busy} confirm={confirm}
        onGuard={setEditorGuard} onReload={() => load(true)} onSaved={formatSaved} onClose={() => setEditor(undefined)} />}
    </>}
    {dialog}
  </AdminPage>
}
