import { FolderOpen, WandSparkles } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { authRequest } from '@/lib/auth'
import { useAdminNavigationBlocker } from '../../navigation-blocker'
import { uploadPackage } from '../background-tasks/package-uploads'
import { validateSharePackage } from '../background-tasks/share-imports'
import { FilenameParserView, FilenameProfilesView } from '../filename-parser'
import { readPreferredFilenameProfile } from '../filename-parser/profile-preference'
import type { ParserWorkspace } from '../filename-parser/types'
import type { WorkbenchHandle } from '../filename-parser/workbench-dialog'
import { media } from './api'
import { LocalFolderPicker } from './local-folder-picker'
import type { MediaSource, SourceType } from './types'
import { displayWebDavLocation } from './webdav-location'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'

interface Draft {
  type: SourceType
  name: string
  location: string
  username: string
  password: string
  clearPassword: boolean
  scanEnabled: boolean
  scanCron: string
  importMode: boolean
  previewImport: boolean
  file?: File
  useForLxDownloads: boolean
  autoExtractEmbedded: boolean
  parserProfileId: string
}

export interface SourceEditorOptions { type: SourceType; item?: MediaSource; forImport?: boolean; forDownloads?: boolean; recognition?: boolean; opener?: HTMLButtonElement }
export interface ConfirmCopy { title: string; text: string; accept: string; cancel?: string }
export type Confirm = (options: ConfirmCopy) => Promise<boolean>

const field = 'sv-field w-full disabled:opacity-65'
const steps = ['连接媒体来源', '扫描与识别', '确认添加']

function initialDraft({ item, type, forImport, forDownloads }: SourceEditorOptions, defaultProfile: string): Draft {
  return {
    type, name: item?.name ?? '', location: item?.location ?? '', username: item?.username ?? '', password: '', clearPassword: false,
    scanEnabled: item?.scanEnabled ?? false, scanCron: item?.scanCron ?? '0 3 * * *', parserProfileId: item?.parserProfileId ?? defaultProfile,
    useForLxDownloads: item?.useForLxDownloads ?? !!forDownloads, importMode: !!forImport, previewImport: false, autoExtractEmbedded: false,
  }
}
function nameFor(draft: Draft) {
  return draft.name.trim() || (draft.type === 'LOCAL' ? draft.location.split(/[\\/]/).filter(Boolean).pop() || '本地歌曲' : 'WebDAV 歌曲').slice(0, 100)
}
function summaryLocation(draft: Draft) {
  if (draft.type === 'LOCAL') return draft.location
  try {
    const url = new URL(draft.location)
    url.username = ''; url.password = ''; url.search = ''; url.hash = ''
    return displayWebDavLocation(url.toString())
  } catch { return '请返回检查 WebDAV 目录地址' }
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return <label htmlFor={htmlFor} className="grid min-w-0 gap-2 text-sm">
    <span className="font-medium">{label}</span>{children}
  </label>
}
function Check({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void; children: ReactNode }) {
  return <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" className="size-4 shrink-0 accent-[var(--primary)]" checked={checked} disabled={disabled}
    onChange={event => onChange(event.currentTarget.checked)} />{children}</label>
}

