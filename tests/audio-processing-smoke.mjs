import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const base = '/api/v1/audio-processing'
const row = { id: 'song-one', title: '工作台验收歌曲', artists: ['验收歌手'], sourceId: 'source', sourceName: '家庭 NAS', relativePath: '验收歌曲.mp4', category: 'ELIGIBLE', audio: { state: 'UNCONFIRMED', streams: [{ id: 'a:0', channels: 2, codec: 'aac' }], jobs: [] } }
const secondPageSong = { ...row, id: 'song-two', title: '第二页验收歌曲' }
const item = { batch_id: 'batch-one', song_id: row.id, title: row.title, state: 'PENDING', category: 'ELIGIBLE', error: '' }
const batch = { id: 'batch-one', kind: 'SEPARATE', separationProfile: 'DSP_FAST', outputFormat: 'aac', state: 'PREPARING', backend: '', total: 31, categories: { ELIGIBLE: 30, READY: 1 }, counts: { PENDING: 30, SKIPPED: 1 }, items: [item], prepared: 23, selectionTotal: 31 }
const node = {
  environment: { versions: {} }, backends: [{ id: 'openvino', state: 'AVAILABLE' }, { id: 'cpu', state: 'AVAILABLE' }],
  models: [], selected: null, model: { installed: false }, operation: { state: 'IDLE', bytes: 0 }, separation: { version: 1, profiles: [{ id: 'DSP_FAST', ready: true, modelId: '' }, { id: 'LEGACY_DEMUCS', ready: false, modelId: 'demucs' }], backends: [] },
  fastClassifier: { ready: false },
}

