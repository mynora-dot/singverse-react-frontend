import * as ProfileMenu from '@radix-ui/react-dialog'
import { ArrowDown, ArrowLeftRight, ArrowUp, Check, ChevronDown, CircleCheck, Copy, FileText, LoaderCircle, Pencil, Plus, Settings2, Sparkles, Trash2, X } from 'lucide-react'
import { useEffect, useEffectEvent, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AdminPage, DataPanel } from '@/components/admin'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { ApiError } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { AcquireMenu } from '../lx-downloads/acquire-menu'
import { AcquireHeaderActions } from '../lx-downloads/workspace-context'
import { parserProfiles } from './api'
import { readPreferredFilenameProfile, setPreferredFilenameProfile } from './profile-preference'
import { definitionsPath, profilesPath } from './filename-parser-view'
import { RuleEditor, type RuleEditorOptions } from './rule-editor'
import { PreviewDiagnostics, PreviewSummary } from './rule-preview'
import { FieldBlocks } from './rule-fields'
import type { ParserProfile, ParserWorkspace, ProfileEntry, ProfileInput, RuleDefinition, RulePreview } from './types'
import { attemptFor, candidateEntries, errorMessage, expressionFor } from './utils'
import { inputClass, WorkbenchNavigationGuard, useWorkbenchConfirmation, type WorkbenchHandle } from './workbench-dialog'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'
import './filename-profiles.css'

const initialDraft: ProfileInput = { name: '', entries: [] }
const profileField = cn(inputClass, 'min-h-9 px-2 max-sm:text-base')
const demoFilename = '周杰伦 - 晴天 - 国语 - 原唱 - 4K.mkv'
const examples = [demoFilename, '周杰伦 - 晴天.mkv', '晴天 - 周杰伦.mkv', '00128 周杰伦 晴天.mpg']
const formatRanks: Record<string, number> = { MATCHED: 0, PARTIAL: 1, AMBIGUOUS: 2, NO_MATCH: 3, DISABLED: 4 }
const exampleFields: Record<string, string> = { artist: '周杰伦', title: '晴天', code: '00128', language: '国语', version: '伴奏', quality: '1080P', extra: '流行' }
const profileInUse = '解析方案正被媒体来源使用，请先修改媒体来源的方案'
type MemberError = { ruleId?: unknown; ruleIndex?: unknown; message: string }
type Preview = { result: RulePreview; name: string; stale: boolean }
type Correction = { entries: ProfileEntry[]; ruleId: string; opener: HTMLButtonElement }
type Notice = { message: string; sequence: number }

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

function defaultEntries(workspace: ParserWorkspace): ProfileEntry[] {
  return workspace.builtinRules.flatMap(preset => {
    const rule = workspace.definitions.find(item => item.type === 'BUILTIN' && item.builtinId === preset.id)
    return rule ? [{ ruleId: rule.id, enabled: preset.enabledByDefault }] : []
  })
}

function ProfileNotice({ notice }: { notice?: Notice }) {
  return <div className="sv-profile-notice" role="status">
    {notice && <span key={notice.sequence} className="sv-profile-notice-pill">
      <CircleCheck className="size-4 shrink-0 text-success" aria-hidden="true" />
      {notice.message}
    </span>}
  </div>
}

