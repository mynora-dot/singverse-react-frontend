import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useBeforeUnload, useBlocker, useNavigate } from 'react-router'
import { CircleAlert, Download, Eye, EyeOff, KeyRound, ListChecks, Shield, ShieldCheck, TriangleAlert, UserRound, type LucideIcon } from 'lucide-react'
import { AdminPage } from '@/components/admin'
import { PageActions } from '@/components/ui/page-header'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { authRequest, readAccount, sessionExpiredEvent, type Account } from '@/lib/auth'
import { useAdminSession } from '../../admin-shell'
import { clearPackageUploads } from '../background-tasks/package-uploads'
import { fieldClass, TextInput, WorkbenchForm } from '@/components/workbench/fields'

type Operation = 'username' | 'password' | 'setup' | 'disable' | 'recovery'
type Setup = { secret: string; qrDataUrl: string; expiresAt: string }
const invalidBindingCode = '请输入 6 位数字动态码'
const actions: Record<Operation, { title: string; endpoint: string }> = {
  username: { title: '修改登录账号', endpoint: '/api/v1/auth/username' },
  password: { title: '修改密码', endpoint: '/api/v1/auth/password' },
  setup: { title: '验证身份', endpoint: '/api/v1/system/parameters/mfa/setup' },
  disable: { title: '验证身份', endpoint: '/api/v1/system/parameters/mfa/disable' },
  recovery: { title: '验证身份', endpoint: '/api/v1/system/parameters/mfa/recovery-codes' },
}

function SecurityRow({ icon: Icon, title, description, status, children }: {
  icon: LucideIcon; title: string; description?: string; status?: ReactNode; children?: ReactNode
}) {
  return <section className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2.5 sm:px-4">
    <div className="flex min-w-0 flex-1 basis-36 items-center gap-2.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><Icon className="size-4" aria-hidden="true" /></span>
      <div className="min-w-0">
        <h2 className="flex flex-wrap items-center gap-1.5 text-[15px] font-semibold sm:text-base">{title}{status}</h2>
        {description && <p className="text-sm text-muted-foreground wrap-anywhere">{description}</p>}
      </div>
    </div>
    {children && <div className="ml-auto flex flex-wrap items-center gap-1.5">{children}</div>}
  </section>
}

function PasswordInput({ id, autoComplete, disabled, value, setValue }: {
  id: string; autoComplete: 'current-password' | 'new-password'; disabled: boolean; value: string; setValue: (value: string) => void
}) {
  const [visible, setVisible] = useState(false)
  const Icon = visible ? EyeOff : Eye
  return (
    <div className="relative">
      <TextInput id={id} type={visible ? 'text' : 'password'} autoComplete={autoComplete} className={`${fieldClass} pr-12`}
        value={value} onChange={event => setValue(event.target.value)} maxLength={256} disabled={disabled} required />
      <Button type="button" variant="ghost" size="icon" disabled={disabled} className="absolute right-0 top-0"
        aria-label={visible ? '隐藏密码' : '显示密码'} aria-controls={id} aria-pressed={visible}
        onMouseDown={event => event.preventDefault()} onClick={() => setVisible(!visible)}>
        <Icon aria-hidden="true" />
      </Button>
    </div>
  )
}

function ErrorAlert({ message }: { message: string }) {
  return message && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertDescription>{message}</AlertDescription></Alert>
}

