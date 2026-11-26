import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const api = '/api/v1/classification'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64')
const settings = { enabled: true, serviceName: 'NAS', model: '本机模型', intervalSeconds: 3 }
const song = { id: 'song-1', sourceName: '家中 NAS', relativePath: 'songs/song.mp3', result: { title: '待分类的歌曲', artists: ['验收歌手'] } }
const input = { songId: song.id, title: song.result.title, artists: song.result.artists, album: '家庭唱片', releaseDate: '2020', language: '未知', version: 'UNKNOWN', qualityTags: [] }
const tag = { id: 'pop', name: '流行', active: true, revision: 4, count: 7, dimension: 'GENRE', aliases: [] }
const otherTag = { id: 'calm', name: '舒缓', active: true, revision: 1, count: 1, dimension: 'MOOD', aliases: [] }
let tags = [tag, otherTag]
let classification = { songId: song.id, revision: 0, dimensions: {} }
let history = []
let status = 'RUNNING'
let itemStatus = 'REVIEW'
let secondItemStatus = 'FAILED'
let taskReadError = ''
let deferFailedResults
let historyReadError = ''
let undoReceipt
let loseNextChangeReceipt = false
let changeReceipt
let failManyRead = false
let cancelled = false
let failCancelledRead = false
let delayVocabulary = false
const initialVocabulary = Promise.withResolvers()
const previews = []
const launches = []
const taskQueries = []
const songQueries = []
let songTotal = 45
const applies = []
const manyApplies = []
const manyQueries = []
const cancellationQueries = []
const changes = []
const undos = []
const tagWrites = []
const coverUploads = []
const coverRemovals = []
const errors = []

function task(filter = '') {
  const item = {
    id: 'item-1', input, songId: song.id, status: itemStatus, revision: 0, current: classification,
    suggestion: { dimensions: { GENRE: [tag.id] }, reasons: { GENRE: '根据歌曲发行信息推断' }, newTagSuggestions: ['未发布的新标签'] },
  }
  const another = { ...item, id: 'item-2', songId: 'song-2', status: secondItemStatus, input: { ...input, title: '需要重试的歌曲' }, suggestion: null }
  const items = [item, another].filter(row => !filter || row.status === filter)
  return {
    id: 'run-1', status, model: settings.model, total: 2, completed: secondItemStatus === 'PENDING' ? 1 : 2, dimensions: ['GENRE', 'LANGUAGE'],
    autoDimensions: [], counts: { REVIEW: itemStatus === 'REVIEW' ? 1 : 0, FAILED: secondItemStatus === 'FAILED' ? 1 : 0, APPLIED: itemStatus === 'APPLIED' ? 1 : 0 },
    items, page: 0, size: 20, totalElements: items.length, createdAt: '2026-10-28T00:00:00Z',
  }
}

const manyItems = Array.from({ length: 22 }, (_, index) => {
  const songId = `review-song-${index + 1}`
  return {
    id: `review-row-${index + 1}`, input: { ...input, songId, title: `待审核歌曲 ${index + 1}` },
    songId, status: 'REVIEW', revision: 0, current: { songId, revision: 0, dimensions: {} },
    suggestion: { dimensions: { GENRE: [tag.id], MOOD: [otherTag.id] }, reasons: {}, newTagSuggestions: [] },
  }
})

function manyTask(page, filter) {
  const items = manyItems.filter(row => !filter || row.status === filter)
  const pending = manyItems.filter(row => row.status === 'REVIEW').length
  return {
    ...task(), id: 'multi-review', status: 'COMPLETED', total: manyItems.length, completed: manyItems.length, dimensions: ['GENRE', 'MOOD'],
    counts: { REVIEW: pending, APPLIED: manyItems.length - pending }, items: items.slice(page * 20, (page + 1) * 20), page, totalElements: items.length,
  }
}

function cancellableTask(page = 0, filter = '') {
  const pendingStatus = cancelled ? 'CANCELLED' : 'PENDING'
  const pending = manyItems.map((item, index) => ({ ...item, status: pendingStatus, suggestion: null,
    error: cancelled ? '任务已终止，未继续分类' : null, input: { ...item.input, title: `待处理歌曲 ${index + 1}` } }))
  const rows = [...pending, { ...manyItems[0], id: 'cancel-review', status: 'REVIEW', input: { ...input, title: '终止前已生成建议' } }]
  const items = rows.filter(item => !filter || item.status === filter)
  return { ...task(), id: 'cancel-pending', status: cancelled ? 'CANCELLED' : 'PAUSED', total: rows.length,
    completed: cancelled ? rows.length : 1, counts: { PENDING: cancelled ? 0 : pending.length, PROCESSING: 0, REVIEW: 1,
      APPLIED: 0, UNCHANGED: 0, FAILED: 0, CANCELLED: cancelled ? pending.length : 0 },
    items: items.slice(page * 20, (page + 1) * 20), page, totalElements: items.length }
}

const reply = (route, json, status = 200) => route.fulfill({ status, json })

