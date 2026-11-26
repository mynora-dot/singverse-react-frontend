import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { setTimeout } from 'node:timers/promises'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
const slowPreview = Promise.withResolvers()
const slowJoin = Promise.withResolvers()
const commandRefresh = Promise.withResolvers()
let browser
try {
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
    chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome',
  ].find(existsSync)
  browser = await chromium.launch({ executablePath })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.context().addCookies([{ name: 'fixture-admin', value: 'has-cookie', url: origin }])
  await page.addInitScript(() => {
    if (sessionStorage.getItem('fixture-seeded')) return
    sessionStorage.setItem('fixture-seeded', '1')
    sessionStorage.setItem('singverse-party', JSON.stringify({ token: 'old-token', sessionId: 'old', name: '原参与者', deviceName: '客厅电视' }))
  })

  let disconnected = false
  let rejoined = false
  let participantRevoked = false
  let failSamePreview = true
  let recoveringCommand = false
  const snapshots = []
  const previews = []
  const joins = []
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    assert.equal(request.headers().cookie, undefined)
    const send = (json, status = 200) => route.fulfill({ json, status })
    if (pathname.endsWith('/invitations/preview')) {
      assert.equal(request.headers().authorization, undefined)
      const { invitation } = request.postDataJSON()
      previews.push(invitation)
      if (invitation === 'expired') return send({ detail: '邀请已过期或刷新' }, 410)
      if (invitation === 'same') {
        if (failSamePreview) {
          failSamePreview = false
          return send({ detail: '邀请信息暂时无法读取' }, 503)
        }
        return send({ sessionId: 'old', deviceName: '客厅电视' })
      }
      if (invitation === 'slow-join') return send({ sessionId: 'stale', deviceName: '待加入的电视' })
      if (invitation === 'slow') {
        await slowPreview.promise
        return send({ sessionId: 'stale', deviceName: '迟到的电视' })
      }
      if (invitation === 'next-revoked') participantRevoked = true
      return send({ sessionId: 'next', deviceName: '新电视' })
    }
    if (pathname.endsWith('/party/join')) {
      assert.equal(request.headers().authorization, undefined)
      const input = request.postDataJSON()
      joins.push(input)
      if (input.invitation === 'slow-join') {
        await slowJoin.promise
        return send({ token: 'discarded-token', sessionId: 'stale', name: input.name })
      }
      if (input.invitation === 'same') {
        rejoined = true
        disconnected = false
        return send({ token: 'replacement-token', sessionId: 'old', name: input.name })
      }
      return send({ token: 'guest-token', sessionId: 'next', name: '新来宾' })
    }
    if (pathname.endsWith('/snapshot')) {
      const id = pathname.split('/').at(-2)
      snapshots.push({ id, waiting: searchParams.has('waitMs') })
      if (id === 'old') {
        assert.ok(['Bearer old-token', 'Bearer replacement-token'].includes(request.headers().authorization))
        if (request.headers().authorization === 'Bearer replacement-token') assert.equal(rejoined, true)
      } else assert.equal(request.headers().authorization, 'Bearer guest-token')
      if (id === 'old' && recoveringCommand && !searchParams.has('waitMs')) await commandRefresh.promise
      if (participantRevoked) return send({ detail: '参与权限已失效' }, 401)
      if (disconnected) return send({ detail: 'NAS 暂不可读' }, 503)
      if (searchParams.has('waitMs')) await setTimeout(120)
      return send({ id, revision: 1, stateRevision: 1, snapshotWaitMs: 120, actorId: 'guest', status: 'ACTIVE',
        host: false, queue: [], tvOnline: true, queuePolicy: 'FAIR', acceptingRequests: true, capabilities: [] })
    }
    if (pathname.endsWith('/favorites/ids')) return participantRevoked
      ? send({ detail: '参与权限已失效' }, 401) : send({ songIds: [], revision: 1 })
    if (pathname.endsWith('/library/classification-tags')) return send([])
    if (pathname.endsWith('/library/songs')) {
      return send({ items: [{ id: 'test-song', title: '旧场测试歌曲', artists: [] }], totalElements: 1 })
    }
    if (pathname.endsWith('/old/commands')) {
      assert.equal(request.headers().authorization, 'Bearer replacement-token')
      assert.equal(request.postDataJSON()?.songId, 'test-song')
      recoveringCommand = true
      return send({ detail: '旧场点歌请求暂时失败' }, 503)
    }
    return send({ detail: 'Unexpected fixture route' }, 404)
  })

  await page.goto(origin + '/party/')
  await page.getByRole('button', { name: '切换电视，当前客厅电视' }).waitFor()
  const snapshotMark = snapshots.length
  disconnected = true
  await page.getByText('NAS 暂不可读', { exact: true }).waitFor()
  await page.getByText('正在重连', { exact: true }).first().waitFor()
  disconnected = false
  await page.getByText('NAS 暂不可读', { exact: true }).waitFor({ state: 'hidden' })
  assert.ok(snapshots.slice(snapshotMark + 1).some(request => request.id === 'old' && !request.waiting))

  await page.evaluate(() => { history.replaceState(null, '', '#invite=same') })
  await page.reload()
  await page.getByText('邀请信息暂时无法读取', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('singverse-party'))?.token), 'old-token')
  const waitingForInvite = snapshots.length
  await setTimeout(1150)
  assert.equal(snapshots.length, waitingForInvite, 'The old TV must not be polled before matching the invitation')
  await page.getByRole('button', { name: '重新读取邀请', exact: true }).click()
  await page.getByRole('button', { name: '切换电视，当前客厅电视' }).waitFor()
  assert.deepEqual(previews, ['same', 'same'])
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('singverse-party')).token), 'old-token')
  assert.deepEqual(joins, [])

  disconnected = true
  await page.reload()
  await page.getByText('NAS 暂不可读', { exact: true }).waitFor()
  await page.getByRole('button', { name: '加入点歌', exact: true }).waitFor()
  assert.equal(await page.getByLabel('昵称').inputValue(), '原参与者')
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('singverse-party')).token), 'old-token')
  assert.deepEqual(joins, [], 'A temporary snapshot failure must not submit the verified invitation automatically')
  disconnected = false
  await page.getByRole('button', { name: '重新连接', exact: true }).click()
  await page.getByRole('button', { name: '切换电视，当前客厅电视' }).waitFor()
  assert.deepEqual(joins, [])

  disconnected = true
  await page.reload()
  await page.getByText('NAS 暂不可读', { exact: true }).waitFor()
  await page.getByLabel('昵称').fill('重新加入的亲友')
  await page.getByRole('button', { name: '加入点歌', exact: true }).click()
  await page.locator('main.layout').waitFor()
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('singverse-party')).token), 'replacement-token')
  assert.deepEqual(joins.splice(0), [{ invitation: 'same', name: '重新加入的亲友' }])

  const failedOldCommand = page.getByText('旧场点歌请求暂时失败', { exact: true })
  const isCommandRefresh = request => {
    const url = new URL(request.url())
    return url.pathname.endsWith('/old/snapshot') && !url.searchParams.has('waitMs')
  }
  await Promise.all([
    page.waitForRequest(isCommandRefresh),
    page.getByRole('button', { name: '点歌 旧场测试歌曲', exact: true }).click(),
  ])
  await failedOldCommand.waitFor()
  await Promise.all([
    page.waitForEvent('requestfailed', isCommandRefresh),
    page.evaluate(() => { location.hash = 'invite=after-failed-command' }),
  ])
  await page.getByText('新电视', { exact: true }).waitFor()
  commandRefresh.resolve()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await failedOldCommand.count(), 0, 'A failed command from the old room must not overwrite the new invitation')
  assert.equal(await page.getByRole('button', { name: '重试原请求' }).count(), 0)

  await page.evaluate(() => { location.hash = 'invite=expired' })
  await page.getByText('邀请已过期或刷新', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => sessionStorage.getItem('singverse-party')), null)
  const oldCount = snapshots.filter(request => request.id === 'old').length
  await Promise.all([
    page.waitForRequest(request => request.postDataJSON()?.invitation === 'slow'),
    page.evaluate(() => { location.hash = 'invite=slow' }),
  ])
  await page.evaluate(() => { location.hash = 'invite=next' })
  await page.getByText('新电视', { exact: true }).waitFor()
  slowPreview.resolve()
  assert.deepEqual(previews, ['same', 'same', 'same', 'same', 'after-failed-command', 'expired', 'slow', 'next'])
  assert.deepEqual(joins, [])

  await page.evaluate(() => { location.hash = 'invite=slow-join' })
  await page.getByText('待加入的电视', { exact: true }).waitFor()
  await page.getByLabel('昵称').fill('切换邀请前的昵称')
  await Promise.all([
    page.waitForRequest(request => request.url().endsWith('/party/join') && request.postDataJSON()?.invitation === 'slow-join'),
    page.getByRole('button', { name: '加入点歌' }).click(),
  ])
  await page.evaluate(() => { location.hash = 'invite=next' })
  await page.getByText('新电视', { exact: true }).waitFor()
  slowJoin.resolve()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await page.evaluate(() => sessionStorage.getItem('singverse-party')), null)
  assert.equal(await page.locator('main.layout').count(), 0)
  await page.getByLabel('昵称').fill('新来宾')
  await page.getByRole('button', { name: '加入点歌' }).click()
  await page.locator('main.layout').waitFor()
  assert.deepEqual(joins, [{ invitation: 'slow-join', name: '切换邀请前的昵称' }, { invitation: 'next', name: '新来宾' }])
  assert.equal(snapshots.filter(request => request.id === 'old').length, oldCount)
  assert.ok(snapshots.some(request => request.id === 'next'))
  assert.equal(await page.getByText('迟到的电视', { exact: true }).count(), 0)

  await page.evaluate(() => { location.hash = 'invite=next-revoked' })
  await page.getByText('参与权限已失效，请重新扫描电视二维码。', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => sessionStorage.getItem('singverse-party')), null)
  assert.equal(await page.getByRole('button', { name: '加入点歌', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '重新连接', exact: true }).count(), 0)
  assert.equal(joins.length, 2)

  const newCount = snapshots.filter(request => request.id === 'next').length
  await page.evaluate(() => { history.replaceState(null, '', '#invite=expired') })
  await page.reload()
  await page.getByText('邀请已过期或刷新', { exact: true }).waitFor()
  await setTimeout(1150)
  assert.equal(await page.evaluate(() => sessionStorage.getItem('singverse-party')), null)
  assert.equal(await page.locator('main.layout').count(), 0)
  assert.equal(snapshots.filter(request => request.id === 'next').length, newCount)
  assert.deepEqual(errors, [])
  console.log('PASS Party: transient reconnect, explicit same-room rejoin, and isolation of revoked participants, late invitations and failed commands')
} finally {
  commandRefresh.resolve()
  slowPreview.resolve()
  slowJoin.resolve()
  await browser?.close()
  await server.close()
}
