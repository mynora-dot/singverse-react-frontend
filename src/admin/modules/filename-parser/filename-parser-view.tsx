import { ArrowLeft, Plus } from 'lucide-react'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Link, useLocation } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ApiError } from '@/lib/auth'
import { ruleLibrary } from './api'
import { RuleEditor, type RuleEditorOptions } from './rule-editor'
import type { ParserWorkspace, ProfileReference, RuleDefinition } from './types'
import { errorMessage, expressionFor } from './utils'
import { WorkbenchNavigationGuard, useWorkbenchConfirmation, type WorkbenchHandle } from './workbench-dialog'

export const profilesPath = '/library/media/recognition'
export const definitionsPath = profilesPath + '/rules'
const actionColumn = 'sticky right-0 z-10 border-l border-border bg-card'

function referencedProfiles(error: unknown): ProfileReference[] {
  if (!(error instanceof ApiError)) return []
  const value = error.details?.referencedBy
  if (!Array.isArray(value)) return []
  return value.filter((item): item is ProfileReference => item && typeof item.id === 'string' && typeof item.name === 'string')
}

export interface RuleViewProps {
  embedded?: boolean
  onProfile?: (id: string) => void
  onGuard?: (guard: boolean) => void
  ref?: Ref<WorkbenchHandle>
}

