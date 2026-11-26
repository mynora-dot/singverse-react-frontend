import { Eye, EyeOff, KeyRound, LogIn, TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useOutletContext } from 'react-router'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { authRequest, readAccount, type Account } from '@/lib/auth'
import { readBrowserPassword, readLoginPreferences, saveBrowserPassword, saveLoginPreferences, type SavedPassword } from '@/lib/login-preferences'
import { fieldClass, PasswordRecovery } from './password-recovery'

type LoginStep = 'password' | 'mfa' | 'session'

export function LoginForm({ initialError, onAuthenticated, onDismiss }: {
  initialError?: string
  onAuthenticated: (account: Account) => void
  onDismiss: () => void
}) {
  const showNotice = useOutletContext<(message: string) => void>()
  const [preferences] = useState(readLoginPreferences)
  const [username, setUsername] = useState(preferences.username || 'admin')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<LoginStep>('password')
  const [recovering, setRecovering] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [remember, setRemember] = useState(preferences.rememberPassword)
  const [autoLogin, setAutoLogin] = useState(preferences.autoLogin)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(initialError ?? '')
  const [notice, setNotice] = useState('')
  const pending = useRef<AbortController>(null)
  const pendingCredential = useRef<SavedPassword>(null)
  const expiry = useRef<ReturnType<typeof setTimeout>>(null)
  const userInput = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const sessionButton = useRef<HTMLButtonElement>(null)
  const edited = useRef(false)
  const mfa = step === 'mfa'
  const verifyingSession = step === 'session'
  const missingInput = mfa ? !code.trim() : step === 'password' && (!username.trim() || !password)
  const submitLabel = verifyingSession ? '重试读取会话' : mfa ? '验证并登录' : '登录管理中心'
  const busyLabel = verifyingSession ? '正在读取会话…' : '正在验证…'

  function clearCredential() {
    pendingCredential.current = null
    if (expiry.current) clearTimeout(expiry.current)
    expiry.current = null
  }

  function expireCredentialLater() {
    if (pendingCredential.current && !expiry.current) expiry.current = setTimeout(clearCredential, 5 * 60 * 1000)
  }

  useEffect(() => {
    let active = true
    if (preferences.rememberPassword) {
      void readBrowserPassword().then(saved => {
        if (!active || !saved || pending.current || edited.current) return
        setUsername(saved.username)
        setPassword(saved.password)
      })
    }
    return () => {
      active = false
      pending.current?.abort()
      clearCredential()
    }
  }, [preferences.rememberPassword])

  useEffect(() => {
    if (!recovering && step !== 'session') (step === 'mfa' ? codeInput.current : userInput.current)?.focus({ preventScroll: true })
  }, [step, recovering])

  useEffect(() => {
    if (verifyingSession && !busy) sessionButton.current?.focus({ preventScroll: true })
  }, [verifyingSession, busy])

  function restart() {
    edited.current = true
    clearCredential()
    setStep('password')
    setCode('')
    setPassword('')
    setShowPassword(false)
    setError('')
    setNotice('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || missingInput) return
    const controller = new AbortController()
    const { signal } = controller
    pending.current = controller
    setBusy(true)
    setError('')
    setNotice('')
    if (step === 'password') {
      edited.current = true
      clearCredential()
      if (remember) pendingCredential.current = { username, password }
    }
    let readingSession = verifyingSession
    try {
      if (!readingSession) {
        const result = mfa
          ? await authRequest<{ state: string }>('/api/v1/auth/mfa/verify', 'POST', { code: code.trim() }, 10000, signal)
          : await authRequest<{ state: string }>('/api/v1/auth/login', 'POST', { username, password, autoLogin }, 10000, signal)
        signal.throwIfAborted()
        setPassword('')
        setCode('')
        setShowPassword(false)
        if (result.state === 'mfaRequired') {
          setStep('mfa')
          expireCredentialLater()
          return
        }
        if (result.state !== 'authenticated') throw new Error('登录响应异常，请重试')
        readingSession = true
        setStep('session')
        expireCredentialLater()
      }
      const account = await readAccount(signal)
      signal.throwIfAborted()
      if (!account) {
        restart()
        setError('会话未建立，请重新登录')
        return
      }
      saveLoginPreferences({ username: account.username, rememberPassword: remember, autoLogin })
      if (remember && pendingCredential.current) {
        void saveBrowserPassword(pendingCredential.current).then(saved => {
          if (!saved) showNotice('如需记住密码，请在浏览器的密码管理器中保存此账号。')
        })
      }
      clearCredential()
      onAuthenticated(account)
    } catch (reason) {
      if (signal.aborted) return
      setError(reason instanceof Error ? reason.message : '登录失败，请重试')
      if (readingSession) return
      if (mfa) {
        setCode('')
        requestAnimationFrame(() => codeInput.current?.focus())
      } else clearCredential()
    } finally {
      if (pending.current === controller) pending.current = null
      if (!signal.aborted) setBusy(false)
    }
  }

  if (recovering) return <PasswordRecovery initialUsername={username} onBack={resetUsername => {
    restart()
    setRecovering(false)
    if (resetUsername) {
      setUsername(resetUsername)
      setAutoLogin(false)
      setNotice('密码已重置，请使用新密码登录。原有二次验证保持不变。')
    }
  }} />

  return (
    <section className="grid gap-4" aria-labelledby="login-title">
      <h2 id="login-title" className="text-2xl font-semibold">{verifyingSession ? '登录验证已通过' : mfa ? '二次验证' : '登录管理中心'}</h2>
      {error && <Alert variant="destructive"><TriangleAlert aria-hidden="true" /><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">{notice}</p>}
      <form className="grid gap-3" onSubmit={submit} aria-busy={busy}>
        {mfa ? (
          <div className="grid gap-2 text-sm font-medium">
            <label htmlFor="login-code">动态码 / 恢复码</label>
            <input id="login-code" className={fieldClass} ref={codeInput} name="code" value={code} onChange={event => setCode(event.target.value)}
              autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={128} placeholder="输入动态码或恢复码" disabled={busy} required />
          </div>
        ) : step === 'password' && (
          <>
            <div className="grid gap-2 text-sm font-medium">
              <label htmlFor="login-username">账号</label>
              <input id="login-username" ref={userInput} className={fieldClass} name="username" value={username}
                onChange={event => { edited.current = true; setUsername(event.target.value) }} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={32} disabled={busy} required />
            </div>
            <div className="grid gap-2 text-sm font-medium">
              <label htmlFor="login-password">密码</label>
              <div className="relative">
                <input id="login-password" className={`${fieldClass} pr-12`} name="password" type={showPassword ? 'text' : 'password'} value={password}
                  onChange={event => { edited.current = true; setPassword(event.target.value) }} autoComplete={remember ? 'current-password' : 'off'} maxLength={256} disabled={busy} required />
                <Button type="button" variant="ghost" size="icon" className="absolute right-0 top-0"
                  aria-label={showPassword ? '隐藏密码' : '显示密码'} aria-pressed={showPassword} aria-controls="login-password" disabled={busy} onClick={() => setShowPassword(!showPassword)}>
                  {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
              <label className="flex min-h-11 cursor-pointer items-center gap-2"><input type="checkbox" name="rememberPassword" checked={remember} disabled={busy} onChange={event => { edited.current = true; setRemember(event.target.checked) }} />记住密码</label>
              <label className="flex min-h-11 cursor-pointer items-center gap-2"><input type="checkbox" name="autoLogin" checked={autoLogin} disabled={busy} onChange={event => setAutoLogin(event.target.checked)} />自动登录（30 天）</label>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => { restart(); setRecovering(true) }}>忘记密码？</Button>
            </div>
          </>
        )}
        <Button type="submit" ref={verifyingSession ? sessionButton : undefined} disabled={busy || missingInput}>
          {mfa ? <KeyRound aria-hidden="true" /> : <LogIn aria-hidden="true" />}
          {busy ? busyLabel : submitLabel}
        </Button>
        {mfa && <Button type="button" variant="ghost" disabled={busy} onClick={restart}>返回密码登录</Button>}
        <Button type="button" variant="ghost" onClick={onDismiss}>返回首页</Button>
      </form>
      <details className="rounded-lg border border-border px-3 text-sm">
        <summary className="py-3 font-semibold">无法登录？</summary>
        <p className="pb-3 leading-relaxed text-muted-foreground">忘记密码时，可通过上方入口使用一次性重置码。若也丢失了二次验证方式，请在部署主机停止业务服务后，使用 <code>singverse --reset-admin</code> 进行管理员恢复。</p>
      </details>
    </section>
  )
}
