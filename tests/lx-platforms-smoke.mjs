import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const date = '2026-11-25T02:00:00.000Z'
const source = { id: 'source', name: '验收音源', version: '2.0', environment: 'mobile', active: true, capabilities: { wy: ['flac', '128k'], tx: ['128k'] }, createdAt: date }
const savedSource = { ...source, id: 'saved-source', name: '以前保存的音源', capabilities: { wy: ['128k'] } }
const track = { id: 'original-encoded-id', title: '\\u591c\\u6b4c &amp; 现场', artists: ['验收歌手'], platform: 'wy', album: '验收专辑', durationMs: 180000, coverUrl: '', inLibrary: false, downloading: false, songId: null }
const secondTrack = { ...track, id: 'qq-track', platform: 'tx', title: '雨天' }
const nextTrack = { ...track, id: 'next-track', title: '下一页歌曲' }
const qishuiTrack = { ...track, id: 'qishui-track', platform: 'qs', title: '汽水歌曲', coverUrl: '/api/v1/lx-downloads/unavailable-artwork' }
const recoveryArtwork = '/api/v1/lx-downloads/covers/' + 'a'.repeat(64)
const secondArtwork = '/api/v1/lx-downloads/covers/' + 'b'.repeat(64)
const artworkPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aMroAAAAASUVORK5CYII=', 'base64')
const batch = { id: 'download-batch', name: '验收下载批次', sourceId: 'local', path: '/verified-downloads', scriptId: 'source', quality: '128k', status: 'RUNNING', createdAt: date, updatedAt: date, counts: { DOWNLOADING: 1 }, total: 1 }
const archive = { ...batch, id: 'old-batch', name: '以前的下载批次', path: '/archived-downloads', status: 'COMPLETED', counts: { SUCCESS: 1 } }
const secondPageBatch = { ...archive, id: 'second-page-batch', name: '第二页下载批次' }
const retryBatch = { ...batch, id: 'retry-batch', name: '验收下载批次 · 重试', path: '/another-downloads', scriptId: 'other-source' }
const metadata = { enabled: true, providers: ['NETEASE', 'QQ'], autoApply: false, threshold: .8 }
const paths = {
  search: '/api/v1/lx-downloads/catalog/search',
  preview: '/api/v1/lx-downloads/catalog/preview',
  batches: '/api/v1/lx-downloads/batches',
  settings: '/api/v1/metadata/settings',
}

