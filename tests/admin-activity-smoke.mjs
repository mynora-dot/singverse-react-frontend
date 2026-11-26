import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const now = '2026-11-25T02:00:00.000Z'
const date = { createdAt: now, updatedAt: now, startedAt: now, finishedAt: now, observedAt: now }
const task = {
  id: 'batch', type: 'LX_DOWNLOAD', businessId: 'download-batch', name: '验收歌曲下载', subjectName: '验收曲库', status: 'PARTIAL', stage: 'PARTIAL',
  isBatch: true, batches: [], childrenCounts: { failed: 1, completed: 21 }, detailMode: 'ITEMS',
  operation: { status: 'PARTIAL', stage: 'PARTIAL', progress: { completed: 21, total: 22, percent: 95, unit: 'SONGS' } },
  progress: { completed: 21, total: 22, percent: 95, unit: 'SONGS' }, relatedAvailable: true, relatedPath: '/library/downloads?tab=records&batch=download-batch',
  statistics: { review: 1 }, execution: {}, error: 'LX_DOWNLOAD_FAILED', ...date,
}
const scan = {
  ...task, id: 'scan', type: 'WEBDAV_SCAN', name: '扫描批次', status: 'QUEUED', stage: 'WAITING_RECOGNITION', detailMode: 'CHILDREN',
  operation: { status: 'COMPLETED', stage: 'COMPLETED', progress: { completed: null, total: null, percent: null, unit: 'SONGS' } },
  progress: { completed: null, total: null, percent: null, unit: 'SONGS' }, statistics: { total_songs: 4 }, error: '',
  childrenCounts: { queued: 2, pendingDiscovery: 2 }, waitingReason: '等待后续音轨处理',
}
const child = {
  ...scan, id: 'probe', type: 'AUDIO_JOB', name: '歌曲探测任务', status: 'COMPLETED', stage: 'COMPLETED',
  isBatch: false, batches: [{ id: scan.id, name: scan.name }], execution: { stage: 'encode', progress: { completedFrames: 400, frames: 400 } },
}
const feedback = {
  id: 'feedback', title: '朋友的缺歌', artist: '示例歌手', description: '希望补齐原版', source: 'PARTY',
  submittedBy: '聚会亲友', status: 'PENDING', handlingNote: '', revision: 4, resolvedSongId: null,
  resolvedSongTitle: null, resolvedSongArtists: [], resolvedSongAvailable: false, ...date,
}
const identity = { songId: 'song', title: '验收歌曲', artists: ['示例歌手'], versionLabel: '原版', sourceName: '验收曲库' }
const popular = { ...identity, playCount: 31, effectivePlayCount: 21, completedCount: 4, lastPlayedAt: now }
const entry = { ...identity, id: 'playback', clientType: 'ADMIN', deviceName: '', startedAt: now, endedAt: now, playedMs: 40000, durationMs: 80000, status: 'STOPPED', effective: false }
const song = { id: identity.songId, relativePath: 'song.mp4', sourceName: identity.sourceName, result: { title: identity.title, artists: identity.artists } }
const itemReference = 'work-' + '1234567890abcdef'.repeat(8)
const pageOf = (items, url, totalElements = items.length) => ({ items, totalElements, size: 20, page: Number(url.searchParams.get('page') ?? 0), observedAt: now })

