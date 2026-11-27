import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const api = '/api/v1/artists'
const portrait = api + '/a-1/images/portrait'
const additionalPortrait = api + '/a-2/images/portrait'
const background = api + '/a-1/images/background'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64')
const makeArtist = (id, name, revision) => ({ id, name, revision, type: 'UNKNOWN', aliases: [], count: 1, active: true, managed: false })
let primary = {
  ...makeArtist('a-1', '主歌手', 2), count: 13, portraitPath: portrait, portraitVersion: 'p1', portraitOrigin: 'UPLOAD',
  portraitFetchState: 'NEEDS_REVIEW', backgroundFetchState: 'NO_MATCH',
}
let additional = { ...makeArtist('a-2', '另一位歌手', 3), portraitFetchState: 'NEEDS_REVIEW' }
let categoryConflict = true
let batchFailed = true
let fanartConfigured = false
const batchWrites = []
const lists = []
const categoryWrites = []
const candidateWrites = []
const uploadWrites = []
const imageRemovals = []
const resetWrites = []
const fanartWrites = []
const historyReads = []
const errors = []
const reply = (route, json, status = 200) => route.fulfill({ status, json })
const batch = {
  id: 'batch-1', provider: 'KUWO', status: 'COMPLETED', updatedAt: '2026-11-25T00:00:00Z',
  total: 2, completed: 2, counts: { APPLIED: 1, REVIEW: 1 },
  items: [{ id: 'a-result', artistId: primary.id, name: primary.name, message: '匹配候选', status: 'REVIEW' }], page: 0, size: 20, totalElements: 1,
}
let latestArtworkBatch = null
const song = { id: 'song-1', relativePath: '原曲.mp3', sourceName: '测试曲库', result: { title: '曲库关联歌曲', artists: ['主歌手'] } }
const songValues = { title: song.result.title, artists: song.result.artists, album: null, releaseDate: null, aliases: [], durationMs: null, cover: null }
const songReviewWrites = []
let songReassigned = false
let deferPrimaryProfile
let deferPrimarySongs
let deferFirstBatchPage
let deferArtistPoll
let categorizedArtists
let secondPageFails = true
let failImageStateRead = false
let candidateId = '123'
let failCandidateRefresh = false
let blockedCandidateWrites = 0
function writtenArtist() {
  const snapshot = { ...primary }
  delete snapshot.count
  return snapshot
}