export function FilenameProfilesView({ embedded, profileId, onUseProfile, onRules, onGuard, ref }: ProfilesViewProps = {}) {
  const location = useLocation()
  const navigate = useNavigate()
  const requested = embedded ? profileId ?? 'default' : profileFromSearch(location.search)
  const [workspace, setWorkspace] = useState<ParserWorkspace>()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<ProfileInput>(initialDraft)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<Notice>()
  const [conflict, setConflict] = useState(false)
  const [memberError, setMemberError] = useState<MemberError>()
  const [filename, setFilename] = useState(demoFilename)
  const [preferred, setPreferred] = useState(readPreferredFilenameProfile)
  const [preview, setPreview] = useState<Preview>()
  const [swappedPreview, setSwappedPreview] = useState<RulePreview>()
  const [parsing, setParsing] = useState(false)
  const [composing, setComposing] = useState(false)
  const [parseError, setParseError] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const [rulesExpanded, setRulesExpanded] = useState(false)
  const [catalog, setCatalog] = useState<'all' | 'suggestions'>()
  const [catalogQuery, setCatalogQuery] = useState('')
  const [detection, setDetection] = useState<RulePreview>()
  const [detecting, setDetecting] = useState(false)
  const [detectError, setDetectError] = useState('')
  const [detectionStale, setDetectionStale] = useState(false)
  const [manageOpener, setManageOpener] = useState<HTMLButtonElement>()
  const [renaming, setRenaming] = useState<{ id: string; name: string }>()
  const [editor, setEditor] = useState<RuleEditorOptions>()
  const [editorGuard, setEditorGuard] = useState(false)
  const [requestedError, setRequestedError] = useState('')
  const current = useRef(true)
  const action = useRef(false)
  const loadingCount = useRef(0)
  const parseRequest = useRef<AbortController>(null)
  const parseTimer = useRef<number | undefined>(undefined)
  const immediatePreview = useRef(false)
  const detectRequest = useRef<AbortController>(null)
  const latestRequested = useRef(requested)
  const selectedRoute = useRef(requested)
  const bypass = useRef<string>(undefined)
  const editorHandle = useRef<WorkbenchHandle>(null)
  const lastSavedProfile = useRef<string | null>(null)
  const filenameInput = useRef<HTMLInputElement>(null)
  const draftNameInput = useRef<HTMLInputElement>(null)
  const manageTrigger = useRef<HTMLButtonElement>(null)
  const focusDraftOnClose = useRef(false)
  const catalogSearchInput = useRef<HTMLInputElement>(null)
  const catalogOpener = useRef<HTMLButtonElement>(null)
  const id = useId()
  const { confirm, dialog } = useWorkbenchConfirmation()

  const baseline = workspace?.profiles.find(item => item.id === selectedId)
  const profiles = workspace?.profiles ?? []
  const visibleProfiles = profiles.length > 5 ? profiles.slice(0, 4) : profiles
  const moreProfiles = profiles.length > 5 ? profiles.slice(4) : []
  const moreSelected = moreProfiles.find(item => item.id === selectedId)
  const presets = workspace ? defaultEntries(workspace) : []
  const enabledCount = draft.entries.filter(entry => entry.enabled).length
  const emptyFormats = enabledCount > 0 ? '' : draft.entries.length
    ? '格式全部停用' : '暂无命名格式'
  const dirty = !!workspace && (!baseline || draft.name !== baseline.name || JSON.stringify(draft.entries) !== JSON.stringify(baseline.entries))
  const renamingProfile = workspace?.profiles.find(item => item.id === renaming?.id)
  const renameDirty = !!renaming && renaming.name !== renamingProfile?.name
  const guarded = dirty || renameDirty || busy || editorGuard
  const editable = !!workspace && !busy && !loading && !editor
  const definition = (id: string) => workspace?.definitions.find(item => item.id === id)
  const ruleName = (id: string) => definition(id)?.name ?? `失效引用：${id}`
  const reverse = workspace?.definitions.find(item => item.type === 'BUILTIN' && item.builtinId === 'reverse-hyphen')
  const hasRule = (id: string) => draft.entries.some(entry => entry.ruleId === id)

  function showNotice(message: string) {
    setNotice(previous => ({ message, sequence: (previous?.sequence ?? 0) + 1 }))
  }

  function invalidateResult(clear = false) {
    window.clearTimeout(parseTimer.current)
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
    lastSavedProfile.current = profile.id
    setSelectedId(profile.id)
    setDraft({ name: profile.name, entries: profile.entries })
    setError('')
    setMemberError(undefined)
    if (!keepResult) setRulesExpanded(false)
  }

  function absorb(next: ParserWorkspace) {
    setWorkspace(next)
    setConflict(false)
    if (!next.profiles.some(item => item.id === selectedId)) setSelectedId(null)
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
        showNotice('已加载最新配置，草稿已保留，请核对后重试或保存。')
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
  useLayoutEffect(() => {
    if (!embedded || !moreOpen || !moreProfiles.length) return
    // Keep Escape inside the popover while its dismissal layer mounts in the source dialog.
    function dismissOverflow(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      setMoreOpen(false)
    }
    window.addEventListener('keydown', dismissOverflow, true)
    return () => window.removeEventListener('keydown', dismissOverflow, true)
  }, [embedded, moreOpen, moreProfiles.length])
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
    onGuard?.(guarded)
    return () => onGuard?.(false)
  }, [onGuard, guarded])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(undefined), 4000)
    return () => window.clearTimeout(timer)
  }, [notice])

  function discard() {
    return !dirty && !renameDirty ? Promise.resolve(true) : confirm({
      title: '未保存草稿', text: '当前方案有未保存修改，是否放弃这些修改？', accept: '放弃修改', cancel: '继续编辑',
    })
  }
  async function canLeave() {
    if (action.current || loading) return false
    if (editorHandle.current && !await editorHandle.current.canLeave()) return false
    return discard()
  }
  useImperativeHandle(ref, () => ({ canLeave }))

  function resetDraft() {
    const saved = baseline ?? workspace?.profiles.find(item => item.id === lastSavedProfile.current)
      ?? workspace?.profiles.find(item => item.id === 'default') ?? workspace?.profiles[0]
    if (!saved) return
    manageTrigger.current?.focus({ preventScroll: true })
    select(saved)
    setNotice(undefined)
    void syncRoute(saved.id)
  }

  async function closeManagement() {
    if (action.current || (renameDirty && !await confirm({
      title: '未保存名称', text: '是否放弃尚未保存的方案名称？', accept: '放弃修改', cancel: '继续编辑',
    }))) return
    setRenaming(undefined)
    setManageOpener(undefined)
  }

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
    setNotice(undefined)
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
    setDraft(copy
      ? { name: (draft.name + '（副本）').slice(0, 100), entries: draft.entries }
      : { name: '', entries: presets })
    setError('')
    setNotice(undefined)
    setMemberError(undefined)
    setRulesExpanded(copy && draft.entries.length > 0)
    invalidateResult(true)
    focusDraftOnClose.current = true
    setManageOpener(undefined)
  }
  function changeEntries(value: ProfileEntry[], previewReady = false) {
    setDraft(current => ({ ...current, entries: value }))
    setMemberError(undefined)
    setRulesExpanded(true)
    if (!previewReady) { immediatePreview.current = true; invalidateResult() }
  }
  async function loadPresets() {
    if (!editable || conflict || !emptyFormats || !presets.length) return
    const presetIds = new Set(presets.map(entry => entry.ruleId))
    const entries = [...presets, ...draft.entries.filter(entry => !presetIds.has(entry.ruleId))]
    const excess = entries.length - 100
    if (excess > 0 && !await confirm({
      title: '载入常用预设', text: `每个方案最多有 100 种格式。载入常用预设后，末尾 ${excess} 种已停用的格式将从草稿移除。`,
      accept: '载入预设',
    })) return
    document.getElementById(id + (embedded ? '-rules-toggle' : '-rule-heading'))?.focus({ preventScroll: true })
    setError('')
    changeEntries(entries.slice(0, 100))
    showNotice('已载入常用预设格式，保存修改后应用到方案。')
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
  function preferReverse(opener: HTMLButtonElement) {
    if (!editable || !reverse || !preview || preview.stale) return
    const rule = preview.result.selectedRule?.id === reverse.id ? workspace?.definitions.find(item => item.builtinId === 'hyphen') : reverse
    if (!rule) return
    if (!hasRule(rule.id) && draft.entries.length >= 100) {
      setRulesExpanded(true)
      setError('方案最多包含 100 个格式，请先移除一个格式。')
      return
    }
    const entries = [{ ruleId: rule.id, enabled: true }, ...draft.entries.filter(item => item.ruleId !== rule.id)]
    void parse({ entries, ruleId: rule.id, opener })
  }
  function changeFilename(value: string, immediate = false) {
    if (filename === value) return
    immediatePreview.current = immediate
    setFilename(value)
    setNotice(undefined)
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
      const { ruleId, ruleIndex, field } = cause.details ?? {}
      if (cause.status === 400 && (ruleId || field === 'entries' || (typeof ruleIndex === 'number' && ruleIndex >= 0))) {
        setMemberError({ ruleId, ruleIndex, message: cause.message })
        setRulesExpanded(true)
      }
    }
    return errorMessage(cause)
  }
  async function execute(task: () => Promise<void>) {
    if (action.current) return
    action.current = true
    if (parseRequest.current) invalidateResult()
    if (detectRequest.current) invalidateDetection()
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
      const receipt = '方案已保存'
      if (embedded && onUseProfile) onUseProfile(saved.id, receipt)
      else {
        showNotice(receipt)
        await syncRoute(saved.id)
      }
    })
  }

  function saveName(profile: ParserProfile) {
    const name = renaming?.name.trim()
    if (!workspace || !editable || conflict || renaming?.id !== profile.id || !name || name === profile.name) return
    void execute(async () => {
      const next = await parserProfiles.update(profile.id, workspace.revision, { name, entries: profile.entries })
      if (!current.current) return
      const saved = next.profiles.find(item => item.id === profile.id)
      if (!saved) { setError('名称已保存，请加载最新配置后确认。'); return }
      absorb(next)
      if (profile.id === selectedId) setDraft(current => ({ ...current, name: saved.name }))
      invalidateResult()
      invalidateDetection()
      showNotice('方案已重命名。')
      finishRename(profile.id)
    })
  }

  function finishRename(profileId: string) {
    setRenaming(undefined)
    requestAnimationFrame(() => document.getElementById(id + '-rename-' + profileId)?.focus({ preventScroll: true }))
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
      showNotice('方案已删除。')
    })
  }

  async function parse(correction?: Correction) {
    if (!workspace || parseRequest.current || !editable || conflict || composing || !filename.trim()) return
    window.clearTimeout(parseTimer.current)
    const controller = new AbortController()
    parseRequest.current = controller
    setParsing(true)
    setParseError('')
    setMemberError(undefined)
    try {
      const result = await parserProfiles.preview(filename, workspace.revision, correction?.entries ?? draft.entries, controller.signal)
      if (controller.signal.aborted) return
      if (correction) {
        if (result.preview.selectedRule?.id !== correction.ruleId) {
          openCatalog(correction.opener, 'suggestions')
          return
        }
        changeEntries(correction.entries, true)
        showNotice('已对调歌名和歌手，保存修改后应用到方案。')
      }
      setPreview({ result: result.preview, name: draft.name || '未命名草稿', stale: false })
    } catch (cause) {
      if (!controller.signal.aborted) {
        setParseError(handle(cause))
        setPreview(value => value ? { ...value, stale: true } : value)
      }
    } finally {
      if (parseRequest.current === controller) { parseRequest.current = null; setParsing(false) }
    }
  }

  const parseCurrent = useEffectEvent(() => { if (!preview || preview.stale) void parse() })
  useEffect(() => {
    if (!editable || conflict || composing || !filename.trim()) return
    const timer = window.setTimeout(parseCurrent, immediatePreview.current ? 0 : 350)
    parseTimer.current = timer
    return () => window.clearTimeout(timer)
  }, [editable, conflict, composing, filename, workspace?.revision, draft.entries])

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
    const opener = editor?.opener
    requestAnimationFrame(() => {
      if (!opener?.isConnected) filenameInput.current?.focus({ preventScroll: true })
    })
    setEditor(undefined)
    showNotice(editor?.rule ? '格式已保存' : '已加入草稿')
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
  const catalogItems = workspace?.definitions.map(item => ({ ...item, example: exampleFor(item, item.id), attempt: attemptFor(detection ?? null, item.id) }))
    .filter(item => (item.name + ' ' + item.example).toLowerCase().includes(catalogQuery.trim().toLowerCase()))
    .sort((a, b) => catalog === 'suggestions' && !detectionStale ? (formatRanks[a.attempt?.status ?? ''] ?? 9) - (formatRanks[b.attempt?.status ?? ''] ?? 9) : 0) ?? []
  const canAdd = editable && draft.entries.length < 100
  const canCreate = canAdd && !!workspace && workspace.definitions.length < 1000
  const currentPreview = !preview?.stale && !conflict ? preview?.result : undefined
  const matched = !!currentPreview?.selectedRule
  const unmatched = currentPreview?.result.parseStatus === 'PARTIAL' ? '部分匹配' : '未匹配'
  const swapped = !!currentPreview && currentPreview === swappedPreview
  const schemeName = selectedId ? baseline?.name || draft.name : workspace ? draft.name || '新方案' : '解析方案'
  const manage = <Button ref={manageTrigger} type="button" variant={embedded ? 'ghost' : 'outline'} size={embedded ? 'sm' : 'default'}
    disabled={!editable} aria-haspopup="dialog" onClick={event => setManageOpener(event.currentTarget)}>
    <Settings2 aria-hidden="true" />方案管理
  </Button>
  const presetButton = <Button type="button" size="sm" variant="secondary" className="sv-profile-preset-button"
    disabled={!editable || conflict || !presets.length} onClick={() => { void loadPresets() }}>载入预设</Button>

  return <AdminPage className={cn('sv-profiles-page', embedded ? 'gap-3' : 'sv-profiles-workspace')}>
    {!embedded && <AcquireHeaderActions>
      <div className="sv-acquire-actions" aria-label="文件识别操作" role="group">
        <AcquireMenu kind="profile" label={'解析方案：' + schemeName} title={schemeName} disabled={!editable}
          value={<><span className="sv-acquire-profile-dot" aria-hidden="true" /><span className="truncate">{schemeName}</span><span className="sv-tab-count">{enabledCount}</span></>}>
          {close => profiles.map(profile => <button type="button" key={profile.id} role="menuitemradio" tabIndex={-1} aria-checked={profile.id === selectedId}
            title={profile.name} onClick={() => { close(); void choose(profile.id) }}>
            <span className="min-w-0 flex-1 truncate">{profile.name}</span>
            {profile.id === selectedId && <Check className="size-4 shrink-0" aria-hidden="true" />}
          </button>)}
        </AcquireMenu>
        {manage}
      </div>
    </AcquireHeaderActions>}
    {!embedded && <WorkbenchNavigationGuard callback={guarded ? next => {
      if (next.path === profilesPath && profileFromSearch(next.search) === (bypass.current ?? requested)) return true
      return canLeave()
    } : undefined} />}
    {(error || requestedError) && <Alert variant="destructive"><AlertTitle>{error || requestedError}</AlertTitle></Alert>}
    {((!workspace && error) || requestedError || conflict || memberError) && <Button type="button" variant="outline" className="justify-self-start" disabled={loading || busy}
      onClick={() => { void load(!!workspace) }}>{workspace ? '刷新配置' : '重试加载'}</Button>}
    {loading && <p className="text-sm text-muted-foreground" role="status">读取方案…</p>}
    {workspace && <>
      {(embedded || dirty) && <header className="sv-profile-header">
        {embedded && <div className="sv-profile-selector" role="group" aria-labelledby={id + '-selection-label'}>
          <span id={id + '-selection-label'}>当前方案</span>
          {!selectedId && <Badge variant="secondary" className="sv-profile-draft-pill">新方案</Badge>}
          {visibleProfiles.map(item => <Button key={item.id} type="button" variant="ghost" size="sm"
            className="sv-profile-pill" title={item.name} disabled={!editable} aria-pressed={item.id === selectedId}
            onClick={() => { void choose(item.id) }}><span className="truncate">{item.name}</span></Button>)}
          {!!moreProfiles.length && <div className="sv-profile-more">
            <ProfileMenu.Root modal={false} open={moreOpen} onOpenChange={setMoreOpen}>
              <ProfileMenu.Trigger asChild>
                <Button type="button" variant="ghost" size="sm" className="sv-profile-pill" disabled={!editable}
                  data-selected={!!moreSelected || undefined} title={moreSelected?.name}
                  aria-label={moreSelected ? '更多方案，当前为' + moreSelected.name : '更多方案'}>
                  <span className="truncate">{moreSelected?.name ?? '更多方案'}</span>
                  <ChevronDown aria-hidden="true" />
                </Button>
              </ProfileMenu.Trigger>
              <ProfileMenu.Content className="sv-profile-more-panel" aria-describedby={undefined}>
                <ProfileMenu.Title className="sr-only">更多方案</ProfileMenu.Title>
                {moreProfiles.map(item => <ProfileMenu.Close asChild key={item.id}>
                  <Button type="button" variant="ghost" size="sm" aria-pressed={item.id === selectedId} disabled={!editable}
                    onClick={() => { void choose(item.id) }}>
                    <span>{item.name}</span>
                    {item.id === selectedId && <Check aria-hidden="true" />}
                  </Button>
                </ProfileMenu.Close>)}
              </ProfileMenu.Content>
            </ProfileMenu.Root>
          </div>}
        </div>}
        <div className="sv-profile-actions">
          {embedded && manage}
          {dirty ? <WorkbenchForm aria-label="未保存修改" className="sv-profile-changes" onSubmit={event => { event.preventDefault(); save() }}>
            <Badge variant="warning" role="status">未保存修改</Badge>
            {!selectedId && <label className="sv-profile-draft-name">
              <span className="sr-only">新方案名称</span>
              <TextInput ref={draftNameInput} className={profileField} value={draft.name} required disabled={!editable} aria-label="新方案名称"
                maxLength={100} placeholder="输入新方案名称" onChange={event => setDraft(value => ({ ...value, name: event.target.value }))} />
            </label>}
            <Button type="button" size="sm" variant="outline" disabled={!editable} onClick={resetDraft}>放弃修改</Button>
            <Button type="submit" size="sm" disabled={!editable || conflict || !draft.name.trim()}>
              {busy ? '保存中…' : embedded ? '保存并使用' : '保存修改'}
            </Button>
          </WorkbenchForm> : embedded && <Button type="button" size="sm" disabled={!editable || conflict || !selectedId} onClick={save}>使用此方案</Button>}
        </div>
        {embedded && <ProfileNotice notice={manageOpener ? undefined : notice} />}
      </header>}
      {!embedded && notice && !manageOpener && <ProfileNotice notice={notice} />}
      <div className={embedded ? 'grid min-w-0 gap-3' : 'sv-profile-split'}>
      <DataPanel className="sv-profile-card">
        <div className="sv-profile-sandbox">
          {!embedded && <div className="sv-profile-test-heading">
            <h2 className="text-sm font-semibold">识别测试</h2>
            {filename.trim() && <Badge variant={matched ? 'success' : currentPreview || parseError || conflict || emptyFormats ? 'warning' : 'secondary'}>
              {matched ? '匹配成功' : parseError || conflict ? '识别失败' : currentPreview || emptyFormats ? unmatched : '识别中…'}
            </Badge>}
          </div>}
          <WorkbenchForm aria-label="文件名即时试算" className="sv-profile-parse" onSubmit={event => { event.preventDefault(); void parse() }}>
            <div className="sv-profile-input">
              <FileText className="size-[18px] shrink-0 text-primary" aria-hidden="true" />
              <TextInput ref={filenameInput} variant="borderless" value={filename} maxLength={1024} aria-label="文件名"
                autoComplete="off" spellCheck={false} placeholder="文件名" disabled={!editable}
                onCompositionStart={() => { setComposing(true); invalidateResult() }}
                onCompositionEnd={event => { setComposing(false); changeFilename(event.currentTarget.value) }}
                onKeyDown={event => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault() }}
                onChange={event => changeFilename(event.currentTarget.value)} />
              <div className="sv-profile-input-actions">
                {parsing && <LoaderCircle aria-hidden="true" className="size-4 text-primary motion-safe:animate-spin" />}
                {filename && <Button type="button" variant="ghost" size="icon" aria-label="清空文件名" title="清空文件名"
                  disabled={!editable} onClick={() => { changeFilename(''); filenameInput.current?.focus() }}>
                  <X aria-hidden="true" />
                </Button>}
              </div>
            </div>
            <div className="sv-profile-examples" role="group" aria-label="文件名示例">
              {(embedded ? examples.slice(1) : examples).map(example => <Button key={example} type="button" variant="secondary" size="sm" aria-pressed={filename === example}
                title={example} disabled={!editable} onClick={() => changeFilename(example, true)}><span className="min-w-0 truncate">{example}</span></Button>)}
            </div>
          </WorkbenchForm>
          {(!embedded || filename.trim() || emptyFormats) && <section className="grid min-w-0 gap-2" aria-label="试解析结果">
            {parseError && <Alert variant="destructive">
              <AlertTitle>{parseError}</AlertTitle>
              {!conflict && <Button type="button" size="sm" variant="outline" disabled={!editable || parsing} onClick={() => { void parse() }}>重试识别</Button>}
            </Alert>}
            {((!parseError && !conflict) || emptyFormats || !embedded) && <PreviewSummary value={currentPreview} emptyFormats={emptyFormats}
              exchange={embedded ? undefined : { swapped, disabled: !editable || parsing, toggle: () => setSwappedPreview(swapped ? undefined : currentPreview) }}>
              {emptyFormats && presetButton}
              {embedded && matched && <Button type="button" size="sm" variant="secondary" className="text-primary"
                disabled={!editable || parsing || !reverse} onClick={event => preferReverse(event.currentTarget)}>
                <ArrowLeftRight aria-hidden="true" />交换字段
              </Button>}
              {!matched && currentPreview && filename.trim() && <>
                <Button type="button" size="sm" variant={emptyFormats ? 'ghost' : 'default'} disabled={!editable || parsing || !canAdd}
                  onClick={event => openCatalog(event.currentTarget, 'suggestions')}><Sparkles aria-hidden="true" />匹配格式</Button>
                {embedded && <Button type="button" size="sm" variant="outline" disabled={!canCreate}
                  onClick={event => openFormat(event.currentTarget)}><Plus aria-hidden="true" />新建格式</Button>}
              </>}
            </PreviewSummary>}
          </section>}
        </div>
      </DataPanel>

      <section className="sv-profile-rules" aria-label="命名格式">
        <div className="sv-profile-rule-summary">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 id={id + '-rule-heading'} tabIndex={-1} className="text-sm font-semibold">命名格式</h2>
            <Badge variant="secondary" className="tabular-nums" aria-label={enabledCount + ' 种启用，共 ' + draft.entries.length + ' 种'}>{enabledCount} / {draft.entries.length}</Badge>
          </div>
          <div className="sv-profile-actions">
            <Button type="button" size="sm" variant={embedded ? 'ghost' : 'default'} disabled={embedded ? !canAdd : !canCreate}
              onClick={event => embedded ? openCatalog(event.currentTarget) : openFormat(event.currentTarget)}>
              <Plus aria-hidden="true" />添加格式
            </Button>
            {embedded && <Button id={id + '-rules-toggle'} type="button" size="sm" variant="outline" aria-expanded={rulesExpanded} aria-controls={id + '-rules'}
              onClick={() => setRulesExpanded(value => !value)}>
              {rulesExpanded ? '收起规则' : '调整顺序'}
              <ChevronDown className={cn('text-muted-foreground', rulesExpanded && 'rotate-180')} aria-hidden="true" />
            </Button>}
          </div>
        </div>
        <div id={id + '-rules'} hidden={embedded && !rulesExpanded}>
          {(!embedded || rulesExpanded) && <div className="sv-profile-rule-detail">
            {draft.entries.length ? <ol className="divide-y divide-border" aria-label="识别顺序">{draft.entries.map((entry, index) => {
              const rule = definition(entry.ruleId)
              const name = ruleName(entry.ruleId)
              const matched = currentPreview?.selectedRule?.id === entry.ruleId
              const issue = memberError && (memberError.ruleId === entry.ruleId || memberError.ruleIndex === index) ? memberError.message : ''
              const regex = rule?.type === 'REGEX' || workspace.builtinRules.some(item => item.id === rule?.builtinId && item.type === 'REGEX')
              return <li key={entry.ruleId} className="sv-profile-rule" data-matched={matched || undefined} data-disabled={!entry.enabled || undefined}>
                <span className="text-center text-xs font-medium text-muted-foreground tabular-nums">{index + 1}</span>
                <div className="grid min-w-0 gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="min-w-0 truncate text-sm" title={name}>{embedded ? exampleFor(rule, entry.ruleId) : name}</strong>
                    {matched && <Badge variant={embedded ? 'secondary' : 'default'} className="shrink-0 py-0.5">已命中</Badge>}
                  </div>
                  {embedded ? <p className="text-xs text-muted-foreground wrap-anywhere">{name}</p>
                    : rule && <FieldBlocks expression={expressionFor(rule, workspace)} regex={regex} />}
                  {!rule && <p className="text-sm text-destructive">引用已失效，请加载最新配置后移除此项或选择其他格式。</p>}
                  {issue && <p className="text-sm text-destructive" role="alert">{issue}</p>}
                </div>
                <div className="sv-profile-rule-actions">
                  <label className="sv-profile-switch"><Switch
                    aria-label={'启用 ' + name} checked={entry.enabled} disabled={!editable} onChange={event => {
                      const enabled = event.currentTarget.checked
                      changeEntries(draft.entries.map((item, position) => position === index ? { ...item, enabled } : item))
                    }} />{embedded && (entry.enabled ? '启用' : '停用')}</label>
                  <div className="sv-profile-rule-tools">
                    {rule && rule.type !== 'BUILTIN' && <Button type="button" variant="ghost" size="icon" disabled={!editable} title="编辑"
                      aria-label={'编辑 ' + name} onClick={event => openFormat(event.currentTarget, rule)}><Pencil aria-hidden="true" /></Button>}
                    <Button type="button" variant="ghost" size="icon" disabled={!editable || index === 0} title="上移"
                      aria-label={'上移 ' + name} onClick={() => move(index, -1)}><ArrowUp aria-hidden="true" /></Button>
                    <Button type="button" variant="ghost" size="icon" disabled={!editable || index === draft.entries.length - 1} title="下移"
                      aria-label={'下移 ' + name} onClick={() => move(index, 1)}><ArrowDown aria-hidden="true" /></Button>
                    <Button type="button" variant="ghost" size="icon" className="hover:bg-destructive/10 hover:text-destructive" disabled={!editable} title="移除"
                      aria-label={'移除 ' + name} onClick={() => changeEntries(draft.entries.filter((_, position) => position !== index))}><Trash2 aria-hidden="true" /></Button>
                  </div>
                </div>
              </li>
            })}</ol> : <p className="p-4 text-sm text-muted-foreground">暂无命名格式</p>}
            <footer className="sv-profile-rule-footer">
              <div className="sv-profile-actions">
                {embedded ? <Button type="button" size="sm" variant="ghost" disabled={!canCreate} onClick={event => openFormat(event.currentTarget)}>
                  <Plus aria-hidden="true" />新建格式
                </Button> : <Button type="button" size="sm" variant="ghost" disabled={!canAdd} onClick={event => openCatalog(event.currentTarget)}>已有格式</Button>}
                <Button type="button" size="sm" variant="ghost" disabled={!editable} onClick={() => { void rules() }}>规则库</Button>
              </div>
              <details className="sv-profile-diagnostics group">
                <summary>匹配诊断<ChevronDown className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" aria-hidden="true" /></summary>
                <div className="grid gap-3 border-t border-border p-3">
                  {!embedded && matched && reverse && <Button type="button" size="sm" variant="outline" className="justify-self-start"
                    disabled={!editable || parsing} onClick={event => preferReverse(event.currentTarget)}>调整方向</Button>}
                  <h3 className="font-semibold">格式表达式</h3>
                  <ol className="grid gap-2 text-sm">{draft.entries.map(entry => <li className="grid gap-1 rounded-md bg-muted p-2" key={entry.ruleId}>
                    <strong>{ruleName(entry.ruleId)}</strong><code className="wrap-anywhere">{expressionFor(definition(entry.ruleId), workspace) || '失效引用'}</code></li>)}</ol>
                  <h3 className="font-semibold">逐项匹配记录</h3>
                  <PreviewDiagnostics value={preview?.result} stale={!!preview?.stale} profileName={preview?.name ?? ''} />
                </div>
              </details>
            </footer>
          </div>}
        </div>
      </section>
      </div>
      {catalog && <Dialog open onOpenChange={open => { if (!open) setCatalog(undefined) }}><DialogContent className="sm:max-w-2xl" aria-describedby={undefined}
        onCloseAutoFocus={event => {
          const opener = catalogOpener.current
          catalogOpener.current = null
          if (opener?.isConnected) {
            event.preventDefault()
            opener.focus({ preventScroll: true })
          }
        }}
        header={<DialogHeader><DialogTitle>{catalog === 'suggestions' ? '匹配格式' : '已有格式'}</DialogTitle></DialogHeader>}
        footer={<>
          <Button variant="outline" disabled={!canCreate} onClick={event => openFormat(event.currentTarget)}>新建格式</Button>
          <Button onClick={() => setCatalog(undefined)}>完成</Button>
        </>}>
        <div className="relative min-w-0">
          <TextInput ref={catalogSearchInput} type="search" className={inputClass + ' pr-11 [&::-webkit-search-cancel-button]:hidden'} aria-label="搜索格式"
            placeholder="搜索格式或文件名示例" value={catalogQuery} onChange={event => setCatalogQuery(event.currentTarget.value)} />
          {catalogQuery && <Button type="button" variant="ghost" size="icon" className="absolute top-0 right-0 size-11" aria-label="清除格式搜索"
            onClick={() => { setCatalogQuery(''); catalogSearchInput.current?.focus() }}><X aria-hidden="true" /></Button>}
        </div>
        {detecting && <p role="status" className="text-sm">匹配中…</p>}
        {detectError && <Alert variant="destructive"><AlertTitle>{detectError}</AlertTitle></Alert>}
        {catalog === 'suggestions' && detectionStale && <p className="text-sm">{detection ? '文件名或规则库已变化，以下候选已过期，请重新检测。' : '请重新检测内置格式。'}</p>}
        {catalog === 'suggestions' && conflict && <>
          {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
          <Button type="button" variant="outline" className="justify-self-start" disabled={loading || busy}
            onClick={() => { void load(true) }}>{loading ? '读取中…' : '刷新配置'}</Button>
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
      {manageOpener && <Dialog open onOpenChange={open => { if (!open) void closeManagement() }}><DialogContent className="sm:max-w-xl" aria-describedby={undefined}
        onCloseAutoFocus={event => {
          const target = focusDraftOnClose.current ? draftNameInput.current ?? manageOpener : manageOpener
          focusDraftOnClose.current = false
          if (target.isConnected) {
            event.preventDefault()
            target.focus({ preventScroll: true })
          }
        }}
        header={<DialogHeader><DialogTitle>方案管理</DialogTitle></DialogHeader>}
        footer={<>
          <ProfileNotice notice={notice} />
          <Button type="button" variant="outline" disabled={busy} onClick={() => { void closeManagement() }}>完成</Button>
        </>}>
        <div className="sv-profile-actions">
          <Button type="button" size="sm" variant="outline" disabled={!editable || !!renaming || workspace.profiles.length >= 100}
            onClick={() => { void startDraft(false) }}><Plus aria-hidden="true" />新建方案</Button>
          <Button type="button" size="sm" variant="ghost" disabled={!editable || !!renaming || workspace.profiles.length >= 100}
            onClick={() => { void startDraft(true) }}><Copy aria-hidden="true" />复制方案</Button>
        </div>
        {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
        {conflict && <Button type="button" variant="outline" className="justify-self-start" disabled={loading || busy}
          onClick={() => { void load(true) }}>{loading ? '读取中…' : '刷新配置'}</Button>}
        {renaming && !renamingProfile && <Alert variant="destructive">
          <AlertTitle>此方案已被删除</AlertTitle>
          <p className="text-sm wrap-anywhere">尚未保存的名称：{renaming.name}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => setRenaming(undefined)}>取消</Button>
        </Alert>}
        <ul className="sv-profile-manager-list">{workspace.profiles.map(item => <li key={item.id}>
          <div className="sv-profile-manager-row">
            <div className="min-w-0 flex-1">
              <strong className="wrap-anywhere">{item.name}</strong>
              <p className="text-xs text-muted-foreground">{item.entries.length} 种格式{item.id === preferred && ' · 新来源默认'}{item.id === selectedId && ' · 当前方案'}</p>
            </div>
            {renaming?.id !== item.id && <div className="sv-profile-actions">
              {preferred !== item.id && <Button type="button" variant="ghost" size="sm" disabled={!editable || !!renaming} onClick={() => {
                if (setPreferredFilenameProfile(item.id)) { setPreferred(item.id); showNotice('已设为新来源默认方案。') }
                else setError('此浏览器无法保存首选方案')
              }}>设为默认</Button>}
              <Button id={id + '-rename-' + item.id} type="button" variant="ghost" size="sm" disabled={!editable || !!renaming}
                onClick={() => { setNotice(undefined); setRenaming({ id: item.id, name: item.name }) }}>重命名</Button>
              {item.id !== 'default' && <Button type="button" variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={!editable || conflict || !!renaming} aria-label={'删除方案 ' + item.name} onClick={() => { void remove(item) }}>删除</Button>}
            </div>}
          </div>
          {renaming?.id === item.id && <WorkbenchForm className="sv-profile-rename" aria-label="重命名方案" onSubmit={event => { event.preventDefault(); saveName(item) }}>
            <TextInput className={profileField} required autoFocus aria-label="方案名称" maxLength={100} value={renaming.name} disabled={!editable}
              onChange={event => setRenaming({ id: item.id, name: event.currentTarget.value })} />
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => finishRename(item.id)}>取消</Button>
            <Button type="submit" size="sm" disabled={!editable || conflict || !renaming.name.trim() || renaming.name.trim() === item.name}>保存名称</Button>
          </WorkbenchForm>}
        </li>)}</ul>
      </DialogContent></Dialog>}
      {editor && <RuleEditor ref={editorHandle} options={editor} workspace={workspace} format builder={!embedded && !editor.rule} disabled={loading || busy} workspaceConflict={conflict} confirm={confirm}
        onGuard={setEditorGuard} onReload={() => load(true)} onSaved={formatSaved} onClose={() => setEditor(undefined)} />}
    </>}
    {dialog}
  </AdminPage>
}