async function mockApi(page) {
  const calls = []
  const creates = []
  const updates = []
  const uploads = []
  const failures = { tasks: false, children: false, popular: false, historyDetail: false, feedbackDetail: false }
  let latestFeedback = feedback
  let failFeedbackRefresh = ''
  const options = { popularEmpty: false, deferredPopular: undefined }
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    calls.push({ url, method })
    const send = (json, status = 200) => route.fulfill({ json, status })
    switch (url.pathname) {
      case '/api/v1/auth/session':
        return send({ username: 'test-admin', defaultPassword: false, mfaEnabled: true, recoveryCodesRemaining: 0 })
      case '/api/v1/auth/csrf':
        return send({ token: 'test-token' })
      case '/api/v1/background-tasks':
        if (url.searchParams.get('size') === '20' && options.deferredTasks) await options.deferredTasks
        if (failures.tasks) return send({ detail: '任务服务暂不可用' }, 503)
        if (url.searchParams.get('size') === '1' && options.taskBadgeTotal !== undefined) return send(pageOf([task], url, options.taskBadgeTotal))
        if (failures.taskPage && url.searchParams.get('size') === '20' && url.searchParams.get('page') === '1') {
          return send({ detail: '该页任务批次暂不可读' }, 503)
        }
        if (url.searchParams.get('q') === '无结果') return send(pageOf([], url))
        if (url.searchParams.get('type') === 'WEBDAV_SCAN') return send(pageOf([scan], url, 80))
        return send(pageOf([task], url, options.longTaskHistory ? 180 : 1))
      case '/api/v1/media-sources/source/embedded-metadata/import-jobs':
        assert.equal(request.headers()['x-csrf-token'], 'test-token')
        assert.equal(request.headers()['content-type'], 'application/zip')
        assert.equal(url.searchParams.get('applyMode'), 'preview')
        uploads.push(request.postData())
        if (options.cancelUpload) {
          await options.cancelUpload
          return route.abort()
        }
        if (uploads.length === 1) return send({ detail: '首次上传失败' }, 503)
        return send({ id: 'import-job', state: 'QUEUED' }, 202)
      case '/api/v1/background-tasks/batch':
        return send(task)
      case '/api/v1/background-tasks/scan':
        return send(options.scanCancelled
          ? { ...scan, status: 'CANCELLED', stage: 'CANCELLED', relatedAvailable: false, observedAt: '2026-11-25T03:20:00.000Z' }
          : scan)
      case '/api/v1/background-tasks/probe': return send(child)
      case '/api/v1/background-tasks/probe/children': return send({ ...pageOf([], url), counts: {} })
      case '/api/v1/background-tasks/scan/children': {
        if (failures.children) return send({ detail: '子任务读取失败' }, 503)
        if (failures.childPage && url.searchParams.get('page') === '1') return send({ detail: '该页子任务暂不可读' }, 503)
        const completedOnly = url.searchParams.get('status') === 'COMPLETED'
        const matching = completedOnly
          ? { ...child, id: 'completed-probe', name: '已完成的探测任务' }
          : { ...child, status: 'QUEUED', stage: 'QUEUED' }
        const queued = options.longTaskHistory ? 180 : 25
        return send({ ...pageOf([matching], url, completedOnly ? 1 : queued), counts: { QUEUED: queued, COMPLETED: 1 } })
      }
      case '/api/v1/background-tasks/batch/items': {
        await options.deferredTaskItems
        const status = url.searchParams.get('status')
        const failed = status === 'FAILED'
        const items = failed
          ? [{ id: 'failed', title: identity.title, message: '音源返回 HTTP 403', status: 'FAILED', execution: {} }]
          : [{ id: 'success', title: '已入库测试歌', message: itemReference, status: 'SUCCESS', execution: {} }]
        const succeeded = options.longTaskHistory ? 180 : 21
        const total = failed ? 1 : status === 'SUCCESS' ? succeeded : succeeded + 1
        return send({ ...pageOf(items, url, total), counts: { 'FAILED': 1, 'SUCCESS': succeeded } })
      }
      case '/api/v1/playback-history/popular':
        if (options.deferredPopular) {
          await options.deferredPopular
          return send({ detail: '过期的排行错误' }, 503)
        }
        if (failures.popular) return send({ detail: '暂时无法读取播放记录' }, 503)
        return send(options.popularEmpty ? pageOf([], url) : pageOf([popular], url, 45))
      case '/api/v1/playback-history/summary':
        return send({ totalPlays: 31, effectivePlays: 21, playedSongs: 9, playedMs: 500000 })
      case '/api/v1/playback-history':
        if (failures.historyDetail && url.searchParams.has('songId') && url.searchParams.get('page') === '1') {
          return send({ detail: '该页单曲播放历史暂不可读' }, 503)
        }
        if (url.searchParams.has('songId')) {
          const firstPage = url.searchParams.get('page') === '0'
          const entries = Array.from({ length: firstPage ? 20 : 1 }, (_, index) => {
            const number = firstPage ? index + 1 : 21
            return { ...entry, id: `playback-${number}`, deviceName: `播放设备 ${number}` }
          })
          return send(pageOf(entries, url, 21))
        }
        return send(pageOf([entry], url))
      case '/api/v1/missing-song-feedback':
        if (method === 'POST') {
          assert.equal(request.headers()['x-csrf-token'], 'test-token')
          const registration = request.postDataJSON()
          creates.push(registration)
          if (creates.length === 1) return send({ detail: '首次请求失败，请重试' }, 503)
          if (options.feedbackEmpty) {
            options.feedbackEmpty = false
            latestFeedback = { ...feedback, ...registration, source: 'ADMIN', revision: 1 }
            failFeedbackRefresh = '登记已写入，但缺歌列表暂不可读'
            return send(latestFeedback, 201)
          }
          return send(feedback, 201)
        }
        if (failFeedbackRefresh) {
          const detail = failFeedbackRefresh
          failFeedbackRefresh = ''
          await options.deferredFeedbackRefresh
          return send({ detail }, 503)
        }
        await options.deferredFeedbackList
        if (failures.feedbackList) return send({ detail: '该页缺歌反馈暂不可读' }, 503)
        if (options.feedbackEmpty) return send(pageOf([], url))
        return send(url.searchParams.get('status') === 'ALL' || url.searchParams.get('status') === latestFeedback.status
          ? pageOf([latestFeedback], url, 45) : pageOf([], url))
      case '/api/v1/missing-song-feedback/feedback':
        if (method === 'GET' && failures.feedbackDetail) return send({ detail: '暂时无法读取这条缺歌反馈' }, 503)
        if (method === 'PUT') {
          assert.equal(request.headers()['x-csrf-token'], 'test-token')
          const update = request.postDataJSON()
          updates.push(update)
          latestFeedback = { ...latestFeedback, ...update, revision: update.revision + 1,
            resolvedSongTitle: update.resolvedSongId ? identity.title : null, resolvedSongArtists: update.resolvedSongId ? identity.artists : [],
            resolvedSongAvailable: !!update.resolvedSongId, resolvedAt: update.resolvedSongId ? now : null }
          failFeedbackRefresh = '处理结果已写入，但缺歌列表暂不可读'
        }
        return send(latestFeedback)
      case '/api/v1/media-songs': {
        if (options.feedbackPicker) {
          if (url.searchParams.get('search') === 'song.mp4') return send(pageOf([song], url))
          if (url.searchParams.get('search') === identity.artists[0]) {
            const thirdPage = url.searchParams.get('page') === '2'
            if (thirdPage) await options.deferredPickerPage
            const choices = thirdPage ? [song] : [{ ...song, id: 'other-song', result: { title: '另一首已入库歌曲', artists: identity.artists } }]
            return send(pageOf(choices, url, 41))
          }
          return send(pageOf([], url))
        }
        return send(pageOf([song], url))
      }
      default:
        return send({ detail: 'Fixture route unavailable' }, 404)
    }
  })
  return { calls, creates, updates, uploads, failures, options }
}

const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
  chromium.executablePath(),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].find(existsSync)