async function mock(route) {
  const request = route.request()
  const { pathname, searchParams } = new URL(request.url())
  const method = request.method()
  switch (pathname) {
    case '/api/v1/auth/session': return reply(route, { username: 'smoke-admin', defaultPassword: false, mfaEnabled: false, recoveryCodesRemaining: 0 })
    case '/api/v1/auth/csrf': return reply(route, { token: 'fixture-token' })
    case '/api/v1/background-tasks': return reply(route, { items: [], totalElements: 0, activeCount: 0 })
    case '/api/v1/media-sources': return reply(route, { items: [{ id: 'source-home', name: '家中 NAS' }, { id: 'source-local', name: '本地磁盘' }], totalElements: 2 })
    case '/api/v1/media-songs':
      songQueries.push(Object.fromEntries(searchParams))
      return reply(route, { items: [song], page: Number(searchParams.get('page')), size: 20, totalElements: songTotal })
    case api + '/settings': return reply(route, settings)
    case api + '/tags':
      if (delayVocabulary) {
        await initialVocabulary.promise
        return reply(route, { detail: '词表读取暂不可用' }, 503)
      }
      return reply(route, tags)
    case api + '/tags/pop':
      tagWrites.push(request.postDataJSON())
      tags[0] = { ...tags[0], ...tagWrites.at(-1), revision: tags[0].revision + 1 }
      return reply(route, tags[0])
    case api + '/tags/pop/cover':
      if (method === 'GET') return route.fulfill({ contentType: 'image/png', body: png })
      if (method === 'DELETE') {
        coverRemovals.push(searchParams.get('version'))
        tags[0] = { ...tags[0], coverVersion: undefined, coverPath: undefined }
      } else {
        const version = searchParams.get('version')
        coverUploads.push({ version, body: request.postDataBuffer().toString('utf8') })
        if ((version ?? '') !== (tags[0].coverVersion ?? '')) return reply(route, { detail: '封面已被修改，请刷新分类后重试' }, 409)
        tags[0] = { ...tags[0], coverVersion: `v${coverUploads.length + 1}`, coverPath: pathname }
      }
      return reply(route, tags[0])
    case api + '/preview':
      previews.push(request.postDataJSON())
      return reply(route, { items: [input], total: 1, model: settings })
    case api + '/tasks':
      if (method === 'GET') return reply(route, launches.length ? [task()] : [])
      launches.push(request.postDataJSON())
      taskReadError = '任务已创建，详情暂不可用'
      return reply(route, task())
    case api + '/tasks/missing-run': return reply(route, { detail: '分类任务不存在' }, 400)
    case api + '/tasks/run-1': {
      taskQueries.push(Object.fromEntries(searchParams))
      if (taskReadError) return reply(route, { detail: taskReadError }, 503)
      const filter = searchParams.get('status')
      const result = task(filter)
      if (filter === 'FAILED' && deferFailedResults) {
        const pending = deferFailedResults
        deferFailedResults = undefined
        await pending
      }
      return reply(route, result)
    }
    case api + '/tasks/multi-review': {
      manyQueries.push(Object.fromEntries(searchParams))
      if (failManyRead) {
        failManyRead = false
        return reply(route, { detail: '最新审核页暂不可读取' }, 503)
      }
      return reply(route, manyTask(Number(searchParams.get('page')), searchParams.get('status')))
    }
    case api + '/tasks/paginated-review': {
      const total = 205
      const page = Number(searchParams.get('page'))
      const items = Array.from({ length: Math.min(20, total - page * 20) }, (_, index) => {
        const number = page * 20 + index + 1
        return { ...manyItems[0], id: `paginated-row-${number}`, input: { ...input, title: `分类明细歌曲 ${number}` } }
      })
      return reply(route, {
        ...task(), id: 'paginated-review', status: 'COMPLETED', total, completed: total, counts: { REVIEW: total },
        items, page, totalElements: total,
      })
    }
    case api + '/tasks/cancel-pending':
      cancellationQueries.push(Object.fromEntries(searchParams))
      if (failCancelledRead) return reply(route, { detail: '终止已保存，任务结果暂不可读' }, 503)
      return reply(route, cancellableTask(Number(searchParams.get('page')), searchParams.get('status')))
    case api + '/tasks/cancel-pending/cancel':
      cancelled = true
      failCancelledRead = true
      return reply(route, cancellableTask())
    case api + '/tasks/multi-review/items/review-row-21/apply': {
      const body = request.postDataJSON()
      manyApplies.push(body)
      const item = manyItems[20]
      if (!item.current.revision) {
        item.current.revision = 1
        item.current.dimensions.MOOD = { tagIds: [otherTag.id], locked: true, confirmed: true, origin: 'MANUAL' }
        failManyRead = true
      }
      if (body.revision !== item.current.revision) return reply(route, { detail: '分类已变化，请刷新后审核' }, 409)
      item.status = 'APPLIED'
      item.current.revision++
      return reply(route, item.current)
    }
    case api + '/tasks/multi-review/items/review-row-22/apply':
      manyApplies.push(request.postDataJSON())
      manyItems[21].status = 'APPLIED'
      return reply(route, { detail: '当前条目不是待审核状态' }, 409)
    case api + '/tasks/run-1/pause':
      status = 'PAUSED'
      taskReadError = '暂停已保存，任务读取暂不可用'
      return reply(route, task())
    case api + '/tasks/run-1/resume':
      status = 'RUNNING'
      return reply(route, task())
    case api + '/tasks/run-1/items/item-1/apply':
      applies.push(request.postDataJSON())
      itemStatus = 'APPLIED'
      taskReadError = '分类已应用，任务读取暂不可用'
      classification = { songId: song.id, revision: 1, dimensions: { GENRE: { tagIds: [tag.id], locked: false, confirmed: true, origin: 'AI_REVIEWED' } } }
      return reply(route, classification)
    case api + '/tasks/run-1/items/item-2/retry':
      secondItemStatus = 'PENDING'
      taskReadError = '重新生成已加入，任务读取暂不可用'
      return reply(route, task())
    case api + '/songs/song-1': {
      if (method === 'GET') return reply(route, classification)
      const change = request.postDataJSON()
      changes.push(change)
      if (changeReceipt?.id === change.requestId) return reply(route, changeReceipt.state)
      assert.equal(change.revision, classification.revision)
      const before = classification.dimensions
      const dimensions = { ...before }
      for (const [dim, tagIds] of Object.entries(change.dimensions)) {
        dimensions[dim] = { tagIds, locked: change.lockedDimensions.includes(dim), confirmed: true, origin: 'MANUAL' }
      }
      const revision = change.revision + 1
      classification = { ...classification, revision, dimensions }
      history.unshift({ id: revision === 2 ? 'last-change' : 'mood-change', songId: song.id, afterRevision: revision,
        before, after: dimensions, origin: 'MANUAL', reverted: false, createdAt: '2026-11-25T00:00:00Z' })
      if (loseNextChangeReceipt) {
        loseNextChangeReceipt = false
        changeReceipt = { id: change.requestId, state: classification }
        return reply(route, { detail: '分类写入回执暂不可读取' }, 503)
      }
      return reply(route, classification)
    }
    case api + '/songs/song-1/history':
      return historyReadError ? reply(route, { detail: historyReadError }, 503) : reply(route, history)
    case api + '/history/last-change/undo': {
      const submitted = request.postDataJSON()
      undos.push(submitted)
      if (undoReceipt) {
        if (undoReceipt.requestId !== submitted.requestId) return reply(route, { detail: '历史不存在或已撤回' }, 409)
        historyReadError = '撤回后历史暂不可用'
        return reply(route, undoReceipt.state)
      }
      assert.equal(submitted.revision, 2)
      classification = { songId: song.id, revision: 3, dimensions: history.find(record => record.id === 'last-change').before }
      history = history.map(record => ({ ...record, reverted: true }))
      undoReceipt = { requestId: submitted.requestId, state: classification }
      return reply(route, { detail: '提交结果连接中断' }, 503)
    }
    default: return reply(route, { detail: '未配置模拟数据' }, 404)
  }
}