export function FilenameParserView({ embedded, onProfile, onGuard, ref }: RuleViewProps = {}) {
  const location = useLocation()
  const [workspace, setWorkspace] = useState<ParserWorkspace>()
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [conflict, setConflict] = useState(false)
  const [references, setReferences] = useState<ProfileReference[]>([])
  const [editor, setEditor] = useState<RuleEditorOptions>()
  const [editorGuard, setEditorGuard] = useState(false)
  const current = useRef(true)
  const count = useRef(0)
  const editorHandle = useRef<WorkbenchHandle>(null)
  const deleting = useRef(false)
  const { confirm, dialog } = useWorkbenchConfirmation()
  const guard = busy || editorGuard

  useEffect(() => {
    onGuard?.(guard)
    return () => onGuard?.(false)
  }, [onGuard, guard])
  useEffect(() => {
    current.current = true
    const controller = new AbortController()
    queueMicrotask(() => { if (!controller.signal.aborted) void load(controller.signal) })
    return () => { current.current = false; controller.abort(); count.current++ }
  }, [])

  async function canLeave() {
    return !deleting.current && (await editorHandle.current?.canLeave() ?? true)
  }
  useImperativeHandle(ref, () => ({ canLeave }))

  async function load(signal?: AbortSignal) {
    const request = ++count.current
    setLoading(true)
    setError('')
    setNotice('')
    setReferences([])
    try {
      const result = await ruleLibrary.load(signal)
      if (current.current && request === count.current) {
        setWorkspace(result)
        setConflict(false)
        if (editor) setNotice('已加载最新规则库，编辑内容已保留；请核对引用方案后重新保存。')
      }
    } catch (cause) {
      if (current.current && !signal?.aborted && request === count.current) {
        const issue = errorMessage(cause)
        setError(issue)
        return issue
      }
    } finally {
      if (current.current && request === count.current) setLoading(false)
    }
  }

  async function remove(rule: RuleDefinition) {
    if (!workspace || deleting.current || loading || conflict || rule.type === 'BUILTIN') return
    deleting.current = true
    setBusy(true)
    setError('')
    setNotice('')
    setReferences([])
    try {
      const result = await ruleLibrary.remove(rule.id, workspace.revision)
      if (current.current) { setWorkspace(result); setNotice('规则已删除。') }
    } catch (cause) {
      if (!current.current) return
      const field = cause instanceof ApiError ? cause.details?.field : undefined
      const linked = referencedProfiles(cause)
      setError((field ? field + '：' : '') + errorMessage(cause))
      setReferences(linked)
      setConflict(cause instanceof ApiError && cause.status === 409 && linked.length === 0)
    } finally {
      deleting.current = false
      if (current.current) setBusy(false)
    }
  }

  function profileLink(profile: ProfileReference) {
    return embedded ? <Button key={profile.id} variant="ghost" size="sm" onClick={() => onProfile?.(profile.id)}>{profile.name}</Button>
      : <Link className="inline-flex min-h-9 items-center text-primary hover:underline" key={profile.id}
        to={profilesPath + '?' + new URLSearchParams({ profile: profile.id })}>{profile.name} ↗</Link>
  }

  return <section className="grid min-w-0 grid-cols-1 gap-4">
    {!embedded && <WorkbenchNavigationGuard callback={guard ? canLeave : undefined} />}
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2"><h1 className={embedded ? 'text-xl font-semibold' : 'text-3xl font-semibold tracking-tight'}>{embedded ? '规则库' : '自定义规则'}</h1>
        {workspace && <Badge variant="outline" aria-label={`规则库共 ${workspace.definitions.length} 条规则`}>{workspace.definitions.length} 条</Badge>}
      </div>
      <div className="flex flex-wrap gap-2">
        {!embedded && <Button variant="ghost" asChild><Link aria-label="返回文件名识别" to={{ pathname: profilesPath, search: location.search }}>
          <ArrowLeft aria-hidden="true" />返回识别</Link></Button>}
        {workspace && <Button disabled={busy || loading || workspace.definitions.length >= 1000} onClick={event => setEditor({ opener: event.currentTarget })}>
          <Plus aria-hidden="true" />新增规则</Button>}
      </div>
    </header>
    {loading && <p className="text-sm text-muted-foreground" role="status">正在读取规则库…</p>}
    {notice && <p className="text-sm text-muted-foreground" role="status">{notice}</p>}
    {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle><AlertDescription>
      <div className="flex flex-wrap gap-2">{references.map(profileLink)}</div>
    </AlertDescription></Alert>}
    {(error || conflict) && <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={loading || busy}
      onClick={() => { void load() }}>加载最新规则库，保留编辑内容</Button>}
    {workspace && <Card><CardContent className="min-w-0 overflow-x-auto">
      <table className="w-full min-w-[43rem] border-separate border-spacing-0 text-sm">
        <thead><tr>{['规则名称','匹配表达式','引用方案','操作'].map(title =>
          <th key={title} className={`border-b border-border p-3 text-left font-medium text-muted-foreground ${title === '操作' ? actionColumn : ''}`} scope="col">{title}</th>)}</tr></thead>
        <tbody>{workspace.definitions.map(rule => <tr key={rule.id}>
          <th className="border-b border-border p-3 text-left font-medium" scope="row">{rule.name}<div className="mt-1">
            <Badge variant="outline">{rule.type === 'BUILTIN' ? '内置规则' : rule.type === 'REGEX' ? '高级正则' : '字段模板'}</Badge></div></th>
          <td className="border-b border-border p-3"><code className="block max-w-80 wrap-anywhere">{expressionFor(rule, workspace)}</code></td>
          <td className="border-b border-border p-3">{rule.referencedBy.length} 个方案<div className="grid gap-1 justify-items-start">{rule.referencedBy.map(profileLink)}</div></td>
          <td className={`border-b border-border p-3 ${actionColumn}`}><div className="flex gap-1">
            <Button size="sm" variant="ghost" aria-label={`复制 ${rule.name}`} disabled={busy || loading} onClick={event => setEditor({ rule, copy: true, opener: event.currentTarget })}>复制</Button>
            {rule.type !== 'BUILTIN' && <>
              <Button size="sm" variant="ghost" aria-label={`编辑 ${rule.name}`} disabled={busy || loading} onClick={event => setEditor({ rule, opener: event.currentTarget })}>编辑</Button>
              <Button size="sm" variant="ghost" className="text-destructive" aria-label={`删除 ${rule.name}`} disabled={busy || loading || conflict} onClick={() => { void remove(rule) }}>删除</Button>
            </>}
          </div></td>
        </tr>)}</tbody>
      </table>
      {!workspace.definitions.length && <p className="py-4 text-sm text-muted-foreground">暂无规则</p>}
    </CardContent></Card>}
    {workspace && editor && <RuleEditor ref={editorHandle} options={editor} workspace={workspace} disabled={loading} workspaceConflict={conflict}
      confirm={confirm} onGuard={setEditorGuard} onReload={() => load()} onClose={() => setEditor(undefined)} onSaved={result => {
        setWorkspace(result); setEditor(undefined); setError(''); setReferences([]); setNotice('规则已保存，引用方案将在下次预览时使用新定义。')
      }} />}
    {dialog}
  </section>
}
