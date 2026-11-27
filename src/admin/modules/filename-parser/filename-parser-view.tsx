import { ArrowLeft, Plus } from 'lucide-react'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Link, useLocation } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AdminPage, DataPanel, DataToolbar, SearchToolbar } from '@/components/admin'
import { PageHeader } from '@/components/ui/page-header'
import { ApiError } from '@/lib/auth'
import { ruleLibrary } from './api'
import { RuleEditor, type RuleEditorOptions } from './rule-editor'
import type { ParserWorkspace, ProfileReference, RuleDefinition } from './types'
import { errorMessage, expressionFor } from './utils'
import { WorkbenchNavigationGuard, useWorkbenchConfirmation, type WorkbenchHandle } from './workbench-dialog'

export const profilesPath = '/library/media/recognition'
export const definitionsPath = profilesPath + '/rules'
const cell = 'min-w-0 lg:border-b lg:border-border lg:px-3 lg:py-2'
const actionColumn = 'lg:w-44 lg:whitespace-nowrap'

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
  const [keyword, setKeyword] = useState('')
  const [query, setQuery] = useState('')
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
    return embedded ? <Button key={profile.id} variant="ghost" size="sm" className="h-auto min-h-9 max-w-full text-left wrap-anywhere whitespace-normal" onClick={() => onProfile?.(profile.id)}>{profile.name}</Button>
      : <Link className="flex min-h-9 max-w-full items-center text-primary wrap-anywhere hover:underline" key={profile.id}
        to={profilesPath + '?' + new URLSearchParams({ profile: profile.id })}>{profile.name} ↗</Link>
  }

  const definitions = workspace?.definitions ?? []
  const visibleRules = query && workspace ? definitions.filter(rule => `${rule.name} ${expressionFor(rule, workspace)}`.toLocaleLowerCase().includes(query)) : definitions
  return <AdminPage className={embedded ? 'max-w-none' : 'gap-2.5 sm:gap-3'}>
    {!embedded && <WorkbenchNavigationGuard callback={guard ? canLeave : undefined} />}
    {embedded ? (
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold">规则库</h1>
          {workspace && <Badge variant="secondary" aria-label={`规则库共 ${workspace.definitions.length} 条规则`}>{workspace.definitions.length} 条</Badge>}
        </div>
        <div className="flex flex-wrap gap-2">
          {workspace && <Button disabled={busy || loading || workspace.definitions.length >= 1000} onClick={event => setEditor({ opener: event.currentTarget })}>
            <Plus aria-hidden="true" />新增规则</Button>}
        </div>
      </header>
    ) : (
      <PageHeader
        breadcrumb={<><Link className="hover:text-primary" to="/library/media">歌曲来源</Link><span aria-hidden="true">/</span><Link className="hover:text-primary" to={{ pathname: profilesPath, search: location.search }}>文件名识别</Link><span aria-hidden="true">/</span><span>自定义规则</span></>}
        title="自定义规则"
        badge={workspace && <Badge variant="secondary" aria-label={`规则库共 ${workspace.definitions.length} 条规则`}>{workspace.definitions.length} 条</Badge>}
        actions={<>
          <Button variant="ghost" asChild><Link aria-label="返回文件名识别" to={{ pathname: profilesPath, search: location.search }}>
            <ArrowLeft aria-hidden="true" />返回识别</Link></Button>
          {workspace && <Button disabled={busy || loading || workspace.definitions.length >= 1000} onClick={event => setEditor({ opener: event.currentTarget })}>
            <Plus aria-hidden="true" />新增规则</Button>}
        </>}
      />
    )}
    {notice && <p className="text-sm text-muted-foreground" role="status">{notice}</p>}
    {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle><AlertDescription>
      <div className="flex flex-wrap gap-2">{references.map(profileLink)}</div>
    </AlertDescription></Alert>}
    {(error || conflict) && <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={loading || busy}
      onClick={() => { void load() }}>加载最新规则库，保留编辑内容</Button>}
    <section className="grid min-w-0 gap-1.5" aria-label="文件名规则列表">
      <SearchToolbar label="搜索文件名规则" placeholder="规则名称或表达式" maxLength={200} value={keyword} onChange={setKeyword}
        onClear={() => { setKeyword(''); setQuery('') }} onSubmit={event => { event.preventDefault(); setQuery(keyword.trim().toLocaleLowerCase()) }} />
      <DataToolbar><h2 className="font-semibold">规则列表</h2><span className="text-sm text-muted-foreground">共 {visibleRules.length} 条</span></DataToolbar>
      <DataPanel loading={loading && !workspace} loadingLabel="正在读取规则库…"
        empty={!loading && !visibleRules.length && !error && (query ? '没有匹配的规则' : '暂无规则')}>
      {workspace && !!visibleRules.length && <table role="table" aria-label="文件名规则" className="block w-full text-sm lg:table lg:table-fixed lg:border-separate lg:border-spacing-0">
        <thead role="rowgroup" className="sr-only bg-muted/70 text-xs lg:not-sr-only lg:table-header-group">
          <tr role="row">{['规则名称', '匹配表达式', '引用方案', '操作'].map(title =>
            <th key={title} role="columnheader" scope="col" className={`${cell} text-left font-medium text-muted-foreground ${title === '操作' ? actionColumn : ''}`}>{title}</th>)}</tr>
        </thead>
        <tbody role="rowgroup" className="block divide-y divide-border lg:table-row-group lg:divide-y-0">
          {visibleRules.map(rule => {
            const expression = expressionFor(rule, workspace)
            return <tr key={rule.id} role="row" className="grid min-w-0 gap-1 px-3 py-2.5 hover:bg-muted/40 lg:table-row lg:last:[&>*]:border-b-0">
              <th role="rowheader" scope="row" className={`${cell} text-left text-[15px] font-semibold wrap-anywhere sm:text-base`}>
                {rule.name}
                <div className="mt-1"><Badge variant={rule.type === 'REGEX' ? 'outline' : 'secondary'} className="py-0.5">{rule.type === 'BUILTIN' ? '内置规则' : rule.type === 'REGEX' ? '高级正则' : '字段模板'}</Badge></div>
              </th>
              <td role="cell" className={cell}>
                <details className="lg:hidden">
                  <summary className="py-2 font-medium text-primary">匹配表达式</summary>
                  <code className="block rounded-md bg-muted p-2 wrap-anywhere whitespace-pre-wrap">{expression}</code>
                </details>
                <code className="hidden max-w-80 wrap-anywhere lg:block">{expression}</code>
              </td>
              <td role="cell" className={cell}>
                <span aria-hidden="true" className="mr-2 text-muted-foreground lg:hidden">引用方案</span>{rule.referencedBy.length} 个方案
                <div className="grid gap-1 justify-items-start">{rule.referencedBy.map(profileLink)}</div>
              </td>
              <td role="cell" className={`${cell} ${actionColumn}`}><div className="flex flex-nowrap gap-1">
                <Button size="sm" variant="outline" className="max-lg:min-h-11" aria-label={`复制 ${rule.name}`} disabled={busy || loading} onClick={event => setEditor({ rule, copy: true, opener: event.currentTarget })}>复制</Button>
                {rule.type !== 'BUILTIN' && <>
                  <Button size="sm" variant="ghost" className="max-lg:min-h-11" aria-label={`编辑 ${rule.name}`} disabled={busy || loading} onClick={event => setEditor({ rule, opener: event.currentTarget })}>编辑</Button>
                  <Button size="sm" variant="ghost" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive max-lg:min-h-11" aria-label={`删除 ${rule.name}`} disabled={busy || loading || conflict} onClick={() => { void remove(rule) }}>删除</Button>
                </>}
              </div></td>
            </tr>
          })}
        </tbody>
      </table>}
      </DataPanel>
    </section>
    {workspace && editor && <RuleEditor ref={editorHandle} options={editor} workspace={workspace} disabled={loading} workspaceConflict={conflict}
      confirm={confirm} onGuard={setEditorGuard} onReload={() => load()} onClose={() => setEditor(undefined)} onSaved={result => {
        setWorkspace(result); setEditor(undefined); setError(''); setReferences([]); setNotice('规则已保存，引用方案将在下次预览时使用新定义。')
      }} />}
    {dialog}
  </AdminPage>
}