const vite = await createServer({ root, server: { port: 0, hmr: false, watch: null } })
let browser
try {
  await vite.listen()
  const port = vite.httpServer.address().port
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
    chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
  ].find(existsSync)
  browser = await chromium.launch({ executablePath })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/v1/**', mock)
  const classificationPage = `http://127.0.0.1:${port}/admin/#/library/classification`
  delayVocabulary = true
  await page.goto(classificationPage + '?songIds=' + song.id)
  await page.getByRole('button', { name: '确认分类', exact: true }).click({ timeout: 4000 })
  const initialPreview = page.getByRole('dialog', { name: '确认这次分类' })
  await initialPreview.getByText('待分类的歌曲').first().waitFor()
  assert.equal(launches.length, 0)
  await initialPreview.getByRole('button', { name: '返回修改' }).click()
  delayVocabulary = false
  initialVocabulary.resolve()
  await page.getByText('词表读取暂不可用', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '确认分类', exact: true }).isEnabled(), true)
  await page.getByRole('button', { name: '重新加载', exact: true }).click()
  await page.getByText('词表读取暂不可用', { exact: true }).waitFor({ state: 'hidden' })
  previews.length = 0

  await page.goto(classificationPage + '?songIds=old-selection&songIds=' + song.id + '&entry=bookmark#scope')
  await page.getByRole('heading', { name: '歌曲分类' }).waitFor()
  await page.getByRole('button', { name: '选择歌曲', exact: true }).nth(1).waitFor({ timeout: 3000 })
  assert.equal(await page.getByRole('button', { name: '确认分类', exact: true }).count(), 0)
  await page.getByRole('group', { name: '歌曲范围' }).getByRole('button', { name: '选择歌曲' }).click()
  const picker = page.getByRole('dialog', { name: '选择要分类的歌曲' })
  const targetSong = picker.getByRole('checkbox', { name: '选择歌曲：待分类的歌曲' })
  await targetSong.waitFor()
  const desktopViewport = page.viewportSize()
  assert.ok(desktopViewport)
  const targetRow = targetSong.locator('..')
  const sourceName = targetRow.getByText(song.sourceName, { exact: true })
  const sourcePath = targetRow.getByText(song.relativePath, { exact: true })
  await page.setViewportSize({ width: 390, height: 760 })
  assert.equal(await sourceName.isVisible(), true)
  assert.equal(await sourcePath.isVisible(), false)
  await page.setViewportSize(desktopViewport)
  assert.equal(await sourceName.isVisible(), true)
  assert.equal(await sourcePath.isVisible(), true)
  assert.equal(await targetSong.isChecked(), false)
  await targetSong.check()
  const library = picker.getByRole('combobox', { name: '媒体库', exact: true })
  await picker.getByRole('searchbox', { name: '搜索媒体库' }).fill('nas')
  assert.deepEqual(await library.locator('option').allTextContents(), ['全部媒体库', '家中 NAS'])
  await library.selectOption('source-home')
  await picker.getByRole('button', { name: '更多筛选' }).click()
  await picker.getByRole('combobox', { name: '文件名识别状态' }).selectOption('MATCHED')
  await picker.getByRole('checkbox', { name: '选择歌曲：待分类的歌曲' }).waitFor()
  assert.equal(songQueries[0].unclassified, 'true')
  assert.equal(songQueries.at(-1).sourceId, 'source-home')
  assert.equal(songQueries.at(-1).status, 'MATCHED')
  await picker.getByRole('button', { name: '全部歌曲', exact: true }).click()
  await picker.getByText('已有分类标签', { exact: true }).click()
  const searchTags = picker.getByRole('searchbox', { name: '搜索已有分类标签' })
  await searchTags.fill('流行')
  assert.equal(await picker.getByRole('checkbox', { name: '舒缓', exact: true }).count(), 0)
  await picker.getByRole('checkbox', { name: '流行', exact: true }).check()
  await picker.getByRole('checkbox', { name: '选择歌曲：待分类的歌曲' }).waitFor()
  assert.deepEqual(songQueries.at(-1), { page: '0', size: '20', status: 'MATCHED', sourceId: 'source-home', tagIds: 'pop' })
  await searchTags.fill('舒缓')
  assert.equal(await picker.getByRole('checkbox', { name: '流行', exact: true }).count(), 0)
  const waitForTags = ids => page.waitForResponse(response => {
    const { pathname, searchParams } = new URL(response.url())
    return pathname === '/api/v1/media-songs' && searchParams.getAll('tagIds').join(',') === ids
  })
  const twoTags = waitForTags('pop,calm')
  await picker.getByRole('checkbox', { name: '舒缓', exact: true }).check()
  await twoTags
  const removePop = picker.getByRole('button', { name: '移除标签筛选：流行' })
  assert.equal(await removePop.count(), 1)
  const oneTag = waitForTags('calm')
  await removePop.press('Enter')
  await oneTag
  await picker.getByRole('checkbox', { name: '选择歌曲：待分类的歌曲' }).waitFor()
  assert.deepEqual(songQueries.at(-1), { page: '0', size: '20', status: 'MATCHED', sourceId: 'source-home', tagIds: 'calm' })
  assert.equal(await searchTags.inputValue(), '舒缓')
  assert.equal(await searchTags.evaluate(node => node === document.activeElement), true)
  assert.equal(await picker.getByRole('checkbox', { name: '舒缓', exact: true }).isChecked(), true)
  await picker.getByRole('button', { name: '清空标签筛选' }).click()
  await picker.getByRole('checkbox', { name: '选择歌曲：待分类的歌曲' }).waitFor()
  assert.deepEqual(songQueries.at(-1), { page: '0', size: '20', status: 'MATCHED', sourceId: 'source-home' })
  await picker.getByRole('button', { name: '第 3 页', exact: true }).click()
  await picker.getByText('第 41–41 首，共 45 首', { exact: true }).waitFor()
  assert.deepEqual(songQueries.at(-1), { page: '2', size: '20', status: 'MATCHED', sourceId: 'source-home' })
  assert.equal(await picker.getByRole('checkbox', { name: '选择歌曲：待分类的歌曲' }).isChecked(), true)
  const songSearch = picker.getByRole('searchbox', { name: '搜索歌名或歌手' })
  await songSearch.fill('尚未提交的歌手')
  const readsBeforeSameScope = songQueries.length
  await picker.getByRole('button', { name: '全部歌曲', exact: true }).click()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await picker.getByRole('button', { name: '第 3 页', exact: true }).getAttribute('aria-current'), 'page')
  assert.equal(songQueries.length, readsBeforeSameScope)
  assert.equal(await songSearch.inputValue(), '尚未提交的歌手')
  assert.equal(await targetSong.isChecked(), true)
  songTotal = 205
  await Promise.all([
    page.waitForResponse(response => {
      const { pathname, searchParams } = new URL(response.url())
      return pathname === '/api/v1/media-songs' && searchParams.get('search') === '尚未提交的歌手' && response.ok()
    }),
    picker.getByRole('button', { name: '搜索', exact: true }).click(),
  ])
  await targetSong.waitFor()
  assert.equal(await targetSong.isChecked(), true)
  assert.deepEqual(songQueries.at(-1), { search: '尚未提交的歌手', page: '0', size: '20', status: 'MATCHED', sourceId: 'source-home' })
  const pickerPages = picker.getByRole('navigation', { name: '选歌分页' })
  await pickerPages.getByRole('button', { name: '向后跳 3 页' }).click()
  await picker.getByText('第 61–61 首，共 205 首', { exact: true }).waitFor()
  assert.equal(await pickerPages.getByRole('button', { name: '第 4 页' }).getAttribute('aria-current'), 'page')
  assert.equal(songQueries.at(-1).page, '3')
  songTotal = 45
  await picker.getByRole('button', { name: '确认选择（1 首）' }).click()
  await page.waitForURL(classificationPage + '?songIds=' + song.id + '&entry=bookmark#scope')

  await page.getByRole('button', { name: '确认分类' }).click()
  const preview = page.getByRole('dialog', { name: '确认这次分类' })
  await preview.getByText('待分类的歌曲').first().waitFor()
  assert.deepEqual(previews[0].songIds, [song.id])
  assert.deepEqual(previews[0].autoDimensions, [])
  assert.equal(launches.length, 0)
  await preview.getByRole('button', { name: '确认开始分类' }).click()
  await page.getByText('1 首歌曲等你确认').waitFor()
  assert.deepEqual(launches[0], previews[0])
  await page.getByText('任务已创建，详情暂不可用').waitFor()
  taskReadError = ''
  await page.getByRole('button', { name: '重新加载', exact: true }).click()
  await page.getByText('任务已创建，详情暂不可用').waitFor({ state: 'hidden' })
  taskReadError = '未成功筛选结果暂不可读取'
  const failedFilter = page.getByRole('button', { name: '未成功 1', exact: true })
  await failedFilter.click()
  await page.getByRole('alert').filter({ hasText: taskReadError }).waitFor()
  await page.getByText('正在读取分类结果…', { exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await failedFilter.getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByText('当前没有失败的歌曲', { exact: true }).count(), 0)
  assert.equal(await page.getByRole('heading', { name: '需要重试的歌曲', exact: true }).count(), 0)
  assert.equal(await page.getByRole('navigation', { name: '结果分页' }).count(), 0)
  taskReadError = ''
  await page.getByRole('button', { name: '重新加载', exact: true }).click()
  await page.getByRole('heading', { name: '需要重试的歌曲', exact: true }).waitFor()
  assert.deepEqual(taskQueries.at(-1), { size: '20', page: '0', status: 'FAILED' })

  const holdFailedResults = Promise.withResolvers()
  deferFailedResults = holdFailedResults.promise
  try {
    const failedRead = page.waitForRequest(request => {
      const url = new URL(request.url())
      return url.pathname === api + '/tasks/run-1' && url.searchParams.get('status') === 'FAILED'
    })
    await page.getByRole('button', { name: '未成功 1' }).click()
    const pending = await failedRead
    await page.getByText('正在读取分类结果…', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: '待确认 1' }).isEnabled(), true)
    const otherResults = page.getByRole('combobox', { name: '其他明细状态' })
    assert.equal(await otherResults.isEnabled(), true)
    assert.equal(await page.getByRole('button', { name: '暂停', exact: true }).isDisabled(), true)
    const aborted = page.waitForEvent('requestfailed', request => request === pending)
    await otherResults.selectOption('REVIEW')
    await aborted
    await page.getByRole('button', { name: '查看建议' }).waitFor()
    assert.equal(await page.getByRole('button', { name: '待确认 1' }).getAttribute('aria-pressed'), 'true')
    assert.equal(await page.getByText('需要重试的歌曲', { exact: true }).count(), 0)
    assert.deepEqual(taskQueries.at(-1), { size: '20', page: '0', status: 'REVIEW' })
  } finally {
    holdFailedResults.resolve()
  }
  await page.getByRole('button', { name: '暂停', exact: true }).click()
  await page.getByText('暂停已保存，任务读取暂不可用').waitFor()
  assert.equal(await page.getByRole('button', { name: '继续', exact: true }).isVisible(), true)
  assert.equal(await page.getByRole('button', { name: '待确认 1' }).getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByText('需要重试的歌曲', { exact: true }).count(), 0)
  taskReadError = ''
  await page.getByRole('button', { name: '重新加载', exact: true }).click()
  await page.getByText('暂停已保存，任务读取暂不可用').waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await page.getByRole('button', { name: '暂停', exact: true }).waitFor()
  await page.getByRole('button', { name: '查看建议' }).click()
  const review = page.getByRole('dialog', { name: '确认歌曲的分类' })
  await review.getByText('根据歌曲发行信息推断').waitFor()
  assert.equal(taskQueries.at(-1).status, 'REVIEW')
  assert.equal(applies.length, 0)
  await review.getByRole('button', { name: '保存选中的分类' }).click()
  await review.waitFor({ state: 'hidden' })
  assert.deepEqual(applies.map(({ revision, dimensions }) => ({ revision, dimensions })), [{ revision: 0, dimensions: ['GENRE'] }])
  await page.getByText('分类已应用，任务读取暂不可用').waitFor()
  assert.equal(await page.getByRole('button', { name: '待确认 0' }).getAttribute('aria-pressed'), 'true')
  await page.getByText('当前没有待确认的歌曲').waitFor()
  assert.equal(await page.getByRole('button', { name: '查看建议' }).count(), 0)
  taskReadError = ''
  await page.getByRole('button', { name: '重新加载', exact: true }).click()
  await page.getByRole('button', { name: '已保存 1' }).click()

  await page.getByRole('button', { name: '手动整理 / 历史' }).click()
  const editor = page.getByRole('dialog', { name: '手动整理分类（1 首）' })
  const genre = editor.locator('section').filter({ has: page.getByRole('checkbox', { name: '修改风格' }) })
  await genre.getByRole('checkbox', { name: '修改风格' }).check()
  await genre.getByRole('checkbox', { name: '锁定' }).check()
  await editor.getByRole('button', { name: '保存分类修改' }).click()
  await editor.getByText('已保存 1 首歌曲的分类').waitFor()
  assert.deepEqual(changes.map(({ revision, dimensions, lockedDimensions }) => ({ revision, dimensions, lockedDimensions })), [{ revision: 1, dimensions: { GENRE: ['pop'] }, lockedDimensions: ['GENRE'] }])
  const mood = editor.locator('section').filter({ has: page.getByRole('checkbox', { name: '修改情绪' }) })
  const editMood = mood.getByRole('checkbox', { name: '修改情绪' })
  await editMood.check()
  const moodTag = mood.getByRole('checkbox', { name: '舒缓' })
  const moodLock = mood.getByRole('checkbox', { name: '锁定' })
  await moodTag.check()
  await moodLock.check()
  await editMood.uncheck()
  await editor.getByText('查看变更历史与撤回').click()
  await editor.getByRole('button', { name: '撤回', exact: true }).click()
  await page.getByRole('dialog', { name: '撤回此次分类' }).getByRole('button', { name: '撤回分类' }).click()
  await editor.getByText('提交结果连接中断').waitFor()
  await editor.getByRole('button', { name: '撤回', exact: true }).click()
  await page.getByRole('dialog', { name: '撤回此次分类' }).getByRole('button', { name: '撤回分类' }).click()
  await editor.getByText('分类已撤回').waitFor()
  assert.deepEqual(undos[1], undos[0])
  await editMood.check()
  assert.equal(await moodTag.isChecked(), true)
  assert.equal(await moodLock.isChecked(), true)
  assert.equal(await genre.getByRole('checkbox', { name: '锁定' }).isChecked(), false)
  assert.equal(await genre.getByRole('checkbox', { name: '流行' }).isChecked(), true)
  await editor.getByText('撤回后历史暂不可用', { exact: false }).waitFor()
  assert.equal(await editor.getByRole('button', { name: '已撤回', exact: true }).isDisabled(), true)
  historyReadError = ''
  await editor.getByRole('button', { name: '重试', exact: true }).click()
  await editor.getByText('撤回后历史暂不可用', { exact: false }).waitFor({ state: 'hidden' })
  await genre.getByRole('checkbox', { name: '修改风格' }).uncheck()
  loseNextChangeReceipt = true
  await editor.getByRole('button', { name: '保存分类修改' }).click()
  await editor.getByText('分类写入回执暂不可读取', { exact: false }).waitFor()
  await editor.getByText('情绪：未知 / 无建议 → 舒缓', { exact: true }).waitFor()
  assert.equal(await editor.getByText('已保存 1 首歌曲的分类').count(), 0)
  assert.equal(await moodTag.isChecked(), true)
  assert.equal(await moodLock.isChecked(), true)
  const lostChanges = changes.at(-1)
  await editor.getByRole('button', { name: '保存分类修改' }).click()
  await editor.getByText('已保存 1 首歌曲的分类').waitFor()
  assert.deepEqual(changes.at(-1), lostChanges)
  const { revision, dimensions, lockedDimensions } = changes.at(-1)
  assert.deepEqual({ revision, dimensions, lockedDimensions }, { revision: 3, dimensions: { MOOD: ['calm'] }, lockedDimensions: ['MOOD'] })
  assert.equal(classification.dimensions.GENRE.locked, false)
  await editor.getByRole('button', { name: '关闭', exact: true }).last().click()

  await page.getByRole('button', { name: '未成功 1' }).click()
  await page.getByText('需要重试的歌曲').waitFor()
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await page.getByRole('dialog', { name: '重新生成分类' }).getByRole('button', { name: '重新生成' }).click()
  await page.getByText('重新生成已加入，任务读取暂不可用').waitFor()
  await page.getByText('当前没有失败的歌曲').waitFor()
  assert.equal(await page.getByRole('button', { name: '未成功 0' }).getAttribute('aria-pressed'), 'true')
  taskReadError = ''
  await page.getByRole('button', { name: '重新加载', exact: true }).click()
  await page.getByText('重新生成已加入，任务读取暂不可用').waitFor({ state: 'hidden' })

  await page.evaluate(() => { location.hash = '#/library/classification?task=multi-review' })
  await page.getByRole('button', { name: '待确认 22' }).click()
  const resultPages = page.getByRole('navigation', { name: '结果分页' })
  await resultPages.getByRole('button', { name: '第 2 页' }).click()
  const reviewRow = title => page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
  await reviewRow('待审核歌曲 21').waitFor()
  const taskRead = id => page.waitForRequest(request => new URL(request.url()).pathname === api + '/tasks/' + id)
  const [returnToFirstTask] = await Promise.all([taskRead('run-1'), page.evaluate(() => history.back())])
  assert.deepEqual(Object.fromEntries(new URL(returnToFirstTask.url()).searchParams), { size: '20', page: '0' })
  await page.getByRole('button', { name: '全部 2', exact: true }).waitFor()
  const [reopenReview] = await Promise.all([taskRead('multi-review'), page.evaluate(() => history.forward())])
  assert.deepEqual(Object.fromEntries(new URL(reopenReview.url()).searchParams), { size: '20', page: '0' })
  await reviewRow('待审核歌曲 1').waitFor()
  assert.equal(await page.getByRole('button', { name: '全部 22', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal(await resultPages.getByRole('button', { name: '第 1 页' }).getAttribute('aria-current'), 'page')
  await page.getByRole('button', { name: '待确认 22' }).click()
  await resultPages.getByRole('button', { name: '第 2 页' }).click()
  await reviewRow('待审核歌曲 21').waitFor()
  const readsBeforeAnchor = manyQueries.length
  await page.evaluate(() => { location.hash = '#/library/classification?task=multi-review#results' })
  await page.waitForURL('**/#/library/classification?task=multi-review#results')
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await resultPages.getByRole('button', { name: '第 2 页' }).getAttribute('aria-current'), 'page')
  assert.equal(await page.getByRole('button', { name: '待确认 22' }).getAttribute('aria-pressed'), 'true')
  assert.equal(manyQueries.length, readsBeforeAnchor)
  await reviewRow('待审核歌曲 21').getByRole('button', { name: '查看建议' }).click()
  assert.equal(await review.getByRole('checkbox', { name: '情绪' }).isChecked(), true)
  await review.getByRole('button', { name: '保存选中的分类' }).click()
  await review.getByText('分类已变化，请刷新后审核').waitFor()
  assert.equal(await review.getByRole('button', { name: '保存选中的分类' }).isDisabled(), true)
  await review.getByRole('button', { name: '读取最新分类' }).click()
  await review.getByText('最新审核页暂不可读取').waitFor()
  assert.equal(await review.getByRole('checkbox', { name: '风格' }).isChecked(), true)
  assert.equal(await review.getByRole('checkbox', { name: '情绪' }).isChecked(), true)
  await review.getByRole('button', { name: '读取最新分类' }).click()
  await review.getByText('已读取最新分类，请核对所选维度后保存。').waitFor()
  assert.equal(manyApplies.length, 1)
  assert.equal(await review.getByRole('checkbox', { name: '风格' }).isChecked(), true)
  assert.equal(await review.getByRole('checkbox', { name: '情绪 · 已锁定' }).isChecked(), false)
  assert.equal(await review.getByRole('checkbox', { name: '情绪 · 已锁定' }).isDisabled(), true)
  assert.deepEqual(manyQueries.slice(-2), [{ size: '20', page: '1', status: 'REVIEW' }, { size: '20', page: '1', status: 'REVIEW' }])
  await review.getByRole('button', { name: '保存选中的分类' }).click()
  await review.waitFor({ state: 'hidden' })
  assert.equal(manyApplies.at(-1).revision, 1)
  assert.notEqual(manyApplies.at(-1).requestId, manyApplies[0].requestId)
  assert.deepEqual(manyApplies.at(-1).dimensions, ['GENRE'])
  await reviewRow('待审核歌曲 22').getByRole('button', { name: '查看建议' }).click()
  await review.getByRole('button', { name: '保存选中的分类' }).click()
  await review.getByText('当前条目不是待审核状态').waitFor()
  await review.getByRole('button', { name: '读取最新分类' }).click()
  await review.waitFor({ state: 'hidden' })
  await reviewRow('待审核歌曲 1').waitFor()
  assert.equal(await page.getByRole('button', { name: '待确认 20' }).getAttribute('aria-pressed'), 'true')
  assert.deepEqual(manyQueries.at(-1), { size: '20', page: '0', status: 'REVIEW' })

  await page.evaluate(() => { location.hash = '#/library/classification?task=paginated-review' })
  await page.getByRole('button', { name: '待确认 205' }).click()
  await reviewRow('分类明细歌曲 1').waitFor()
  const firstPageNumbers = resultPages.getByRole('button', { name: /^第 \d+ 页$/ })
  assert.deepEqual(await firstPageNumbers.allTextContents(), ['1', '2', '3', '4', '5', '6', '11'])
  const [jumpForward] = await Promise.all([
    taskRead('paginated-review'),
    resultPages.getByRole('button', { name: '向后跳 5 页' }).click(),
  ])
  assert.deepEqual(Object.fromEntries(new URL(jumpForward.url()).searchParams), { size: '20', page: '5', status: 'REVIEW' })
  await reviewRow('分类明细歌曲 101').waitFor()
  assert.equal(await resultPages.getByRole('button', { name: '第 6 页' }).getAttribute('aria-current'), 'page')
  const [jumpBackward] = await Promise.all([
    taskRead('paginated-review'),
    resultPages.getByRole('button', { name: '向前跳 5 页' }).click(),
  ])
  assert.deepEqual(Object.fromEntries(new URL(jumpBackward.url()).searchParams), { size: '20', page: '0', status: 'REVIEW' })
  await reviewRow('分类明细歌曲 1').waitFor()

  await page.evaluate(() => { location.hash = '#/library/classification?task=cancel-pending' })
  const cancellationFilter = page.getByRole('combobox', { name: '其他明细状态' })
  await cancellationFilter.selectOption('PENDING')
  await reviewRow('待处理歌曲 1').waitFor()
  await resultPages.getByRole('button', { name: '第 2 页' }).click()
  await reviewRow('待处理歌曲 21').waitFor()
  await page.getByRole('button', { name: '终止', exact: true }).click()
  await page.getByRole('dialog', { name: '终止分类任务' }).getByRole('button', { name: '终止任务' }).click()
  await page.getByText('终止已保存，任务结果暂不可读').waitFor()
  await page.getByText('已终止', { exact: true }).waitFor()
  assert.equal(await cancellationFilter.inputValue(), 'PENDING')
  assert.equal(await reviewRow('待处理歌曲 21').count(), 0)
  await page.getByText('这个条件下没有歌曲', { exact: true }).waitFor()
  assert.equal(await resultPages.getByRole('button', { name: '上一页', exact: true }).isDisabled(), true)
  assert.deepEqual(cancellationQueries.at(-1), { size: '20', page: '0', status: 'PENDING' })
  failCancelledRead = false
  await page.getByRole('button', { name: '待确认 1' }).click()
  await reviewRow('终止前已生成建议').getByRole('button', { name: '查看建议' }).waitFor()
  assert.equal(await reviewRow('终止前已生成建议').getByRole('button', { name: '重新生成' }).count(), 0)
  await cancellationFilter.selectOption('CANCELLED')
  await reviewRow('待处理歌曲 1').getByText('任务已终止，未继续分类', { exact: true }).waitFor()

  await page.getByRole('button', { name: '分类词表' }).click()
  const vocabularyRow = name => page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) })
  await vocabularyRow('流行').getByRole('button', { name: '编辑', exact: true }).click()
  const tagEditor = page.getByRole('dialog', { name: '维护分类标签' })
  await tagEditor.getByRole('textbox', { name: '标签名称' }).fill('流行音乐')
  await tagEditor.getByRole('button', { name: '保存标签' }).click()
  await page.getByRole('heading', { name: '流行音乐' }).waitFor()
  assert.deepEqual(tagWrites[0], { dimension: 'GENRE', name: '流行音乐', aliases: [], active: true, revision: 4 })

  await vocabularyRow('流行音乐').getByRole('button', { name: '上传封面', exact: true }).click()
  const cover = page.getByRole('dialog', { name: '流行音乐 · 分类封面' })
  const fileInput = cover.getByLabel('选择分类封面图片')
  await fileInput.setInputFiles({ name: 'not-an-image.txt', mimeType: 'text/plain', buffer: Buffer.from('invalid') })
  await cover.getByText(/请选择 2MB 以内/).waitFor()
  assert.equal(coverUploads.length, 0)
  await fileInput.setInputFiles({ name: 'tag.png', mimeType: 'image/png', buffer: png })
  await cover.getByText(/尚未保存/).waitFor()
  await cover.getByRole('button', { name: '保存封面' }).click()
  await cover.getByText(/分类封面已保存/).waitFor()
  assert.match(coverUploads[0].body, /name="version"/)
  assert.match(coverUploads[0].body, /filename="tag.png"/)
  await fileInput.setInputFiles({ name: 'replacement.png', mimeType: 'image/png', buffer: png })
  await cover.getByRole('button', { name: '保存封面' }).click()
  await cover.getByText(/分类封面已保存/).waitFor()
  assert.equal(coverUploads[1].version, 'v2')
  assert.match(coverUploads[1].body, /name="version"\r\n\r\nv2\r\n/)
  assert.equal(tags[0].revision, 5)
  await cover.getByRole('button', { name: '移除封面' }).click()
  await page.getByRole('dialog', { name: '移除分类封面' }).getByRole('button', { name: '移除封面' }).click()
  await cover.getByText('封面已移除').waitFor()
  assert.deepEqual(coverRemovals, ['v3'])
  await cover.getByRole('button', { name: '完成', exact: true }).click()

  await page.evaluate(() => { location.hash = '#/library/classification?task=missing-run' })
  await page.getByText('分类任务不存在', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '开始新的分类', exact: true }).isVisible(), true)
  await page.getByRole('button', { name: /2 首歌曲的分类/ }).click()
  await page.waitForURL('**/#/library/classification?task=run-1')
  await page.getByText('需要重试的歌曲', { exact: true }).waitFor()
  assert.equal(await page.getByText('分类任务不存在', { exact: true }).count(), 0)

  const ambiguousTaskReads = []
  function trackTaskDetails(request) {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith(api + '/tasks/')) ambiguousTaskReads.push(pathname)
  }
  page.on('request', trackTaskDetails)
  const ambiguousBookmark = classificationPage + '?task=multi-review&task=run-1&songIds=' + song.id + '#records'
  await page.goto(ambiguousBookmark)
  await page.getByRole('heading', { name: '分类记录', exact: true }).waitFor({ timeout: 4000 })
  await page.getByRole('button', { name: /2 首歌曲的分类/ }).waitFor()
  page.off('request', trackTaskDetails)
  assert.deepEqual(ambiguousTaskReads, [])
  assert.equal(page.url(), ambiguousBookmark)
  await page.getByRole('button', { name: /2 首歌曲的分类/ }).click()
  await page.getByText('需要重试的歌曲', { exact: true }).waitFor()
  const resolvedBookmark = new URLSearchParams(new URL(page.url()).hash.split('?')[1].split('#')[0])
  assert.deepEqual(resolvedBookmark.getAll('task'), ['run-1'])
  assert.equal(resolvedBookmark.get('songIds'), song.id)
  assert.ok(page.url().endsWith('#records'))

  assert.deepEqual(errors, [])
  console.log('OK classification: picker filters, task bookmarks and review, acknowledged writes, preserving unsaved edits through undo, vocabulary and versioned cover changes')
} finally {
  initialVocabulary.resolve()
  await browser?.close()
  await vite.close()
}