async function mockApi(page) {
  const fixture = { searches: [], previews: [], creates: [], settings: [], sources: [], targets: [], targetPages: [], cancelled: 0, retried: 0, targetReady: false, activated: false, bufferStatus: 'RUNNING', activeSource: source }
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const send = (json, status = 200) => route.fulfill({ json, status })
    if (['PUT', 'POST', 'DELETE'].includes(method)) assert.equal(request.headers()['x-csrf-token'], 'test-csrf')
    switch (url.pathname) {
      case '/api/v1/auth/session':
        return send({ username: 'test-admin', mfaEnabled: true, defaultPassword: false, recoveryCodesRemaining: 0 })
      case '/api/v1/auth/csrf':
        return send({ token: 'test-csrf' })
      case '/api/v1/background-tasks':
        if (url.searchParams.get('type') === 'METADATA') {
          assert.deepEqual(Object.fromEntries(url.searchParams), { view: 'ACTIVE', page: '0', size: '1', type: 'METADATA', status: 'RUNNING' })
          fixture.runningBatchReads = (fixture.runningBatchReads ?? 0) + 1
          if (fixture.batchReadError) return send({ detail: '任务读取暂时失败' }, 503)
          const running = fixture.noBatch ? [] : [{ type: 'METADATA', status: 'RUNNING', businessId: 'restarted-older-batch' }]
          return send({ items: running, page: 0, size: 1, totalElements: running.length })
        }
        return send({ items: [], totalElements: 0 })
      case paths.settings:
        if (method === 'GET') {
          fixture.settingsReads = (fixture.settingsReads ?? 0) + 1
          return fixture.metadataReadError ? send({ detail: '音乐平台暂不可读' }, 503) : send(fixture.savedSettings ?? metadata)
        }
        fixture.settings.push(request.postDataJSON())
        if (fixture.settings.length === 1) return send({ detail: '保存暂时失败' }, 503)
        fixture.savedSettings = { ...fixture.settings.at(-1), ...fixture.settingsReceipt }
        fixture.settingsReceipt = undefined
        if (fixture.dropSettingsReceipt) {
          fixture.dropSettingsReceipt = false
          fixture.noBatch = true
          return route.abort('failed')
        }
        return send(fixture.savedSettings)
      case '/api/v1/metadata/batches/latest':
        fixture.latestReads = (fixture.latestReads ?? 0) + 1
        if (fixture.latestStatus) return send({ id: 'latest-metadata-batch', status: fixture.latestStatus })
        if (fixture.batchReadError) return send({ detail: '任务读取暂时失败' }, 503)
        if (fixture.noBatch) return route.fulfill({ status: 204 })
        return send({ id: 'newer-completed-batch', status: 'COMPLETED' })
      case '/api/v1/lx-downloads/status':
        if (fixture.statusReadError) return send({ detail: '下载配置暂时无法核对' }, 503)
        return send({
          ready: fixture.targetReady,
          target: { id: fixture.targetPath ? 'other-local' : 'local', name: '下载目录', ready: fixture.targetReady, reason: '下载目录不可写，请检查 NAS 挂载', path: fixture.targetReady ? fixture.targetPath || '/verified-downloads' : '/old' },
          activeSource: fixture.activeSource, activeBatches: !fixture.backgroundPolling && fixture.creates.length >= 2 && fixture.bufferStatus === 'RUNNING' ? 1 : 0,
        })
      case '/api/v1/media-sources': {
        if (!url.searchParams.has('type')) return send({ items: [], page: 0, size: 20, totalElements: 0 })
        assert.equal(url.searchParams.get('type'), 'LOCAL')
        assert.equal(url.searchParams.get('size'), '100')
        const page = Number(url.searchParams.get('page'))
        fixture.targetPages.push(page)
        if (page === 1 && fixture.failNextTargetPage) {
          fixture.failNextTargetPage = false
          return send({ detail: '第二页下载目录暂不可读' }, 503)
        }
        const first = { id: 'local', name: '下载目录', location: '/verified-downloads', parserProfileId: 'default' }
        const items = page === 0 ? [first, ...Array.from({ length: 99 }, (_, index) => ({ ...first, id: `local-${index}`, name: `本地来源 ${index}` }))]
          : page === 1 ? [{ ...first, id: 'another-target', name: '归档目录', location: '/archive-downloads' }] : []
        return send({ items, page, size: 100, totalElements: 101 })
      }
      case '/api/v1/media-sources/local':
        fixture.targets.push(request.postDataJSON())
        if (fixture.targets.length === 1) return send({ detail: '原保存位置仍有未完成任务' }, 409)
        fixture.targetReady = true
        return send({ id: 'local' })
      case '/api/v1/lx-downloads/sources':
        if (method === 'GET') {
          if (fixture.delayedSources) await fixture.delayedSources
          if (fixture.failSourceReadOnce) {
            fixture.failSourceReadOnce = false
            return send({ detail: '音源已启用，列表暂时无法读取' }, 503)
          }
          if (fixture.showSavedSource) return send([source, savedSource].map(item => ({ ...item, active: item.id === fixture.activeSource.id })))
          return send([fixture.activeSource])
        }
        fixture.sources.push(request.postDataJSON())
        return send({ ...source, id: 'imported' }, 201)
      case '/api/v1/lx-downloads/sources/imported/activate':
        fixture.activated = true
        return send({ id: 'imported', capabilities: source.capabilities })
      case '/api/v1/lx-downloads/sources/saved-source/activate':
        if (fixture.failActivation) return send({ detail: '音源初始化暂时失败' }, 400)
        fixture.activeSource = savedSource
        return send({ id: savedSource.id, capabilities: savedSource.capabilities })
      case '/api/v1/lx-downloads/sources/source/activate':
        fixture.activeSource = source
        return send({ id: source.id, capabilities: source.capabilities })
      case '/api/v1/lx-downloads/sources/source/test':
        fixture.activeSource = { ...source, capabilities: { qs: ['flac', '320k', '256k', '128k', '64k', '32k'] } }
        return send({ message: '初始化成功' })
      case paths.search: {
        const input = request.postDataJSON()
        fixture.searches.push(input)
        if (fixture.backgroundPolling) return send({ tracks: [{ ...track, downloading: true }], errors: [], warnings: [], page: 1, hasMore: false })
        if (input.query === '切换中的查询' && fixture.delayedSearch) {
          await fixture.delayedSearch
          return send({ tracks: [{ ...track, title: '旧音源的迟到歌曲' }], errors: [], warnings: [], page: 1, hasMore: false })
        }
        if (input.platform === 'qs') return send({ tracks: [qishuiTrack], errors: [], warnings: [], page: input.page, hasMore: false })
        if (input.platform === 'tx' && fixture.searches.filter(search => search.platform === 'tx').length === 1) {
          await setTimeout(400)
          return send({ tracks: [], errors: [{ platform: 'tx', message: '平台暂时离线' }], warnings: [], page: 1, hasMore: false })
        }
        return send({ tracks: [input.platform === 'tx' ? secondTrack : input.page === 1 ? track : nextTrack], errors: [], warnings: [], page: input.page, hasMore: input.platform === 'wy' && input.page === 1 })
      }
      case paths.preview: {
        const input = request.postDataJSON()
        fixture.previews.push(input)
        if (input.url.endsWith('/invalid')) return send({ detail: '链接暂不可读' }, 503)
        const collection = { platform: 'wy', kind: 'album', name: '测试专辑', page: input.page, total: 2, warning: '' }
        if (input.url.endsWith('/retry-artwork')) return send({ ...collection, name: '封面恢复专辑', coverUrl: recoveryArtwork, tracks: [track], hasMore: false })
        if (input.url.endsWith('/second-artwork')) return send({ ...collection, name: '另一张专辑', coverUrl: secondArtwork, tracks: [track], hasMore: false })
        if (input.url.endsWith('/updated-album') && input.page === 2) {
          return send({ ...collection, tracks: [{ ...track, inLibrary: true, songId: 'another-client-song' }, nextTrack], hasMore: false })
        }
        if (input.url.endsWith('/race-album')) {
          if (input.page === 2) await fixture.delayedPreviewPage
          const downloading = { ...track, downloading: true }
          return send({ ...collection, tracks: input.page === 2 ? [downloading, nextTrack] : [downloading], hasMore: input.page === 1 })
        }
        return send({ ...collection, tracks: [track], hasMore: true })
      }
      case recoveryArtwork:
      case secondArtwork:
        if (url.pathname === recoveryArtwork && !fixture.artworkRecovered) return send({ detail: '没有可用的封面' }, 404)
        return route.fulfill({ status: 200, contentType: 'image/png', body: artworkPng })
      case '/api/v1/lx-downloads/catalog/states':
        if (fixture.backgroundPolling) return send([fixture.backgroundPolling.finished
          ? { ...track, inLibrary: true, songId: 'downloaded-in-background' }
          : { ...track, downloading: true }])
        return send([fixture.completedPreviewTrack ? { ...track, inLibrary: true, songId: 'just-downloaded-song' } : { ...track, downloading: fixture.bufferStatus === 'RUNNING' }])
      case paths.batches:
        if (method === 'GET') {
          if (fixture.delayedRecordList) await fixture.delayedRecordList
          const page = Number(url.searchParams.get('page'))
          assert.equal(url.searchParams.get('size'), '20')
          if (fixture.backgroundPolling) {
            const polling = fixture.backgroundPolling
            if (polling.failNextList) {
              polling.failNextList = false
              return send({ detail: '下载记录暂不可读' }, 503)
            }
            return send({ items: [polling.finished ? { ...batch, status: 'COMPLETED', counts: { SUCCESS: 1 } } : batch], page, size: 20, total: 1 })
          }
          if (fixture.failArchiveReads) return send({ detail: '历史批次列表暂不可读' }, 503)
          if (page === 1 && fixture.failHistoryPage) return send({ detail: '下载记录第二页暂不可读' }, 503)
          if ((fixture.creates.length >= 2 && fixture.hideCreatedBatch) || (fixture.cancelled && fixture.hideCancelledBatch) || (fixture.retried && fixture.hideRetryBatch)) return send({ detail: '下载列表暂时无法读取' }, 503)
          const current = { ...batch, status: fixture.bufferStatus, counts: fixture.bufferStatus === 'FAILED' ? { FAILED: 1 } : batch.counts }
          const item = fixture.activeOnSecondPage ? (page ? current : archive)
            : page ? secondPageBatch : fixture.creates.length < 2 ? archive : fixture.retried ? retryBatch : current
          return send({ items: [item], page, size: 20, total: 21 })
        }
        fixture.creates.push(request.postDataJSON())
        return fixture.creates.length === 1 ? send({ detail: '指定音质暂不可下载' }, 409) : send({ batch, merged: 0, relatedBatchIds: [] })
      case paths.batches + '/download-batch':
        if (fixture.hideCreatedBatch) return send({ detail: '新下载批次暂时无法读取' }, 503)
        if (fixture.cancelled && !fixture.hideCancelledBatch) return send({ ...batch, status: 'FAILED', counts: { FAILED: 1 } })
        return send(batch)
      case paths.batches + '/retry-batch':
        return fixture.hideRetryBatch || fixture.failRetryBatchHeading ? send({ detail: '重试批次暂时无法读取' }, 503) : send(retryBatch)
      case paths.batches + '/old-batch': return fixture.failArchiveReads ? send({ detail: '历史批次摘要暂不可读' }, 503) : send(archive)
      case paths.batches + '/old-batch/items': return send({ items: [{ id: 'archive-item', track: { ...track, title: '旧批次歌曲' }, status: 'SUCCESS', requestedQuality: 'auto', resolvedQuality: '128k', receivedBytes: 1048576, totalBytes: 1048576, songId: 'archived-song', message: '' }], total: 1, page: 0, size: 20 })
      case paths.batches + '/download-batch/items':
      case paths.batches + '/retry-batch/items': {
        const page = Number(url.searchParams.get('page'))
        const paged = fixture.pagedDetail && url.pathname.endsWith('/download-batch/items')
        assert.equal(url.searchParams.get('size'), '20')
        if (paged && page === 1 && fixture.failItemPage) return send({ detail: '批次歌曲第二页暂不可读' }, 503)
        if (fixture.hideCreatedBatch || (fixture.cancelled && fixture.hideCancelledBatch) || (url.pathname.includes('retry-batch') && fixture.hideRetryBatch)) return send({ detail: '下载明细暂时无法读取' }, 503)
        const item = { id: 'download-item', track, status: fixture.bufferStatus === 'FAILED' ? 'FAILED' : 'DOWNLOADING', requestedQuality: '128k', resolvedQuality: '128k', receivedBytes: 524288, totalBytes: 1048576, songId: null, message: fixture.bufferStatus === 'FAILED' ? '歌曲音源不可用' : '' }
        const items = paged && page === 1 ? [{ ...item, id: 'second-page-item', track: { ...track, title: '批次第二页歌曲' } }] : [item]
        return send({ items, total: paged ? 21 : 1, page, size: 20 })
      }
      case paths.batches + '/download-batch/cancel':
        fixture.cancelled++
        fixture.bufferStatus = 'FAILED'
        return route.fulfill({ status: 204 })
      case paths.batches + '/download-batch/retry':
        fixture.retried++
        fixture.bufferStatus = 'RUNNING'
        return send({ batch: retryBatch, merged: 0, relatedBatchIds: [] })
      default:
        return send({ detail: 'Fixture route unavailable' }, 404)
    }
  })
  return fixture
}