async function mock(route) {
  const request = route.request()
  const { pathname, searchParams } = new URL(request.url())
  const method = request.method()
  switch (pathname) {
    case '/api/v1/auth/session': return reply(route, { username: 'smoke-admin', defaultPassword: false, mfaEnabled: false, recoveryCodesRemaining: 0 })
    case '/api/v1/auth/csrf': return reply(route, { token: 'fixture-token' })
    case '/api/v1/background-tasks': return reply(route, { items: [], totalElements: 0, activeCount: 0 })
    case api: {
      lists.push(Object.fromEntries(searchParams))
      const page = Number(searchParams.get('page'))
      if (songReassigned) return reply(route, { items: [additional], totalElements: 1, page, size: 20 })
      if (categorizedArtists) {
        const type = searchParams.get('type')
        const items = categorizedArtists.filter(artist => !type || artist.type === type)
        return reply(route, { items: items.slice(page * 20, (page + 1) * 20), totalElements: items.length, page, size: 20 })
      }
      const result = { items: page === 1 ? [additional] : [primary], totalElements: 22, page, size: 20 }
      if (page === 0 && deferArtistPoll) {
        const pending = deferArtistPoll
        deferArtistPoll = undefined
        await pending
      }
      return reply(route, result)
    }
    case api + '/categories': {
      const input = request.postDataJSON()
      categoryWrites.push(input)
      if (categorizedArtists) {
        const selected = new Set(input.artists.map(artist => artist.id))
        categorizedArtists = categorizedArtists.map(artist => selected.has(artist.id)
          ? { ...artist, type: input.type, revision: artist.revision + 1 } : artist)
        return reply(route, { updated: selected.size })
      }
      if (categoryConflict) {
        categoryConflict = false
        return reply(route, { detail: '歌手版本已变化' }, 409)
      }
      primary = { ...primary, type: 'GROUP', revision: 4 }
      additional = { ...additional, type: 'GROUP', revision: 5 }
      return reply(route, { updated: 2 })
    }
    case api + '/artwork-platforms': return reply(route, { enabled: ['AUTO', 'KUWO', 'QISHUI'] })
    case api + '/artwork-batches/latest': return reply(route, latestArtworkBatch)
    case api + '/artwork-batches':
      batchWrites.push(request.postDataJSON())
      if (batchFailed) {
        batchFailed = false
        return reply(route, { detail: '提交结果不明' }, 503)
      }
      return reply(route, batch)
    case api + '/artwork-batches/batch-1': return reply(route, batch)
    case api + '/artwork-batches/history-a':
    case api + '/artwork-batches/history-b': {
      const id = pathname.split('/').at(-1)
      const page = Number(searchParams.get('page'))
      historyReads.push({ id, page })
      if (id === 'history-a' && page === 1 && deferFirstBatchPage) {
        const pending = deferFirstBatchPage
        deferFirstBatchPage = undefined
        await pending
      }
      const name = (id === 'history-a' ? '甲' : '乙') + `批第 ${page + 1} 页结果`
      return reply(route, { ...batch, id, page, total: 21, completed: 21, totalElements: 21, items: [{ ...batch.items[0], name }] })
    }
    case api + '/artwork-settings':
      if (method === 'PUT') {
        fanartWrites.push(request.postDataJSON())
        fanartConfigured = true
      }
      return reply(route, { fanartConfigured })
    case api + '/a-1': {
      if (failImageStateRead) {
        failImageStateRead = false
        return reply(route, { detail: '当前图片暂不可读取' }, 503)
      }
      const snapshot = { ...primary }
      if (deferPrimaryProfile) {
        const pending = deferPrimaryProfile
        deferPrimaryProfile = undefined
        await pending
      }
      return reply(route, snapshot)
    }
    case api + '/a-1/songs':
      if (deferPrimarySongs) await deferPrimarySongs
      if (searchParams.get('page') === '1') {
        if (secondPageFails) {
          secondPageFails = false
          return reply(route, { detail: '第二页歌曲读取失败' }, 503)
        }
        return reply(route, { items: [{ ...song, id: 'song-13', result: { title: '第二页关联歌曲' } }], totalElements: 13, page: 1, size: 12 })
      }
      return reply(route, { items: songReassigned ? [] : [song], totalElements: primary.count, page: 0, size: 12 })
    case '/api/v1/metadata/settings': return reply(route, { enabled: false, providers: [], threshold: 0.85 })
    case '/api/v1/metadata/songs/song-1/review': return reply(route, { song, values: songValues, fingerprint: 'song-fingerprint', version: 'review-revision' })
    case '/api/v1/metadata/songs/song-1/review/apply': {
      const input = request.postDataJSON()
      songReviewWrites.push(input)
      songReassigned = true
      primary = { ...primary, count: 0 }
      return reply(route, { updated: ['artists'], skipped: [], retained: ['title'], metadata: null, before: songValues, after: { ...songValues, artists: input.edits.artists } })
    }
    case api + '/a-2': return reply(route, additional)
    case api + '/a-2/songs': return reply(route, { items: [{ ...song, id: 'song-2', result: { title: '第二位歌手的歌' } }], totalElements: 1, page: 0, size: 12 })
    case additionalPortrait + '/candidates': return reply(route, [{ provider: 'THEAUDIODB', externalId: '555', attribution: 'TheAudioDB', portrait: 'https://example.test/b.jpg', background: '' }])
    case additionalPortrait:
    case additionalPortrait + '/candidates/THEAUDIODB/555/preview': return route.fulfill({ contentType: 'image/png', body: png })
    case additionalPortrait + '/selection':
      blockedCandidateWrites++
      additional = { ...additional, portraitPath: additionalPortrait, portraitVersion: 'other-p1', portraitFetchState: 'READY' }
      return reply(route, { detail: '已有图片或暂停补图，请刷新' }, 409)
    case api + '/song-overrides/song-1':
      if (method === 'DELETE') {
        resetWrites.push(searchParams.get('revision'))
        return reply(route, {})
      }
      return reply(route, { revision: 7, overridden: true })
    case portrait + '/candidates':
      if (failCandidateRefresh) {
        failCandidateRefresh = false
        return reply(route, { detail: '最新候选暂不可读取' }, 503)
      }
      return reply(route, [{ provider: 'THEAUDIODB', externalId: candidateId, attribution: 'TheAudioDB', portrait: 'https://example.test/a.jpg', background: '' }])
    case portrait + '/candidates/THEAUDIODB/123/preview':
    case portrait + '/candidates/THEAUDIODB/456/preview': return route.fulfill({ contentType: 'image/png', body: png })
    case portrait + '/selection':
      candidateWrites.push(request.postDataJSON())
      if (candidateId === '123') {
        candidateId = '456'
        failCandidateRefresh = true
      }
      if (candidateWrites.at(-1).externalId !== candidateId) return reply(route, { detail: '图片候选已变化，请刷新' }, 409)
      primary = { ...primary, portraitFetchState: 'READY', portraitOrigin: 'ONLINE', portraitAttribution: 'TheAudioDB', portraitSource: 'https://example.test/a.jpg', portraitVersion: 'p2' }
      return reply(route, writtenArtist())
    case portrait: return route.fulfill({ contentType: 'image/png', body: png })
    case background:
      if (method === 'PUT') {
        const body = request.postDataBuffer().toString('utf8')
        const version = searchParams.get('version')
        uploadWrites.push({ body, version })
        if (uploadWrites.length === 1) {
          primary = { ...primary, backgroundPath: background, backgroundVersion: 'b-remote' }
          failImageStateRead = true
        }
        if (version !== primary.backgroundVersion) return reply(route, { detail: '图片已变化，请刷新歌手资料后重试' }, 409)
        primary = { ...primary, backgroundPath: background, backgroundVersion: 'b1' }
        return reply(route, writtenArtist())
      }
      if (method === 'DELETE') {
        imageRemovals.push(searchParams.get('version'))
        delete primary.backgroundPath
        delete primary.backgroundVersion
        primary.backgroundFetchState = 'BLOCKED'
        return reply(route, writtenArtist())
      }
      return route.fulfill({ contentType: 'image/png', body: png })
    default: return reply(route, { detail: '未配置模拟数据' }, 404)
  }
}