const server = await createServer({ root, server: { port: 0, hmr: false, watch: null } })
let browser
try {
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ executablePath: chrome })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(6000)
  const failures = []
  page.on('pageerror', error => failures.push(error))
  const fixture = await mockApi(page)
  const visit = hash => page.goto(origin + '/admin/#' + hash)
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  async function checkEntryLayout(row, columns, stacked) {
    await row.waitFor()
    const rectangles = await row.getByRole('cell').evaluateAll(cells => cells.map(cell => {
      const { left, top, right } = cell.getBoundingClientRect()
      return { left, top, right, clientWidth: cell.clientWidth, scrollWidth: cell.scrollWidth }
    }))
    assert.equal(rectangles.length, columns)
    for (let index = 1; index < columns; index++) {
      assert.equal(rectangles[index].top > rectangles[index - 1].top, stacked)
      assert.equal(rectangles[index].left > rectangles[index - 1].left, !stacked)
    }
    assert.ok(rectangles.at(-1).right <= (await page.evaluate(() => window.innerWidth)))
    assert.ok(rectangles.every(cell => cell.scrollWidth <= cell.clientWidth + 1))
  }

  await visit('/system/tasks')
  await page.getByRole('heading', { name: '后台任务', exact: true }).waitFor()
  await button('历史记录').click()
  await page.waitForURL(/view=HISTORY/)
  await page.getByLabel('任务类型').selectOption('LX_DOWNLOAD')
  await page.waitForURL(/type=LX_DOWNLOAD/)
  await page.getByLabel('搜索任务名称或编号').fill('验收')
  await button('搜索').click()
  await page.waitForURL(/view=HISTORY&type=LX_DOWNLOAD&q=/)
  const taskSearch = page.getByRole('searchbox', { name: '搜索任务名称或编号' })
  const downloadTask = page.getByRole('link', { name: '验收歌曲下载', exact: true })
  const downloadHeading = page.getByRole('heading', { name: '验收歌曲下载', exact: true })
  await downloadTask.waitFor()
  await taskSearch.fill('未提交的任务搜索')
  const pendingDownloadItems = Promise.withResolvers()
  const searchFailedSong = page.getByRole('link', { name: '重新搜索歌曲', exact: true })
  fixture.options.deferredTaskItems = pendingDownloadItems.promise
  try {
    await downloadTask.click()
    await downloadHeading.waitFor()
    const businessLink = page.getByRole('link', { name: '查看下载记录', exact: true })
    assert.equal(new URL(await businessLink.getAttribute('href'), page.url()).hash, '#' + task.relatedPath)
    assert.equal(await searchFailedSong.count(), 0, 'Do not offer an empty search before the failed song has been read')
  } finally {
    pendingDownloadItems.resolve()
    fixture.options.deferredTaskItems = undefined
  }
  await searchFailedSong.click()
  await page.waitForURL(url => {
    const [path, search] = url.hash.split('?')
    const filters = new URLSearchParams(search)
    return path === '#/library/downloads' && filters.get('tab') === 'search' && filters.get('q') === identity.title
  })
  await page.goBack()
  await downloadHeading.waitFor()
  await page.goBack()
  await downloadTask.waitFor()
  assert.equal(await taskSearch.inputValue(), '验收', 'Returning with browser history restores the applied search')
  await taskSearch.fill('另一份未提交的搜索')
  await page.goForward()
  await downloadHeading.waitFor()
  await page.getByRole('link', { name: '返回任务列表' }).click()
  await downloadTask.waitFor()
  assert.equal(await taskSearch.inputValue(), '验收', 'Returning with the list link restores the applied search')
  await page.getByRole('link', { name: '验收歌曲下载', exact: true }).click()
  await page.getByRole('heading', { name: '验收歌曲下载', exact: true }).waitFor()
  const overview = page.getByRole('region', { name: '任务概览' })
  const entries = page.getByRole('region', { name: '结果明细' })
  await overview.getByText('验收歌曲：音源返回 HTTP 403', { exact: true }).waitFor()
  const partialStatus = page.locator('[data-slot="badge"]').filter({ hasText: /^部分完成$/ })
  const statusColor = status => status.evaluate(node => {
    const { color, backgroundColor } = getComputedStyle(node)
    return { color, backgroundColor }
  })
  assert.deepEqual(await statusColor(partialStatus), { color: 'rgb(146, 86, 0)', backgroundColor: 'rgb(255, 245, 227)' })
  await button('切换深色外观').click()
  assert.deepEqual(await statusColor(partialStatus), { color: 'rgb(239, 189, 103)', backgroundColor: 'rgb(48, 41, 29)' })
  await button('切换浅色外观').click()
  await entries.getByText('共 22 条', { exact: true }).waitFor()
  const resultRow = entries.getByRole('row').filter({ hasText: '已入库测试歌' })
  await checkEntryLayout(resultRow, 3, true)
  await resultRow.getByText('歌曲 / 条目', { exact: true }).waitFor()
  await page.setViewportSize({ width: 320, height: 720 })
  await checkEntryLayout(resultRow, 3, true)
  await resultRow.getByRole('cell').filter({ hasText: itemReference }).waitFor()
  await page.setViewportSize({ width: 1280, height: 900 })
  await checkEntryLayout(resultRow, 3, false)
  await entries.getByRole('columnheader', { name: '歌曲 / 条目', exact: true }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByLabel('明细状态').selectOption('SUCCESS')
  await page.waitForURL(/itemStatus=SUCCESS/)
  await entries.getByText('共 21 条', { exact: true }).waitFor()
  assert.equal(await entries.getByText('共 22 条', { exact: true }).count(), 0)
  await button('第 2 页', entries).click()
  await page.waitForURL(/itemPage=1/)
  await overview.getByText('验收歌曲：音源返回 HTTP 403', { exact: true }).waitFor()
  await entries.getByText('已入库测试歌').waitFor()
  await page.getByRole('link', { name: '返回任务列表', exact: true }).click()
  await page.waitForURL(/\/system\/tasks\?view=HISTORY/)
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('q'), '验收')
  await page.getByRole('link', { name: '验收歌曲下载', exact: true }).waitFor()
  fixture.failures.tasks = true
  await button('刷新').click()
  await page.getByText('仍显示上次成功读取的结果。').waitFor()
  assert.equal(await page.getByRole('link', { name: '验收歌曲下载', exact: true }).isVisible(), true)
  fixture.failures.tasks = false
  const pendingTaskRetry = Promise.withResolvers()
  fixture.options.deferredTasks = pendingTaskRetry.promise
  const failedTaskRead = page.getByText(/^最近读取：.*读取失败，等待重试$/)
  try {
    await Promise.all([
      page.waitForRequest(request => {
        const url = new URL(request.url())
        return url.pathname.endsWith('/background-tasks') && url.searchParams.get('q') === '验收'
      }),
      button('重试').press('Enter'),
    ])
    await button('刷新').and(page.locator(':disabled')).waitFor()
    assert.ok(await page.getByText('仍显示上次成功读取的结果。').isVisible(), 'A pending retry must keep the failed-read notice beside the previous data')
    assert.ok(await failedTaskRead.isVisible())
    assert.ok(await button('重试').and(page.locator(':focus')).isVisible())
  } finally {
    fixture.options.deferredTasks = undefined
    pendingTaskRetry.resolve()
  }
  await page.getByText('任务服务暂不可用').waitFor({ state: 'hidden' })
  await failedTaskRead.waitFor({ state: 'hidden' })

  fixture.options.longTaskHistory = true
  await button('刷新').click()
  const batchCount = page.getByText('共 180 个批次', { exact: true })
  const batchPager = page.getByRole('navigation', { name: '任务分页', exact: true })
  await batchCount.waitFor()
  fixture.failures.taskPage = true
  await button('第 2 页', batchPager).click()
  const unreadableTaskPage = page.getByText('该页任务批次暂不可读', { exact: true })
  await unreadableTaskPage.waitFor()
  assert.equal(await downloadTask.count(), 0, 'A failed batch page must not show the prior page’s rows')
  assert.equal(await button('第 2 页', batchPager).getAttribute('aria-current', { timeout: 1500 }), 'page')
  assert.equal(await batchCount.isVisible(), true)
  await button('第 1 页', batchPager).click()
  await unreadableTaskPage.waitFor({ state: 'hidden' })
  await downloadTask.waitFor()
  fixture.failures.taskPage = false

  await taskSearch.fill('')
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('q'), '验收', 'Deleting draft text does not submit the filter')
  await taskSearch.fill('新筛选')
  fixture.failures.tasks = true
  await button('搜索').click()
  await page.getByText('任务服务暂不可用').waitFor()
  assert.equal(await page.getByRole('link', { name: '验收歌曲下载', exact: true }).count(), 0)
  assert.equal(await page.getByText('仍显示上次成功读取的结果。').count(), 0)
  assert.equal(await batchCount.count(), 0)
  assert.equal(await batchPager.count(), 0)
  fixture.failures.tasks = false
  await button('清除搜索关键词').click()
  await page.waitForURL(/tasks\?view=HISTORY&type=LX_DOWNLOAD$/)
  await page.getByRole('link', { name: '验收歌曲下载', exact: true }).waitFor()
  fixture.options.longTaskHistory = false
  console.log('OK 后台任务列表、失败原因、明细分页与返回导航')

  await visit('/system/tasks?view=HISTORY&type=METADATA&status=FAILED&q=无结果')
  await button('清除筛选').click()
  await page.waitForURL(/tasks\?view=HISTORY$/)
  assert.equal(await page.getByLabel('搜索任务名称或编号').inputValue(), '')

  const [ambiguousList] = await Promise.all([
    page.waitForRequest(request => {
      const url = new URL(request.url())
      return url.pathname.endsWith('/background-tasks') && url.searchParams.get('size') === '20'
    }),
    visit('/system/tasks?view=HISTORY&view=ACTIVE&type=LX_DOWNLOAD&type=WEBDAV_SCAN&status=FAILED&status=QUEUED&q=旧词&q=新词'),
  ])
  assert.deepEqual(Object.fromEntries(new URL(ambiguousList.url()).searchParams), { view: 'ACTIVE', page: '0', size: '20' })
  assert.equal(await button('未完成').getAttribute('aria-pressed'), 'true')
  assert.equal(await taskSearch.inputValue(), '')

  const [ambiguousChild] = await Promise.all([
    page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/probe/children')),
    visit('/system/tasks/probe?view=ALL&fromBatch=missing-batch&fromBatch=scan&itemStatus=COMPLETED&itemStatus=QUEUED&itemType=TRANSCODE&itemType=AUDIO_JOB'),
  ])
  assert.deepEqual(Object.fromEntries(new URL(ambiguousChild.url()).searchParams), { page: '0', size: '20' })
  const returnToBatch = page.getByRole('link', { name: '返回批次' })
  await returnToBatch.click()
  await page.waitForURL(url => url.hash === '#/system/tasks/scan?view=ALL')

  await visit('/system/tasks/scan?view=ALL&type=WEBDAV_SCAN&q=scan&page=2&itemPage=1&itemStatus=QUEUED&itemType=AUDIO_JOB')
  await overview.getByText('扫描自身：处理完成', { exact: false }).waitFor()
  await overview.getByText('2 首等待后续阶段判断或创建').waitFor()
  await overview.getByText('尚未创建子任务').waitFor()
  await overview.getByRole('heading', { name: '等待后续音轨处理' }).waitFor()
  assert.equal(await overview.getByRole('progressbar').count(), 0)
  const scanEntries = page.getByRole('region', { name: '任务明细' })
  const probe = scanEntries.getByRole('link', { name: '歌曲探测任务' })
  const childRow = scanEntries.getByRole('row').filter({ has: page.getByRole('link', { name: '歌曲探测任务' }) })
  await checkEntryLayout(childRow, 4, true)
  await childRow.getByText('当前阶段与进度', { exact: true }).waitFor()
  await probe.click()
  await page.getByRole('heading', { name: '歌曲探测任务', exact: true }).waitFor()
  const completedStatus = page.locator('[data-slot="badge"]').filter({ hasText: /^处理完成$/ }).first()
  assert.deepEqual(await statusColor(completedStatus), { color: 'rgb(24, 112, 68)', backgroundColor: 'rgb(237, 247, 240)' })
  assert.equal(await overview.getByText(/^当前阶段 \d+%/).count(), 0)
  await page.getByRole('link', { name: '返回批次' }).click()
  await probe.waitFor()
  assert.equal(await scanEntries.getByLabel('明细状态').inputValue(), 'QUEUED')
  assert.equal(await scanEntries.getByLabel('明细类型').inputValue(), 'AUDIO_JOB')
  assert.equal(await button('第 2 页', scanEntries).getAttribute('aria-current'), 'page')
  await scanEntries.getByText('共 25 条', { exact: true }).waitFor()
  const scanReads = () => fixture.calls.filter(({ url }) => url.pathname.endsWith('/scan/children')).length
  fixture.failures.children = true
  await page.getByText('子任务读取失败').waitFor()
  assert.equal(await probe.isVisible(), true)
  assert.equal(await scanEntries.getByText('共 25 条', { exact: true }).isVisible(), true)
  const countAfterFailure = scanReads()
  fixture.failures.children = false
  await page.waitForTimeout(2500)
  assert.equal(scanReads(), countAfterFailure)
  await page.getByText('子任务读取失败').waitFor({ state: 'hidden' })
  assert.equal(scanReads(), countAfterFailure + 1)
  const visible = state => page.evaluate(state => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
  await visible('hidden')
  const countWhileHidden = scanReads()
  await page.waitForTimeout(2200)
  assert.equal(scanReads(), countWhileHidden)
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/scan/children')),
    visible('visible'),
  ])
  assert.equal(scanReads(), countWhileHidden + 1)
  await page.getByRole('link', { name: '返回任务列表' }).click()
  await page.waitForURL(/tasks\?view=ALL&type=WEBDAV_SCAN&q=scan&page=2$/)
  await page.getByRole('link', { name: '扫描批次', exact: true }).waitFor()

  fixture.failures.children = true
  await page.getByRole('link', { name: '扫描批次', exact: true }).click()
  await page.getByText('子任务读取失败').waitFor()
  await page.getByRole('heading', { name: '扫描批次', exact: true }).waitFor()
  await page.getByRole('link', { name: '前往相关页面' }).waitFor()
  assert.equal(await scanEntries.getByText('尚无子任务记录').count(), 0, 'An unread page is not a known empty task')
  const observedStamp = page.getByText(/^最近读取：/)
  assert.equal(await observedStamp.count(), 0, 'A parent-task read alone does not acknowledge unread items')
  fixture.failures.children = false
  await button('重试').click()
  await probe.waitFor()
  const lastSuccessfulRead = await observedStamp.textContent()
  assert.ok(lastSuccessfulRead)

  fixture.failures.childPage = true
  await button('第 2 页', scanEntries).click()
  const unreadableChildPage = page.getByText('该页子任务暂不可读', { exact: true })
  await unreadableChildPage.waitFor()
  assert.equal(await probe.count(), 0, 'The failed page must not show the prior page’s rows')
  assert.equal(await button('第 2 页', scanEntries).getAttribute('aria-current', { timeout: 1500 }), 'page')
  await button('第 1 页', scanEntries).click()
  await unreadableChildPage.waitFor({ state: 'hidden' })
  await probe.waitFor()
  assert.equal(await button('第 1 页', scanEntries).getAttribute('aria-current'), 'page')
  fixture.failures.childPage = false

  fixture.options.scanCancelled = true
  fixture.failures.children = true
  await button('刷新').click()
  await page.getByText('子任务读取失败').waitFor()
  await page.getByText('关联对象或原业务任务已移除或过期，任务记录仍保留。').waitFor()
  await page.getByText('已取消', { exact: true }).first().waitFor()
  assert.equal(await probe.isVisible(), true, 'The last successful result for the same filter remains usable')
  assert.equal(await observedStamp.textContent(), lastSuccessfulRead + ' · 读取失败，等待重试')
  await Promise.all([
    page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname.endsWith('/scan/children') && url.searchParams.get('status') === 'COMPLETED' && response.status() === 503
    }),
    scanEntries.getByLabel('明细状态').selectOption('COMPLETED'),
  ])
  await page.waitForURL(/itemStatus=COMPLETED/)
  await page.getByText('子任务读取失败').waitFor()
  assert.equal(await probe.count(), 0, 'A failed new filter must not offer actions from the prior filter')
  assert.equal(await scanEntries.getByText('共 25 条', { exact: true }).count(), 0, 'Do not show a previous filter total')
  assert.equal(await observedStamp.count(), 0, 'The new filter has not received a successful read')
  fixture.failures.children = false
  await button('重试').click()
  await scanEntries.getByRole('link', { name: '已完成的探测任务' }).waitFor()
  assert.equal(await probe.count(), 0)
  const currentSuccessfulRead = await observedStamp.textContent()
  assert.ok(currentSuccessfulRead)
  assert.notEqual(currentSuccessfulRead, lastSuccessfulRead)
  console.log('OK 子任务失败回退、轮询延时、隐藏暂停及返回批次保留筛选')

  fixture.options.longTaskHistory = true
  const taskPager = page.getByRole('navigation', { name: '任务分页' })
  for (const [hash, parameter, endpoint] of [
    ['/system/tasks?view=HISTORY&type=LX_DOWNLOAD', 'page', '/background-tasks'],
    ['/system/tasks/batch?view=HISTORY&itemStatus=SUCCESS', 'itemPage', '/batch/items'],
    ['/system/tasks/scan?view=ALL&itemType=AUDIO_JOB&itemStatus=QUEUED', 'itemPage', '/scan/children'],
  ]) {
    await visit(hash)
    await button('第 6 页', taskPager).waitFor({ timeout: 3000 })
    await Promise.all([
      page.waitForResponse(response => {
        const url = new URL(response.url())
        return url.pathname.endsWith(endpoint) && url.searchParams.get('page') === '5'
      }),
      button('向后跳 5 页', taskPager).click(),
    ])
    await page.waitForURL(url => url.hash === `#${hash}&${parameter}=5`)
    await taskPager.locator('button[aria-current="page"]').filter({ hasText: /^6$/ }).waitFor()
    await button('向前跳 5 页', taskPager).click()
    await page.waitForURL(url => url.hash === `#${hash}`)
    await taskPager.locator('button[aria-current="page"]').filter({ hasText: /^1$/ }).waitFor()
  }
  fixture.options.longTaskHistory = false
  console.log('OK 后台任务和两类明细可按原分页规则跨五页并保留筛选')

  await visit('/system/tasks?type=SHARE_IMPORT')
  await page.getByRole('heading', { name: '后台任务', exact: true }).waitFor()
  await page.evaluate(async () => {
    const { uploadPackage } = await import('/src/admin/modules/background-tasks/package-uploads.ts')
    await uploadPackage({ id: 'source', name: '待入库歌曲', location: 'webdav' }, new File(['fake-zip'], '资料包.zip'), 'preview')
  })
  const uploads = page.getByRole('region', { name: '当前标签页的资料包上传' })
  await uploads.getByText('首次上传失败').waitFor()
  await button('重试上传', uploads).click()
  await uploads.waitFor({ state: 'hidden' })
  assert.deepEqual(fixture.uploads, ['fake-zip', 'fake-zip'])
  console.log('OK 本标签页 WebDAV 上传失败提示和同一资料包重试')

  const pendingUpload = Promise.withResolvers()
  fixture.options.cancelUpload = pendingUpload.promise
  try {
    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/embedded-metadata/import-jobs')),
      page.evaluate(async () => {
        const { uploadPackage } = await import('/src/admin/modules/background-tasks/package-uploads.ts')
        void uploadPackage({ id: 'source', name: '待入库歌曲', location: 'webdav' }, new File(['cancelled-zip'], '待重试.zip'), 'preview')
      }),
    ])
    await button('取消上传', uploads).click()
    await uploads.getByRole('status').getByText('上传已取消').waitFor()
    await uploads.getByText('待重试.zip', { exact: false }).waitFor()
  } finally {
    fixture.options.cancelUpload = undefined
    pendingUpload.resolve()
  }
  await page.getByLabel('任务状态').selectOption('CANCELLED')
  await uploads.getByRole('status').getByText('上传已取消').waitFor()
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/embedded-metadata/import-jobs') && response.status() === 202),
    button('重试上传', uploads).click(),
  ])
  await page.getByLabel('任务状态').selectOption('')
  await uploads.waitFor({ state: 'hidden' })
  assert.deepEqual(fixture.uploads, ['fake-zip', 'fake-zip', 'cancelled-zip', 'cancelled-zip'])
  console.log('OK 本标签页取消上传后可按状态查看并重试保留的文件')

  fixture.failures.popular = true
  await visit('/library/playback-history')
  const popularTab = page.getByRole('tab', { name: '热门排行' })
  const historyResults = page.getByRole('region', { name: '歌曲播放查询结果' })
  await historyResults.getByRole('alert').getByText('暂时无法读取播放记录').waitFor()
  assert.equal(await historyResults.getByText('暂无热门歌曲').count(), 0)
  assert.deepEqual((await page.getByLabel('当前筛选下的播放统计').locator('dd').allTextContents()).map(text => text.trim()), ['—', '—', '—', '—'])
  fixture.failures.popular = false
  fixture.options.popularEmpty = true
  await button('重试', historyResults).click()
  await historyResults.getByText('暂无热门歌曲').waitFor()
  fixture.options.popularEmpty = false
  await button('刷新').click()
  await page.getByRole('table', { name: '热门排行' }).waitFor()
  await page.getByRole('img', { name: '暂无歌曲封面' }).waitFor()
  await button('近 7 天').click()
  const playbackSearch = page.getByRole('searchbox', { name: '搜索播放记录' })
  await playbackSearch.fill('示例歌手')
  await button('搜索').click()
  await page.getByRole('table', { name: '热门排行' }).waitFor()
  const playbackReads = () => fixture.calls.filter(({ url }) => url.pathname.startsWith('/api/v1/playback-history')).length
  const readsBeforeEditing = playbackReads()
  await playbackSearch.fill('')
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(playbackReads(), readsBeforeEditing)
  await playbackSearch.fill('示例歌手')
  await popularTab.focus()
  await page.keyboard.press('ArrowRight')
  await page.getByText('未计入：后台试听', { exact: true }).waitFor()
  assert.ok(fixture.calls.some(({ url }) => url.pathname.endsWith('/playback-history') && url.searchParams.get('q') === '示例歌手' && url.searchParams.get('period') === '7d'))
  const playbackRow = historyResults.locator('article').first()
  const playbackHeading = historyResults.getByText('歌曲 / 歌手', { exact: true })
  const durationLabel = playbackRow.getByText('实际播放', { exact: true })
  const timeCell = playbackRow.locator('time').locator('..')
  const songCell = playbackRow.getByRole('heading', { name: identity.title }).locator('../../..')
  const historyAction = button('查看验收歌曲的全部播放历史', playbackRow)
  const withinSameRow = async (first, second) => {
    const [left, right] = await Promise.all([first.boundingBox(), second.boundingBox()])
    return Math.abs(left.y + left.height / 2 - right.y - right.height / 2) < 2
  }
  assert.ok((await playbackRow.boundingBox()).width < 580)
  assert.ok((await timeCell.boundingBox()).y >= (await songCell.boundingBox()).y + (await songCell.boundingBox()).height)
  assert.equal(await playbackHeading.isVisible(), false)
  assert.equal(await durationLabel.isVisible(), true)
  await page.setViewportSize({ width: 1040, height: 844 })
  const mediumWidth = (await playbackRow.boundingBox()).width
  assert.ok(mediumWidth > 580 && mediumWidth <= 1080)
  assert.equal(await withinSameRow(timeCell, historyAction), true, 'A medium-width list keeps the time and history action in its first row')
  assert.equal(await playbackHeading.isVisible(), false)
  assert.equal(await durationLabel.isVisible(), true)
  await page.setViewportSize({ width: 1180, height: 844 })
  assert.ok((await playbackRow.boundingBox()).width > 1080)
  assert.equal(await playbackHeading.isVisible(), true, 'A wide list shows its column headings using the width of the list')
  assert.equal(await durationLabel.isVisible(), false)
  await page.setViewportSize({ width: 390, height: 844 })
  await button('查看验收歌曲的全部播放历史').click()
  const history = page.getByRole('dialog', { name: '全部播放历史' })
  await history.getByText('共 21 条', { exact: true }).waitFor()
  assert.equal(await history.locator('article').count(), 20)
  await history.locator('article').filter({ hasText: '播放设备 20' }).scrollIntoViewIfNeeded()
  const closeHistory = button('关闭', history)
  assert.equal(await closeHistory.evaluate(button => {
    const { left, right, top, bottom } = button.getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight && button.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
  }), true, 'The drawer close button can be clicked while the last row is visible')
  fixture.failures.historyDetail = true
  await button('下一页', history).click()
  await history.getByRole('alert').getByText('该页单曲播放历史暂不可读').waitFor()
  assert.equal(await history.getByText('未计入：后台试听', { exact: true }).count(), 0)
  fixture.failures.historyDetail = false
  await button('重试', history).click()
  await history.getByText('第 2 / 2 页').waitFor()
  await history.locator('article').filter({ hasText: '播放设备 21' }).waitFor()
  assert.ok(fixture.calls.some(({ url }) => url.searchParams.get('songId') === 'song' && url.searchParams.get('period') === 'all' && url.searchParams.get('page') === '1'))
  assert.ok(fixture.calls.filter(({ url }) => url.searchParams.has('songId')).every(({ url }) => !url.searchParams.has('q')))
  await page.setViewportSize({ width: 580, height: 844 })
  assert.equal(await button('第 1 页', history).isVisible(), false)
  assert.equal(await button('上一页', history).isEnabled(), true)
  await page.setViewportSize({ width: 600, height: 844 })
  await button('第 1 页', history).click({ timeout: 3000 })
  await history.getByText('第 1 / 2 页').waitFor()
  await history.locator('article').filter({ hasText: '播放设备 20' }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.keyboard.press('Escape')
  await history.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '查看验收歌曲的全部播放历史')
  const clearedSearch = page.waitForRequest(request => {
    const url = new URL(request.url())
    return url.pathname === '/api/v1/playback-history' && !url.searchParams.has('q') && url.searchParams.get('period') === '7d'
  })
  await button('清除搜索').click()
  await clearedSearch
  assert.equal(await playbackSearch.inputValue(), '')
  assert.equal(await playbackSearch.evaluate(input => input === document.activeElement), true)
  const outdated = Promise.withResolvers()
  fixture.options.deferredPopular = outdated.promise
  await Promise.all([
    page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/playback-history/popular')),
    popularTab.click(),
  ])
  const recordsTab = page.getByRole('tab', { name: '播放记录' })
  await recordsTab.click()
  await page.getByText('未计入：后台试听', { exact: true }).waitFor()
  fixture.options.deferredPopular = undefined
  outdated.resolve()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await historyResults.getByRole('alert').count(), 0)
  await page.setViewportSize({ width: 600, height: 844 })
  await popularTab.click()
  await button('第 3 页', historyResults).click({ timeout: 3000 })
  await page.getByRole('table', { name: '热门排行' }).getByRole('cell', { name: '41', exact: true }).waitFor()
  await button('全部时间').click()
  await page.getByRole('table', { name: '热门排行' }).getByRole('cell', { name: '1', exact: true }).waitFor()
  assert.ok(fixture.calls.some(({ url }) => url.pathname.endsWith('/playback-history/popular') && url.searchParams.get('page') === '0' && url.searchParams.get('period') === 'all'))
  await page.setViewportSize({ width: 390, height: 844 })
  console.log('OK 热门排行、查询草稿和清除、读取失败重试、窄屏页码跳转和单曲全部历史')

  await visit('/library/missing-feedback')
  await page.getByText(/亲友点歌 · 聚会亲友/).waitFor()
  await page.setViewportSize({ width: 1120, height: 844 })
  const feedbackSearch = page.getByRole('searchbox', { name: '搜索缺歌反馈' })
  await feedbackSearch.fill('朋友')
  const readFeedback = (query, index = '0') => page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname.endsWith('/missing-song-feedback') && url.searchParams.get('q') === query && url.searchParams.get('page') === index
  })
  await Promise.all([readFeedback('朋友'), button('搜索 / 刷新').click()])
  await feedbackSearch.clear()
  const feedbackPager = page.getByRole('navigation', { name: '分页', exact: true })
  const thirdFeedbackPage = button('第 3 页', feedbackPager)
  const pendingFeedbackPage = Promise.withResolvers()
  fixture.options.deferredFeedbackList = pendingFeedbackPage.promise
  fixture.failures.feedbackList = true
  try {
    await thirdFeedbackPage.click()
    await page.getByText('正在读取缺歌反馈…', { exact: true }).waitFor()
    assert.equal(await thirdFeedbackPage.getAttribute('aria-current', { timeout: 1000 }), 'page')
    assert.equal(await thirdFeedbackPage.isDisabled(), true)
    assert.equal(await button('查看 / 处理').count(), 0)
  } finally {
    pendingFeedbackPage.resolve()
    fixture.options.deferredFeedbackList = undefined
  }
  await page.getByRole('alert').getByText('该页缺歌反馈暂不可读', { exact: true }).waitFor()
  assert.equal(await feedbackPager.count(), 0)
  fixture.failures.feedbackList = false
  await Promise.all([readFeedback('朋友', '2'), button('重新加载').click()])
  await page.getByRole('button', { name: '第 3 页' }).and(page.locator('[aria-current="page"]')).waitFor()
  assert.ok(fixture.calls.some(({ url }) => url.pathname.endsWith('/missing-song-feedback') && url.searchParams.get('q') === '朋友' && url.searchParams.get('page') === '2'))
  const detail = page.getByRole('dialog', { name: '处理缺歌反馈' })
  fixture.failures.feedbackDetail = true
  await button('查看 / 处理').click()
  const detailReadError = page.getByRole('alert').getByText('暂时无法读取这条缺歌反馈', { exact: true })
  await detailReadError.waitFor()
  assert.equal(await button('查看 / 处理').count(), 0, 'A failed initial detail read hides the stale list until it is reloaded')
  assert.equal(await button('第 3 页').count(), 0)
  assert.equal(await page.getByText('没有找到符合条件的反馈', { exact: true }).count(), 0)
  fixture.failures.feedbackDetail = false
  const delayedListRead = Promise.withResolvers()
  fixture.options.deferredFeedbackList = delayedListRead.promise
  const listRead = readFeedback('朋友', '2')
  try {
    await button('重新加载').click()
    await page.getByText('正在读取缺歌反馈…', { exact: true }).waitFor()
    assert.equal(await button('查看 / 处理').count(), 0)
  } finally {
    delayedListRead.resolve()
  }
  await listRead
  await page.getByRole('button', { name: '第 3 页' }).and(page.locator('[aria-current="page"]')).waitFor()
  await detailReadError.waitFor({ state: 'hidden' })
  await button('查看 / 处理').click()
  await detail.getByRole('heading', { name: feedback.title }).waitFor()
  await button('取消', detail).click()
  await detail.waitFor({ state: 'hidden' })
  await feedbackSearch.focus()
  await Promise.all([readFeedback(''), button('清除缺歌搜索').click()])
  await feedbackSearch.and(page.locator(':focus')).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await button('登记缺歌').click()
  const registration = page.getByRole('dialog', { name: '登记缺歌' })
  await registration.getByLabel('缺歌名称').fill('登记测试歌')
  await button('保存登记', registration).click()
  await registration.getByText('首次请求失败，请重试').waitFor()
  assert.equal(await registration.getByLabel('缺歌名称').inputValue(), '登记测试歌')
  await button('保存登记', registration).click()
  await registration.waitFor({ state: 'hidden' })
  assert.equal(fixture.creates.length, 2)
  assert.equal(fixture.creates[0].requestId, fixture.creates[1].requestId)
  await button('查看 / 处理').click()
  await detail.getByLabel('设置缺歌处理状态').selectOption('RESOLVED')
  assert.equal(await button('保存处理结果', detail).isDisabled(), true)
  fixture.options.feedbackPicker = true
  const pickerTrigger = button('选择已补齐的歌曲', detail)
  await pickerTrigger.click()
  const picker = page.getByRole('dialog', { name: '关联已补齐的歌曲' })
  await picker.getByText('没有匹配歌曲', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await picker.waitFor({ state: 'hidden' })
  await pickerTrigger.and(page.locator(':focus')).waitFor()
  await page.keyboard.press('Enter')
  await picker.getByText('没有匹配歌曲', { exact: true }).waitFor()
  const songSearch = picker.getByRole('searchbox', { name: '搜索关联歌曲' })
  await button('清除关联歌曲搜索', picker).press('Enter')
  await songSearch.and(page.locator(':focus')).waitFor()
  await songSearch.fill('song.mp4')
  await button('搜索歌曲', picker).click()
  await button('关联歌曲：验收歌曲', picker).waitFor()
  await songSearch.fill('示例歌手')
  await button('搜索歌曲', picker).click()
  await button('关联歌曲：另一首已入库歌曲', picker).waitFor()
  const pendingPickerPage = Promise.withResolvers()
  fixture.options.deferredPickerPage = pendingPickerPage.promise
  const thirdPickerPage = button('第 3 页', picker)
  try {
    await thirdPickerPage.click()
    await picker.getByText('正在读取曲库…', { exact: true }).waitFor()
    assert.equal(await thirdPickerPage.getAttribute('aria-current', { timeout: 1000 }), 'page')
    assert.equal(await thirdPickerPage.isDisabled(), true)
    assert.equal(await button('关联歌曲：另一首已入库歌曲', picker).count(), 0)
    assert.equal(await picker.getByText('没有匹配歌曲', { exact: true }).count(), 0)
  } finally {
    pendingPickerPage.resolve()
    fixture.options.deferredPickerPage = undefined
  }
  await button('关联歌曲：验收歌曲', picker).click()
  await picker.waitFor({ state: 'hidden' })
  await button('重新关联歌曲', detail).and(page.locator(':focus')).waitFor()
  await detail.getByLabel('缺歌处理备注').fill('已提供关联')
  const registerFeedback = button('登记缺歌')
  const delayedHandlingRead = Promise.withResolvers()
  fixture.options.deferredFeedbackRefresh = delayedHandlingRead.promise
  try {
    await button('保存处理结果', detail).click()
    await detail.waitFor({ state: 'hidden' })
    await page.getByText('处理结果已保存', { exact: true }).waitFor()
    assert.equal(await registerFeedback.isDisabled(), true, 'Registration must wait for the pending post-write list refresh')
  } finally {
    delayedHandlingRead.resolve()
  }
  assert.deepEqual(fixture.updates, [{ revision: 4, status: 'RESOLVED', handlingNote: '已提供关联', resolvedSongId: 'song' }])
  await page.getByText('处理结果已写入，但缺歌列表暂不可读', { exact: true }).waitFor()
  assert.equal(await registerFeedback.isEnabled(), true)
  const current = page.getByRole('article').filter({ hasText: feedback.title })
  await current.getByText('已补齐', { exact: true }).waitFor()
  await current.getByText(identity.title, { exact: true }).waitFor()
  await button('重新加载').click()
  await page.getByText('处理结果已写入，但缺歌列表暂不可读', { exact: true }).waitFor({ state: 'hidden' })
  await current.getByText('已补齐', { exact: true }).waitFor()
  await page.getByLabel('缺歌处理状态').selectOption('RESOLVED')
  await button('查看 / 处理', current).click()
  await detail.getByLabel('设置缺歌处理状态').selectOption('CLOSED')
  await button('保存处理结果', detail).click()
  await page.getByText('处理结果已写入，但缺歌列表暂不可读', { exact: true }).waitFor()
  assert.equal(await current.count(), 0)
  assert.deepEqual(fixture.updates.at(-1), { revision: 5, status: 'CLOSED', handlingNote: '已提供关联', resolvedSongId: null })
  await page.getByLabel('缺歌处理状态').selectOption('CLOSED')
  await current.getByText('已关闭', { exact: true }).waitFor()

  fixture.options.feedbackEmpty = true
  await page.getByLabel('缺歌处理状态').selectOption('ALL')
  const emptyFeedback = page.getByText('还没有缺歌反馈', { exact: true })
  await emptyFeedback.waitFor()
  await button('登记第一首缺歌').click()
  await registration.getByLabel('缺歌名称').fill('首次登记的歌曲')
  const delayedFeedback = Promise.withResolvers()
  fixture.options.deferredFeedbackRefresh = delayedFeedback.promise
  try {
    await button('保存登记', registration).click()
    await page.getByText('缺歌已登记', { exact: true }).waitFor()
    assert.equal(await emptyFeedback.count(), 0, 'The old empty state must disappear after registration')
    await page.getByText('正在读取缺歌反馈…', { exact: true }).waitFor()
    assert.equal(await registerFeedback.isDisabled(), true)
  } finally {
    delayedFeedback.resolve()
  }
  await page.getByRole('alert').getByText('登记已写入，但缺歌列表暂不可读', { exact: true }).waitFor()
  assert.equal(await registerFeedback.isEnabled(), true)
  assert.equal(await emptyFeedback.count(), 0)
  assert.equal(await button('登记第一首缺歌').count(), 0)
  assert.equal(await page.getByText('共 0 条', { exact: true }).count(), 0)
  await button('重新加载').click()
  await page.getByRole('heading', { name: '首次登记的歌曲', exact: true }).waitFor()
  console.log('OK 缺歌来源、幂等登记、曲库歌手与文件名搜索、直达页码及首次登记和处理后的读回失败恢复')

  fixture.options.taskBadgeTotal = 103
  await page.reload()
  const taskLinkName = '任务中心，103 个进行中'
  const topTaskLink = page.getByRole('navigation', { name: '主要功能', exact: true }).getByRole('link', { name: taskLinkName, exact: true })
  await topTaskLink.getByText('99+', { exact: true }).waitFor()
  await button('打开导航菜单').click()
  const mobileNavigation = page.getByRole('dialog', { name: '全部功能', exact: true })
  const mobileTaskLink = mobileNavigation.getByRole('link', { name: taskLinkName, exact: true })
  await mobileTaskLink.getByText('任务中心', { exact: true }).waitFor()
  const mobileTaskBadge = mobileTaskLink.getByText('99+', { exact: true })
  await mobileTaskBadge.waitFor()
  assert.equal(await mobileTaskBadge.getAttribute('aria-hidden'), 'true')
  await mobileTaskLink.click()
  await mobileNavigation.waitFor({ state: 'hidden' })
  await page.getByRole('heading', { name: '后台任务', exact: true }).waitFor()
  assert.deepEqual(failures, [])
  console.log('OK 手机任务中心显示 99+ 徽标、可读完整计数并打开任务列表')
} finally {
  await browser?.close()
  await server.close()
}