async function mockApi(page) {
  const fixture = { songs: [], previews: [], submitted: 0, stopped: 0, batchReads: 0, detailPages: [], sourceReads: 0, ready: false, releaseIndex: false,
    state: '', nodeGate: undefined, failSubmit: false, failTaskList: false, failDetailPage: undefined, failSongPage: undefined, failItemStop: true, itemStops: 0, itemStopped: false, manyItems: false }
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const send = (json, status = 200) => route.fulfill({ json, status })
    if (request.method() === 'POST') assert.equal(request.headers()['x-csrf-token'], 'test-csrf')
    switch (url.pathname) {
      case '/api/v1/auth/session': return send({ username: 'test-admin', mfaEnabled: true, defaultPassword: false, recoveryCodesRemaining: 0 })
      case '/api/v1/auth/csrf': return send({ token: 'test-csrf' })
      case '/api/v1/background-tasks': return send({ items: [], totalElements: 0 })
      case '/api/v1/media-sources':
        fixture.sourceReads++
        if (fixture.sourcesUnavailable) return send({ detail: '歌曲来源暂不可读取' }, 503)
        return send({ items: [{ id: 'source', name: '家庭 NAS' }], totalElements: 1 })
      case base + '/node':
        await fixture.nodeGate
        return send(node)
      case base + '/songs':
        fixture.songs.push(Object.fromEntries(url.searchParams))
        if (!fixture.releaseIndex || fixture.failSongPage === url.searchParams.get('page')) return send({ detail: '索引准备中' }, 503)
        return send({ items: [url.searchParams.get('page') === '1' ? secondPageSong : row], totalElements: 31 })
      case base + '/batches':
        if (fixture.failTaskList && url.searchParams.get('kind') === 'SEPARATE') return send({ detail: '任务列表暂不可读' }, 503)
        if (fixture.longBatchHistory) {
          const recognizing = url.searchParams.get('kind') === 'RECOGNIZE'
          return send({ items: [{ ...batch, id: recognizing ? 'recognition-one' : batch.id, kind: recognizing ? 'FAST' : batch.kind, state: 'COMPLETED', counts: { SUCCEEDED: 450 }, total: 450 }], totalElements: 180 })
        }
        return send({ items: url.searchParams.get('kind') === 'SEPARATE' && fixture.state ? [{ ...batch, state: fixture.state }] : [], totalElements: url.searchParams.get('kind') === 'SEPARATE' && fixture.state ? 1 : 0 })
      case base + '/batches/preview':
        fixture.previews.push(request.postDataJSON())
        fixture.state = fixture.previews.length > 1 ? 'PREVIEW' : 'PREPARING'
        return send({ ...batch, state: fixture.state }, 202)
      case base + '/batches/batch-one':
      case base + '/batches/recognition-one': {
        fixture.batchReads++
        const page = Number(url.searchParams.get('page'))
        fixture.detailPages.push(page)
        if (fixture.longBatchHistory) {
          const recognizing = url.pathname.endsWith('/recognition-one')
          return send({ ...batch, id: recognizing ? 'recognition-one' : batch.id, kind: recognizing ? 'FAST' : batch.kind,
            state: 'COMPLETED', total: 450, counts: { SUCCEEDED: 450 }, items: [{ ...item, title: `第 ${page + 1} 页的任务歌曲`, state: 'SUCCEEDED' }] })
        }
        if (page === fixture.failDetailPage) return send({ detail: '该页任务明细暂不可读' }, 503)
        const state = fixture.state
        if (state === 'PREPARING') {
          await setTimeout(350)
          return send({ ...batch, state: fixture.ready ? 'PREVIEW' : 'PREPARING' })
        }
        const current = fixture.itemStopped ? { ...item, state: 'CANCELLED' }
          : { ...item, state: 'PROCESSING', job_state: 'RUNNING', execution: { stage: 'separate', progress: { completedFrames: 10, frames: 20 } } }
        return send({ ...batch, state, total: fixture.manyItems ? 101 : batch.total,
          items: state === 'QUEUED' ? [page > 0 ? { ...current, title: '分页里的任务歌曲' } : current] : [item] })
      }
      case base + '/batches/batch-one/items/song-one/cancel':
        fixture.itemStops++
        if (fixture.failItemStop) return send({ detail: '节点暂时无法停止此歌曲' }, 409)
        fixture.itemStopped = true
        return route.fulfill({ status: 200 })
      case base + '/batches/batch-one/cancel':
        fixture.stopped++
        fixture.state = 'CANCELLED'
        return send({ ...batch, state: fixture.state })
      case base + '/batches/batch-one/submit':
        if (fixture.failSubmit) return send({ detail: '启动队列暂不可用' }, 503)
        fixture.submitted++
        fixture.state = 'QUEUED'
        return send({ ...batch, state: 'QUEUED' })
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
  const dialog = name => page.getByRole('dialog', { name, exact: true })
  const tab = name => page.getByRole('tab', { name })
  const nodeGate = Promise.withResolvers()
  fixture.nodeGate = nodeGate.promise
  fixture.state = 'QUEUED'
  try {
    await page.goto(origin + '/admin/#/library/audio-processing')
    await page.getByText(/正在准备歌曲列表/).waitFor()
    await tab('生成任务').click()
    await page.waitForURL(/tab=tasks/)
    await button('停止').waitFor()
    assert.equal(await page.getByText('正在连接计算节点', { exact: true }).isVisible(), true)
  } finally {
    fixture.state = ''
    nodeGate.resolve()
  }
  const pending = fixture.songs.length
  await setTimeout(1300)
  assert.equal(fixture.songs.length, pending)
  fixture.releaseIndex = true
  await tab('歌曲').click()
  await page.getByRole('checkbox', { name: '选择工作台验收歌曲' }).waitFor()
  const environment = page.locator('summary').filter({ hasText: '生成环境已就绪' })
  const environmentHeading = page.getByRole('heading', { name: '音轨处理环境', exact: true })
  await environment.click()
  await environmentHeading.waitFor()
  await environmentHeading.click()
  assert.equal(await environmentHeading.isVisible(), true)
  await tab('生成任务').click()
  await environmentHeading.waitFor({ state: 'hidden', timeout: 3000 })
  await tab('歌曲').click()
  const songPages = page.getByRole('navigation', { name: '音轨歌曲分页' })
  await button('第 2 页', songPages).click()
  await button('第 2 页', songPages).and(page.locator('[aria-current=page]')).waitFor()
  const firstPage = page.waitForResponse(response => new URL(response.url()).searchParams.get('page') === '0' && new URL(response.url()).pathname === base + '/songs')
  await button('第 1 页', songPages).click()
  await firstPage
  assert.ok(fixture.songs.some(query => query.page === '1'))
  await page.getByRole('radio', { name: '可生成伴奏', exact: true }).check()
  await page.getByRole('combobox', { name: '音轨数量' }).selectOption('1')
  await page.getByText('家庭 NAS', { exact: true }).last().waitFor()
  const filter = page.locator('summary').filter({ hasText: '更多筛选' })
  await filter.click()
  await page.getByLabel('歌手', { exact: true }).fill('未提交歌手')
  await page.keyboard.press('Escape')
  assert.equal(await page.getByLabel('歌手', { exact: true }).isVisible(), false)
  await filter.click()
  await page.getByLabel('歌手', { exact: true }).fill('切换页签时未提交')
  await tab('歌曲').focus()
  await page.keyboard.press('ArrowRight')
  await page.waitForURL(/tab=recognition/)
  await tab('识别任务').focus()
  await page.keyboard.press('ArrowLeft')
  await page.waitForURL(url => !url.hash.includes('tab='))
  await filter.click()
  assert.equal(await page.getByLabel('歌手', { exact: true }).inputValue(), '')
  await page.keyboard.press('Escape')

  const songSearch = page.getByRole('searchbox', { name: '歌曲名称' })
  const searchesWithTitle = title => page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname === base + '/songs' && (url.searchParams.get('title') ?? '') === title
  })
  await songSearch.fill('已应用的歌名')
  await Promise.all([searchesWithTitle('已应用的歌名'), songSearch.press('Enter')])
  await button('选择全部 31 首').click()
  const selectedSongs = page.getByRole('region', { name: '批量处理所选歌曲' })
  await selectedSongs.getByText('已选 31 首', { exact: true }).waitFor()
  const readsBeforeEditing = fixture.songs.length
  await songSearch.press('ControlOrMeta+A')
  await songSearch.press('Backspace')
  assert.equal(await songSearch.inputValue(), '')
  assert.equal(await selectedSongs.isVisible(), true)
  await songSearch.fill('未提交的其他歌名')
  assert.equal(fixture.songs.length, readsBeforeEditing)
  await Promise.all([searchesWithTitle(''), button('清除歌曲搜索').click()])
  await selectedSongs.waitFor({ state: 'hidden' })
  assert.equal(await songSearch.evaluate(element => document.activeElement === element), true)
  assert.equal(fixture.songs.at(-1).state, 'ELIGIBLE')
  assert.equal(fixture.songs.at(-1).streams, '1')

  await button('选择全部 31 首').click()
  await button('生成伴奏').last().click()
  await button('预览处理范围', dialog('生成独立伴奏')).click()
  const confirm = dialog('确认生成伴奏')
  await confirm.getByText(/正在准备所选歌曲：23 \/ 31/).waitFor()
  assert.equal(await button('开始生成', confirm).isDisabled(), true)
  assert.deepEqual(fixture.previews[0], { ids: [], all: true, filter: { title: '', artist: '', sourceId: '', streams: 1, state: 'ELIGIBLE', songId: '' }, backend: '', separationProfile: 'DSP_FAST', outputFormat: 'aac' })
  fixture.ready = true
  await button('取消准备', confirm).click()
  await confirm.getByText('已取消准备。').waitFor()
  await setTimeout(500)
  assert.equal(await button('开始生成', confirm).isDisabled(), true)
  assert.equal(fixture.stopped, 1)
  await button('返回', confirm).click()
  await button('生成伴奏').last().click()
  const submissionRefresh = Promise.withResolvers()
  fixture.nodeGate = submissionRefresh.promise
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === base + '/node')
  await button('预览处理范围', dialog('生成独立伴奏')).click()
  await confirm.getByText('工作台验收歌曲', { exact: true }).waitFor()
  fixture.failSubmit = true
  try {
    await button('开始生成', confirm).click()
    await confirm.getByRole('alert').filter({ hasText: '启动队列暂不可用' }).waitFor()
  } finally {
    submissionRefresh.resolve()
  }
  await refreshed
  assert.equal(await confirm.getByText('启动队列暂不可用').isVisible(), true)
  fixture.failSubmit = false
  fixture.manyItems = true
  await button('开始生成', confirm).click()
  await page.waitForURL(url => url.hash.includes('tab=tasks') && url.hash.includes('batch=batch-one'))
  const detail = dialog('任务详情')
  await detail.getByText(/分离进度|当前阶段|生成伴奏/).first().waitFor()
  assert.equal(fixture.submitted, 1)
  const detailPages = detail.getByRole('navigation', { name: '任务歌曲分页' })
  await detail.getByText(row.title, { exact: true }).waitFor()
  fixture.failDetailPage = 2
  await button('第 3 页', detailPages).click()
  await detail.getByRole('alert').filter({ hasText: '该页任务明细暂不可读' }).waitFor()
  assert.equal(await detail.getByText(row.title, { exact: true }).count(), 0)
  assert.equal(await button('停止' + row.title, detail).count(), 0)
  assert.equal(fixture.itemStops, 0)
  fixture.failDetailPage = undefined
  await button('重试明细', detail).click()
  await detail.getByText('分页里的任务歌曲', { exact: true }).waitFor()
  assert.equal(fixture.detailPages.at(-1), 2)
  const failedStopRefresh = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === base + '/batches/batch-one')
  await button('停止分页里的任务歌曲', detail).click()
  const stopSong = dialog('停止生成这首歌？')
  await button('停止这首', stopSong).click()
  await failedStopRefresh
  await detail.getByRole('alert').filter({ hasText: '节点暂时无法停止此歌曲' }).waitFor()
  fixture.failItemStop = false
  await button('停止分页里的任务歌曲', detail).click()
  fixture.failDetailPage = 2
  await button('停止这首', stopSong).click()
  await detail.getByRole('alert').filter({ hasText: '该页任务明细暂不可读' }).waitFor()
  await detail.getByText('正在显示本页上次读取的歌曲状态。', { exact: true }).waitFor()
  assert.equal(await detail.getByText('分页里的任务歌曲', { exact: true }).isVisible(), true)
  assert.equal(await button('查看歌曲', detail).isEnabled(), true)
  assert.equal(await button('停止分页里的任务歌曲', detail).isDisabled(), true)
  assert.equal(fixture.itemStops, 2)
  fixture.failDetailPage = undefined
  await button('重试明细', detail).click()
  await detail.getByText('已取消', { exact: true }).waitFor()
  assert.equal(await button('停止分页里的任务歌曲', detail).count(), 0)
  assert.equal(fixture.itemStops, 2)
  assert.equal(fixture.detailPages.at(-1), 2)
  await button('关闭', detail).click()
  const detailOpener = button('查看详情')
  await detailOpener.press('Enter')
  await detail.waitFor()
  await page.keyboard.press('Escape')
  await detail.waitFor({ state: 'hidden' })
  await detailOpener.and(page.locator(':focus')).waitFor({ timeout: 3000 })
  await button('停止').click()
  const stop = dialog('停止这次生成？')
  await button('继续处理', stop).click()
  assert.equal(fixture.stopped, 1)
  await button('停止').click()
  fixture.failTaskList = true
  await button('停止任务', stop).click()
  await page.getByRole('alert').filter({ hasText: '任务列表暂不可读' }).waitFor()
  await page.getByText('已取消', { exact: true }).waitFor()
  assert.equal(fixture.stopped, 2)

  fixture.failTaskList = false
  await tab('歌曲').click()
  const firstSong = page.getByRole('checkbox', { name: '选择' + row.title, exact: true })
  await firstSong.check()
  fixture.failSongPage = '1'
  await button('第 2 页', songPages).click()
  await page.getByText(/正在准备歌曲列表/).waitFor()
  assert.equal(await firstSong.count(), 0, 'A failed page must not offer rows from another page for selection')
  assert.equal(await page.getByRole('checkbox', { name: '选择本页歌曲' }).isDisabled(), true)
  await selectedSongs.getByText('已选 1 首', { exact: true }).waitFor()
  fixture.failSongPage = undefined
  const secondSong = page.getByRole('checkbox', { name: '选择' + secondPageSong.title, exact: true })
  await secondSong.check()
  await selectedSongs.getByText('已选 2 首', { exact: true }).waitFor()
  await button('生成伴奏', selectedSongs).click()
  await button('预览处理范围', dialog('生成独立伴奏')).click()
  await confirm.getByText(row.title, { exact: true }).waitFor()
  assert.deepEqual(fixture.previews.at(-1), {
    ids: ['song-one', 'song-two'], all: false,
    filter: { title: '', artist: '', sourceId: '', streams: 1, state: 'ELIGIBLE', songId: '' },
    backend: '', separationProfile: 'DSP_FAST', outputFormat: 'aac',
  })
  assert.equal(fixture.submitted, 1, 'Checking the preview must not submit the batch')
  await button('返回', confirm).click()

  fixture.longBatchHistory = true
  await page.reload()
  for (const [tabName, kind] of [['生成任务', 'SEPARATE'], ['识别任务', 'RECOGNIZE']]) {
    await tab(tabName).click()
    const panel = page.getByRole('tabpanel', { name: tabName, exact: true })
    const batchPager = panel.getByRole('navigation', { name: '批量任务分页' })
    await button('第 6 页', batchPager).waitFor({ timeout: 3500 })
    await Promise.all([
      page.waitForResponse(response => {
        const url = new URL(response.url())
        return url.pathname === base + '/batches' && url.searchParams.get('kind') === kind && url.searchParams.get('page') === '5'
      }),
      button('向后跳 5 页', batchPager).click(),
    ])
    assert.equal(await button('第 6 页', batchPager).getAttribute('aria-current'), 'page')
    await button('查看详情', panel).click()
    await detail.getByText('第 1 页的任务歌曲', { exact: true }).waitFor()
    await button('向后跳 5 页', detailPages).click()
    await detail.getByText('第 6 页的任务歌曲', { exact: true }).waitFor()
    await button('向前跳 5 页', detailPages).click()
    await detail.getByText('第 1 页的任务歌曲', { exact: true }).waitFor()
    await button('关闭', detail).click()
    assert.equal(await button('第 6 页', batchPager).getAttribute('aria-current'), 'page')
    await button('向前跳 5 页', batchPager).click()
    assert.equal(await button('第 1 页', batchPager).getAttribute('aria-current'), 'page')
  }
  console.log('OK 生成及识别批次列表、长任务明细的五页快跳')

  const linkedPage = await browser.newPage({ viewport: { width: 390, height: 844 } })
  linkedPage.on('pageerror', error => errors.push(error.message))
  const linked = await mockApi(linkedPage)
  linked.longBatchHistory = true
  linked.releaseIndex = true
  linked.sourcesUnavailable = true
  await linkedPage.goto(origin + '/admin/#/library/audio-processing?tab=tasks&batch=batch-one')
  const linkedDetail = linkedPage.getByRole('dialog', { name: '任务详情', exact: true })
  await linkedDetail.getByText('第 1 页的任务歌曲', { exact: true }).waitFor()
  assert.equal(linked.sourceReads, 0, 'A direct batch link must not read the hidden songs source filter')
  linked.sourcesUnavailable = false
  await button('关闭', linkedDetail).click()
  await linkedPage.getByRole('tab', { name: '歌曲', exact: true }).click()
  const source = linkedPage.getByRole('combobox', { name: '歌曲来源', exact: true })
  await source.selectOption('source')
  assert.equal(await source.inputValue(), 'source')
  assert.equal(linked.sourceReads, 1)

  const firstAmbiguousRead = linked.songs.length
  await linkedPage.goto(origin + '/admin/?bookmark=duplicate-song#/library/audio-processing?tab=setup&tab=songs&song=song-one&song=song-two')
  await linkedPage.getByRole('tab', { name: '歌曲', exact: true, selected: true }).waitFor()
  await linkedPage.getByRole('checkbox', { name: '选择工作台验收歌曲', exact: true }).waitFor()
  assert.match(new URL(linkedPage.url()).hash, /^#\/library\/audio-processing\?/)
  assert.equal(linked.songs.length > firstAmbiguousRead, true)
  assert.equal(linked.songs.slice(firstAmbiguousRead).some(query => 'songId' in query), false)

  const previousBatchReads = linked.batchReads
  await linkedPage.goto(origin + '/admin/?bookmark=duplicate-batch#/library/audio-processing?tab=tasks&batch=batch-one&batch=recognition-one')
  await linkedPage.getByRole('tab', { name: '生成任务', exact: true, selected: true }).waitFor()
  await button('查看详情', linkedPage).waitFor()
  assert.equal(await linkedDetail.count(), 0)
  assert.equal(linked.batchReads, previousBatchReads)
  await linkedPage.close()
  console.log('OK 批次深链接独立读取，首次进入歌曲页读取已恢复的媒体来源')

  const pollingPage = await browser.newPage({ viewport: { width: 390, height: 844 } })
  pollingPage.on('pageerror', error => errors.push(error.message))
  pollingPage.setDefaultTimeout(7000)
  try {
    const activeBatch = await mockApi(pollingPage)
    activeBatch.state = 'QUEUED'
    activeBatch.releaseIndex = true
    await pollingPage.clock.install()
    const summaryRead = () => pollingPage.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === base + '/batches' && url.searchParams.get('kind') === 'SEPARATE'
    })
    await Promise.all([summaryRead(), pollingPage.goto(origin + '/admin/#/library/audio-processing?tab=tasks')])

    async function holdNextRead(path) {
      const release = Promise.withResolvers()
      await pollingPage.route(url => url.pathname === path, async route => {
        await release.promise
        await route.fallback()
      }, { times: 1 })
      return release.resolve
    }
    const nextRequest = path => pollingPage.waitForRequest(request => new URL(request.url()).pathname === path)

    async function readAcrossPoll(path, start, result) {
      const release = await holdNextRead(path)
      try {
        const [initial] = await Promise.all([nextRequest(path), start()])
        await Promise.all([summaryRead(), pollingPage.clock.fastForward(4500)])
        await pollingPage.clock.runFor(50)
        assert.equal(initial.failure(), null, 'Polling must let the current request finish')
        const response = pollingPage.waitForResponse(response => response.request() === initial)
        release()
        await response
        await result.waitFor()
      } finally {
        release()
      }
      await Promise.all([
        pollingPage.waitForResponse(response => new URL(response.url()).pathname === path),
        pollingPage.clock.fastForward(4500),
      ])
    }

    const pollingDetail = pollingPage.getByRole('dialog', { name: '任务详情', exact: true })
    await readAcrossPoll(base + '/batches/batch-one', () => button('查看详情', pollingPage).click(), pollingDetail.getByText(row.title, { exact: true }))
    await button('关闭', pollingDetail).click()
    await readAcrossPoll(base + '/songs', () => pollingPage.getByRole('tab', { name: '歌曲', exact: true }).click(), pollingPage.getByRole('checkbox', { name: '选择' + row.title, exact: true }))

    const release = await holdNextRead(base + '/songs')
    try {
      const [pending] = await Promise.all([
        nextRequest(base + '/songs'),
        pollingPage.clock.fastForward(4500),
      ])
      const cancelled = pollingPage.waitForEvent('requestfailed', request => request === pending)
      await Promise.all([cancelled, pollingPage.getByRole('radio', { name: '可生成伴奏', exact: true }).check()])
      await pollingPage.getByRole('checkbox', { name: '选择' + row.title, exact: true }).waitFor()
    } finally {
      release()
    }
  } finally {
    await pollingPage.close()
  }
  console.log('OK 活动批次轮询保留慢速明细和歌曲请求，切换筛选时取消旧请求')
  assert.deepEqual(errors, [])
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  console.log('OK 音轨环境面板点外收起、音轨索引重试、跨页选择与请求范围、后台准备与取消、提交和停止失败恢复、任务明细与键盘焦点恢复、停止后明细读取失败恢复、停止回执保留')
} catch (error) {
  console.error('Browser errors:', errors)
  console.error('Page:', await page?.locator('body').innerText())
  throw error
} finally {
  await browser?.close()
  await server.close()
}
