import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const gib = 1024 ** 3
const base = '/api/v1/transcoding/cache'
const date = '2026-11-25T02:00:00.000Z'
const recent = { id: 'cache', title: '近期歌曲', songId: 'song/one', artist: '验收歌手', mediaType: 'VIDEO', bytes: 1000, cachedBytes: 1000, residueBytes: 500, sourceBytes: 2000, createdAt: date, lastAccessAt: date, hits: 7, leased: false, pinned: false, pinRevision: 3, protectionReasons: ['RECENT_PLAY'], target: { mode: 'ORIGINAL' }, lifecycle: 'WARM', score: .75 }
const leased = { ...recent, id: 'leased', title: '播放中歌曲', songId: 'leased', leased: true, protectionReasons: ['PLAYING', 'PREFETCH'] }
const pinned = { title: '固定未缓存的歌曲', artist: '验收歌手', songId: 'no-copy', pinned: true, revision: 4, hasCache: false }
const job = { id: 'cleanup', state: 'RUNNING', removed: 0, skipped: 1, failed: 0, freedBytes: 0, usageBeforeBytes: gib, usageAfterBytes: gib, targetBytes: gib / 2, targetReached: false, spaceInsufficient: false, shortfallBytes: 0, skippedByReason: { PLAYING: 1 }, errors: [] }

async function mockApi(page) {
  const fixture = {
    pins: [pinned], pinWrites: [], requests: [], saves: [], activeCleanupLookups: 0, externalCancellations: 0,
    pagesRead: [], pinPagesRead: [],
    settings: { maxBytes: 10 * gib, policy: 'HYBRID', ttlHours: 72, revision: 2, highWatermarkPercent: 90, lowWatermarkPercent: 75 },
    cleanupState: 'RUNNING', jobReads: 0, usageReady: false,
  }
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const send = (json, status = 200) => route.fulfill({ json, status })
    if (method !== 'GET') assert.equal(request.headers()['x-csrf-token'], 'test-csrf')
    switch (url.pathname) {
      case '/api/v1/auth/session': return send({ username: 'test-admin', mfaEnabled: true, defaultPassword: false, recoveryCodesRemaining: 0 })
      case '/api/v1/auth/csrf': return send({ token: 'test-csrf' })
      case '/api/v1/background-tasks': {
        if (url.searchParams.get('type') !== 'CACHE_CLEANUP') return send({ items: [], totalElements: 0 })
        assert.equal(url.searchParams.get('view'), 'ACTIVE')
        fixture.activeCleanupLookups++
        if (fixture.activeCleanupLookups === 1) return send({ detail: '后台清理任务列表暂不可用' }, 503)
        return send({ items: [{ id: 'background-task-id', type: 'CACHE_CLEANUP', businessId: 'other-window-cleanup' }], totalElements: 1 })
      }
      case base: {
        if (fixture.cacheError) return send({ detail: fixture.cacheError }, 503)
        const page = Number(url.searchParams.get('page'))
        fixture.pagesRead.push(page)
        if (page === fixture.failedCachePage) return send({ detail: '该页缓存暂不可读取' }, 503)
        return send({
          settings: fixture.settings, usageBytes: fixture.cacheUsage ?? gib, reservedBytes: gib / 2, usageReady: fixture.usageReady,
          items: fixture.cachePages ? fixture.cachePages[page] ?? [] : [recent, leased], page, size: 20,
          entryCount: fixture.cacheTotal ?? 2, totalElements: fixture.cacheTotal ?? 2,
        })
      }
      case base + '/settings': {
        fixture.saves.push(request.postDataJSON())
        if (fixture.saves.length === 1) {
          fixture.settings = { ...fixture.settings, revision: 3 }
          return send({ detail: '版本已更新，请重新读取设置' }, 409)
        }
        fixture.settings = { ...fixture.saves.at(-1), revision: fixture.settings.revision + 1 }
        return send(fixture.settings)
      }
      case base + '/pins': {
        const page = Number(url.searchParams.get('page'))
        fixture.pinPagesRead.push(page)
        if (page === fixture.failedPinPage) return send({ detail: '该页固定歌曲暂不可读取' }, 503)
        return send({ items: fixture.pinPages ? fixture.pinPages[page] ?? [] : fixture.pins, size: 20, page, totalElements: fixture.pinTotal ?? fixture.pins.length })
      }
      case base + '/songs/no-copy/pin':
        fixture.pinWrites.push(request.postDataJSON())
        fixture.pins = []
        return send({ pinned: false, revision: 5 })
      case base + '/cleanup-jobs': {
        const input = request.postDataJSON()
        fixture.requests.push(input)
        if (fixture.externalCleanup) return send({ detail: '已有缓存清理任务正在执行' }, 409)
        if (input.entryId === 'last-page') {
          fixture.cacheTotal = 40
          fixture.cacheUsage = gib / 2
          fixture.cachePages[2] = []
          return send({ ...job, id: 'last-page-cleanup', mode: 'DELETE', state: 'SUCCEEDED', removed: 1 }, 202)
        }
        return send(job, 202)
      }
      case base + '/cleanup-jobs/other-window-cleanup':
        if (fixture.externalDetailFails) {
          fixture.externalDetailFails = false
          return send({ detail: '其他窗口清理进度暂不可用' }, 503)
        }
        return send({ ...job, id: 'other-window-cleanup', mode: 'POLICY', state: fixture.externalCleanup ? 'QUEUED' : 'CANCELLED' })
      case base + '/cleanup-jobs/other-window-cleanup/cancel':
        fixture.externalCancellations++
        fixture.externalCleanup = false
        return send({ ...job, id: 'other-window-cleanup', mode: 'POLICY', state: 'CANCELLING' })
      case base + '/cleanup-jobs/cleanup':
        fixture.jobReads++
        if (fixture.jobMissing) return send({ detail: '清理任务不存在' }, 404)
        if (fixture.jobReadError) return send({ detail: fixture.jobReadError }, 503)
        if (fixture.reportRunningAfterCancel) {
          fixture.reportRunningAfterCancel = false
          return send({ ...job, removed: 1, state: 'RUNNING' })
        }
        return send({ ...job, state: fixture.cleanupState })
      case base + '/cleanup-jobs/cleanup/cancel':
        fixture.cleanupState = 'CANCELLED'
        fixture.reportRunningAfterCancel = true
        return send({ ...job, state: 'CANCELLING' })
      case base + '/cleanup-jobs/history':
        return send({ ...job, id: 'history', state: 'SUCCEEDED', targetReached: true })
      case base + '/cleanup-jobs/history-second':
        if (fixture.secondHistoryUnavailable) return send({ detail: '另一条清理回执暂不可读' }, 503)
        return send({ ...job, id: 'history-second', state: 'SUCCEEDED', removed: 2, skipped: 2, skippedByReason: { PINNED: 2 }, targetReached: true })
      default: return send({ detail: 'Fixture route unavailable' }, 404)
    }
  })
  return fixture
}

