import { Clipboard, TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { authRequest } from '@/lib/auth'
import { disableAutomaticLogin } from '@/lib/login-preferences'

export const fieldClass = 'min-h-11 w-full rounded-md border border-border bg-background px-3 text-base'

type Deployment = 'local' | 'docker' | 'native'

function deploymentCommands(deployment: Deployment) {
  if (deployment === 'native') return 'bin/singverse --issue-password-reset'
  const compose = deployment === 'local'
    ? 'docker compose --env-file .env.local --project-directory . -f infra/docker/compose/compose.yaml -f infra/docker/compose/compose.local.yaml'
    : 'docker compose --project-directory . -f infra/docker/compose/compose.yaml'
  return [
    `${compose} stop singverse-go-backend`,
    `${compose} run --rm --no-deps singverse-go-backend --issue-password-reset`,
    `${compose} up -d --no-deps --no-build --pull never singverse-go-backend`,
  ].join('\n')
}

export function PasswordRecovery({ initialUsername, onBack }: { initialUsername: string; onBack: (username?: string) => void }) {
  const [username, setUsername] = useState(initialUsername)
  const [resetToken, setResetToken] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [deployment, setDeployment] = useState<Deployment>('local')
  const [error, setError] = useState('')
  const [copyMessage, setCopyMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const container = useRef<HTMLElement>(null)
  const initial = useRef<HTMLInputElement>(null)
  const pending = useRef<AbortController>(null)
  const commands = deploymentCommands(deployment)

  useEffect(() => {
    initial.current?.focus({ preventScroll: true })
    return () => pending.current?.abort()
  }, [])

  async function copyCommands() {
    let copied = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(commands)
        copied = true
      }
    } catch { /* A plain HTTP NAS can use the selection fallback. */ }
    if (!copied && container.current) {
      const previous = document.activeElement
      const field = document.createElement('textarea')
      field.value = commands
      field.readOnly = true
      field.style.cssText = 'position:fixed;left:-9999px;top:0'
      container.current.appendChild(field)
      field.select()
      try { copied = document.execCommand('copy') }
      catch { /* The displayed commands are selectable. */ }
      field.remove()
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
    }
    setCopyMessage(copied ? '命令已复制' : '请选中命令手动复制')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return
    const token = resetToken.trim()
    if (!username.trim() || !/^[A-Za-z0-9_-]{43}$/.test(token)) { setError('请输入账号和完整的 43 位重置码'); return }
    if (Array.from(password).length < 15 || Array.from(password).length > 128) { setError('新密码需要 15～128 个字符'); return }
    if (password !== confirmation) { setError('两次输入的新密码不一致'); return }

    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      await authRequest('/api/v1/auth/password/reset', 'POST', { username, resetToken: token, newPassword: password }, 10000, controller.signal)
      controller.signal.throwIfAborted()
      disableAutomaticLogin()
      onBack(username)
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '密码重置失败，请重试')
    } finally {
      if (pending.current === controller) pending.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return (
    <section ref={container} className="grid min-w-0 gap-4" aria-labelledby="recovery-title">
      <h2 id="recovery-title" className="text-2xl font-semibold">忘记密码</h2>
      <details className="rounded-lg border border-border px-4">
        <summary className="py-3 text-sm font-semibold">如何获取重置码</summary>
        <div className="grid gap-3 pb-4 text-sm leading-relaxed text-muted-foreground">
          <p>在部署主机的 Go 后端项目目录执行命令，按提示输入 RESET。重新启动服务后输入重置码。重置码 15 分钟内有效，仅能使用一次。</p>
          <label className="grid gap-1">运行方式
            <select className={fieldClass} value={deployment} onChange={event => { setDeployment(event.currentTarget.value as Deployment); setCopyMessage('') }} disabled={busy}>
              <option value="local">本地源码 Docker</option>
              <option value="docker">正式镜像 Docker</option>
              <option value="native">原生进程</option>
            </select>
          </label>
          {deployment === 'native' && <p>先停止业务进程，沿用原配置执行命令，然后重新启动业务进程。</p>}
          <pre className="rounded-md bg-background p-3 font-mono text-xs whitespace-pre-wrap break-all">{commands}</pre>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={() => void copyCommands()}><Clipboard aria-hidden="true" />复制命令</Button>
            <span role="status">{copyMessage}</span>
          </div>
          <p>重置密码会退出所有设备，保留原有二次验证。若也丢失了二次验证方式，请在主机上使用管理员恢复命令。</p>
        </div>
      </details>
      {error && <Alert variant="destructive"><TriangleAlert aria-hidden="true" /><AlertDescription>{error}</AlertDescription></Alert>}
      <form className="grid gap-3" aria-busy={busy} onSubmit={submit}>
        <div className="grid gap-1.5 text-sm font-medium">
          <label htmlFor="reset-username">账号</label>
          <input id="reset-username" ref={initial} className={fieldClass} name="username" value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={32} disabled={busy} required />
        </div>
        <div className="grid gap-1.5 text-sm font-medium">
          <label htmlFor="reset-token">一次性重置码</label>
          <input id="reset-token" className={fieldClass} name="resetToken" type="password" value={resetToken} onChange={event => setResetToken(event.target.value)} autoComplete="one-time-code" maxLength={43} placeholder="粘贴部署主机生成的重置码" disabled={busy} required />
        </div>
        <div className="grid gap-1.5 text-sm font-medium">
          <label htmlFor="reset-password">新密码</label>
          <input id="reset-password" className={fieldClass} name="newPassword" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" maxLength={256} placeholder="15～128 个字符，支持空格" disabled={busy} required />
        </div>
        <div className="grid gap-1.5 text-sm font-medium">
          <label htmlFor="reset-confirmation">确认新密码</label>
          <input id="reset-confirmation" className={fieldClass} name="confirmPassword" type="password" value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="new-password" maxLength={256} placeholder="再次输入新密码" disabled={busy} required />
        </div>
        <Button type="submit" disabled={busy || !username.trim() || !resetToken.trim() || !password || !confirmation}>{busy ? '正在重置…' : '重置密码'}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => onBack()}>返回登录</Button>
      </form>
    </section>
  )
}
