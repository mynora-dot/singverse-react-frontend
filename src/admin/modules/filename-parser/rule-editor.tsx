import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ApiError } from '@/lib/auth'
import { ruleLibrary } from './api'
import type { ParserWorkspace, RuleDefinition, RuleInput } from './types'
import { errorMessage, expressionFor } from './utils'
import { inputClass, type WorkbenchConfirm, type WorkbenchHandle } from './workbench-dialog'
import { TextArea, TextInput, WorkbenchForm } from '@/components/workbench/fields'
import { fieldNames, filenameFields, FormatBuilder } from './rule-fields'

export interface RuleEditorOptions { rule?: RuleDefinition; copy?: boolean; opener?: HTMLButtonElement }
export function RuleEditor({ options, workspace, format, builder, disabled, workspaceConflict, confirm, onClose, onSaved, onReload, onGuard, ref }: {
  options: RuleEditorOptions
  workspace: ParserWorkspace
  format?: boolean
  builder?: boolean
  disabled?: boolean
  workspaceConflict?: boolean
  confirm: WorkbenchConfirm
  onClose: () => void
  onSaved: (workspace: ParserWorkspace, id: string) => void
  onReload: () => Promise<string | undefined>
  onGuard: (guard: boolean) => void
  ref?: Ref<WorkbenchHandle>
}) {
  const { rule, copy, opener } = options
  const id = copy ? undefined : rule?.id
  const [draft, setDraft] = useState<RuleInput>(() => {
    const builtin = workspace.builtinRules.find(item => item.id === rule?.builtinId)
    return {
      name: rule ? copy ? (rule.name + '（副本）').slice(0, 100) : rule.name : '',
      type: builtin?.type ?? (rule?.type === 'REGEX' ? 'REGEX' : 'TEMPLATE'),
      expression: rule ? expressionFor(rule, workspace) : builder ? '{artist} - {title}' : '{artist}-{title}',
      builtinId: null,
    }
  })
  const baseline = useRef(JSON.stringify(draft))
  const dirty = baseline.current !== JSON.stringify(draft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflictRevision, setConflictRevision] = useState<number>()
  const conflict = workspaceConflict || conflictRevision === workspace.revision
  const current = useRef(true)
  const lock = useRef(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const affected = workspace.definitions.find(value => value.id === id)?.referencedBy ?? []
  const visual = builder && draft.type === 'TEMPLATE'
  const suggestedName = visual ? fieldNames(draft.expression).slice(0, 100) : ''

  useEffect(() => {
    current.current = true
    return () => { current.current = false }
  }, [])
  useEffect(() => {
    onGuard(dirty || busy)
    return () => onGuard(false)
  }, [dirty, busy, onGuard])

  async function canLeave() {
    if (lock.current) return false
    return !dirty || confirm({
      title: format ? '未保存格式' : '未保存草稿',
      text: format ? '当前格式有未保存修改，是否放弃？方案草稿会保留。' : '这条规则有未保存修改，是否放弃？',
      accept: '放弃修改', cancel: '继续编辑',
    })
  }
  useImperativeHandle(ref, () => ({ canLeave }))

  function close() {
    void canLeave().then(allowed => { if (allowed) onClose() })
  }

  async function reload() {
    const issue = await onReload()
    if (current.current) setError(issue ?? '')
  }

  function insert(name: string) {
    const cursor = input.current?.selectionStart ?? draft.expression.length
    const end = input.current?.selectionEnd ?? cursor
    const text = '{' + name + '}'
    setDraft(value => ({ ...value, expression: value.expression.slice(0, cursor) + text + value.expression.slice(end) }))
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(cursor + text.length, cursor + text.length) })
  }

  async function save() {
    if (lock.current || disabled || conflict) return
    const name = draft.name.trim() || suggestedName
    if (visual && (!draft.expression.includes('{artist}') || !draft.expression.includes('{title}'))) {
      setError('请选择歌手和歌名。')
      return
    }
    if (!name || !draft.expression.trim()) {
      setError(format ? '请填写格式名称和表达式。' : '请填写名称和表达式。')
      return
    }
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const value = { ...draft, name }
      const result = id ? await ruleLibrary.update(id, workspace.revision, value) : await ruleLibrary.create(workspace.revision, value)
      if (!current.current) return
      const changed = result.changedId ?? id
      if (format && !changed) { setError('格式已保存，请加载最新配置后添加。'); return }
      onSaved(result, changed ?? '')
    } catch (cause) {
      if (!current.current) return
      if (cause instanceof ApiError && cause.status === 409) setConflictRevision(workspace.revision)
      const field = cause instanceof ApiError ? cause.details?.field : undefined
      setError((field ? field + '：' : '') + errorMessage(cause))
    } finally { lock.current = false; if (current.current) setBusy(false) }
  }

  const display = format ? '格式' : '规则'
  const expressionInput = <label className="grid gap-2 text-sm">{draft.type === 'TEMPLATE' ? '字段模板' : 'RE2 正则'}
    <TextArea className={inputClass + ' py-2 font-mono'} aria-label={display + '表达式'} ref={input} maxLength={2048} rows={format ? 3 : 5}
      placeholder={draft.type === 'TEMPLATE' ? '{title}-{artist}' : '(?P<title>[^-]+)-(?P<artist>[^-]+)'}
      spellCheck={false} value={draft.expression} onChange={event => setDraft({ ...draft, expression: event.currentTarget.value })} />
  </label>
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent className="sm:max-w-2xl" aria-describedby={undefined} showCloseButton={!busy} onPointerDownOutside={event => event.preventDefault()}
      onEscapeKeyDown={event => { if (busy) event.preventDefault() }} onCloseAutoFocus={event => {
        if (!opener?.isConnected) return
        event.preventDefault()
        opener.focus({ preventScroll: true })
      }} header={<DialogHeader><DialogTitle>{builder ? '添加格式' : format ? id ? '编辑格式' : '自定义格式' : '编辑解析规则'}</DialogTitle></DialogHeader>}
      footer={<>
        {conflict && <Button type="button" variant="outline" disabled={busy || disabled} onClick={() => { void reload() }}>刷新配置</Button>}
        <Button type="button" variant="outline" disabled={busy || disabled} onClick={close}>取消</Button>
        <Button type="submit" form="filename-rule-editor" disabled={busy || disabled || conflict}>{busy ? '保存中…' : format ? '保存格式' : '保存规则'}</Button>
      </>}>
      <WorkbenchForm id="filename-rule-editor" onSubmit={event => { event.preventDefault(); void save() }} className="grid gap-4">
        <fieldset disabled={busy || disabled} className="grid min-w-0 gap-3">
          <label className="grid gap-2 text-sm">{display}名称
            <TextInput className={inputClass} aria-label={display + '名称'} placeholder={suggestedName || undefined} maxLength={100} value={draft.name} onChange={event => {
              setDraft({ ...draft, name: event.currentTarget.value })
            }} /></label>
          <label className="grid gap-2 text-sm">{format ? '编写方式' : '规则类型'}
            <select className={inputClass} value={draft.type} onChange={event => setDraft({ ...draft, type: event.currentTarget.value as RuleInput['type'] })}>
              <option value="TEMPLATE">字段模板</option><option value="REGEX">高级正则（RE2）</option>
            </select>
          </label>
          {visual ? <>
            <FormatBuilder expression={draft.expression} onChange={expression => setDraft(value => ({ ...value, expression }))} />
            <details><summary className="cursor-pointer text-sm text-muted-foreground">表达式</summary>{expressionInput}</details>
          </> : expressionInput}
          {!visual && draft.type === 'TEMPLATE' && <div className="flex flex-wrap gap-2">{Object.entries(filenameFields).map(([name, title]) =>
            <Button key={name} type="button" size="sm" variant="outline" onClick={() => insert(name)}>{format ? title : '{'+name+'}'}</Button>)}</div>}
          {affected.length > 0 && <Alert><AlertTitle>保存{format ? '格式' : ''}会{format ? '立即' : ''}影响 {affected.length} 个引用方案：{affected.map(item => item.name).join('、')}</AlertTitle></Alert>}
          {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
        </fieldset>
      </WorkbenchForm>
    </DialogContent>
  </Dialog>
}