const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync)
const server = await createServer({ root, server: { port: 0, hmr: false, watch: null } })
let browser
let page
const pageErrors = []
try {
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ executablePath: chrome })
  page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const visit = path => page.goto(origin + '/admin/#' + path)
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const dialog = name => page.getByRole('dialog', { name, exact: true })
  const tab = name => page.getByRole('tab', { name })
  page.setDefaultTimeout(7000)
  page.on('pageerror', error => pageErrors.push(error.message))
  const fixture = await mockApi(page)

  const returnTo = '/library/songs/metadata?batch=last&song=selected#review-anchor'
  fixture.metadataReadError = true
  await visit('/system/music-platforms?' + new URLSearchParams({ returnTo }))
  await page.getByText('音乐平台暂不可读', { exact: true }).waitFor()
  assert.equal(await page.getByRole('form', { name: '音乐平台设置' }).count(), 0)
  fixture.metadataReadError = false
  await button('重新读取').click()
  const minimum = page.getByLabel('最短请求间隔（秒）')
  const threshold = page.getByLabel('匹配阈值（百分比）')
  await minimum.waitFor()
  assert.equal(await minimum.inputValue(), '1')
  assert.equal(await page.getByLabel('最长请求间隔（秒）').inputValue(), '2')
  assert.equal(await page.getByRole('group', { name: '查询平台' }).getByRole('checkbox').count(), 6)
  assert.equal(await page.getByRole('switch', { name: '自动应用高相似度候选' }).isChecked(), false)
  await page.getByText('此间隔用于批量匹配。单曲和批量匹配查询同一平台时，共用该平台的限速。', { exact: true }).waitFor()
  assert.equal(fixture.runningBatchReads, undefined)
  await page.getByLabel('咪咕音乐').check()
  await minimum.fill('0')
  await threshold.fill('92')
  assert.equal(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))), true)
  await button('返回原页面').click()
  const guard = dialog('有未保存的设置')
  await button('继续编辑', guard).click()
  assert.equal(await minimum.inputValue(), '0')
  await page.waitForFunction(() => document.activeElement?.textContent === '返回原页面')
  await button('保存设置').click()
  const pause = dialog('保存并暂停批次')
  await button('继续编辑', pause).click()
  await page.waitForFunction(() => document.activeElement?.textContent === '保存设置')
  assert.equal(fixture.latestReads, undefined)
  assert.equal(fixture.settings.length, 0)
  await button('保存设置').click()
  await button('保存并暂停', pause).click()
  await page.getByText('保存暂时失败', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('咪咕音乐').isChecked(), true)
  fixture.settingsReceipt = { threshold: .9567, maxIntervalSeconds: 4 }
  await button('保存设置').click()
  await button('保存并暂停', pause).click()
  await page.getByText('音乐平台设置已保存', { exact: true }).waitFor()
  assert.deepEqual(fixture.settings.at(-1), { enabled: true, providers: ['NETEASE', 'QQ', 'MIGU'], autoApply: false, threshold: .92, minIntervalSeconds: 0, maxIntervalSeconds: 2 })
  assert.equal(await threshold.inputValue(), '95.67')
  assert.equal(await page.getByLabel('最长请求间隔（秒）').inputValue(), '4')
  assert.equal(await button('保存设置').isDisabled(), true)

  fixture.batchReadError = true
  await page.getByLabel('酷狗音乐').check()
  const previousReads = fixture.runningBatchReads
  await page.getByRole('form', { name: '音乐平台设置' }).evaluate(form => {
    form.requestSubmit()
    form.requestSubmit()
  })
  const unknown = dialog('确认保存设置')
  await unknown.getByText(/暂时无法读取匹配任务状态/).waitFor()
  assert.equal(fixture.runningBatchReads, previousReads + 1)
  await page.mouse.click(4, 4)
  await unknown.waitFor({ state: 'hidden' })
  assert.equal(fixture.settings.length, 2)

  fixture.latestStatus = 'RUNNING'
  const lastLatestReads = fixture.latestReads ?? 0
  await button('保存设置').click()
  await pause.getByText(/保存会暂停当前匹配批次/).waitFor()
  assert.equal(fixture.latestReads, lastLatestReads + 1)
  assert.equal(fixture.settings.length, 2)
  await button('继续编辑', pause).click()
  await pause.waitFor({ state: 'hidden' })
  assert.equal(await page.getByLabel('酷狗音乐').isChecked(), true)

  fixture.latestStatus = 'COMPLETED'
  await button('保存设置').click()
  await unknown.getByText(/暂时无法读取匹配任务状态/).waitFor()
  await button('保存设置', unknown).evaluate(control => { control.click(); control.click() })
  await page.getByText('音乐平台设置已保存', { exact: true }).waitFor()
  assert.equal(fixture.settings.length, 3)
  assert.deepEqual(fixture.settings.at(-1), { enabled: true, providers: ['NETEASE', 'QQ', 'MIGU', 'KUGOU'], autoApply: false, threshold: .9567, minIntervalSeconds: 0, maxIntervalSeconds: 4 })

  fixture.batchReadError = false
  fixture.latestStatus = undefined
  fixture.noBatch = true
  await threshold.fill('101.5')
  assert.equal(await button('保存设置').isDisabled(), true)
  await threshold.fill('95.125')
  await button('保存设置').click()
  await page.getByText('音乐平台设置已保存', { exact: true }).waitFor()
  assert.equal(fixture.settings.length, 4)
  assert.equal(fixture.settings.at(-1).threshold, .95125)
  await button('返回原页面').click()
  await page.waitForURL(url => url.hash === '#' + returnTo)
  await visit('/system/music-platforms?' + new URLSearchParams({ returnTo: '//invalid.example' }))
  await minimum.waitFor()
  assert.equal(await threshold.inputValue(), '95.125')
  assert.equal(await page.getByLabel('酷狗音乐').isChecked(), true)
  await page.getByRole('switch', { name: '平台查询' }).uncheck()
  await page.getByLabel('最长请求间隔（秒）').fill('0')
  await button('保存设置').click()
  await page.getByText('音乐平台设置已保存', { exact: true }).waitFor()
  assert.deepEqual(fixture.settings.at(-1), { enabled: false, providers: ['NETEASE', 'QQ', 'MIGU', 'KUGOU'], autoApply: false, threshold: .95125, minIntervalSeconds: 0, maxIntervalSeconds: 0 })
  await button('启用全部平台').click()
  assert.equal(await page.getByRole('switch', { name: '平台查询' }).isChecked(), true)
  assert.equal(await page.getByRole('group', { name: '查询平台' }).locator('input:checked').count(), 6)
  await button('保存设置').click()
  await page.getByText('音乐平台设置已保存', { exact: true }).waitFor()
  assert.equal(fixture.settings.at(-1).enabled, true)
  assert.equal(fixture.settings.at(-1).threshold, .95125)
  await button('返回原页面').click()
  await page.waitForURL(url => url.origin === origin && url.hash === '#/library/songs/metadata')
  const duplicateReturn = new URLSearchParams([['returnTo', '/library/songs'], ['returnTo', '/system/tasks']])
  await visit('/system/music-platforms?' + duplicateReturn)
  await minimum.waitFor()
  await button('返回原页面').click()
  await page.waitForURL(url => url.hash === '#/library/songs/metadata')

  await visit('/system/music-platforms')
  await threshold.fill('94.5')
  fixture.noBatch = false
  await button('保存设置').click()
  await pause.waitFor()
  const readsBeforeLostReceipt = fixture.settingsReads
  const writesBeforeLostReceipt = fixture.settings.length
  fixture.dropSettingsReceipt = true
  await button('保存并暂停', pause).click()
  await page.getByText('音乐平台设置已保存', { exact: true }).waitFor()
  assert.equal(fixture.settingsReads, readsBeforeLostReceipt + 1)
  assert.equal(fixture.settings.length, writesBeforeLostReceipt + 1)
  assert.equal(fixture.savedSettings.threshold, .945)
  assert.equal(await threshold.inputValue(), '94.5')
  assert.equal(await button('保存设置').isDisabled(), true)
  assert.equal(await page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))), true)
  console.log('OK 音乐平台读取重试、旧默认值、放弃保护、旧批次暂停确认、启停和零秒、阈值精度、审核定位返回、保存回包丢失后读回')

  const query = page.getByLabel('歌名或歌手', { exact: true })
  fixture.targetReady = true
  try {
    await visit('/library/downloads?tab=preview&tab=search&q=甲&q=乙')
    await query.waitFor()
    assert.equal(await query.inputValue(), '')
    assert.equal(await tab('搜索歌曲').getAttribute('aria-selected'), 'true')
    const softBookmark = search => page.evaluate(value => { location.hash = '#/library/downloads?' + value }, search)
    await softBookmark('tab=search&q=旧书签')
    await page.waitForFunction(() => document.querySelector('input[aria-label="歌名或歌手"]')?.value === '旧书签')
    await query.fill('正在编辑的搜索草稿')
    await softBookmark('tab=search&q=甲&q=乙')
    await tab('导入歌单 / 专辑').click()
    await tab('搜索歌曲').click()
    assert.equal(await query.inputValue(), '正在编辑的搜索草稿')
    await softBookmark('tab=search&%71')
    await tab('导入歌单 / 专辑').click()
    assert.ok(new URL(page.url()).hash.split('?')[1].split('&').includes('%71'))
    await tab('搜索歌曲').click()
    assert.equal(await query.inputValue(), '正在编辑的搜索草稿')
    await softBookmark('tab=search&q=')
    await page.waitForFunction(() => document.querySelector('input[aria-label="歌名或歌手"]')?.value === '')
  } finally {
    fixture.targetReady = false
  }

  const bookmarkedDetail = page.getByRole('region', { name: '批次歌曲详情' })
  const unexpectedDetails = request => [paths.batches + '/download-batch', paths.batches + '/download-batch/items'].includes(new URL(request.url()).pathname)
  const ambiguousReads = []
  const observeAmbiguousRead = request => { if (unexpectedDetails(request)) ambiguousReads.push(request.url()) }
  page.on('request', observeAmbiguousRead)
  try {
    await visit('/library/downloads?tab=preview&batch=download-batch&batch=old-batch')
    await bookmarkedDetail.getByText('旧批次歌曲', { exact: true }).waitFor()
    assert.equal(await tab('下载记录').getAttribute('aria-selected'), 'true')
    await tab('下载记录').click()
    assert.match(new URL(page.url()).hash, /batch=download-batch&batch=old-batch$/)
    assert.deepEqual(ambiguousReads, [])
    await visit('/library/downloads?tab=search&batch=&batch=')
    await bookmarkedDetail.getByText('旧批次歌曲', { exact: true }).waitFor()
    assert.equal(await tab('下载记录').getAttribute('aria-selected'), 'true')
  } finally {
    page.off('request', observeAmbiguousRead)
  }
  await visit('/library/downloads?tab=preview&batch=download-batch')
  await bookmarkedDetail.getByRole('heading', { name: '验收下载批次', exact: true }).waitFor()
  console.log('OK LX 旧书签的重复参数、搜索草稿和单批次定位')

  await visit('/library/downloads?tab=search&q=夜歌')
  await page.reload()
  await page.getByText('下载目录不可写，请检查 NAS 挂载').waitFor()
  assert.equal(await query.isDisabled(), true)
  const targetOpener = button('更改保存位置')
  await targetOpener.press('Enter')
  const target = dialog('选择下载保存位置')
  await target.getByText('新保存位置：/verified-downloads', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await target.waitFor({ state: 'hidden' })
  await targetOpener.and(page.locator(':focus')).waitFor({ timeout: 2000 })
  await targetOpener.press('Enter')
  await target.getByText('新保存位置：/verified-downloads', { exact: true }).waitFor()
  fixture.failNextTargetPage = true
  await button('读取更多来源', target).click()
  await target.getByText('第二页下载目录暂不可读', { exact: true }).waitFor()
  const destination = target.getByLabel('下载保存来源')
  assert.equal(await destination.inputValue(), 'local')
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/media-sources' && response.ok()),
    button('读取更多来源', target).click(),
  ])
  assert.deepEqual(fixture.targetPages.slice(-2), [1, 1])
  await destination.selectOption('another-target')
  await target.getByText('新保存位置：/archive-downloads', { exact: true }).waitFor()
  assert.equal(fixture.targets.length, 0)
  await destination.selectOption('local')
  await button('保存位置', target).click()
  await target.getByText('原保存位置仍有未完成任务', { exact: true }).waitFor()
  await button('保存位置', target).click()
  await target.waitFor({ state: 'hidden' })
  await targetOpener.and(page.locator(':focus')).waitFor({ timeout: 2000 })
  assert.equal(fixture.targets.at(-1).useForLxDownloads, true)
  assert.equal(await query.inputValue(), '夜歌')
  assert.equal(fixture.searches.length, 0)

  const sourceOpener = button('管理音源')
  await sourceOpener.press('Enter')
  const sources = dialog('管理音源')
  await button('测试', sources).waitFor()
  await button('HTTPS 链接', sources).click()
  await sources.getByLabel('音源公网 HTTPS 地址').fill('https://example.test/source.js')
  const sourceReadGate = Promise.withResolvers()
  fixture.delayedSources = sourceReadGate.promise
  fixture.failSourceReadOnce = true
  const sourceReceipt = sources.getByText('音源已导入并启用', { exact: true })
  try {
    await Promise.all([
      page.waitForRequest(request => request.method() === 'GET' && new URL(request.url()).pathname === '/api/v1/lx-downloads/sources'),
      button('导入并启用', sources).click(),
    ])
    await sourceReceipt.waitFor()
    assert.equal(await button('测试', sources).isDisabled(), true, 'Operations must stay locked until the saved source list settles')
    assert.equal(await button('完成', sources).isDisabled(), true)
    await page.keyboard.press('Escape')
    assert.equal(await sources.isVisible(), true)
  } finally {
    fixture.delayedSources = undefined
    sourceReadGate.resolve()
  }
  await sources.getByText('音源已启用，列表暂时无法读取', { exact: true }).waitFor()
  assert.equal(await sourceReceipt.isVisible(), true, 'A failed read must preserve the successful write receipt')
  assert.equal(fixture.activated, true)
  assert.deepEqual(fixture.sources[0], { name: '', environment: 'mobile', url: 'https://example.test/source.js' })
  assert.equal(await sources.getByLabel('音源公网 HTTPS 地址').inputValue(), '')
  await sources.getByLabel('名称（可选）').fill('音源草稿')
  await sources.getByLabel('音源公网 HTTPS 地址').fill('https://example.test/unused.js')
  await sources.locator('summary').filter({ hasText: '兼容性设置' }).click()
  await sources.getByLabel('音源兼容模式').selectOption('desktop')
  await button('完成', sources).click()
  await sources.waitFor({ state: 'hidden' })
  await sourceOpener.and(page.locator(':focus')).waitFor({ timeout: 2000 })
  fixture.showSavedSource = true
  await sourceOpener.press('Enter')
  assert.equal(await sources.getByLabel('名称（可选）').inputValue(), '音源草稿')
  assert.equal(await sources.getByLabel('音源公网 HTTPS 地址').inputValue(), '')
  assert.equal(await sources.getByLabel('音源兼容模式').isVisible(), true)
  assert.equal(await sources.getByLabel('音源兼容模式').inputValue(), 'desktop')
  const savedRow = sources.getByRole('article').filter({ hasText: savedSource.name })
  const originalRow = sources.getByRole('article').filter({ has: page.getByText(source.name, { exact: true }) })
  fixture.failActivation = true
  await button('启用', savedRow).click()
  await sources.getByText('音源初始化暂时失败', { exact: true }).waitFor()
  await originalRow.getByText('使用中', { exact: true }).waitFor()
  fixture.failActivation = false
  await button('启用', savedRow).click()
  await savedRow.getByText('使用中', { exact: true }).waitFor()
  await button('完成', sources).click()
  const sourceSettings = page.getByRole('region', { name: '下载配置' })
  await sourceSettings.getByText(savedSource.name, { exact: true }).waitFor()
  await sourceOpener.press('Enter')
  await button('启用', originalRow).click()
  await originalRow.getByText('使用中', { exact: true }).waitFor()
  await button('完成', sources).click()
  fixture.showSavedSource = false
  await sourceSettings.getByText(source.name, { exact: true }).waitFor()

  const recordsTab = page.getByRole('tab', { name: /^下载记录/ })
  const recordedPages = page.getByRole('navigation', { name: '下载记录分页' })
  await recordsTab.click()
  fixture.failHistoryPage = true
  await button('下一页', recordedPages).click()
  await page.getByText('下载记录第二页暂不可读', { exact: true }).waitFor()
  assert.equal(await recordedPages.getByText('第 1 页 · 共 21 批', { exact: true }).isVisible(), true)
  assert.equal(await button('以前的下载批次').isVisible(), true)
  fixture.failHistoryPage = false
  await button('下一页', recordedPages).click()
  await recordedPages.getByText('第 2 页 · 共 21 批', { exact: true }).waitFor()
  await button('第二页下载批次').waitFor()
  await tab('搜索歌曲').click()
  await page.evaluate(() => {
    window.batchScrolls = 0
    const scroll = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = function (...args) {
      if (this.getAttribute('aria-label') === '批次歌曲详情') window.batchScrolls++
      return scroll.apply(this, args)
    }
  })

  await button('搜索').click()
  await page.getByText('夜歌 & 现场', { exact: true }).waitFor()
  await page.getByText(/QQ 音乐：平台暂时离线/).waitFor()
  const selectedSearchTrack = page.getByLabel('选择 夜歌 & 现场', { exact: true })
  await selectedSearchTrack.check()
  const clearQuery = button('清除搜索关键词')
  await clearQuery.focus()
  await clearQuery.press('Enter')
  assert.equal(await query.inputValue(), '')
  assert.equal(await query.evaluate(element => element === document.activeElement), true)
  assert.equal(await selectedSearchTrack.isChecked(), true)
  assert.equal(fixture.searches.length, 2)
  fixture.targetPath = '/changed-while-searching'
  await button('刷新状态').click()
  await page.getByText(fixture.targetPath, { exact: true }).waitFor()
  assert.equal(await selectedSearchTrack.isChecked(), true)
  await button('继续读取搜索结果').click()
  await page.getByText('雨天', { exact: true }).waitFor()
  await page.getByText('下一页歌曲', { exact: true }).waitFor()
  assert.deepEqual(fixture.searches.slice(0, 2).map(({ platform, page }) => `${platform}:${page}`).sort(), ['tx:1', 'wy:1'])
  assert.deepEqual(fixture.searches.slice(2).map(({ platform, page }) => `${platform}:${page}`).sort(), ['tx:1', 'wy:2'])
  fixture.targetPath = undefined
  await button('刷新状态').click()
  await page.getByText('/verified-downloads', { exact: true }).waitFor()
  assert.ok(fixture.searches.every(input => input.query === '夜歌'))
  const confirmation = dialog('确认下载')
  const rowDownload = button('下载', page.getByRole('listitem').filter({ hasText: '下一页歌曲' }))
  await rowDownload.press('Enter')
  await confirmation.getByText('下一页歌曲', { exact: true }).waitFor()
  await button('返回', confirmation).click()
  await confirmation.waitFor({ state: 'hidden' })
  await rowDownload.and(page.locator(':focus')).waitFor()
  const versionFilter = page.getByLabel('歌曲版本', { exact: true })
  const sort = page.getByLabel('搜索结果排序', { exact: true })
  const resultFilter = page.getByLabel('筛选结果中的歌名歌手或专辑', { exact: true })
  await versionFilter.selectOption('other')
  await sort.selectOption('platform')
  await resultFilter.fill('无匹配结果')
  await page.getByText('没有匹配歌曲', { exact: true }).waitFor()
  await page.getByText(/1 首在筛选结果外/).waitFor()
  await button('清除结果关键词').click()
  assert.equal(await resultFilter.inputValue(), '')
  assert.equal(await resultFilter.evaluate(element => element === document.activeElement), true)
  assert.equal(await versionFilter.inputValue(), 'other')
  assert.equal(await sort.inputValue(), 'platform')
  await page.getByText(/1 首在筛选结果外/).waitFor()
  assert.equal(fixture.searches.length, 4)
  const selectedDownload = button('下载所选')
  await selectedDownload.press('Enter')
  await confirmation.getByText('夜歌 & 现场', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await confirmation.waitFor({ state: 'hidden' })
  await selectedDownload.and(page.locator(':focus')).waitFor()
  await page.getByText(/1 首在筛选结果外/).waitFor()
  await page.keyboard.press('Enter')
  await confirmation.getByText('夜歌 & 现场', { exact: true }).waitFor()
  await confirmation.getByLabel('下载音质').selectOption('128k')
  await confirmation.getByText(/保存到：\/verified-downloads/).waitFor()
  fixture.statusReadError = true
  await button('开始下载', confirmation).click()
  await confirmation.getByText('下载配置暂时无法核对').waitFor()
  assert.equal(fixture.creates.length, 0)
  fixture.statusReadError = false
  fixture.targetReady = false
  await button('开始下载', confirmation).click()
  await confirmation.getByText('下载目录不可写，请检查 NAS 挂载').waitFor()
  assert.equal(fixture.creates.length, 0)
  fixture.targetReady = true
  fixture.targetPath = '/changed-before-download'
  fixture.activeSource = { ...source, id: 'new-before-download', name: '首批确认后切换的音源' }
  await button('重新核对配置', confirmation).click()
  await confirmation.getByText('保存位置或音源已变化，请核对后重新确认').waitFor()
  await confirmation.getByText(/保存到：\/changed-before-download/).waitFor()
  await confirmation.getByText(/使用音源：首批确认后切换的音源/).waitFor()
  assert.equal(fixture.creates.length, 0)
  fixture.targetPath = undefined
  fixture.activeSource = source
  await button('开始下载', confirmation).click()
  await confirmation.getByText(/保存到：\/verified-downloads/).waitFor()
  assert.equal(fixture.creates.length, 0)
  const quality = confirmation.getByLabel('下载音质')
  const standardQuality = quality.locator('option[value="128k"]')
  fixture.activeSource = { ...source, id: 'different-quality', capabilities: { wy: ['flac'], tx: ['128k'] } }
  await button('开始下载', confirmation).click()
  await confirmation.getByText('原选音质已不可用，请重新选择音质并确认。', { exact: true }).waitFor()
  await standardQuality.waitFor({ state: 'detached' })
  assert.equal(await quality.inputValue(), 'auto')
  fixture.activeSource = source
  await button('开始下载', confirmation).click()
  await standardQuality.waitFor({ state: 'attached' })
  assert.equal(await quality.inputValue(), 'auto')
  fixture.activeSource = { ...source, id: 'different-platform', capabilities: { tx: ['128k'] } }
  await button('开始下载', confirmation).click()
  const unsupported = confirmation.getByText('当前音源不支持部分所选歌曲，请返回重新选择歌曲或更换音源。', { exact: true })
  await unsupported.waitFor()
  assert.equal(await quality.isDisabled(), true)
  await button('重新核对配置', confirmation).click()
  await unsupported.waitFor()
  assert.equal(fixture.creates.length, 0)
  fixture.activeSource = source
  await button('重新核对配置', confirmation).click()
  await standardQuality.waitFor({ state: 'attached' })
  assert.equal(await quality.inputValue(), 'auto')
  await quality.selectOption('128k')
  await button('开始下载', confirmation).click()
  await confirmation.getByText('指定音质暂不可下载').waitFor()
  assert.equal(await confirmation.getByLabel('下载音质').inputValue(), '128k')
  fixture.hideCreatedBatch = true
  await button('开始下载', confirmation).click()
  await page.waitForURL(/batch=download-batch/)
  assert.deepEqual(fixture.creates.at(-1).trackIds, ['original-encoded-id'])
  assert.equal(fixture.creates.at(-1).quality, '128k')
  const records = page.getByRole('region', { name: '批次歌曲详情' })
  await page.getByText('下载列表暂时无法读取').waitFor()
  await records.getByRole('heading', { name: '验收下载批次', exact: true }).waitFor()
  fixture.pagedDetail = true
  fixture.hideCreatedBatch = false
  await button('刷新记录').click()
  await records.getByText('512 KiB / 1.0 MiB').waitFor()
  await recordedPages.getByText('第 1 页 · 共 21 批', { exact: true }).waitFor()
  assert.equal(await records.getByRole('progressbar').getAttribute('aria-valuenow'), '50')
  await page.waitForFunction(() => window.batchScrolls === 1)
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/download-batch/items')),
    button('刷新记录').click(),
  ])
  assert.equal(await page.evaluate(() => window.batchScrolls), 1)
  await button('刷新详情').click()
  await page.waitForFunction(() => window.batchScrolls === 2)
  assert.equal(await records.evaluate(element => element === document.activeElement), true)
  const itemPages = records.getByRole('navigation', { name: '批次歌曲分页' })
  fixture.failItemPage = true
  await button('下一页', itemPages).click()
  await records.getByText('批次歌曲第二页暂不可读', { exact: true }).waitFor()
  assert.equal(await itemPages.getByText('第 1 页 · 共 21 首', { exact: true }).isVisible(), true)
  assert.equal(await records.getByText('夜歌 & 现场', { exact: true }).isVisible(), true)
  fixture.failItemPage = false
  await button('下一页', itemPages).click()
  await itemPages.getByText('第 2 页 · 共 21 首', { exact: true }).waitFor()
  await records.getByText('批次第二页歌曲', { exact: true }).waitFor()
  await button('上一页', itemPages).click()
  await itemPages.getByText('第 1 页 · 共 21 首', { exact: true }).waitFor()
  fixture.activeOnSecondPage = true
  await button('下一页', recordedPages).click()
  await recordedPages.getByText('第 2 页 · 共 21 批', { exact: true }).waitFor()
  await button('取消未完成项目').click()
  fixture.hideCancelledBatch = true
  await Promise.all([
    page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === paths.batches && url.searchParams.get('page') === '0' && response.status() === 503
    }),
    button('取消下载', dialog('取消未完成下载')).click(),
  ])
  await page.getByText('正在取消', { exact: true }).waitFor()
  await page.getByText('下载列表暂时无法读取').waitFor()
  assert.equal(await button('取消未完成项目').isDisabled(), true)
  assert.equal(await recordedPages.getByText('第 2 页 · 共 21 批', { exact: true }).isVisible(), true)
  fixture.hideCancelledBatch = false
  await button('刷新记录').click()
  await recordedPages.getByText('第 1 页 · 共 21 批', { exact: true }).waitFor()
  await records.getByText('歌曲音源不可用').waitFor()
  await records.getByRole('heading', { name: '验收下载批次', exact: true }).waitFor()
  fixture.activeOnSecondPage = false
  assert.equal(fixture.cancelled, 1)
  await button('重新搜索此歌', records).click()
  await query.waitFor()
  assert.equal(await query.inputValue(), '夜歌 & 现场')
  const submittedSearches = fixture.searches.length
  await query.fill('尚未提交的搜索草稿')
  await recordsTab.click()
  await button('重新搜索此歌', records).click()
  await query.waitFor()
  assert.equal(await query.inputValue(), '夜歌 & 现场')
  assert.equal(fixture.searches.length, submittedSearches)
  await recordsTab.click()
  await button('重试未完成歌曲').click()
  const retry = dialog('重新尝试下载')
  await retry.getByText(/保存到：\/verified-downloads/).waitFor()
  fixture.targetPath = '/another-downloads'
  fixture.activeSource = { ...source, id: 'other-source', name: '另一窗口启用的音源' }
  await button('开始重试', retry).click()
  await retry.getByText('保存位置或音源已变化，请核对后重新确认').waitFor()
  await retry.getByText(/\/another-downloads.*另一窗口启用的音源/).waitFor()
  assert.equal(fixture.retried, 0)
  fixture.hideRetryBatch = true
  await button('开始重试', retry).click()
  await page.waitForURL(/batch=retry-batch/)
  await page.getByText('下载列表暂时无法读取').waitFor()
  await records.getByRole('heading', { name: '验收下载批次 · 重试', exact: true }).waitFor()
  fixture.hideRetryBatch = false
  await button('刷新记录').click()
  await records.getByText('512 KiB / 1.0 MiB').waitFor()
  assert.equal(fixture.retried, 1)
  fixture.targetPath = undefined
  fixture.activeSource = source
  await button('刷新状态').click()
  console.log('OK LX 保存目录、音源启用与对话框状态恢复、逐平台搜索、原始标识、记录和明细分页故障恢复、提交前平台与音质核对、取消及重试')

  await tab('导入歌单 / 专辑').click()
  const previewInput = page.getByLabel('歌单或专辑分享链接')
  await previewInput.fill('https://example.test/album')
  await button('读取链接').click()
  await page.getByRole('heading', { name: '测试专辑' }).waitFor()
  await previewInput.fill('https://example.test/invalid')
  await button('读取链接').click()
  await page.getByText('链接暂不可读', { exact: true }).waitFor()
  await button('清除分享链接').click()
  assert.equal(await previewInput.inputValue(), '')
  assert.equal(await previewInput.evaluate(input => input === document.activeElement), true)
  assert.equal(fixture.previews.length, 2)
  await page.getByRole('heading', { name: '测试专辑' }).waitFor()
  fixture.activeSource = { ...source, capabilities: { qs: ['128k'] } }
  await button('刷新状态').click()
  await page.getByText(/支持 汽水音乐/).waitFor()
  await button('继续读取歌曲').waitFor({ state: 'hidden' })
  assert.equal(fixture.previews.length, 2)
  fixture.activeSource = source
  fixture.targetPath = '/changed-while-previewing'
  await button('刷新状态').click()
  await page.getByText(fixture.targetPath, { exact: true }).waitFor()
  await button('继续读取歌曲').click()
  await page.getByText(/平台未返回新的歌曲/).waitFor()
  assert.deepEqual(fixture.previews.map(value => [value.url, value.page]), [
    ['https://example.test/album', 1], ['https://example.test/invalid', 1], ['https://example.test/album', 2],
  ])
  assert.equal(await button('继续读取歌曲').isVisible(), false)
  fixture.targetPath = undefined
  await button('刷新状态').click()
  await page.getByText('/verified-downloads', { exact: true }).waitFor()

  await previewInput.fill('https://example.test/updated-album')
  await button('读取链接').click()
  const previewPanel = page.getByRole('tabpanel', { name: '导入歌单 / 专辑' })
  const previewRows = previewPanel.getByRole('list', { name: '歌曲列表' })
  const oldTrack = previewRows.getByRole('checkbox', { name: '选择 夜歌 & 现场', exact: true })
  const inLibrary = previewRows.getByRole('link', { name: '已在曲库 ↗' })
  await oldTrack.scrollIntoViewIfNeeded()
  const mark = await oldTrack.boundingBox()
  assert.ok(mark)
  await page.mouse.click(mark.x + mark.width / 2 + 11, mark.y + mark.height / 2)
  await previewPanel.getByText('已选 1 首', { exact: true }).waitFor()
  await oldTrack.press('Space')
  await previewPanel.getByText('已选 0 首', { exact: true }).waitFor()
  await oldTrack.press('Space')
  await previewPanel.getByText('已选 1 首', { exact: true }).waitFor()
  await button('继续读取歌曲').click()
  await previewRows.getByText('下一页歌曲', { exact: true }).waitFor()
  assert.equal(await oldTrack.isDisabled(), true, 'The next album page must refresh availability for overlapping tracks')
  assert.match(await inLibrary.getAttribute('href'), /detailSongId=another-client-song$/)
  await previewPanel.getByText('已选 0 首', { exact: true }).waitFor()

  await previewInput.fill('https://example.test/race-album')
  await button('读取链接').click()
  await previewRows.getByText('下载中', { exact: true }).waitFor()
  const pendingPage = Promise.withResolvers()
  fixture.delayedPreviewPage = pendingPage.promise
  try {
    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).pathname === paths.preview && request.postDataJSON()?.page === 2),
      button('继续读取歌曲').click(),
    ])
    fixture.completedPreviewTrack = true
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/lx-downloads/catalog/states' && response.ok()),
      recordsTab.click(),
    ])
    await tab('导入歌单 / 专辑').click()
    assert.match(await inLibrary.getAttribute('href'), /detailSongId=just-downloaded-song$/)
  } finally {
    pendingPage.resolve()
    fixture.completedPreviewTrack = false
  }
  await previewRows.getByText('下一页歌曲', { exact: true }).waitFor()
  assert.match(await inLibrary.getAttribute('href'), /detailSongId=just-downloaded-song$/, 'An in-flight album response must not overwrite a later download state update')

  const readArtworkAlbum = async (link, name) => {
    await previewInput.fill('https://example.test/' + link)
    await button('读取链接').click()
    await previewPanel.getByRole('heading', { name, exact: true }).waitFor()
  }
  const failedArtwork = page.waitForResponse(response => new URL(response.url()).pathname === recoveryArtwork && response.status() === 404)
  await readArtworkAlbum('retry-artwork', '封面恢复专辑')
  await failedArtwork
  const artwork = previewPanel.locator(`img[src="${recoveryArtwork}"]`)
  await artwork.waitFor({ state: 'detached' })
  await readArtworkAlbum('second-artwork', '另一张专辑')
  await page.waitForFunction(path => document.querySelector(`img[src="${path}"]`)?.naturalWidth > 0, secondArtwork)
  fixture.artworkRecovered = true
  await readArtworkAlbum('retry-artwork', '封面恢复专辑')
  await artwork.waitFor({ timeout: 3000 })
  await page.waitForFunction(path => document.querySelector(`img[src="${path}"]`)?.naturalWidth > 0, recoveryArtwork)
  console.log('OK LX 专辑封面缺失回退，切换专辑后可重新读取同一封面地址')

  await tab('搜索歌曲').click()
  const outdated = Promise.withResolvers()
  fixture.delayedSearch = outdated.promise
  await query.fill('切换中的查询')
  await Promise.all([
    page.waitForRequest(request => new URL(request.url()).pathname === paths.search),
    button('搜索').click(),
  ])
  await button('管理音源').click()
  await button('测试', originalRow).click()
  await sources.getByText('初始化成功').waitFor()
  await sources.getByText(/汽水音乐：无损 FLAC/).waitFor()
  await button('完成', sources).click()
  const platformFilter = page.getByRole('radiogroup', { name: '搜索平台' })
  const allPlatforms = platformFilter.getByRole('radio', { name: '全部平台', exact: true })
  const qishui = platformFilter.getByRole('radio', { name: '汽水音乐', exact: true })
  await qishui.waitFor()
  assert.equal(await platformFilter.getByRole('radio').count(), 2)
  assert.equal(await allPlatforms.isEnabled(), true)
  fixture.delayedSearch = undefined
  outdated.resolve()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await page.getByText('旧音源的迟到歌曲', { exact: true }).count(), 0)
  await allPlatforms.focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await qishui.getAttribute('aria-checked'), 'true')
  await query.fill('汽水歌曲')
  await button('搜索').click()
  const qishuiRow = page.getByRole('listitem').filter({ has: page.getByText('汽水歌曲', { exact: true }) })
  await qishuiRow.waitFor()
  await qishuiRow.locator('img[src$="/unavailable-artwork"]').waitFor({ state: 'hidden' })
  assert.equal(fixture.searches.at(-1).platform, 'qs')
  await button('下载', qishuiRow).click()
  assert.deepEqual(await confirmation.getByLabel('下载音质').locator('option').evaluateAll(options => options.map(option => option.value)), ['auto', 'flac', '320k', '256k', '128k', '64k', '32k'])
  await button('返回', confirmation).click()
  const delayedList = Promise.withResolvers()
  fixture.delayedRecordList = delayedList.promise
  try {
    await Promise.all([
      page.waitForRequest(request => request.method() === 'GET' && new URL(request.url()).pathname === paths.batches),
      visit('/library/downloads?tab=records&batch=old-batch'),
    ])
    const detail = page.getByRole('region', { name: '批次歌曲详情' })
    await detail.getByRole('heading', { name: '以前的下载批次', exact: true }).waitFor({ timeout: 2500 })
    await detail.getByText('旧批次歌曲', { exact: true }).waitFor({ timeout: 2500 })
  } finally {
    fixture.delayedRecordList = undefined
    delayedList.resolve()
  }
  fixture.failRetryBatchHeading = true
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === paths.batches + '/retry-batch' && response.status() === 503),
    visit('/library/downloads?tab=records&batch=retry-batch'),
  ])
  await records.getByRole('heading', { name: '验收下载批次 · 重试', exact: true }).waitFor()
  await records.getByText('512 KiB / 1.0 MiB', { exact: true }).waitFor()
  await button('刷新记录').and(page.locator(':enabled')).waitFor()
  assert.equal(await records.getByText('重试批次暂时无法读取', { exact: true }).count(), 0)
  fixture.failRetryBatchHeading = false

  fixture.activeOnSecondPage = true
  await button('刷新记录').click()
  const archivedRecord = button('以前的下载批次')
  await archivedRecord.waitFor()
  fixture.failArchiveReads = true
  await archivedRecord.click()
  await page.waitForURL(/batch=old-batch/)
  await page.getByText('历史批次列表暂不可读', { exact: true }).waitFor()
  await records.getByText('历史批次摘要暂不可读', { exact: true }).waitFor()
  await records.getByRole('heading', { name: '以前的下载批次', exact: true }).waitFor({ timeout: 2500 })
  await records.getByText('保存位置：/archived-downloads', { exact: true }).waitFor()
  await records.getByText('旧批次歌曲', { exact: true }).waitFor()
  assert.equal(await records.getByText('512 KiB / 1.0 MiB', { exact: true }).count(), 0)
  fixture.failArchiveReads = false
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === paths.batches + '/old-batch' && response.ok()),
    button('重试', records).click(),
  ])
  await records.getByText('历史批次摘要暂不可读', { exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await records.getByText('旧批次歌曲', { exact: true }).isVisible(), true)

  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
  assert.deepEqual(pageErrors, [])
  console.log('OK LX 深链接独立读取、输入和重复结果保护、音源重测及汽水音质')

  const backgroundPolling = { finished: false, failNextList: false }
  fixture.backgroundPolling = backgroundPolling
  fixture.targetReady = true
  fixture.activeSource = { ...source, capabilities: { wy: ['128k'] } }
  const initialRecords = Promise.withResolvers()
  fixture.delayedRecordList = initialRecords.promise
  const statusRead = response => new URL(response.url()).pathname === '/api/v1/lx-downloads/status'
  const trackStatesRead = response => new URL(response.url()).pathname === '/api/v1/lx-downloads/catalog/states' && response.ok()
  try {
    await visit('/library/downloads?q=' + encodeURIComponent('后台轮询验收'))
    const [initialStatus] = await Promise.all([page.waitForResponse(response => statusRead(response) && response.ok()), page.reload()])
    assert.equal((await initialStatus.json()).activeBatches, 0)
    await button('搜索').click()
    const search = page.getByRole('region', { name: '搜索歌曲', exact: true })
    await search.getByText('下载中', { exact: true }).waitFor()

    fixture.statusReadError = true
    await Promise.all([page.waitForResponse(response => statusRead(response) && response.status() === 503), page.waitForResponse(trackStatesRead), initialRecords.resolve()])
    backgroundPolling.failNextList = true
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === paths.batches && response.status() === 503),
      page.waitForResponse(trackStatesRead),
    ])
    backgroundPolling.finished = true

    const libraryLink = search.getByRole('link', { name: '已在曲库 ↗', exact: true })
    await libraryLink.waitFor({ timeout: 7000 })
    assert.match(await libraryLink.getAttribute('href'), /detailSongId=downloaded-in-background/)
    assert.equal(await page.getByRole('tab', { name: '搜索歌曲', exact: true }).getAttribute('aria-selected'), 'true')
  } finally {
    initialRecords.resolve()
    fixture.delayedRecordList = undefined
    fixture.backgroundPolling = undefined
    fixture.statusReadError = false
  }
  console.log('OK LX 搜索页在下载状态和记录暂不可读时继续跟进已知活动批次')
} catch (error) {
  console.error('Browser errors:', pageErrors)
  console.error('Page:', await page?.locator('body').innerText())
  throw error
} finally {
  await browser?.close()
  await server.close()
}