const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync)
const server = await createServer({ root, server: { port: 0 } })
let browser
let page
const errors = []
try {
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ executablePath: chrome })
  page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(7000)
  const fixture = await mockApi(page)
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const dialog = title => page.getByRole('dialog', { name: title, exact: true })
  await page.goto(origin + '/admin/#/library/cache')
  await page.getByText('正在计算…').waitFor()
  await page.getByText('预留 512 MiB').waitFor()
  assert.equal(await button('清理缓存').isDisabled(), true)
  assert.equal(await page.getByRole('progressbar', { name: '缓存容量使用比例' }).getAttribute('value'), null)
  fixture.usageReady = true
  await button('刷新列表').click()
  const recentRow = page.locator('[data-cache-id="cache"]')
  await recentRow.getByText('部分已缓存 50%', { exact: true }).waitFor()
  await recentRow.getByText(/另有残留占用/).waitFor()
  assert.equal(await button('删除播放中歌曲的缓存').isDisabled(), true)
  const recentDetails = button('查看近期歌曲的缓存详情')
  const detailsId = await recentDetails.getAttribute('aria-controls')
  const recentRegion = page.locator(`#${detailsId}`)
  await recentRegion.waitFor({ state: 'attached' })
  assert.equal(await recentRegion.isVisible(), false)
  await recentDetails.focus()
  await page.keyboard.press('Enter')
  await recentRegion.getByText(/WebDAV 原片 \/ 已缓存/).waitFor()
  assert.equal(await recentRegion.isVisible(), true)
  await page.keyboard.press('Enter')
  await recentRegion.waitFor({ state: 'hidden' })
  assert.equal(await recentRegion.count(), 1)
  assert.equal(await page.getByRole('searchbox', { name: '查找当前页歌曲或歌手' }).getAttribute('aria-controls'), 'cache-list-panel')
  assert.equal(await page.getByRole('combobox', { name: '筛选当前页缓存类型' }).getAttribute('aria-controls'), 'cache-list-panel')
  assert.equal(await page.locator('img[src="/api/v1/metadata/songs/song%2Fone/cover?variant=thumbnail"]').count() > 0 || await page.getByRole('img', { name: '暂无歌曲封面' }).count() > 0, true)

  fixture.cacheError = '同一页缓存暂不可读取'
  await button('刷新列表').click()
  await page.getByRole('alert').filter({ hasText: fixture.cacheError }).waitFor()
  await recentRow.waitFor()
  const staleResults = page.getByText('当前显示上次读取的缓存明细。', { exact: true })
  await staleResults.waitFor()
  assert.equal(await button('固定近期歌曲的缓存').isDisabled(), true)
  assert.equal(await button('删除近期歌曲的缓存').isDisabled(), true)
  assert.equal(await button('清理缓存').isDisabled(), true)
  const cacheSearch = page.getByRole('searchbox', { name: '查找当前页歌曲或歌手' })
  await cacheSearch.fill('近期')
  assert.equal(await page.locator('[data-cache-id="leased"]').count(), 0)
  await recentDetails.click()
  await recentRegion.getByText(/WebDAV 原片 \/ 已缓存/).waitFor()
  await cacheSearch.fill('')
  fixture.cacheError = undefined
  await button('重试读取缓存明细').click()
  await staleResults.waitFor({ state: 'hidden' })
  await button('固定近期歌曲的缓存').waitFor()
  assert.equal(await button('固定近期歌曲的缓存').isEnabled(), true)

  await button('缓存设置').click()
  const capacity = page.getByLabel('容量上限（GiB）')
  const highWatermark = page.getByLabel('触发水位（%）')
  const lowWatermark = page.getByLabel('目标水位（%）')
  await lowWatermark.fill('91')
  const settingsValidation = page.getByRole('alert').filter({ hasText: '低水位必须小于高水位' })
  await settingsValidation.waitFor()
  const settingsValidationId = await settingsValidation.getAttribute('id')
  assert.equal(await highWatermark.getAttribute('aria-describedby'), settingsValidationId)
  assert.equal(await lowWatermark.getAttribute('aria-describedby'), settingsValidationId)
  assert.equal(await button('保存设置').isDisabled(), true)
  await lowWatermark.fill('75')
  await settingsValidation.waitFor({ state: 'hidden' })
  assert.equal(await lowWatermark.getAttribute('aria-describedby'), null)
  await capacity.fill('12')
  await button('缓存设置').click()
  await button('继续编辑', dialog('有未保存的设置')).click()
  await button('缓存设置').and(page.locator(':focus')).waitFor()
  assert.equal(await capacity.inputValue(), '12')
  await page.evaluate(() => { location.hash = '#/overview' })
  await button('继续编辑', dialog('有未保存的设置')).click()
  assert.equal(new URL(page.url()).hash, '#/library/cache')
  assert.equal(await capacity.inputValue(), '12')
  await button('保存设置').click()
  await page.getByText('版本已更新，请重新读取设置').waitFor()
  assert.equal(await capacity.inputValue(), '12')
  assert.equal(await button('保存设置').isDisabled(), true)
  await button('重新读取设置').click()
  await button('放弃修改', dialog('有未保存的设置')).click()
  await page.waitForFunction(() => document.querySelector('#cache-capacity')?.value === '10')
  await capacity.fill('12')
  await page.getByRole('form', { name: '缓存设置' }).getByRole('combobox', { name: '回收策略' }).selectOption('MANUAL')
  assert.equal(await button('按策略回收').isEnabled(), true)
  await button('保存设置').click()
  await page.getByText('缓存设置已保存').waitFor()
  assert.equal(fixture.saves.at(-1).revision, 3)
  assert.equal(fixture.saves.at(-1).maxBytes, 12 * gib)
  await button('按策略回收').waitFor()
  assert.equal(await button('按策略回收').isDisabled(), true)
  assert.equal(await button('清理缓存').isEnabled(), true)
  console.log('OK 缓存真实容量、未知统计与原片完整度、设置草稿和修订冲突')

  await page.getByRole('tab', { name: '缓存明细', exact: true }).focus()
  await page.keyboard.press('ArrowRight')
  await page.getByText('尚无缓存', { exact: true }).waitFor()
  assert.equal(await page.getByRole('searchbox', { name: '查找当前页固定歌曲' }).getAttribute('aria-controls'), 'cache-pins-panel')
  await button('取消固定固定未缓存的歌曲').click()
  await button('取消固定', dialog('取消固定')).click()
  await page.getByText('尚未固定歌曲').waitFor()
  assert.deepEqual(fixture.pinWrites, [{ pinned: false, revision: 4 }])
  await button('查看缓存明细').click()
  const deleteRecent = button('删除近期歌曲的缓存')
  await deleteRecent.focus()
  await page.keyboard.press('Enter')
  const recentDialog = dialog('覆盖近期保护并删除？')
  await recentDialog.getByRole('checkbox').check()
  await button('保留缓存', recentDialog).click()
  await recentDialog.waitFor({ state: 'hidden' })
  await deleteRecent.and(page.locator(':focus')).waitFor()
  assert.deepEqual(fixture.requests, [])
  await page.keyboard.press('Enter')
  assert.equal(await recentDialog.getByRole('checkbox').isChecked(), false)
  assert.equal(await button('覆盖保护并删除', recentDialog).isDisabled(), true)
  await recentDialog.getByRole('checkbox').focus()
  await page.keyboard.press('Escape')
  await recentDialog.waitFor({ state: 'hidden' })
  await deleteRecent.and(page.locator(':focus')).waitFor()
  assert.deepEqual(fixture.requests, [])
  await page.keyboard.press('Enter')
  await recentDialog.getByRole('checkbox').check()
  await button('覆盖保护并删除', recentDialog).click()
  await page.getByRole('heading', { name: '正在清理' }).waitFor()
  assert.deepEqual(fixture.requests, [{ mode: 'DELETE', entryId: 'cache', confirmRecent: true }])
  await page.goto(origin + '/admin/#/library/cache?job=history')
  await page.getByRole('heading', { name: '清理完成' }).waitFor()
  const jobDetails = button('任务详情')
  await jobDetails.click()
  await page.getByText('正在播放：1 份', { exact: true }).waitFor()
  fixture.secondHistoryUnavailable = true
  await page.goto(origin + '/admin/#/library/cache?job=history-second')
  await page.getByRole('alert').getByText('另一条清理回执暂不可读').waitFor()
  assert.equal(await page.getByText('正在播放：1 份', { exact: true }).count(), 0)
  fixture.secondHistoryUnavailable = false
  await button('重试读取进度').click()
  await page.getByText(/已清理 2 份缓存/).waitFor()
  assert.equal(await jobDetails.getAttribute('aria-expanded'), 'true')
  await page.getByText('已固定：2 份', { exact: true }).waitFor()
  await page.goBack()
  await page.waitForURL('**/#/library/cache?job=history')
  await page.getByText('正在播放：1 份', { exact: true }).waitFor()
  await jobDetails.click()
  await page.goForward()
  await page.waitForURL('**/#/library/cache?job=history-second')
  await page.getByText(/已清理 2 份缓存/).waitFor()
  assert.equal(await jobDetails.getAttribute('aria-expanded'), 'false')
  assert.equal(await page.evaluate(() => sessionStorage.getItem('singverse.cache.cleanup')), 'cleanup')
  await page.goto(origin + '/admin/#/library/cache')
  await page.getByRole('heading', { name: '正在清理' }).waitFor()
  fixture.cacheError = '缓存目录不可读取'
  fixture.jobReadError = '清理进度暂不可读取'
  await page.reload()
  await page.getByText('缓存目录不可读取', { exact: true }).waitFor()
  await page.getByText('清理进度暂不可读取', { exact: false }).waitFor()
  fixture.jobReadError = undefined
  await button('重试读取进度').click()
  await page.getByRole('heading', { name: '正在清理' }).waitFor()
  fixture.cacheError = undefined
  await button('重试').click()
  await page.getByRole('heading', { name: '缓存占用' }).waitFor()
  assert.equal(await button('清理缓存').isDisabled(), true)
  await button('取消清理').click()
  await page.getByRole('heading', { name: '正在取消' }).waitFor()
  await page.getByText(/已清理 1 份缓存/).waitFor()
  assert.equal(await page.getByRole('heading', { name: '正在取消' }).isVisible(), true)
  assert.equal(await button('取消清理').isDisabled(), true)
  await page.getByRole('heading', { name: '清理已取消' }).waitFor()
  await button('任务详情').click()
  await page.getByText('未达到目标水位，当前仍有可用缓存空间。').waitFor()
  await page.getByText('正在播放：1 份').waitFor()
  assert.ok(fixture.jobReads >= 2)
  console.log('OK 缓存固定、近期保护确认、历史任务与失败恢复、取消期间防止状态倒退')

  const partial = { ...recent, id: 'last-page', songId: 'final-song', title: '末页缓存', complete: false, cachedBytes: 2000, sourceBytes: 2000, protectionReasons: [] }
  const middle = { ...recent, id: 'middle-page', songId: 'middle-song', title: '中间页缓存', protectionReasons: [] }
  fixture.cachePages = [[recent, leased], [middle], [partial]]
  fixture.cacheTotal = 41
  fixture.pinPages = [[pinned], [], [{ ...pinned, songId: 'last-pin', title: '末页固定歌曲' }]]
  fixture.pinTotal = 42
  await button('刷新列表').click()
  const cachePages = page.getByRole('navigation', { name: '缓存分页' })
  fixture.failedCachePage = 2
  await button('第 3 页', cachePages).click()
  await page.getByRole('alert').filter({ hasText: '该页缓存暂不可读取' }).waitFor()
  assert.equal(await button('删除近期歌曲的缓存').count(), 0)
  assert.equal(await button('固定近期歌曲的缓存').count(), 0)
  assert.equal(await button('清理缓存').isDisabled(), true)
  fixture.failedCachePage = undefined
  await button('重试读取缓存明细').click()
  await page.getByText('部分已缓存', { exact: true }).waitFor()
  assert.equal(await page.getByText('已完整缓存', { exact: true }).count(), 0)
  assert.equal(fixture.pagesRead.at(-1), 2)
  const pinsTab = page.getByRole('tab', { name: '固定歌曲' })
  await pinsTab.click()
  await button('刷新固定歌曲').click()
  const pinPages = page.getByRole('navigation', { name: '固定歌曲分页' })
  await button('第 3 页', pinPages).click()
  await page.getByText('末页固定歌曲', { exact: true }).waitFor()
  assert.equal(fixture.pinPagesRead.at(-1), 2)
  fixture.pinTotal = 21
  fixture.pinPages[1] = [{ ...pinned, songId: 'middle-pin', title: '中间页固定歌曲' }]
  fixture.pinPages[2] = []
  const pinReadsBeforeRefresh = fixture.pinPagesRead.length
  fixture.failedPinPage = 1
  try {
    await button('刷新固定歌曲').click()
    await page.getByRole('alert').filter({ hasText: '该页固定歌曲暂不可读取' }).waitFor()
    assert.deepEqual(fixture.pinPagesRead.slice(pinReadsBeforeRefresh), [2, 1])
    assert.equal(await button('第 3 页', pinPages).count(), 0, 'The accepted pin count must remove the page that no longer exists')
    await pinsTab.getByText('21 首', { exact: true }).waitFor()
    assert.equal(await page.getByText('末页固定歌曲', { exact: true }).count(), 0)
  } finally { fixture.failedPinPage = undefined }
  await button('重试读取固定').click()
  await page.getByText('中间页固定歌曲', { exact: true }).waitFor()
  assert.equal(fixture.pinPagesRead.at(-1), 1)
  assert.equal(await button('第 2 页', pinPages).getAttribute('aria-current'), 'page')
  await page.getByRole('tab', { name: '缓存明细' }).click()
  fixture.externalCleanup = true
  fixture.externalDetailFails = true
  const submissions = fixture.requests.length
  await button('清理缓存').click()
  await button('开始清理', dialog('清理缓存')).click()
  await page.getByText('后台清理任务列表暂不可用').waitFor()
  assert.equal(await button('清理缓存').isDisabled(), true)
  await button('重试读取进度').click()
  await page.getByText('其他窗口清理进度暂不可用').waitFor()
  assert.equal(await button('清理缓存').isDisabled(), true)
  await button('重试读取进度').click()
  await page.getByRole('heading', { name: '等待清理' }).waitFor()
  assert.equal(fixture.activeCleanupLookups, 2)
  assert.equal(fixture.requests.length, submissions + 1)
  assert.equal(await page.evaluate(() => sessionStorage.getItem('singverse.cache.cleanup')), 'other-window-cleanup')
  await button('取消清理').click()
  await page.getByRole('heading', { name: '正在取消' }).waitFor()
  await page.getByRole('heading', { name: '清理已取消' }).waitFor()
  await page.getByText('末页缓存', { exact: true }).waitFor()
  assert.equal(fixture.externalCancellations, 1)
  assert.equal(await button('第 3 页', cachePages).getAttribute('aria-current'), 'page')
  assert.equal(fixture.pagesRead.at(-1), 2)
  console.log('OK 跨窗口缓存清理冲突、重试读取现有任务、取消及保留分页')

  const readsBeforeDelete = fixture.pagesRead.length
  await button('删除末页缓存的缓存').click()
  fixture.failedCachePage = 1
  try {
    await button('删除缓存', dialog('删除“末页缓存”的缓存')).click()
    await page.getByRole('alert').filter({ hasText: '该页缓存暂不可读取' }).waitFor()
    assert.deepEqual(fixture.pagesRead.slice(readsBeforeDelete), [2, 1])
    assert.equal(await button('第 3 页', cachePages).count(), 0, 'The accepted list snapshot has already removed the last page')
    await page.getByRole('tab', { name: '缓存明细' }).getByText('40 份', { exact: true }).waitFor()
    await page.getByRole('region', { name: '缓存占用', exact: true }).getByText('512 MiB', { exact: true }).waitFor()
    assert.equal(await page.getByText('末页缓存', { exact: true }).count(), 0)
    assert.equal(await button('清理缓存').isDisabled(), true)
  } finally { fixture.failedCachePage = undefined }
  await button('重试读取缓存明细').click()
  await page.getByText('中间页缓存', { exact: true }).waitFor()
  assert.equal(fixture.pagesRead.at(-1), 1)
  assert.deepEqual(fixture.requests.at(-1), { mode: 'DELETE', entryId: 'last-page' })
  assert.equal(await button('第 2 页', cachePages).getAttribute('aria-current'), 'page')
  assert.equal(await page.getByText(/未达到目标水位/).count(), 0)
  await button('删除中间页缓存的缓存').click()
  const pendingDelete = dialog('删除“中间页缓存”的缓存')
  fixture.cachePages[1] = [{ ...middle, pinned: true, protectionReasons: ['PINNED'] }]
  await page.evaluate(() => { location.hash = '#/library/cache?job=history' })
  await page.waitForFunction(() => document.querySelector('[data-cache-id="middle-page"]')?.textContent?.includes('已固定'))
  const requestsBeforeConfirmation = fixture.requests.length
  await button('删除缓存', pendingDelete).click()
  await page.getByText('缓存状态或保护已变化，请刷新列表后重新确认。', { exact: true }).waitFor()
  assert.equal(fixture.requests.length, requestsBeforeConfirmation)
  await page.evaluate(() => { location.hash = '#/library/cache' })
  await button('任务详情').waitFor({ state: 'hidden' })

  fixture.cleanupState = 'RUNNING'
  await page.evaluate(() => { location.hash = '#/library/cache?job=cleanup' })
  await page.getByRole('heading', { name: '正在清理' }).waitFor()
  fixture.jobMissing = true
  await page.getByRole('alert').filter({ hasText: '清理任务不存在' }).waitFor()
  assert.equal(await page.getByRole('heading', { name: '正在清理' }).count(), 0)
  assert.equal(await button('取消清理').count(), 0)
  assert.equal(await button('清理缓存').isEnabled(), true)
  assert.equal(await page.evaluate(() => sessionStorage.getItem('singverse.cache.cleanup')), null)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  assert.deepEqual(errors, [])
  console.log('OK 原片完整度、分页失败恢复、删除末页退页、历史离开与任务记录过期')

  page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(7000)
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('站点存储不可用', 'SecurityError') } })
  })
  const withoutStorage = await mockApi(page)
  withoutStorage.usageReady = true
  await page.goto(origin + '/admin/#/library/cache?job=cleanup')
  await page.getByRole('heading', { name: '正在清理' }).waitFor()
  await page.getByRole('heading', { name: '缓存占用' }).waitFor()
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === base + '/cleanup-jobs/cleanup'),
    page.evaluate(() => { location.hash = '#/library/cache' }),
  ])
  assert.equal(await button('清理缓存').isDisabled(), true)
  await button('取消清理').click()
  await page.getByRole('heading', { name: '清理已取消' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('OK 浏览器存储不可用时留在缓存页仍可跟踪和取消当前清理')

  page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(7000)
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    Object.defineProperty(window, 'navigation', { configurable: true, value: undefined })
  })
  const legacyHistory = await mockApi(page)
  legacyHistory.usageReady = true
  await page.goto(origin + '/admin/#/library/cache')
  await button('缓存设置').click()
  const oldBrowserCapacity = page.getByLabel('容量上限（GiB）')
  await oldBrowserCapacity.fill('12')
  await page.evaluate(() => { location.hash = '#/overview?days=7#charts' })
  const unsaved = dialog('有未保存的设置')
  await button('继续编辑', unsaved).click()
  assert.equal(new URL(page.url()).hash, '#/library/cache')
  assert.equal(await oldBrowserCapacity.inputValue(), '12')
  assert.deepEqual(legacyHistory.saves, [])
  await page.evaluate(() => { location.hash = '#/overview?days=7#charts' })
  await button('放弃修改', unsaved).click()
  await page.getByRole('heading', { name: '曲库概览' }).waitFor()
  assert.equal(new URL(page.url()).hash, '#/overview?days=7#charts')
  assert.deepEqual(legacyHistory.saves, [])
  await page.goBack()
  await page.getByRole('heading', { name: '存储与缓存', exact: true }).waitFor()
  await button('缓存设置').click()
  assert.equal(await oldBrowserCapacity.inputValue(), '10')
  await page.goForward()
  await page.getByRole('heading', { name: '曲库概览' }).waitFor()
  await page.evaluate(() => { location.replace('#/library/cache') })
  await page.getByRole('heading', { name: '存储与缓存', exact: true }).waitFor()
  await button('缓存设置').click()
  await oldBrowserCapacity.fill('13')
  const entries = await page.evaluate(() => history.length)
  await page.evaluate(() => { location.replace('#/overview?days=14#charts') })
  await button('继续编辑', unsaved).click()
  assert.equal(await oldBrowserCapacity.inputValue(), '13')
  assert.equal(new URL(page.url()).hash, '#/library/cache')
  await page.evaluate(() => { location.replace('#/overview?days=14#charts') })
  await button('放弃修改', unsaved).click()
  await page.getByRole('heading', { name: '曲库概览' }).waitFor()
  assert.equal(new URL(page.url()).hash, '#/overview?days=14#charts')
  assert.equal(await page.evaluate(() => history.length), entries)

  const earlierCache = '#/library/cache?from=bookmark#settings'
  const forwardOverview = '#/overview?days=30#charts'
  for (const hash of [earlierCache, forwardOverview, '#/overview?days=90#charts']) {
    await page.evaluate(next => { location.hash = next }, hash)
    await page.waitForURL(url => url.hash === hash)
    await page.getByRole('heading', { name: hash.startsWith('#/library/cache') ? '存储与缓存' : '曲库概览', exact: true }).waitFor()
  }
  await page.goBack()
  await page.waitForURL(url => url.hash === forwardOverview)
  await page.goBack()
  await page.waitForURL(url => url.hash === earlierCache)
  await button('缓存设置').click()
  await oldBrowserCapacity.fill('14')
  await page.evaluate(() => { location.replace('#/overview?from=middle#charts') })
  await button('继续编辑', unsaved).click()
  assert.equal(new URL(page.url()).hash, earlierCache, 'Canceling a replacement in the middle of history must keep the current bookmark')
  assert.equal(await oldBrowserCapacity.inputValue(), '14')
  await page.goForward()
  await button('放弃修改', unsaved).click()
  await page.waitForURL(url => url.hash === forwardOverview)
  await page.getByRole('heading', { name: '曲库概览', exact: true }).waitFor()
  assert.deepEqual(legacyHistory.saves, [])
  assert.deepEqual(errors, [])
  console.log('OK 无 Navigation API 时，旧书签仍可保护缓存草稿、替换书签和后退')
} catch (error) {
  console.error('Browser errors:', errors)
  console.error('Page:', await page?.locator('body').innerText())
  throw error
} finally {
  await browser?.close()
  await server.close()
}