async function checkArtistLayout(page) {
  const list = page.getByRole('region', { name: '歌手列表', exact: true })
  const viewport = page.viewportSize()
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    const layout = await list.evaluate(element => {
      const rect = node => node.getBoundingClientRect().toJSON()
      const [first, second, , , fifth] = Array.from(element.children, rect)
      const section = element.closest('[data-slot="admin-page"]')
      const header = document.querySelector('.sv-admin-header')
      const tab = document.querySelector('.sv-admin-subnav-link')
      const [search, cover, count, pill, action, sort] = [
        '.sv-artist-search form', '.sv-artist-cover-filter', '.sv-artist-count-limit',
        '.sv-artist-pill', '.sv-artist-primary', '.sv-artist-sort',
      ].map(selector => rect(section.querySelector(selector)))
      return {
        first, second, fifth, search, cover, count, pill, action, sort, tab: rect(tab), clientWidth: document.documentElement.clientWidth,
        header: rect(header), subnav: rect(tab.closest('.sv-admin-subnav')), globalSearch: rect(header.querySelector('.sv-admin-global-search')),
      }
    })
    const { first, second, fifth, search, cover, count, pill, action, sort, tab, header, subnav, globalSearch, clientWidth } = layout
    const gutter = (clientWidth - Math.min(clientWidth, 1360)) / 2 + 24
    for (const left of [first.left, search.left, pill.left, tab.left]) assert.ok(Math.abs(left - gutter) < 0.1)
    for (const right of [fifth.right, count.right, action.right, sort.right]) assert.ok(Math.abs(right - (clientWidth - gutter)) < 0.1)
    assert.equal(first.top, fifth.top)
    assert.equal(second.left - first.right, 18)
    assert.deepEqual([header.height, subnav.height, globalSearch.height], [56, 44, 34])
    if (width === 1440) assert.equal(globalSearch.width, 280)
    assert.deepEqual([search.height, cover.height, count.height], [38, 38, 38])
    assert.equal(search.top, cover.top)
    assert.equal(search.top, count.top)
    assert.equal(pill.top + pill.height / 2, sort.top + sort.height / 2)
  }
  await page.setViewportSize(viewport)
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/v1/**', mock)
  await page.goto(`http://127.0.0.1:${port}/admin/#/library/artists`)
  const heading = page.getByRole('heading', { name: '歌手', exact: true })
  assert.ok(await heading.evaluate(element => element.getBoundingClientRect().height <= 1))
  await page.locator('[data-slot="data-toolbar"]').getByRole('status').filter({ hasText: /共 \d+ 位 · 第 \d+–\d+ 位/ }).waitFor()
  await page.getByRole('checkbox', { name: '选择歌手 主歌手' }).check()
  const listCount = lists.length
  const artistSearch = page.getByRole('searchbox', { name: '搜索歌手库' })
  await artistSearch.fill('别名')
  await page.getByRole('button', { name: '筛选', exact: true }).click()
  assert.equal(lists.length, listCount)
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  }
  const listLoaded = search => page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname === api && search(url.searchParams)
  })
  const countFilter = page.getByRole('spinbutton', { name: '歌曲数量小于' })
  await countFilter.press('2')
  assert.equal(await countFilter.inputValue(), '2')
  assert.equal(await page.getByRole('button', { name: '重置', exact: true }).count(), 0)
  await countFilter.press('4')
  assert.equal(await countFilter.inputValue(), '24')
  assert.equal(lists.length, listCount)
  await Promise.all([listLoaded(params => params.get('countLessThan') === '24'), countFilter.press('Tab')])
  assert.deepEqual(lists.slice(listCount).map(params => params.countLessThan), ['24'])
  await Promise.all([listLoaded(params => params.get('countLessThan') === '23'), countFilter.press('ArrowDown')])
  await countFilter.fill('25')
  await Promise.all([listLoaded(params => params.get('countLessThan') === '25'), countFilter.press('Enter')])
  assert.deepEqual(lists.slice(listCount).map(params => params.countLessThan), ['24', '23', '25'])
  assert.equal(lists.at(-1).q, '别名')
  const beforeClearing = lists.length
  await artistSearch.clear()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(lists.length, beforeClearing, 'Clearing the draft must leave the applied artist results in place until submission')
  await artistSearch.fill('暂未提交的歌手名')
  await page.getByRole('button', { name: '清除搜索', exact: true }).click()
  assert.equal(await artistSearch.inputValue(), '')
  await artistSearch.and(page.locator(':focus')).waitFor()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(lists.length, beforeClearing)
  assert.equal(await page.getByRole('checkbox', { name: '选择歌手 主歌手' }).isChecked(), true)
  const searchArtists = page.getByRole('button', { name: '搜索', exact: true })
  await Promise.all([listLoaded(params => params.get('q') === ''), searchArtists.click()])
  await artistSearch.fill('别名')
  await Promise.all([listLoaded(params => params.get('q') === '别名'), searchArtists.click()])
  await page.getByRole('button', { name: '第 2 页', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择歌手 另一位歌手' }).check()
  const sorting = page.getByRole('combobox', { name: '歌手排序' })
  await Promise.all([listLoaded(params => params.get('sort') === 'UPDATED_DESC'), sorting.selectOption('UPDATED_DESC')])
  assert.equal(lists.at(-1).page, '0')
  await page.getByText(/已选\s*2\s*位/).waitFor()
  await page.getByRole('button', { name: '标注歌手类型' }).click()
  const category = page.getByRole('dialog', { name: '标注歌手类型' })
  await category.getByRole('combobox', { name: '批量标注歌手类型' }).selectOption('GROUP')
  await category.getByRole('button', { name: '确认标注' }).click()
  await category.getByText(/本次未更新/).waitFor()
  assert.deepEqual(categoryWrites[0], { artists: [{ id: 'a-1', revision: 2 }, { id: 'a-2', revision: 3 }], type: 'GROUP' })
  await category.getByRole('button', { name: '取消', exact: true }).click()

  await page.getByRole('button', { name: '批量获取封面' }).click()
  const artwork = page.getByRole('dialog', { name: '获取歌手封面' })
  assert.equal(await artwork.getByRole('radio', { name: '酷狗音乐' }).isDisabled(), true)
  await artwork.getByRole('radio', { name: '酷我音乐' }).check()
  await page.setViewportSize({ width: 390, height: 360 })
  const startArtwork = artwork.getByRole('button', { name: '开始获取 · 2 位' })
  for (const button of [artwork.getByRole('button', { name: '取消', exact: true }), startArtwork]) {
    assert.equal(await button.evaluate(element => {
      const rect = element.getBoundingClientRect()
      const center = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      return rect.top >= 0 && rect.bottom <= innerHeight && element.contains(center)
    }), true, 'Artwork actions must remain tappable while the short viewport clips the provider list')
  }
  const startButton = await startArtwork.boundingBox()
  await page.mouse.click(startButton.x + startButton.width / 2, startButton.y + startButton.height / 2)
  await artwork.getByText('提交结果不明').waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await artwork.getByRole('button', { name: '开始获取 · 2 位' }).click()
  await page.waitForURL(/batch=batch-1/)
  assert.equal(batchWrites[0].requestId, batchWrites[1].requestId)
  assert.deepEqual(batchWrites[1].artistIds, ['a-1', 'a-2'])
  assert.deepEqual(batchWrites[1].filter, { q: '别名', type: '', countLessThan: 25, artwork: '' })
  await page.getByRole('button', { name: '获取歌手封面', exact: true }).click()
  await artwork.getByRole('radio', { name: '全部筛选结果 · 22 位' }).check()
  await artwork.getByRole('button', { name: '开始获取 · 22 位' }).click()
  await artwork.waitFor({ state: 'hidden' })
  assert.equal(batchWrites[2].allMatching, true)
  assert.deepEqual(batchWrites[2].artistIds, [])
  assert.deepEqual(batchWrites[2].filter, { q: '别名', type: '', countLessThan: 25, artwork: '' })
  batch.status = 'RUNNING'
  await page.reload()
  await page.getByText(/酷我音乐 · 已处理 2 \/ 2 位/).waitFor()
  await page.getByRole('region', { name: '封面获取进度' }).getByRole('button', { name: '主歌手' }).click()
  const profile = page.getByRole('dialog', { name: '主歌手', exact: true })
  await profile.getByText('头像生成预览').waitFor()
  await profile.getByText('曲库关联歌曲').waitFor()
  const heldProfile = Promise.withResolvers()
  deferPrimaryProfile = heldProfile.promise
  batch.status = 'COMPLETED'
  batch.updatedAt = '2026-11-25T00:00:04Z'
  try {
    const staleRead = await page.waitForRequest(request => new URL(request.url()).pathname === api + '/a-1')
    const readSettled = page.waitForEvent('requestfinished', request => request === staleRead)
    await profile.getByRole('button', { name: '查看头像候选' }).click()
    const candidates = page.getByRole('dialog', { name: '确认歌手图片' })
    await candidates.getByText('TheAudioDB · 123').waitFor()
    await candidates.getByRole('button', { name: '使用这张图片' }).click()
    await candidates.getByText('图片候选已变化，请刷新').waitFor()
    assert.equal(await candidates.getByRole('button', { name: '使用这张图片' }).isDisabled(), true)
    await candidates.getByRole('button', { name: '重新读取候选图片' }).click()
    await candidates.getByText('最新候选暂不可读取').waitFor()
    assert.equal(await candidates.getByRole('button', { name: '使用这张图片' }).isDisabled(), true)
    await candidates.getByRole('button', { name: '重新读取候选图片' }).click()
    await candidates.getByText('TheAudioDB · 456').waitFor()
    assert.equal(await candidates.getByText('TheAudioDB · 123').count(), 0)
    assert.equal(candidateWrites.length, 1)
    await candidates.getByRole('button', { name: '使用这张图片' }).click()
    await candidates.waitFor({ state: 'hidden' })
    heldProfile.resolve()
    await readSettled
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await profile.getByRole('img', { name: '歌手头像', exact: true }).getAttribute('src'), portrait + '?v=p2')
    assert.equal(await profile.getByRole('link', { name: '头像原图' }).getAttribute('href'), 'https://example.test/a.jpg')
  } finally { heldProfile.resolve() }
  assert.deepEqual(candidateWrites, [{ provider: 'THEAUDIODB', externalId: '123' }, { provider: 'THEAUDIODB', externalId: '456' }])

  await profile.getByRole('button', { name: '第 2 页', exact: true }).click()
  await profile.getByRole('alert').getByText('第二页歌曲读取失败').waitFor()
  assert.equal(await profile.getByText('曲库关联歌曲').count(), 0)
  assert.equal(await profile.getByRole('button', { name: '恢复歌手' }).count(), 0)
  await profile.getByRole('button', { name: '重试读取歌曲' }).click()
  await profile.getByText('第二页关联歌曲').waitFor()
  assert.equal(await profile.getByRole('alert').count(), 0)
  await profile.getByRole('button', { name: '第 1 页', exact: true }).click()
  await profile.getByText('曲库关联歌曲').waitFor()

  await profile.getByRole('button', { name: /上传 \/ 替换背景图/ }).click()
  const image = page.getByRole('dialog', { name: '主歌手 · 背景图' })
  await image.getByLabel('选择歌手图片').setInputFiles({ name: 'background.png', mimeType: 'image/png', buffer: png })
  await image.getByText(/尚未保存/).waitFor()
  await image.getByRole('button', { name: '保存图片' }).click()
  await image.getByText('图片已变化，请刷新歌手资料后重试').waitFor()
  assert.equal(uploadWrites[0].version, '')
  assert.match(uploadWrites[0].body, /name="version"\r\n\r\n\r\n/)
  assert.equal(await image.getByRole('button', { name: '保存图片' }).isDisabled(), true)
  await image.getByRole('button', { name: '读取当前图片' }).click()
  await image.getByText('当前图片暂不可读取').waitFor()
  await image.getByText(/background.png.*尚未保存/).waitFor()
  await image.getByRole('button', { name: '读取当前图片' }).click()
  await image.getByText('已读取当前背景图，请核对后操作。').waitFor()
  assert.equal(await image.getByRole('img', { name: '当前保存的背景图' }).getAttribute('src'), background + '?v=b-remote')
  assert.equal(uploadWrites.length, 1)
  await image.getByRole('button', { name: '保存图片' }).click()
  await image.getByText(/歌手图片已保存/).waitFor()
  assert.match(uploadWrites[1].body, /filename="background.png"/)
  assert.equal(uploadWrites[1].version, 'b-remote')
  assert.match(uploadWrites[1].body, /name="version"\r\n\r\nb-remote\r\n/)
  await image.getByRole('button', { name: '完成' }).click()
  await profile.getByRole('img', { name: '歌手背景图' }).waitFor()
  await profile.getByRole('button', { name: /上传 \/ 替换背景图/ }).click()
  await image.getByRole('button', { name: '移除图片' }).click()
  await page.getByRole('dialog', { name: '移除歌手图片' }).getByRole('button', { name: '移除图片' }).click()
  await image.getByText('图片已移除', { exact: true }).waitFor()
  assert.deepEqual(imageRemovals, ['b1'])
  assert.equal(await image.getByRole('img').count(), 0)
  assert.equal(await image.getByRole('button', { name: '移除图片' }).count(), 0)
  await image.getByRole('button', { name: '完成' }).click()
  await profile.getByText('头像生成预览').waitFor()

  await profile.getByRole('button', { name: '恢复歌手' }).click()
  const restore = page.getByRole('dialog', { name: '恢复扫描值' })
  await restore.getByRole('button', { name: '保留订正' }).click()
  assert.deepEqual(resetWrites, [])
  await profile.getByRole('button', { name: '恢复歌手' }).click()
  await Promise.all([
    page.waitForResponse(response => response.request().method() === 'DELETE' && new URL(response.url()).pathname.endsWith('/song-overrides/song-1')),
    restore.getByRole('button', { name: '恢复', exact: true }).click(),
  ])
  await restore.waitFor({ state: 'hidden' })
  assert.deepEqual(resetWrites, ['7'])
  await profile.getByRole('button', { name: '关闭', exact: true }).click()

  const pendingSongs = Promise.withResolvers()
  deferPrimarySongs = pendingSongs.promise
  await Promise.all([
    page.waitForRequest(request => new URL(request.url()).pathname === api + '/a-1/songs'),
    page.getByRole('button', { name: '查看歌手 主歌手' }).click(),
  ])
  await profile.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '第 2 页', exact: true }).click()
  await page.getByRole('button', { name: '查看歌手 另一位歌手' }).click()
  const secondProfile = page.getByRole('dialog', { name: '另一位歌手', exact: true })
  await secondProfile.getByText('第二位歌手的歌').waitFor()
  deferPrimarySongs = undefined
  pendingSongs.resolve()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await secondProfile.getByText('曲库关联歌曲').count(), 0)
  assert.equal(await secondProfile.getByText('第二位歌手的歌').count(), 1)
  await secondProfile.getByRole('button', { name: '查看头像候选' }).click()
  const secondCandidates = page.getByRole('dialog', { name: '确认歌手图片' })
  await secondCandidates.getByRole('button', { name: '使用这张图片' }).click()
  await secondCandidates.getByText('已有图片或暂停补图，请刷新').waitFor()
  await secondCandidates.getByRole('button', { name: '重新读取候选图片' }).click()
  await secondCandidates.getByText('当前已有图片或自动补图已暂停，可返回歌手详情查看。').waitFor()
  assert.equal(await secondCandidates.getByRole('button', { name: '使用这张图片' }).count(), 0)
  assert.equal(blockedCandidateWrites, 1)
  await secondCandidates.getByRole('button', { name: '关闭', exact: true }).click()
  assert.equal(await secondProfile.getByRole('img', { name: '歌手头像', exact: true }).getAttribute('src'), additionalPortrait + '?v=other-p1')
  await secondProfile.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '背景图来源' }).click()
  const settings = page.getByRole('dialog', { name: '背景图补充来源' })
  await settings.getByLabel('Fanart.tv 个人 API 密钥').fill('fixture-artwork-key')
  assert.equal(await settings.getByLabel('Fanart.tv 个人 API 密钥').getAttribute('type'), 'password')
  await settings.getByRole('button', { name: '保存', exact: true }).click()
  await settings.waitFor({ state: 'hidden' })
  assert.deepEqual(fanartWrites[0], { fanartKey: 'fixture-artwork-key', clearFanartKey: false })

  const record = page.getByRole('region', { name: '封面获取进度' })
  const batchUrl = id => `#/library/artists?batch=${id}`
  await page.evaluate(hash => { location.hash = hash }, batchUrl('history-a'))
  await record.getByRole('button', { name: '甲批第 1 页结果', exact: true }).waitFor()
  const delayedPage = Promise.withResolvers()
  deferFirstBatchPage = delayedPage.promise
  try {
    const requestFor = (id, number) => page.waitForRequest(request => {
      const url = new URL(request.url())
      return url.pathname === api + '/artwork-batches/' + id && (number === undefined || url.searchParams.get('page') === number)
    })
    await Promise.all([
      requestFor('history-a', '1'),
      record.getByRole('button', { name: '第 2 页', exact: true }).click(),
    ])
    await page.evaluate(hash => { location.hash = hash }, batchUrl('history-b'))
    const secondBatch = record.getByRole('button', { name: '乙批第 1 页结果', exact: true })
    await secondBatch.waitFor()
    const nextBatchReads = historyReads.filter(read => read.id === 'history-b')
    assert.ok(nextBatchReads.length > 0 && nextBatchReads.every(read => read.page === 0))
    delayedPage.resolve()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await secondBatch.isVisible(), true)
    assert.equal(await record.getByRole('button', { name: '甲批第 2 页结果', exact: true }).count(), 0)

    const beforeReturn = historyReads.length
    const [returnRead] = await Promise.all([requestFor('history-a'), page.evaluate(() => history.back())])
    assert.equal(new URL(returnRead.url()).searchParams.get('page'), '0')
    await record.getByRole('button', { name: '甲批第 1 页结果', exact: true }).waitFor()
    assert.equal(await record.getByRole('button', { name: '第 1 页', exact: true }).getAttribute('aria-current'), 'page')
    const returnReads = historyReads.slice(beforeReturn).filter(read => read.id === 'history-a')
    assert.ok(returnReads.length > 0 && returnReads.every(read => read.page === 0))
  } finally { delayedPage.resolve() }

  latestArtworkBatch = {
    ...batch,
    items: [{ ...batch.items[0], name: '最新批次的歌手结果' }],
  }
  const historicalReads = historyReads.length
  await page.evaluate(() => { location.hash = '#/library/artists?batch=history-a&batch=history-b' })
  const expandLatest = record.getByRole('button', { name: '查看结果', exact: true })
  await expandLatest.waitFor()
  assert.equal(await expandLatest.getAttribute('aria-expanded'), 'false')
  await expandLatest.click()
  await record.getByRole('button', { name: '最新批次的歌手结果', exact: true }).waitFor()
  assert.equal(historyReads.length, historicalReads)
  latestArtworkBatch = null

  const pollingPage = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const heldPoll = Promise.withResolvers()
  try {
    await pollingPage.clock.install()
    await pollingPage.route('**/api/v1/**', mock)
    pollingPage.on('pageerror', error => errors.push(error.message))
    primary = { ...primary, portraitPath: undefined, portraitVersion: undefined, portraitFetchState: 'PROCESSING', fetchState: 'PROCESSING' }
    await pollingPage.goto(`http://127.0.0.1:${port}/admin/#/library/artists`)
    await pollingPage.getByText('正在获取封面', { exact: true }).waitFor()
    deferArtistPoll = heldPoll.promise
    const [pendingPoll] = await Promise.all([
      pollingPage.waitForRequest(request => new URL(request.url()).pathname === api),
      pollingPage.clock.fastForward(8100),
    ])
    assert.equal(await pollingPage.getByRole('checkbox', { name: '本页全选' }).isEnabled(), true)
    assert.equal(await pollingPage.getByRole('combobox', { name: '歌手排序' }).isEnabled(), true)
    const nextPage = pollingPage.getByRole('button', { name: '第 2 页', exact: true })
    assert.equal(await nextPage.isEnabled(), true)
    const cancelled = pollingPage.waitForEvent('requestfailed', request => request === pendingPoll)
    await nextPage.click()
    await cancelled
    heldPoll.resolve()
    await pollingPage.getByRole('button', { name: '查看歌手 另一位歌手' }).waitFor()
    assert.equal(await pollingPage.getByRole('button', { name: '查看歌手 主歌手' }).count(), 0)

    await pollingPage.getByRole('button', { name: '第 1 页', exact: true }).click()
    await pollingPage.getByText('正在获取封面', { exact: true }).waitFor()
    primary = { ...primary, portraitFetchState: 'NEEDS_REVIEW', fetchState: 'NEEDS_REVIEW' }
    await pollingPage.clock.fastForward(8100)
    await pollingPage.getByText('有候选图片，等待确认', { exact: true }).waitFor()
    await pollingPage.getByRole('button', { name: '查看歌手 主歌手' }).click()
    await pollingPage.getByRole('button', { name: '查看头像候选' }).waitFor()
  } finally {
    heldPoll.resolve()
    await pollingPage.close()
  }
  await page.close()

  const categoryPage = await browser.newPage({ viewport: { width: 390, height: 844 } })
  try {
    categorizedArtists = Array.from({ length: 21 }, (_, index) => makeArtist(`category-${index + 1}`, `分类歌手 ${index + 1}`, 1))
    await categoryPage.route('**/api/v1/**', mock)
    categoryPage.on('pageerror', error => errors.push(error.message))
    await categoryPage.goto(`http://127.0.0.1:${port}/admin/#/library/artists`)
    await checkArtistLayout(categoryPage)
    const unclassified = categoryPage.getByRole('group', { name: '按歌手类型筛选' }).getByRole('button', { name: '待分类', exact: true })
    await unclassified.click()
    await categoryPage.getByRole('button', { name: '第 2 页', exact: true }).click()
    await categoryPage.getByRole('checkbox', { name: '选择歌手 分类歌手 21', exact: true }).check()
    await categoryPage.getByRole('button', { name: '标注歌手类型', exact: true }).click()
    const editor = categoryPage.getByRole('dialog', { name: '标注歌手类型' })
    await editor.getByRole('combobox', { name: '批量标注歌手类型' }).selectOption('GROUP')
    const previousPageRead = lists.length
    await editor.getByRole('button', { name: '确认标注' }).click()
    await categoryPage.getByText('已更新所选歌手类型', { exact: true }).waitFor()
    await categoryPage.getByRole('button', { name: '查看歌手 分类歌手 1', exact: true }).waitFor({ timeout: 4000 })
    assert.deepEqual(categoryWrites.at(-1), { artists: [{ id: 'category-21', revision: 1 }], type: 'GROUP' })
    assert.deepEqual(lists.slice(previousPageRead).map(({ type, page }) => ({ type, page })), [
      { type: 'UNKNOWN', page: '1' }, { type: 'UNKNOWN', page: '0' },
    ])
    assert.equal(await unclassified.getAttribute('aria-pressed'), 'true')
    assert.equal(await categoryPage.getByText('没有找到符合条件的歌手', { exact: true }).count(), 0)
  } finally {
    await categoryPage.close()
    categorizedArtists = undefined
  }

  const reassignmentPage = await browser.newPage()
  const holdReconciliation = Promise.withResolvers()
  try {
    await reassignmentPage.clock.install()
    await reassignmentPage.route('**/api/v1/**', mock)
    reassignmentPage.on('pageerror', error => errors.push(error.message))
    primary = { ...primary, count: 1 }
    batch.status = 'RUNNING'
    await reassignmentPage.goto(`http://127.0.0.1:${port}/admin/#/library/artists?batch=batch-1`)
    await reassignmentPage.getByText('正在为歌手收集封面', { exact: true }).waitFor()
    await reassignmentPage.getByRole('button', { name: '查看歌手 主歌手' }).click()
    const originalProfile = reassignmentPage.getByRole('dialog', { name: '主歌手', exact: true })
    await originalProfile.getByRole('button', { name: '订正歌曲' }).click()
    const review = reassignmentPage.getByRole('dialog', { name: '核对歌曲信息' })
    await review.getByRole('button', { name: '编辑歌手', exact: true }).click()
    const artistInput = review.getByRole('textbox', { name: '编辑歌手', exact: true })
    await artistInput.fill(additional.name)
    await artistInput.press('Enter')
    deferPrimaryProfile = holdReconciliation.promise
    const [reconciliation] = await Promise.all([
      reassignmentPage.waitForRequest(request => new URL(request.url()).pathname === api + '/a-1'),
      review.getByRole('button', { name: '应用更新 (1)', exact: true }).click(),
    ])
    await review.waitFor({ state: 'hidden' })
    assert.deepEqual(songReviewWrites.map(write => ({ fields: write.fields, edits: write.edits })), [{ fields: ['artists'], edits: { artists: [additional.name] } }])
    assert.equal(await originalProfile.isVisible(), true)
    batch.status = 'COMPLETED'
    batch.updatedAt = '2026-11-25T00:00:08Z'
    await Promise.all([
      reassignmentPage.waitForResponse(response => new URL(response.url()).pathname === api + '/artwork-batches/batch-1'),
      reassignmentPage.clock.fastForward(4100),
    ])
    await reassignmentPage.getByText('最近一次封面获取', { exact: true }).waitFor()
    holdReconciliation.resolve()
    await originalProfile.waitFor({ state: 'hidden', timeout: 4000 })
    assert.equal(reconciliation.failure(), null)
    await reassignmentPage.getByRole('button', { name: '查看歌手 另一位歌手' }).waitFor()
    assert.equal(await reassignmentPage.getByRole('button', { name: '查看歌手 主歌手' }).count(), 0)
  } finally {
    holdReconciliation.resolve()
    await reassignmentPage.close()
  }
  assert.deepEqual(errors, [])

  console.log('OK artists: filtering/sorting, revision conflict, artwork retry and batch navigation, candidate reads, independent upload, song page retry and restore, settings')
} finally {
  await browser?.close()
  await vite.close()
}
