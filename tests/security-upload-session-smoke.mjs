import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
  chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync)
const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, watch: null } })
await server.listen()

let browser
const heldUpload = Promise.withResolvers()
const heldBookmarkSession = Promise.withResolvers()
const heldAccountRefresh = Promise.withResolvers()
try {
  browser = await chromium.launch({ executablePath })
  const app = await browser.newPage({ viewport: { width: 1000, height: 800 } })
  app.setDefaultTimeout(5500)
  const errors = []
  app.on('pageerror', error => errors.push(error.message))
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const account = { username: 'fixture-admin', defaultPassword: false, mfaEnabled: true, recoveryCodesRemaining: 8 }
  let signedIn = true
  let deferBookmarkSession = false
  let bookmarkChallenges = 0
  let confirmationAttempts = 0
  let bindingCancellations = 0
  let initialAccountRead = true
  let readsBeforeRefreshFailure
  const bookmarkRecoveryCode = 'a'.repeat(32)
  await app.route('**/api/v1/**', async route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const json = (data, status = 200) => route.fulfill({ json: data, status })
    if (request.method() === 'POST') assert.equal(request.headers()['x-csrf-token'], 'fixture-csrf')
    switch (pathname) {
      case '/api/v1/auth/session':
        if (signedIn && deferBookmarkSession) await heldBookmarkSession.promise
        if (!signedIn) return json({ type: 'urn:singverse:auth:session-required' }, 401)
        if (initialAccountRead) {
          initialAccountRead = false
          return json(account)
        }
        await heldAccountRefresh.promise
        if (readsBeforeRefreshFailure !== undefined && readsBeforeRefreshFailure-- <= 0) {
          return json({ detail: '暂时无法刷新账号安全状态' }, 503)
        }
        return json({ ...account, recoveryCodesRemaining: 7 })
      case '/api/v1/auth/csrf': return json({ token: 'fixture-csrf' })
      case '/api/v1/auth/login': return json({ state: 'mfaRequired' })
      case '/api/v1/auth/mfa/verify':
        assert.deepEqual(request.postDataJSON(), { code: bookmarkRecoveryCode })
        bookmarkChallenges++
        signedIn = true
        return json({ state: 'authenticated' })
      case '/api/v1/auth/username':
        assert.equal(request.postDataJSON().newUsername, 'fixture-renamed')
        signedIn = false
        return route.fulfill({ status: 204 })
      case '/api/v1/background-tasks': return json({ items: [], totalElements: 0 })
      case '/api/v1/media-sources/pending/embedded-metadata/import-jobs':
        await heldUpload.promise
        await json({ id: 'late-server-job', state: 'QUEUED' }, 202).catch(() => {})
        return
      case '/api/v1/media-sources/failed/embedded-metadata/import-jobs':
        return json({ detail: '首次上传失败' }, 503)
      case '/api/v1/media-sources/accepted/embedded-metadata/import-jobs':
        return json({ id: 'accepted-server-job', state: 'QUEUED' }, 202)
      case '/api/v1/system/parameters/mfa/setup':
        if (request.method() === 'DELETE') {
          assert.equal(request.headers()['x-csrf-token'], 'fixture-csrf')
          bindingCancellations++
          return route.fulfill({ status: 204 })
        }
        assert.equal(request.postDataJSON().code, '123456')
        return json({ secret: 'FIXTURE', qrDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==' })
      case '/api/v1/system/parameters/mfa/confirm':
        confirmationAttempts++
        if (confirmationAttempts === 1) return json({ detail: '认证失败，请检查凭据' }, 401)
        assert.deepEqual(request.postDataJSON(), { code: '654321' })
        signedIn = false
        return json({ recoveryCodes: ['fixture-recovery-code'] })
      default:
        return json({ detail: 'Fixture route unavailable' }, 404)
    }
  })

  await app.goto(origin + '/admin/#/system/parameters')
  await app.getByRole('heading', { name: '账号与安全' }).waitFor()
  await app.evaluate(() => localStorage.setItem('singverse:login-preferences:v1', JSON.stringify({
    username: 'fixture-admin', rememberPassword: false, autoLogin: true,
  })))
  await app.getByText('剩余 8 枚', { exact: true }).waitFor()
  heldAccountRefresh.resolve()
  await app.getByText('剩余 7 枚', { exact: true }).waitFor({ timeout: 3000 })
  const tasksPath = origin + '/admin/#/system/tasks'
  const securityPath = origin + '/admin/#/system/parameters'
  const refreshFailure = app.getByRole('alert').getByText('暂时无法刷新账号安全状态', { exact: true })
  await app.goto(tasksPath)
  await app.getByRole('heading', { name: '后台任务' }).waitFor()
  readsBeforeRefreshFailure = 1
  await app.goto(securityPath)
  await refreshFailure.waitFor()
  assert.equal(await app.getByText('剩余 7 枚', { exact: true }).isVisible(), true)
  assert.equal(await app.getByRole('button', { name: '重新绑定认证器' }).isEnabled(), true)
  readsBeforeRefreshFailure = undefined
  await app.goto(tasksPath)
  await app.getByRole('heading', { name: '后台任务' }).waitFor()
  await app.goto(securityPath)
  await app.getByText('剩余 7 枚', { exact: true }).waitFor()
  assert.equal(await refreshFailure.count(), 0)

  await app.getByRole('button', { name: '修改密码', exact: true }).click()
  const changePassword = app.getByRole('dialog', { name: '修改密码', exact: true })
  await changePassword.getByLabel('当前密码').fill('fixture-current-password')
  const newPassword = changePassword.getByLabel('新密码（15～128 个字符）', { exact: true })
  const revealNewPassword = changePassword.locator('button[aria-controls="security-next"]')
  await newPassword.fill('fixture-new-password')
  await newPassword.press('Home')
  await revealNewPassword.click()
  assert.equal(await newPassword.getAttribute('type'), 'text')
  assert.equal(await newPassword.evaluate(input => document.activeElement === input), true, 'Revealing a password should keep the editor focused')
  await app.keyboard.type('prefix-')
  assert.equal(await newPassword.inputValue(), 'prefix-fixture-new-password')
  await revealNewPassword.click()
  assert.equal(await newPassword.getAttribute('type'), 'password')
  assert.equal(await newPassword.evaluate(input => document.activeElement === input), true)
  await revealNewPassword.press('Enter')
  assert.equal(await newPassword.getAttribute('type'), 'text')
  await revealNewPassword.press('Space')
  assert.equal(await newPassword.getAttribute('type'), 'password')
  await changePassword.getByLabel('确认新密码').fill('fixture-new-password')
  await changePassword.getByRole('button', { name: '确认', exact: true }).click()
  await changePassword.getByRole('alert').getByText('两次输入的新密码不一致', { exact: true }).waitFor()
  await changePassword.getByRole('button', { name: '取消', exact: true }).click()
  await changePassword.waitFor({ state: 'hidden' })

  await Promise.all([
    app.waitForRequest(request => new URL(request.url()).pathname.includes('/media-sources/pending/')),
    app.evaluate(async () => {
      const uploads = await import('/src/admin/modules/background-tasks/package-uploads.ts')
      const transfer = id => uploads.uploadPackage({ id, name: id, location: 'https://fixture.test/dav/' }, new File(['fixture only'], id + '.zip'), 'preview')
      void transfer('pending')
      const signal = uploads.getPackageUploads().items.find(item => item.source.id === 'pending').controller.signal
      window.readFixtureUploadState = () => {
        const state = uploads.getPackageUploads()
        return { localFiles: state.items.map(item => item.source.id), job: state.receipt?.job.id ?? null, aborted: signal.aborted }
      }
      await transfer('failed')
      await transfer('accepted')
    }),
  ])
  const readUploads = () => app.evaluate(() => window.readFixtureUploadState())
  const initial = { localFiles: ['pending', 'failed'], job: 'accepted-server-job', aborted: false }
  assert.deepEqual(await readUploads(), initial)

  const rebind = app.getByRole('button', { name: '重新绑定认证器' })
  const identity = app.getByRole('dialog', { name: '验证身份' })
  const binding = app.getByRole('dialog', { name: '绑定认证器' })
  async function openBinding() {
    await rebind.click()
    await identity.getByLabel('当前密码').fill('fixture-current-password')
    await identity.getByLabel('动态码 / 恢复码').fill('123456')
    await identity.getByRole('button', { name: '确认', exact: true }).click()
    await binding.waitFor()
  }
  await openBinding()
  await binding.getByLabel('6 位动态码').fill('111111')
  await app.keyboard.press('Escape')
  await binding.waitFor({ state: 'hidden' })
  await rebind.and(app.locator(':focus')).waitFor()
  assert.equal(bindingCancellations, 0)
  await openBinding()
  assert.equal(await binding.getByLabel('6 位动态码').inputValue(), '')
  await binding.getByRole('button', { name: '取消绑定', exact: true }).click()
  await binding.waitFor({ state: 'hidden' })
  assert.equal(bindingCancellations, 1)
  await openBinding()
  await binding.getByLabel('6 位动态码').fill('111111')
  await binding.getByRole('button', { name: '确认开启' }).click()
  await binding.getByRole('alert').getByText('认证失败，请检查凭据', { exact: true }).waitFor()
  assert.deepEqual(await readUploads(), initial, 'A rejected confirmation must preserve the current upload session')

  await binding.getByLabel('6 位动态码').fill('654321')
  await binding.getByRole('button', { name: '确认开启' }).click()
  const recovery = app.getByRole('dialog', { name: '保存恢复码' })
  await recovery.getByText('fixture-recovery-code', { exact: true }).waitFor()
  const cleared = { localFiles: [], job: null, aborted: true }
  assert.deepEqual(await readUploads(), cleared, 'A revoked session must release its local uploads while recovery codes are still visible')
  heldUpload.resolve()
  const savedCodes = recovery.getByRole('button', { name: '已保存', exact: true })
  const returnToLogin = recovery.getByRole('button', { name: '已保存，重新登录' })
  await savedCodes.press('Enter')
  await returnToLogin.waitFor()
  await app.keyboard.press('Escape')
  await savedCodes.and(app.locator(':focus')).waitFor({ timeout: 1800 })
  assert.equal(await returnToLogin.count(), 0)
  await recovery.getByText('fixture-recovery-code', { exact: true }).waitFor()
  await app.keyboard.press('Escape')
  assert.equal(await recovery.isVisible(), true)
  await savedCodes.press('Enter')
  await returnToLogin.and(app.locator(':focus')).waitFor({ timeout: 1800 })
  await recovery.getByRole('button', { name: '返回保存', exact: true }).press('Enter')
  await savedCodes.and(app.locator(':focus')).waitFor({ timeout: 1800 })
  await savedCodes.press('Enter')
  await returnToLogin.press('Enter')
  await app.getByRole('heading', { name: '登录管理中心', exact: true }).waitFor()
  assert.equal(confirmationAttempts, 2)
  assert.deepEqual(await readUploads(), cleared)
  const automaticLogin = app.getByRole('checkbox', { name: '自动登录（30 天）' })
  assert.equal(await automaticLogin.isChecked(), true, 'Rebinding MFA must preserve the browser login preference')

  signedIn = true
  await app.goto(origin + '/admin/#/system/parameters')
  await app.getByRole('heading', { name: '账号与安全' }).waitFor()
  await app.evaluate(async () => {
    const { uploadPackage } = await import('/src/admin/modules/background-tasks/package-uploads.ts')
    await uploadPackage({ id: 'failed', name: 'failed', location: 'https://fixture.test/dav/' }, new File(['fixture only'], 'second.zip'), 'preview')
  })
  assert.deepEqual((await readUploads()).localFiles, ['failed'])
  await app.getByRole('button', { name: '修改登录账号' }).click()
  const rename = app.getByRole('dialog', { name: '修改登录账号' })
  await rename.getByLabel('当前密码').fill('fixture-current-password')
  await rename.getByLabel('动态码 / 恢复码').fill('123456')
  await rename.getByLabel('新登录账号').fill('fixture-renamed')
  await rename.getByRole('button', { name: '确认', exact: true }).click()
  await app.getByRole('heading', { name: '登录管理中心', exact: true }).waitFor()
  assert.deepEqual(await readUploads(), cleared)
  assert.equal(await automaticLogin.isChecked(), true, 'Changing the username must preserve the browser login preference')
  await app.evaluate(() => localStorage.removeItem('singverse:login-preferences:v1'))

  const loginBookmark = destination => '#/login?' + new URLSearchParams({ redirect: destination })
  await app.getByRole('button', { name: '返回首页', exact: true }).click()
  await app.waitForURL(url => url.hash === '#/')
  await app.getByRole('button', { name: '登录后打开歌单', exact: true }).click()
  await app.getByRole('heading', { name: '登录管理中心', exact: true }).waitFor()
  const firstBookmark = loginBookmark('/library/songs')
  await app.evaluate(hash => { location.hash = hash }, firstBookmark)
  await app.waitForURL(url => url.hash === firstBookmark)
  await app.getByLabel('密码', { exact: true }).fill('fixture-password')
  await app.getByRole('button', { name: '登录管理中心', exact: true }).click()
  await app.getByLabel('动态码 / 恢复码').fill(bookmarkRecoveryCode)
  deferBookmarkSession = true
  await app.getByRole('button', { name: '验证并登录', exact: true }).click()
  await app.getByRole('heading', { name: '登录验证已通过' }).waitFor()
  const latestDestination = '/system/parameters?from=old-bookmark#security'
  const latestBookmark = loginBookmark(latestDestination)
  await app.evaluate(hash => { location.hash = hash }, latestBookmark)
  await app.waitForURL(url => url.hash === latestBookmark)
  deferBookmarkSession = false
  heldBookmarkSession.resolve()
  await app.waitForURL(url => !url.hash.startsWith('#/login'))
  assert.equal(new URL(app.url()).hash, '#' + latestDestination)
  await app.getByRole('heading', { name: '账号与安全' }).waitFor()
  assert.equal(bookmarkChallenges, 1)
  assert.deepEqual(errors, [])
  console.log('PASS React account security: recovery balance refresh and retry, MFA and username changes clear upload session, failed confirmation preserves it, one-time recovery codes remain visible')
} finally {
  heldUpload.resolve()
  heldBookmarkSession.resolve()
  heldAccountRefresh.resolve()
  await browser?.close()
  await server.close()
}