export function ParametersView() {
  const { account: sessionAccount, suspendSessionChecks } = useAdminSession()
  const navigate = useNavigate()
  const [accountRefresh, setAccountRefresh] = useState<{ initial: Account; updated?: Account; error?: string }>()
  const [operation, setOperation] = useState<Operation | null>(null)
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [next, setNext] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [setup, setSetup] = useState<Setup | null>(null)
  const [bindingCode, setBindingCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const [confirmSaved, setConfirmSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<AbortController>(null)
  const sessionChange = useRef<{ expired: boolean }>(null)
  const opener = useRef<HTMLElement>(null)
  const bindingInput = useRef<HTMLInputElement>(null)
  const savedCodesButton = useRef<HTMLButtonElement>(null)
  const refreshed = accountRefresh?.initial === sessionAccount ? accountRefresh : undefined
  const account = refreshed?.updated ?? sessionAccount
  const shouldBlock = useCallback(() => sessionChange.current !== null, [])
  const blocker = useBlocker(shouldBlock)
  useEffect(() => { if (blocker.state === 'blocked') blocker.reset() }, [blocker])
  useBeforeUnload(useCallback(event => {
    if (!sessionChange.current) return
    event.preventDefault()
    event.returnValue = ''
  }, []))

  useEffect(() => {
    function deferExpiry(event: Event) {
      const change = sessionChange.current
      if (!change) return
      // Go ends the session when it commits the change. A background request may see that before the recovery codes arrive.
      change.expired = true
      event.stopImmediatePropagation()
    }
    window.addEventListener(sessionExpiredEvent, deferExpiry, true)
    return () => {
      window.removeEventListener(sessionExpiredEvent, deferExpiry, true)
      pending.current?.abort()
      sessionChange.current = null
      suspendSessionChecks(false)
    }
  }, [suspendSessionChecks])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void readAccount(signal).then(updated => {
      if (signal.aborted || sessionChange.current) return
      if (updated) setAccountRefresh({ initial: sessionAccount, updated })
      else window.dispatchEvent(new Event(sessionExpiredEvent))
    }, reason => {
      if (!signal.aborted && !sessionChange.current) {
        setAccountRefresh({ initial: sessionAccount, error: reason instanceof Error ? reason.message : '账号状态读取失败' })
      }
    })
    return () => controller.abort()
  }, [sessionAccount])

  function resetForm(action: Operation | null = null) {
    setOperation(action)
    setPassword('')
    setCode('')
    setNext('')
    setConfirmation('')
    setError('')
  }

  function begin(action: Operation, element: HTMLElement) {
    opener.current = element
    resetForm(action)
  }

  function signedOut() {
    sessionChange.current = null
    clearPackageUploads()
    void navigate('/login', { replace: true })
  }

  function showRecoveryCodes(codes: string[]) {
    // The session is already revoked even though these codes still need to be saved.
    clearPackageUploads()
    setRecoveryCodes(codes)
  }

  async function perform(action: (signal: AbortSignal) => Promise<void>, invalidatesSession = false) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    if (invalidatesSession) {
      sessionChange.current = { expired: false }
      suspendSessionChecks(true)
    }
    try {
      await action(controller.signal)
    } catch (reason) {
      if (!controller.signal.aborted) {
        if (invalidatesSession) {
          const expired = sessionChange.current?.expired
          sessionChange.current = null
          suspendSessionChecks(false)
          if (expired) window.dispatchEvent(new Event(sessionExpiredEvent))
        }
        setError(reason instanceof Error ? reason.message : '操作失败')
      }
    } finally {
      if (pending.current === controller) pending.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!operation || !password) return
    if (operation === 'password' && next !== confirmation) {
      setError('两次输入的新密码不一致')
      return
    }
    const action = operation
    const body = { password, code, newPassword: next, newUsername: next }
    void perform(async signal => {
      if (action === 'setup') {
        const result = await authRequest<Setup>(actions[action].endpoint, 'POST', body, 10000, signal)
        signal.throwIfAborted()
        setBindingCode('')
        setSetup(result)
        resetForm()
        return
      }
      if (action === 'recovery') {
        const result = await authRequest<{ recoveryCodes: string[] }>(actions[action].endpoint, 'POST', body, 10000, signal)
        signal.throwIfAborted()
        showRecoveryCodes(result.recoveryCodes)
        resetForm()
        return
      }
      await authRequest(actions[action].endpoint, 'POST', body, 10000, signal)
      signal.throwIfAborted()
      resetForm()
      signedOut()
    }, action !== 'setup')
  }

  function confirmBinding(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!/^\d{6}$/.test(bindingCode)) {
      setError(invalidBindingCode)
      bindingInput.current?.focus({ preventScroll: true })
      return
    }
    void perform(async signal => {
      const result = await authRequest<{ recoveryCodes: string[] }>('/api/v1/system/parameters/mfa/confirm', 'POST', { code: bindingCode }, 10000, signal)
      signal.throwIfAborted()
      showRecoveryCodes(result.recoveryCodes)
      setSetup(null)
      setBindingCode('')
    }, true)
  }

  function closeBinding() {
    setSetup(null)
    setBindingCode('')
    requestAnimationFrame(() => opener.current?.focus())
  }

  function cancelBinding() {
    void perform(async signal => {
      await authRequest('/api/v1/system/parameters/mfa/setup', 'DELETE', undefined, 10000, signal)
      signal.throwIfAborted()
      closeBinding()
    })
  }

  function download() {
    const heading = 'SingVerse admin MFA recovery codes\n每枚仅可使用一次，请离线妥善保管。\n\n'
    const url = URL.createObjectURL(new Blob([heading + recoveryCodes.join('\n')], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'singverse-recovery-codes.txt'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function returnToRecoveryCodes() {
    setConfirmSaved(false)
    savedCodesButton.current?.focus({ preventScroll: true })
  }

  function acknowledgeRecoveryCodes() {
    if (confirmSaved) {
      setRecoveryCodes([])
      signedOut()
      return
    }
    setConfirmSaved(true)
    savedCodesButton.current?.focus({ preventScroll: true })
  }

  return (
    <AdminPage width="narrow">
      <PageActions title="账号与安全" />
      {account.defaultPassword && <Alert variant="warning"><TriangleAlert aria-hidden="true" /><AlertDescription>当前仍在使用默认密码，请及时修改并开启二次验证。</AlertDescription></Alert>}
      {refreshed?.error && <ErrorAlert message={refreshed.error} />}
      {!operation && !setup && <ErrorAlert message={error} />}
      <section className="min-w-0 divide-y divide-border overflow-hidden rounded-[0.625rem] border border-border bg-card" aria-label="账号安全设置">
        <SecurityRow icon={UserRound} title="登录账号" description={account.username}>
          <Button variant="outline" size="sm" type="button" onClick={event => begin('username', event.currentTarget)}>修改登录账号</Button>
        </SecurityRow>
        <SecurityRow icon={KeyRound} title="登录密码" status={<Badge variant={account.defaultPassword ? 'warning' : 'success'}>{account.defaultPassword ? '待修改' : '已设置'}</Badge>}>
          <Button variant="outline" size="sm" type="button" onClick={event => begin('password', event.currentTarget)}>修改密码</Button>
        </SecurityRow>
        <SecurityRow icon={ShieldCheck} title="二次验证" status={<Badge variant={account.mfaEnabled ? 'success' : 'warning'}>{account.mfaEnabled ? '已开启' : '未开启'}</Badge>}>
          <Button variant="outline" size="sm" type="button" onClick={event => begin('setup', event.currentTarget)}>{account.mfaEnabled ? '重新绑定认证器' : '开启二次验证'}</Button>
          {account.mfaEnabled && <Button type="button" variant="destructive-outline" size="sm" onClick={event => begin('disable', event.currentTarget)}>关闭二次验证</Button>}
        </SecurityRow>
        <SecurityRow icon={ListChecks} title="恢复码" description={account.mfaEnabled ? `剩余 ${account.recoveryCodesRemaining} 枚` : '未生成'}>
          {account.mfaEnabled && <Button variant="outline" size="sm" type="button" onClick={event => begin('recovery', event.currentTarget)}>重新生成恢复码</Button>}
        </SecurityRow>
      </section>

      <Dialog open={!!operation} onOpenChange={open => { if (!open && !busy) resetForm() }}>
        <DialogContent className="max-w-md" showCloseButton={!busy} onCloseAutoFocus={event => {
          if (setup || recoveryCodes.length) return
          event.preventDefault()
          opener.current?.focus()
        }}
          header={<DialogHeader>
            <DialogTitle>{operation && actions[operation].title}</DialogTitle>
            <DialogDescription className="sr-only">输入当前密码及所需验证信息</DialogDescription>
          </DialogHeader>}
          footer={<>
            <Button type="button" variant="outline" disabled={busy} onClick={() => resetForm()}>取消</Button>
            <Button type="submit" form="security-operation-form" variant={operation === 'disable' ? 'destructive' : 'default'} disabled={busy || !password}>{busy ? '正在验证…' : '确认'}</Button>
          </>}>
          <WorkbenchForm id="security-operation-form" className="grid gap-3" onSubmit={submit} aria-busy={busy}>
            <div className="grid gap-1.5"><label htmlFor="security-current">当前密码</label><PasswordInput id="security-current" autoComplete="current-password" disabled={busy} value={password} setValue={setPassword} /></div>
            {account.mfaEnabled && <div className="grid gap-1.5">
              <label htmlFor="security-code">动态码 / 恢复码</label>
              <TextInput id="security-code" className={fieldClass} value={code} onChange={event => setCode(event.target.value)} autoComplete="one-time-code" maxLength={128} disabled={busy} />
            </div>}
            {operation === 'username' && <>
              <div className="grid gap-1.5"><label htmlFor="security-username">新登录账号</label>
                <TextInput id="security-username" className={fieldClass} value={next} onChange={event => setNext(event.target.value)} autoComplete="username" maxLength={32} disabled={busy} required />
              </div>
              <p className="text-sm text-muted-foreground">3～32 个字母、数字、下划线、点或短横线，以字母、数字或下划线开头，区分大小写。修改后请用新账号重新登录。</p>
            </>}
            {operation === 'password' && <>
              <div className="grid gap-1.5"><label htmlFor="security-next">新密码（15～128 个字符）</label><PasswordInput id="security-next" autoComplete="new-password" disabled={busy} value={next} setValue={setNext} /></div>
              <div className="grid gap-1.5"><label htmlFor="security-confirmation">确认新密码</label><PasswordInput id="security-confirmation" autoComplete="new-password" disabled={busy} value={confirmation} setValue={setConfirmation} /></div>
            </>}
            {operation !== 'setup' && <p className="text-sm text-muted-foreground">确认后所有设备需重新登录。</p>}
            <ErrorAlert message={error} />
          </WorkbenchForm>
        </DialogContent>
      </Dialog>

      <Dialog open={!!setup}>
        <DialogContent className="max-w-md" showCloseButton={false} onEscapeKeyDown={event => {
          event.preventDefault()
          if (!pending.current) closeBinding()
        }} onPointerDownOutside={event => event.preventDefault()}
          header={<DialogHeader>
            <DialogTitle>绑定认证器</DialogTitle>
            <DialogDescription>使用认证器扫描二维码，再输入动态码确认。5 分钟内有效。</DialogDescription>
          </DialogHeader>}
          footer={<>
            <Button type="button" variant="outline" disabled={busy} onClick={cancelBinding}>取消绑定</Button>
            <Button type="submit" form="security-binding-form" disabled={busy || !bindingCode}>确认开启</Button>
          </>}>
          {setup && <WorkbenchForm id="security-binding-form" className="grid gap-3" onSubmit={confirmBinding} aria-busy={busy}>
            <img src={setup.qrDataUrl} alt="认证器绑定二维码" width="176" height="176" className="rounded-xl bg-white p-2" />
            <p className="text-sm wrap-anywhere">手动密钥 <code className="font-mono text-muted-foreground">{setup.secret}</code></p>
            <div className="grid gap-1.5">
              <label htmlFor="mfa-binding-code">6 位动态码</label>
              <TextInput id="mfa-binding-code" ref={bindingInput} className={fieldClass} value={bindingCode} onChange={event => {
                setBindingCode(event.target.value.trim())
                if (error === invalidBindingCode) setError('')
              }} autoComplete="one-time-code" inputMode="numeric" maxLength={6} disabled={busy} aria-invalid={error === invalidBindingCode} required />
            </div>
            <ErrorAlert message={error} />
          </WorkbenchForm>}
        </DialogContent>
      </Dialog>

      <Dialog open={recoveryCodes.length > 0}>
        <DialogContent className="max-w-md" showCloseButton={false} onEscapeKeyDown={event => {
          event.preventDefault()
          if (confirmSaved) returnToRecoveryCodes()
        }} onPointerDownOutside={event => event.preventDefault()}
          header={<DialogHeader>
            <DialogTitle>保存恢复码</DialogTitle>
            <DialogDescription>恢复码只展示这一次。每枚仅能使用一次，请离线保存。</DialogDescription>
          </DialogHeader>}
          footer={<>
            {confirmSaved ? <Button variant="outline" type="button" onClick={returnToRecoveryCodes}>返回保存</Button> :
                <Button type="button" variant="outline" onClick={download}><Download aria-hidden="true" />下载恢复码</Button>}
              <Button ref={savedCodesButton} type="button" onClick={acknowledgeRecoveryCodes}>
                {confirmSaved ? '已保存，重新登录' : <><Shield aria-hidden="true" />已保存</>}
              </Button>
          </>}>
          <pre className="select-text rounded-md bg-muted p-4 font-mono text-sm">{recoveryCodes.join('\n')}</pre>
          <p className="text-sm text-muted-foreground">安全设置已更新，保存后需要重新登录。</p>
          {confirmSaved && <p className="border-t border-border pt-2 text-sm">确认已妥善保存恢复码？关闭后无法再次查看。</p>}
        </DialogContent>
      </Dialog>
    </AdminPage>
  )
}
