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
try {
  browser = await chromium.launch({ executablePath })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const app = await context.newPage()
  app.setDefaultTimeout(5000)
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const errors = []
  app.on('pageerror', error => errors.push(error.message))

  const overviewPath = '/api/v1/admin/overview'
  const tasksPath = '/api/v1/background-tasks'
  const appliedAt = '2026-04-03T11:00:00Z'
  const confirmed = {
    fields: ['cover'], track: { coverUrl: 'asset:fixture' }, stale: false,
    fieldStates: { cover: { revision: 'cover-1' } }, origins: { cover: { appliedAt } },
  }
  const song = (id, title, metadata) => ({ id, result: { title, artists: ['家庭歌手'] }, metadata })
  const recentSongs = [
    song('recoverable', '稍后取得封面的歌', confirmed),
    song('no-metadata', '没有元数据的歌', null),
    song('stale', '元数据已过期的歌', { ...confirmed, stale: true }),
    song('unconfirmed', '没有确认封面的歌', { ...confirmed, fields: ['album'] }),
  ]
  const task = (id, name) => ({ id, name, type: 'CLASSIFICATION', status: 'RUNNING', stage: 'PROCESSING',
    progress: { completed: null, total: null, unit: 'SONGS' }, statistics: {} })
  const overviewTask = task('snapshot/first', '汇总中的任务')
  const liveTask = task('live-task', '实时任务')
  let liveTasks = [liveTask]
  const overview = {
    library: null,
    sources: { total: 1, failedTotal: 0, neverScanned: 0, failed: [] },
    review: { metadataBatch: null, classification: { activeTasks: 0, reviewItems: 0, latestTaskId: '' }, missingFeedbackPending: 0 },
    tasks: { activeTotal: 9, counts: { RUNNING: 1, QUEUED: 8 }, items: [overviewTask], observedAt: '2026-04-03T12:00:00Z' },
    recentSongs,
    errors: { library: '暂时没有统计' },
  }
  const coverRequests = []
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==', 'base64')
  let overviewFails = false
  let overviewGate
  let taskReadFails = true
  let classificationReadFails = true
  const classificationDetail = Promise.withResolvers()
  const classificationReads = []
  const classificationRecord = (id, review = 0) => ({ id, status: 'COMPLETED', dimensions: ['GENRE'], autoDimensions: [], model: '本机模型',
    total: 3, completed: 3, counts: { REVIEW: review, APPLIED: 3 - review }, items: [], page: 0, size: 0, totalElements: 3, createdAt: appliedAt, updatedAt: appliedAt })
  let coverReady = false
  let taskReads = 0
  await context.route('**/api/**', async route => {
    const { pathname, searchParams } = new URL(route.request().url())
    const json = (data, status = 200) => route.fulfill({ json: data, status })
    if (pathname === '/api/v1/auth/session') return json({ username: 'admin', defaultPassword: false, mfaEnabled: true, recoveryCodesRemaining: 8 })
    if (pathname === overviewPath) {
      if (overviewFails) return json({ detail: '概览读取暂时失败' }, 503)
      const snapshot = structuredClone(overview)
      await overviewGate
      return json(snapshot)
    }
    if (pathname === tasksPath) {
      if (searchParams.get('size') === '3') {
        taskReads++
        return taskReadFails ? json({ detail: '任务列表暂不可读' }, 503)
          : json({ items: liveTasks, totalElements: liveTasks.length ? 7 : 0, observedAt: '2026-04-03T12:01:00Z' })
      }
      return json({ items: [], totalElements: 0 })
    }
    if (pathname === '/api/v1/classification/tasks') {
      const page = searchParams.get('page')
      if (route.request().frame().page() === app) classificationReads.push(page)
      if (classificationReadFails) return json({ detail: '分类任务暂不可读' }, 503)
      return json(page === '0'
        ? Array.from({ length: 20 }, (_, index) => classificationRecord(`new-${index}`))
        : [classificationRecord('older-review', 3)])
    }
    if (pathname === '/api/v1/classification/tasks/new-0' && classificationReadFails) return json({ detail: '分类任务暂不可读' }, 503)
    if (pathname === '/api/v1/classification/tasks/older-review') {
      await classificationDetail.promise
      return json({ ...classificationRecord('older-review', 3), size: 20 })
    }
    if (pathname === '/api/v1/media-sources' && searchParams.get('size') === '100') return json({ items: [], totalElements: 0 })
    if (decodeURIComponent(pathname) === '/api/v1/media-sources/家里 来源') {
      return json({ id: '家里 来源', type: 'WEBDAV', name: '家里来源', location: 'https://nas.fixture/dav/', username: '', parserProfileId: 'default' })
    }
    const cover = /^\/api\/v1\/metadata\/songs\/([^/]+)\/cover$/.exec(pathname)
    if (cover) {
      coverRequests.push({ id: cover[1], refresh: searchParams.get('refresh'), variant: searchParams.get('variant'), version: searchParams.get('v') })
      if (cover[1] === 'recoverable' && coverReady) return route.fulfill({ body: picture, contentType: 'image/png' })
      return json({ detail: '未找到封面' }, 404)
    }
    return json({ detail: '未定义测试接口' }, 404)
  })

  const matchesOverview = response => new URL(response.url()).pathname === overviewPath
  const matchesTasks = response => {
    const url = new URL(response.url())
    return url.pathname === tasksPath && url.searchParams.get('size') === '3'
  }
  async function refreshBoth(button) {
    await Promise.all([
      app.waitForResponse(matchesOverview),
      app.waitForResponse(matchesTasks),
      button.click(),
    ])
  }

  await app.goto(origin + '/admin/#/overview')
  const libraryRegion = app.getByRole('region', { name: '曲库概览', exact: true })
  await libraryRegion.waitFor({ timeout: 3000 })
  assert.ok(await libraryRegion.getByRole('heading', { name: '曲库概览', exact: true }).evaluate(element => element.getBoundingClientRect().height <= 1))
  const searchBox = await libraryRegion.getByRole('search', { name: '搜索家庭曲库', exact: true }).boundingBox()
  const refreshBox = await libraryRegion.getByRole('button', { name: '刷新曲库概览', exact: true }).boundingBox()
  assert.ok(Math.abs(searchBox.y + searchBox.height / 2 - refreshBox.y - refreshBox.height / 2) < 1)
  assert.equal(await app.getByText('快速检索家庭曲库', { exact: true }).count(), 0)
  assert.equal(await app.getByText('电视大屏与手机扫码点播入口', { exact: true }).count(), 0)
  await app.getByRole('region', { name: '客厅点歌', exact: true }).getByRole('link', { name: '打开亲友点歌', exact: true }).waitFor()
  const recentRegion = app.getByRole('region', { name: '最近入库', exact: true })
  const readinessRegion = app.getByRole('region', { name: '计算与 AI 就绪状态', exact: true })
  await readinessRegion.getByText('节点与 AI 状态读取失败', { exact: true }).waitFor()
  const taskWidget = app.locator('[aria-label="进行中的后台任务"]')
  await taskWidget.getByRole('alert').getByText('任务列表更新失败，正在显示最近结果').waitFor()
  await taskWidget.getByText('9 项进行中', { exact: true }).waitFor()
  await taskWidget.getByText(/整体进度暂不可用/).waitFor()
  const snapshotLink = taskWidget.getByRole('link', { name: /汇总中的任务/ })
  assert.match(await snapshotLink.getAttribute('href'), /\/system\/tasks\/snapshot%2Ffirst$/)
  taskReadFails = false
  await taskWidget.getByRole('button', { name: '重试', exact: true }).click()
  await taskWidget.getByText('7 项进行中', { exact: true }).waitFor()
  await taskWidget.getByRole('link', { name: /实时任务/ }).waitFor()
  await snapshotLink.waitFor({ state: 'hidden' })

  const recoverable = recentRegion.getByRole('link', { name: '查看歌曲：稍后取得封面的歌' })
  const missingCover = () => recoverable.getByRole('img', { name: '暂无歌曲封面' })
  await missingCover().waitFor()
  for (const item of recentSongs.slice(1)) {
    await app.getByRole('link', { name: `查看歌曲：${item.result.title}` }).getByRole('img', { name: '暂无歌曲封面' }).waitFor()
  }
  assert.deepEqual(coverRequests, [{ id: 'recoverable', refresh: '0', variant: 'thumbnail', version: `asset:fixture|cover-1|${appliedAt}` }])

  overviewFails = true
  await refreshBoth(app.getByRole('button', { name: '刷新曲库概览' }))
  const overviewAlert = app.getByRole('alert').filter({ hasText: '曲库概览更新失败' })
  await overviewAlert.waitFor()
  assert.equal(await missingCover().count(), 1)
  assert.equal(coverRequests.length, 1)

  overviewFails = false
  coverReady = true
  overview.readiness = { compute: { configured: false, mode: '' }, ai: { configured: false, enabledFeatures: [] } }
  const beforeOverviewRetry = taskReads
  await overviewAlert.getByRole('button', { name: '重新读取', exact: true }).click()
  const recoveredImage = recoverable.getByRole('img', { name: '稍后取得封面的歌的封面' })
  await recoveredImage.waitFor()
  await app.waitForFunction(() => document.querySelector('img[alt="稍后取得封面的歌的封面"]')?.naturalWidth > 0)
  assert.equal(await readinessRegion.getByRole('link', { name: '计算节点未配置，去设置', exact: true }).getAttribute('href'), '#/system/compute')
  assert.equal(await readinessRegion.getByRole('link', { name: 'AI 未配置，去设置', exact: true }).getAttribute('href'), '#/system/ai')
  assert.equal(taskReads, beforeOverviewRetry)
  assert.deepEqual(coverRequests.at(-1), { id: 'recoverable', refresh: '2', variant: 'thumbnail', version: `asset:fixture|cover-1|${appliedAt}` })

  const delayedOverview = Promise.withResolvers()
  const initialTaskSnapshot = overview.tasks
  const refreshOverview = app.getByRole('button', { name: '刷新曲库概览' })
  overviewGate = delayedOverview.promise
  overview.tasks = { ...initialTaskSnapshot, observedAt: '2026-04-03T12:02:00.000000001Z' }
  try {
    await Promise.all([
      app.waitForRequest(request => new URL(request.url()).pathname === overviewPath),
      app.waitForResponse(matchesTasks),
      refreshOverview.click(),
    ])
    await taskWidget.getByRole('link', { name: /实时任务/ }).waitFor()
    assert.equal(await recentRegion.getAttribute('aria-busy'), 'true')
    const completedOverview = app.waitForResponse(matchesOverview)
    delayedOverview.resolve()
    await completedOverview
    await refreshOverview.and(app.locator(':enabled')).waitFor()
    assert.equal(await recentRegion.getAttribute('aria-busy'), 'false')
    assert.equal(await snapshotLink.count(), 0, 'A late aggregate must not restore a task missing from the live list')
    assert.equal(await taskWidget.getByText('7 项进行中', { exact: true }).count(), 1)
    taskReadFails = true
    await refreshBoth(refreshOverview)
    await taskWidget.getByRole('alert').getByText('任务列表更新失败，正在显示最近结果').waitFor()
    assert.equal(await snapshotLink.count(), 0, 'A failed poll must preserve the last successful live list')
    assert.equal(await taskWidget.getByText('7 项进行中', { exact: true }).count(), 1)
  } finally {
    delayedOverview.resolve()
    overviewGate = undefined
    overview.tasks = initialTaskSnapshot
    taskReadFails = false
  }

  liveTasks = []
  await refreshBoth(refreshOverview)
  const noTasks = taskWidget.getByText('暂无运行任务', { exact: true })
  await noTasks.waitFor()
  await taskWidget.getByRole('link', { name: /实时任务/ }).waitFor({ state: 'hidden' })
  taskReadFails = true
  await refreshBoth(refreshOverview)
  await taskWidget.getByRole('alert').filter({ hasText: '暂时无法读取任务' }).waitFor()
  assert.equal(await noTasks.count(), 0, 'A failed refresh must not present the last empty task list as current')
  taskReadFails = false
  liveTasks = [task('follow-up-task', '后续运行任务')]
  await taskWidget.getByRole('button', { name: '重试', exact: true }).click()
  await taskWidget.getByRole('alert').waitFor({ state: 'hidden' })
  const followUpTask = taskWidget.getByRole('link', { name: /后续运行任务/ })
  assert.equal(await followUpTask.getAttribute('href'), '#/system/tasks/follow-up-task')

  const primary = app.getByRole('heading', { name: '待办状态暂时无法读取' }).locator('xpath=../..')
  await refreshBoth(primary.getByRole('button', { name: '重新读取', exact: true }))
  const partial = app.getByRole('alert').filter({ hasText: '待办可能不完整' })
  await refreshBoth(partial.getByRole('button', { name: '重新读取', exact: true }))
  assert.ok(coverRequests.every(request => request.id === 'recoverable'))

  overview.sources = { total: 7, failedTotal: 7, neverScanned: 0, failed: Array.from({ length: 5 }, (_, index) => ({ id: `source-${index}`, name: `家庭来源 ${index + 1}` })) }
  overview.review = { ...overview.review, classification: { activeTasks: 0, reviewItems: 3, latestTaskId: 'new-0' } }
  await refreshBoth(app.getByRole('button', { name: '刷新曲库概览' }))
  await app.getByText('7 个媒体库最近扫描失败', { exact: true }).waitFor()
  await app.getByText('家庭来源 1、家庭来源 2、家庭来源 3、家庭来源 4、家庭来源 5等', { exact: true }).waitFor()
  await app.getByText('3 首分类建议待确认', { exact: true }).waitFor()
  const reviewLink = app.getByRole('link', { name: '去确认', exact: true })
  const latestReview = '#/library/classification?task=new-0'
  assert.equal(await reviewLink.getAttribute('href'), latestReview)
  assert.deepEqual(classificationReads, [])
  const modifiedClicksUseBrowser = await reviewLink.evaluate(link => ['ctrlKey', 'metaKey'].map(key => {
    let browserHandlesClick = false
    window.addEventListener('click', event => {
      browserHandlesClick = !event.defaultPrevented
      event.preventDefault()
    }, { once: true })
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [key]: true }))
    return browserHandlesClick
  }))
  assert.deepEqual(modifiedClicksUseBrowser, [true, true])
  assert.equal(new URL(app.url()).hash, '#/overview')
  assert.deepEqual(classificationReads, [])
  await reviewLink.click()
  await app.getByText('分类任务暂不可读', { exact: true }).waitFor()
  assert.equal(new URL(app.url()).hash, '#/overview')
  const directReview = app.getByRole('link', { name: '直接打开歌曲分类', exact: true })
  const reviewHref = await directReview.getAttribute('href')
  assert.equal(reviewHref, latestReview)
  const directTab = await context.newPage()
  await directTab.goto(new URL(reviewHref, app.url()).href)
  await directTab.getByRole('heading', { name: '歌曲分类', exact: true }).waitFor()
  assert.equal(new URL(directTab.url()).hash, latestReview)
  await directTab.close()
  classificationReadFails = false
  await reviewLink.click()
  await app.waitForURL(url => url.hash === '#/library/classification?task=older-review')
  assert.deepEqual(classificationReads.slice(0, 3), ['0', '0', '1'])
  try {
    await app.getByText('正在读取分类记录…', { exact: true }).waitFor()
    assert.equal(await app.getByRole('button', { name: '开始新的分类', exact: true }).isVisible(), false)
    assert.equal(await app.getByRole('navigation', { name: '分类记录分页' }).isVisible(), false)
  } finally { classificationDetail.resolve() }
  await app.getByRole('heading', { name: '这次分类', exact: true }).waitFor()
  await app.getByText('3 首歌曲等你确认', { exact: true }).waitFor()

  overview.sources = { total: 7, failedTotal: 1, neverScanned: 0, failed: [{ id: '家里 来源', name: '家里来源' }] }
  recentSongs[0].metadata = { ...confirmed, fieldStates: { cover: { revision: 'cover-2' } } }
  await app.getByRole('heading', { name: '歌曲分类', exact: true }).waitFor()
  await Promise.all([
    app.waitForResponse(matchesOverview),
    app.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/metadata/songs/recoverable/cover'),
    app.getByRole('link', { name: '首页', exact: true }).click(),
  ])
  assert.deepEqual(coverRequests.at(-1), { id: 'recoverable', refresh: '0', variant: 'thumbnail', version: `asset:fixture|cover-2|${appliedAt}` })
  await app.getByText('1 个媒体库最近扫描失败', { exact: true }).waitFor()
  const sourceLink = app.getByRole('link', { name: '查看媒体库', exact: true })
  assert.match(await sourceLink.getAttribute('href'), /\/library\/media\?source=/)
  await sourceLink.click()
  await app.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('source') === '家里 来源')
  await app.getByRole('heading', { name: '家里来源', exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS React overview: confirmed artwork, independent task failure, authoritative counts, native classification links and lookup retry')
} finally {
  await browser?.close()
  await server.close()
}