export function SourceEditor({ options, sources, profiles, profileLoading, profileError, confirm, onReloadProfiles, onSaved, onClose }: {
  options: SourceEditorOptions
  sources: MediaSource[]
  profiles?: ParserWorkspace
  profileLoading: boolean
  profileError: string
  confirm: Confirm
  onReloadProfiles: () => void
  onSaved: (source: MediaSource, notice: string, importing: boolean) => void
  onClose: () => void
}) {
  const editing = options.item
  const [initial] = useState(() => {
    const preferred = readPreferredFilenameProfile()
    return initialDraft(options, preferred && (!profiles || profiles.profiles.some(profile => profile.id === preferred)) ? preferred : 'default')
  })
  const [draft, setDraft] = useState(initial)
  const [step, setStep] = useState(1)
  const [picker, setPicker] = useState(false)
  const [panel, setPanel] = useState<'source' | 'profiles' | 'rules'>(options.recognition ? 'profiles' : 'source')
  const [profileId, setProfileId] = useState(draft.parserProfileId)
  const [profileNotice, setProfileNotice] = useState('')
  const [workbenchGuard, setWorkbenchGuard] = useState(false)
  const workbench = useRef<WorkbenchHandle>(null)
  const returnButton = useRef<HTMLButtonElement>(null)
  const folderTrigger = useRef<HTMLButtonElement>(null)
  const [advanced, setAdvanced] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [passwordVisible, setPasswordVisible] = useState(false)
  const busy = useRef(false)
  const currentDialog = useRef(true)
  const dialogScroll = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const priorStep = useRef(step)
  const baseline = useRef(JSON.stringify(initial))
  const dirty = JSON.stringify(draft) !== baseline.current || !!draft.file
  const importing = !editing && draft.type === 'WEBDAV' && draft.importMode
  const selected = profiles?.profiles.find(item => item.id === draft.parserProfileId)
  const patch = (values: Partial<Draft>) => setDraft(value => ({ ...value, ...values }))

  useEffect(() => {
    currentDialog.current = true
    return () => { currentDialog.current = false }
  }, [])

  useEffect(() => {
    const preferred = initial.parserProfileId
    if (editing || !profiles || preferred === 'default' ||
      profiles.profiles.some(item => item.id === preferred)) return
    baseline.current = JSON.stringify({ ...initial, parserProfileId: 'default' })
    setDraft(value => value.parserProfileId === preferred ? { ...value, parserProfileId: 'default' } : value)
    setProfileId(value => value === preferred ? 'default' : value)
  }, [editing, initial, profiles])

  useEffect(() => {
    if (priorStep.current !== step) {
      heading.current?.focus({ preventScroll: true })
      if (dialogScroll.current) dialogScroll.current.scrollTop = 0
    }
    priorStep.current = step
  }, [step])

  async function canLeave() {
    if (busy.current || (workbench.current && !await workbench.current.canLeave())) return false
    return !dirty || confirm({ title: '未保存来源', text: '来源还有未保存修改，是否放弃？已保存的识别方案和规则会保留。', accept: '放弃修改', cancel: '继续编辑' })
  }
  useAdminNavigationBlocker(dirty || saving || workbenchGuard ? next => next.path === '/library/media' || canLeave() : undefined)

  function enterWorkbench() {
    setProfileNotice('')
    setProfileId(draft.parserProfileId)
    setPanel('profiles')
    requestAnimationFrame(() => returnButton.current?.focus())
  }

  function useProfile(id?: string, receipt = '') {
    if (id) patch({ parserProfileId: id })
    setProfileNotice(receipt)
    setPanel('source')
    onReloadProfiles()
    requestAnimationFrame(() => document.getElementById('source-parser-profile')?.focus())
  }

  async function back(id = profileId) {
    if (workbench.current && !await workbench.current.canLeave()) return
    if (panel === 'rules') {
      setProfileId(id)
      setPanel('profiles')
      requestAnimationFrame(() => returnButton.current?.focus())
    } else useProfile()
  }

  async function close() {
    if (await canLeave()) onClose()
  }

  function validateConnection() {
    let issue = ''
    let focus = draft.type === 'LOCAL' ? 'source-folder' : 'source-location'
    const location = draft.location.trim()
    if (!location) issue = draft.type === 'LOCAL' ? '请选择歌曲文件夹' : '请填写 WebDAV 目录地址'
    else if (draft.type === 'WEBDAV') {
      try {
        const authority = /^https?:\/\/([^/?#]+)/i.exec(location)?.[1]
        const url = new URL(location)
        if (!authority || !url.hostname || location.includes('\\') || url.port === '0') throw new Error('无效地址')
        if (authority.includes('@') || /[?#]/.test(location)) issue = 'WebDAV 地址不能包含凭据、查询或片段。请在独立字段填写用户名和密码。'
        else if (draft.password && !draft.username.trim()) { issue = '设置密码时需要填写用户名'; focus = 'source-username' }
        else if (editing?.passwordConfigured && draft.username.trim() !== editing.username && !draft.password && !draft.clearPassword) {
          issue = '更改账号时，请重新输入密码，或明确清除密码'
          focus = 'source-password'
        }
      } catch { issue = '请填写完整的 http:// 或 https:// WebDAV 目录地址' }
    }
    if (!issue) return true
    setError(issue)
    setStep(1)
    requestAnimationFrame(() => document.getElementById(focus)?.focus())
    return false
  }

  function validateMethod() {
    let issue = ''
    let id = 'source-parser-profile'
    if (importing && !draft.file) { issue = '请先选择全量 ZIP 资料包'; id = 'source-package' }
    else if (profileLoading || profileError || !selected) issue = '请选择有效的解析方案，或重新加载方案列表'
    else if (!importing && draft.scanEnabled && draft.scanCron.trim().split(/\s+/).length !== 5) {
      issue = '请输入五段 cron：分 时 日 月 周'; id = 'source-cron'; setAdvanced(true)
    }
    if (!issue) return true
    setError(issue)
    if (!editing) setStep(2)
    requestAnimationFrame(() => document.getElementById(id)?.focus())
    return false
  }

  function next() {
    setError('')
    if (step === 1 ? validateConnection() : validateMethod()) setStep(step + 1)
  }

  async function save(startScan: boolean) {
    if (busy.current || !validateConnection() || !validateMethod()) return
    busy.current = true
    setSaving(true)
    setError('')
    try {
      const location = draft.location.trim()
      if (draft.type === 'LOCAL' && draft.useForLxDownloads) {
        const current = await authRequest<{ target: { id: string | null; path: string | null } }>('/api/v1/lx-downloads/status')
        if (!currentDialog.current) return
        if (current.target.id && (current.target.id !== editing?.id || current.target.path !== location)) {
          const confirmed = await confirm({
            title: '更改下载保存位置', text: `原保存位置：${current.target.path}。新保存位置：${location}。保存后，新下载会使用新位置。`,
            accept: '更改并保存', cancel: '返回',
          })
          if (!confirmed) return
        }
      }
      const saved = await media.save({
        startScan, name: nameFor(draft), type: draft.type, location, parserProfileId: draft.parserProfileId,
        ...(!editing && draft.type === 'WEBDAV' ? { autoExtractEmbedded: !importing && draft.autoExtractEmbedded } : {}),
        ...(draft.type === 'LOCAL' ? { useForLxDownloads: draft.useForLxDownloads } : {}),
        ...(importing ? { scanEnabled: false } : draft.scanEnabled || editing?.scanEnabled || editing?.scanCron
          ? { scanEnabled: draft.scanEnabled, scanCron: draft.scanCron.trim() } : {}),
        ...(draft.type === 'WEBDAV' ? { username: draft.username,
          password: draft.clearPassword ? '' : draft.password || (editing ? undefined : '') } : {}),
      }, editing?.id)
      if (!currentDialog.current) return
      if (importing && draft.file) void uploadPackage(saved, draft.file, draft.previewImport ? 'preview' : 'auto')
      const notice = importing ? '歌曲来源已保存，正在准备上传资料包' : startScan ? '已保存，后台将自动扫描入库，可以离开页面'
        : editing && editing.parserProfileId !== draft.parserProfileId ? '已保存解析方案，请重新扫描以更新文件名识别结果' : '歌曲来源配置已保存'
      onSaved(saved, notice, importing)
    } catch (cause) {
      if (currentDialog.current) {
        const issue = cause instanceof Error ? cause.message : '保存失败'
        setError(issue)
        if (issue.includes('重新输入密码')) requestAnimationFrame(() => document.getElementById('source-password')?.focus())
      }
    } finally {
      busy.current = false
      if (currentDialog.current) setSaving(false)
    }
  }

  function changeType(type: SourceType) {
    if (type === draft.type || saving || editing) return
    patch({ type, location: '', username: '', password: '', clearPassword: false, useForLxDownloads: false,
      autoExtractEmbedded: false, importMode: false, previewImport: false, file: undefined })
    setPasswordVisible(false)
    setError('')
  }

  function toggleImport(value: boolean) {
    patch({ importMode: value, file: undefined, previewImport: false, ...(value ? { autoExtractEmbedded: false, scanEnabled: false } : {}) })
    setError('')
  }

  const title = panel === 'source' ? editing ? '编辑歌曲来源' : '添加歌曲来源'
    : `${editing?.name || draft.name || '新来源'} · ${panel === 'rules' ? '自定义规则' : '文件名识别'}`
  return <>
    <Dialog open onOpenChange={open => { if (!open) void close() }}>
      <DialogContent className={panel === 'source' ? 'sm:max-w-2xl' : 'sm:max-w-6xl'}
        scrollBody={{ ref: dialogScroll }}
        header={<DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>}
        footer={panel === 'source' && <>
        <Button type="button" variant="ghost" disabled={saving} onClick={() => { void close() }}>取消</Button>
        {!editing && step > 1 && <Button type="button" variant="outline" disabled={saving} onClick={() => { setStep(step - 1); setError('') }}>上一步</Button>}
        {!editing && step < 3 ? <Button type="submit" form="source-editor-form" disabled={step === 2 && profileLoading}>下一步</Button> : <>
          {!editing && !importing && <Button type="button" variant="outline" disabled={saving || profileLoading || !!profileError || !selected}
            onClick={() => { void save(false) }}>仅保存</Button>}
          <Button type="submit" form="source-editor-form" disabled={saving || profileLoading || !!profileError || !selected}>
            {saving ? '正在保存…' : editing ? '保存修改' : importing ? (draft.previewImport ? '保存并预览资料包' : '保存并导入资料包') : '保存并扫描'}
          </Button>
        </>}
        </>}
        showCloseButton={!saving} aria-describedby={undefined}
        onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => { if (saving || picker) event.preventDefault() }}
        onCloseAutoFocus={event => {
          const { opener } = options
          if (!opener?.isConnected) return
          event.preventDefault()
          const target = opener.disabled ? opener.closest<HTMLElement>('[role="dialog"]') : opener
          target?.focus({ preventScroll: true })
        }}>
        <p role="status" className={profileNotice ? 'text-sm text-muted-foreground' : 'sr-only'}>{profileNotice}</p>
        {panel !== 'source' ? <div className="grid min-w-0 gap-4">
          <Button ref={returnButton} type="button" variant="outline" className="justify-self-start" onClick={() => { void back() }}>
            {panel === 'rules' ? '← 返回识别方案' : '← 返回来源设置'}
          </Button>
          {panel === 'profiles' ? <FilenameProfilesView embedded profileId={profileId} ref={workbench} onGuard={setWorkbenchGuard}
            onUseProfile={useProfile} onRules={id => { setProfileId(id); setPanel('rules'); requestAnimationFrame(() => returnButton.current?.focus()) }} />
            : <FilenameParserView embedded ref={workbench} onGuard={setWorkbenchGuard} onProfile={id => { void back(id) }} />}
        </div> : <WorkbenchForm id="source-editor-form" className="grid min-w-0 gap-4" onSubmit={event => {
            event.preventDefault()
            if (!editing && step < 3) next()
            else void save(!editing && !importing)
          }}>
            {!editing && <div className="grid gap-2">
              <ol className="flex flex-wrap gap-2" aria-label="添加来源步骤">{steps.map((label, index) => <li key={label} aria-current={index + 1 === step ? 'step' : undefined}>
                <Badge variant={index + 1 === step ? 'default' : 'outline'}>{index + 1} {label}</Badge>
              </li>)}</ol>
              <h3 ref={heading} tabIndex={-1} className="text-lg font-semibold">{steps[step - 1]}</h3>
            </div>}
            {(editing || step === 1) && <section className="grid gap-4" data-source-step="1">
              {!editing && <div className="flex flex-wrap gap-2" aria-label="位置类型">
                <Button type="button" variant={draft.type === 'LOCAL' ? 'default' : 'outline'} disabled={saving} onClick={() => changeType('LOCAL')}>本地目录</Button>
                <Button type="button" variant={draft.type === 'WEBDAV' ? 'default' : 'outline'} disabled={saving} onClick={() => changeType('WEBDAV')}>WebDAV</Button>
              </div>}
              {draft.type === 'LOCAL' ? <div className="grid gap-2 text-sm">
                <span className="font-medium">歌曲文件夹</span>
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted p-3">
                  <span className="min-w-0 wrap-anywhere">{draft.location || '尚未选择文件夹'}</span>
                  <Button ref={folderTrigger} id="source-folder" type="button" variant="outline" disabled={saving} onClick={() => setPicker(true)}><FolderOpen aria-hidden="true" />选择文件夹</Button>
                </div>
              </div> : <>
                <Field label="WebDAV 目录地址" htmlFor="source-location"><TextInput id="source-location" className={field} value={draft.location} maxLength={2048} disabled={saving}
                  placeholder="https://nas.example/dav/歌曲目录/" onChange={event => patch({ location: event.currentTarget.value })} /></Field>
                <Field label="用户名（可选）"><TextInput id="source-username" className={field} value={draft.username} autoComplete="off" maxLength={256} disabled={saving}
                  onChange={event => patch({ username: event.currentTarget.value })} /></Field>
                <Field label={editing?.passwordConfigured ? '密码 / 应用密码（留空保留）' : '密码 / 应用密码（可选）'}>
                  <TextInput id="source-password" className={field} value={draft.password} type={passwordVisible ? 'text' : 'password'} autoComplete="new-password" maxLength={1024}
                    disabled={saving || draft.clearPassword} onChange={event => {
                      const value = event.currentTarget.value
                      patch({ password: value })
                      if (!value) setPasswordVisible(false)
                    }} />
                </Field>
                {draft.password && <Button type="button" variant="ghost" size="sm" className="justify-self-start" aria-controls="source-password" disabled={saving}
                  onClick={() => setPasswordVisible(value => !value)}>{passwordVisible ? '隐藏密码' : '显示密码'}</Button>}
                {editing?.passwordConfigured && <Check checked={draft.clearPassword} disabled={saving} onChange={checked => {
                  setPasswordVisible(false)
                  patch({ clearPassword: checked, password: '' })
                }}>清除已保存密码</Check>}
                {editing && <p className="text-sm text-muted-foreground">修改地址或账号时，需重新填写密码或明确清除。</p>}
              </>}
              <Field label="名称（可选）"><TextInput className={field} value={draft.name} maxLength={100} disabled={saving}
                placeholder={draft.type === 'LOCAL' ? '留空使用文件夹名称' : '留空使用 WebDAV 歌曲'} onChange={event => patch({ name: event.currentTarget.value })} /></Field>
            </section>}
            {(editing || step === 2) && <section className={`grid min-w-0 gap-3 ${editing ? 'border-t border-border pt-4' : ''}`} data-source-step="2">
              {draft.type === 'LOCAL' && <Check checked={draft.useForLxDownloads} disabled={saving} onChange={checked => patch({ useForLxDownloads: checked })}>将下载的歌曲保存到此目录</Check>}
              {!editing && draft.type === 'WEBDAV' && <fieldset className="grid gap-3">
                <legend className="mb-2 text-sm font-medium">入库方式</legend>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant={!importing ? 'secondary' : 'outline'} aria-pressed={!importing} disabled={saving} onClick={() => toggleImport(false)}>直接扫描</Button>
                  <Check checked={importing} disabled={saving} onChange={toggleImport}>从已导出的资料包入库</Check>
                </div>
                {importing ? <>
                  <Field label={draft.file ? '更换资料包' : '选择资料包'}><input id="source-package" type="file" aria-label="新歌曲来源资料包"
                    className={field + ' py-1.5 file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary hover:file:bg-secondary/80'}
                    accept=".zip,application/zip" disabled={saving} onChange={event => {
                      const file = event.currentTarget.files?.[0]
                      event.currentTarget.value = ''
                      if (!file) return
                      try { validateSharePackage(file); patch({ file }); setError('') }
                      catch (cause) { patch({ file: undefined }); setError(cause instanceof Error ? cause.message : '无法读取资料包') }
                    }} /></Field>
                  {draft.file && <span className="text-sm wrap-anywhere">{draft.file.name}</span>}
                  <Button type="button" variant="ghost" className="justify-self-start" disabled={saving} onClick={() => toggleImport(false)}>
                    {draft.file ? '移除资料包' : '改为直接扫描'}
                  </Button>
                  <Check checked={draft.previewImport} disabled={saving} onChange={checked => patch({ previewImport: checked })}>预览并调整目录</Check>
                </> : <Check checked={draft.autoExtractEmbedded} disabled={saving} onChange={checked => patch({ autoExtractEmbedded: checked })}>自动读取文件内的歌曲信息</Check>}
              </fieldset>}
              <div className="grid gap-2">
                <label htmlFor="source-parser-profile" className="text-sm font-medium">文件名识别</label>
                <div className="flex gap-2">
                  <select id="source-parser-profile" className={field} aria-label="解析方案" value={draft.parserProfileId} disabled={saving || profileLoading || !!profileError}
                    onChange={event => patch({ parserProfileId: event.currentTarget.value })}>
                    {!selected && <option value={draft.parserProfileId}>{profileLoading ? '正在读取…' : '所选方案不可用'}</option>}
                    {profiles?.profiles.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
                  </select>
                  <Button type="button" variant="outline" disabled={saving || profileLoading || !!profileError || !selected}
                    onClick={enterWorkbench}><WandSparkles aria-hidden="true" />试验与调整</Button>
                </div>
                {selected && !selected.entries.some(entry => entry.enabled) && <p className="text-sm text-muted-foreground">此方案没有启用规则。需要从文件名补充信息的歌曲将标记为待复核。</p>}
              </div>
              <details open={advanced} className="rounded-lg border border-border p-3" onToggle={event => setAdvanced(event.currentTarget.open)}>
                <summary className="font-medium">定时扫描</summary>
                <Check checked={draft.scanEnabled} disabled={saving || importing} onChange={checked => patch({ scanEnabled: checked })}>启用定时扫描</Check>
                {importing && <p className="text-sm text-muted-foreground">导入资料时关闭定时扫描。导入完成后，可在编辑歌曲来源时开启。</p>}
                {draft.scanEnabled && <>
                  <Field label="Cron 表达式"><TextInput id="source-cron" className={field} value={draft.scanCron} aria-label="扫描 Cron 表达式"
                    maxLength={120} placeholder="0 3 * * *" disabled={saving} onChange={event => patch({ scanCron: event.currentTarget.value })} /></Field>
                  <p className="mt-2 text-sm text-muted-foreground">标准五段：分 时 日 月 周。例：0 3 * * * 每天 03:00，*/30 * * * * 每半小时。时区 Asia/Shanghai。</p>
                </>}
              </details>
            </section>}
            {!editing && step === 3 && <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 rounded-md bg-muted/60 p-3 text-sm" data-source-step="3">
              <dt>来源名称</dt><dd className="wrap-anywhere">{nameFor(draft)}</dd>
              <dt>媒体位置</dt><dd className="wrap-anywhere"><Badge variant="outline">{draft.type === 'LOCAL' ? '本地目录' : 'WebDAV'}</Badge> {summaryLocation(draft)}</dd>
              {draft.type === 'WEBDAV' && draft.username && <><dt>访问账号</dt><dd className="wrap-anywhere">{draft.username}</dd></>}
              <dt>添加方式</dt><dd className="wrap-anywhere">{importing ? (draft.previewImport ? '预览并调整目录' : '导入已有资料包') : '直接扫描目录'} {draft.file?.name}</dd>
              <dt>文件名识别</dt><dd>{selected?.name || '方案不可用'}</dd>
              <dt>文件内信息</dt><dd>{draft.type === 'LOCAL' ? '先读文件标签，缺歌名或歌手时才解析文件名'
                : importing ? '从资料包导入，后台自动核对 WebDAV 路径和已知文件大小'
                  : draft.autoExtractEmbedded ? '扫描后在后台按需读取' : '暂不开启，优先使用文件名'}</dd>
              <dt>定时扫描</dt><dd>{!importing && draft.scanEnabled ? `${draft.scanCron}（Asia/Shanghai）` : '未开启'}</dd>
              {draft.type === 'LOCAL' && draft.useForLxDownloads && <><dt>下载保存位置</dt><dd>使用此目录保存新下载</dd></>}
            </dl>}
            {profileError && <Alert variant="destructive"><AlertTitle>{profileError}</AlertTitle><AlertDescription>
              <Button type="button" variant="outline" size="sm" disabled={profileLoading || saving} onClick={onReloadProfiles}>重新加载解析方案</Button>
            </AlertDescription></Alert>}
            {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
          </WorkbenchForm>}
      </DialogContent>
    </Dialog>
    {picker && <LocalFolderPicker initialPath={draft.location} sources={sources} download={draft.useForLxDownloads} onClose={() => setPicker(false)} onCloseAutoFocus={event => {
      if (folderTrigger.current?.isConnected) { event.preventDefault(); folderTrigger.current.focus() }
    }}
      onSelect={path => { patch({ location: path }); setPicker(false) }} />}
  </>
}
