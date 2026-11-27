import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const date = '2026-11-25T02:00:00.000Z'
const updatedCoverDate = '2026-11-25T02:01:00.000Z'
const thumbnail = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aMroAAAAASUVORK5CYII=', 'base64')
const largeCover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAABLAAAAMgAQAAAAAbm6avAAAAjElEQVR42u3BMQEAAADCoPVPbQdvoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD4D1+8AARpxgZ8AAAAASUVORK5CYII=', 'base64')
const base = '/api/v1/metadata/batches'
const oldCoverUrl = 'asset:' + 'a'.repeat(64)
const nextCoverUrl = 'https://p1.music.126.net/new.jpg'
const coverOnly = { candidateId: 'cover-only', provider: 'NETEASE', title: '封面验收图', coverUrl: nextCoverUrl }
const candidate = { id: 'candidate-one', score: .95, track: { provider: 'NETEASE', externalId: '1', title: '晴天', artists: ['周杰伦'], album: '叶惠美', aliases: [], releaseDate: '2003-07-31', durationMs: 270000, coverUrl: nextCoverUrl, availability: 'UNKNOWN', fetchedAt: date } }
const alternative = { ...candidate, id: 'candidate-two', track: { ...candidate.track, externalId: '2', album: '演唱会', coverUrl: null } }
const item = { id: 'item-one', songId: 'song-one', sourceId: 'source', title: '晴天', artists: ['周杰伦'], status: 'REVIEW', candidates: [candidate, alternative], error: null, updatedAt: date }
const old = { ...item, id: 'item-old', songId: 'song-old', title: '低可信歌曲', candidates: [{ ...candidate, id: 'low', score: .05 }] }
const song = { id: 'song-one', sourceId: 'source', sourceName: 'NAS', relativePath: '晴天.mkv', result: { title: '晴天', artists: ['周杰伦'] },
  metadata: { fields: ['cover'], track: { coverUrl: oldCoverUrl }, fieldStates: { cover: { revision: 'cover-rev1' } }, origins: { cover: { appliedAt: date } } } }
const currentLyrics = { timing: 'none', text: '现有歌词第一句\n现有歌词第二句' }
const candidateLyrics = { timing: 'lrc', text: '[00:01.20]候选歌词第一句\n[00:07.89]候选歌词第二句' }
const values = { title: '晴天', artists: ['周杰伦'], album: null, releaseDate: null, aliases: [], durationMs: null, cover: oldCoverUrl, lyrics: currentLyrics }
const settings = { enabled: true, providers: ['NETEASE'], autoApply: false, threshold: .95, minIntervalSeconds: 0, maxIntervalSeconds: 0 }
function batch(status, params, id = 'batch-one', items = [item, old]) {
  const cancelled = status === 'CANCELLED'
  const done = status === 'COMPLETED'
  const filters = params || new URLSearchParams()
  const statusFilter = filters.get('status') || ''
  const q = filters.get('q') || ''
  const page = Number(filters.get('page') ?? 0)
  const isApplied = item => ['MANUAL_APPLIED', 'AUTO_APPLIED'].includes(item.status)
  const rows = items.filter(item => (!statusFilter || (statusFilter === 'APPLIED' ? isApplied(item) : statusFilter === item.status)) && (!q || item.artists.includes(q)))
  return {
    id, mode: 'SELECTED', status, total: 5, completed: done ? 2 : 0, pending: 3, processing: done || cancelled ? 0 : 1,
    review: items.filter(item => item.status === 'REVIEW').length, applied: items.filter(isApplied).length, failed: items.filter(item => item.status === 'FAILED').length,
    skippedExisting: items.filter(item => item.status === 'SKIPPED_EXISTING').length, autoApply: done, threshold: .95, createdAt: date, updatedAt: date, observedAt: date, items: rows.slice(page * 20, (page + 1) * 20),
    page, size: 20, totalElements: rows.length,
  }
}
async function mockApi(page) {
  const fixture = { status: 'COMPLETED', reads: [], starts: [], actions: [], applies: [], coverReads: [], items: [item, old] }
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const send = (json, status = 200) => route.fulfill({ status, json })
    if (method === 'POST') assert.equal(request.headers()['x-csrf-token'], 'test-csrf')
    switch (url.pathname) {
      case '/api/v1/auth/session':
        return send({ username: 'test-admin', mfaEnabled: true, defaultPassword: false, recoveryCodesRemaining: 0 })
      case '/api/v1/auth/csrf':
        return send({ token: 'test-csrf' })
      case '/api/v1/background-tasks':
        return send({ items: [], totalElements: 0 })
      case '/api/v1/metadata/settings':
        return fixture.configReadFailed ? send({ detail: '切换批次后平台设置暂不可读' }, 503) : send(fixture.configOverride ?? settings)
      case '/api/v1/media-sources':
        return send({ items: [{ id: 'source', name: '家庭 NAS', type: 'WEBDAV', location: 'https://nas.test/dav' }], page: 0, size: 100, totalElements: 1 })
      case '/api/v1/media-songs':
        return send({ items: [song], page: 0, size: 20, totalElements: 1 })
      case '/api/v1/classification/tags':
        return send([])
      case base + '/latest':
        if (fixture.latestReadFailed) return send({ detail: '最近批次暂不可读' }, 503)
        if (fixture.latestRead) await fixture.latestRead
        return send(fixture.latestRunning ? batch('RUNNING', undefined, 'batch-one', fixture.items) : batch('COMPLETED', undefined, 'batch-old'))
      case base: {
        const input = request.postDataJSON()
        fixture.starts.push(input)
        fixture.status = 'RUNNING'
        fixture.failStartedRead = true
        return send({ ...batch(fixture.status), autoApply: input.autoApply }, 201)
      }
      case base + '/batch-one':
      case base + '/batch-old': {
        fixture.reads.push(url.searchParams)
        if (url.pathname.endsWith('batch-one') && fixture.failStartedRead) return send({ detail: '新批次读回暂时不可用' }, 503)
        if (url.pathname.endsWith('batch-one') && fixture.failRetryRead) return send({ detail: '重试已提交，当前批次读取暂不可用' }, 503)
        if (url.searchParams.get('status') === fixture.failStatus) return send({ detail: '失败歌曲暂不可读' }, 503)
        if (fixture.failBatchRead) return send({ detail: '审核已保存，当前批次读取暂不可用' }, 503)
        if (fixture.status === 'PAUSED' && fixture.pauseRead) await fixture.pauseRead
        return send(batch(url.pathname.endsWith('batch-old') ? 'COMPLETED' : fixture.status, url.searchParams, url.pathname.split('/').at(-1), fixture.items))
      }
      case base + '/batch-one/pause':
      case base + '/batch-one/resume':
      case base + '/batch-one/cancel': {
        const action = url.pathname.split('/').at(-1)
        fixture.actions.push(action)
        fixture.status = { pause: 'PAUSED', resume: 'RUNNING', cancel: 'CANCELLED' }[action]
        return send(batch(fixture.status, undefined, 'batch-one', fixture.items))
      }
      case base + '/batch-one/items/item-one/retry': {
        fixture.actions.push('retry')
        fixture.items = fixture.items.map(row => row.id === item.id ? { ...row, status: 'PENDING', candidates: [], error: null } : row)
        fixture.failRetryRead = true
        return send(batch(fixture.status, undefined, 'batch-one', fixture.items))
      }
      case '/api/v1/metadata/songs/song-one/review':
        return send({
          song: fixture.withReviewFileInfo ? { ...song, fileSize: 2 * 1024 ** 2, mediaVerification: 'MISMATCH' } : song,
          values: fixture.withReviewFileInfo ? { ...values, durationMs: 270000 } : values,
          fingerprint: 'fingerprint', version: 'revision',
        })
      case '/api/v1/metadata/songs/song-one/search':
        return send({ candidates: [], errors: [] })
      case '/api/v1/metadata/songs/song-one/covers/search':
        return send({ items: [coverOnly], errors: [] })
      case '/api/v1/metadata/songs/song-one/covers/upload':
        assert.match(request.postDataBuffer().toString('latin1'), /name="fingerprint"\r?\n\r?\nfingerprint/)
        fixture.uploadedCover = true
        return send({ id: 'uploaded-cover', mime: 'image/png', width: 1, height: 1, createdAt: date }, 201)
      case '/api/v1/metadata/cover-assets/uploaded-cover':
        return route.fulfill({ status: 200, contentType: 'image/png', body: thumbnail })
      case '/api/v1/metadata/songs/song-one/cover':
        fixture.coverReads.push(url.searchParams.get('v'))
        if (fixture.coverMissing) return send({ detail: '封面正在准备' }, 404)
      case '/api/v1/metadata/candidates/candidate-one/cover':
        return route.fulfill({ status: 200, contentType: 'image/png', body: thumbnail })
      case '/api/v1/metadata/candidates/cover-only/cover':
        return route.fulfill({ status: 200, contentType: 'image/png', body: largeCover })
      case '/api/v1/metadata/songs/song-one/candidates/candidate-one/lyrics':
        if (fixture.failCandidateLyrics) {
          fixture.failCandidateLyrics = false
          return send({ detail: '候选歌词暂不可读' }, 502)
        }
        return send({ status: 'AVAILABLE', lyrics: candidateLyrics })
      case base + '/batch-one/items/item-one/review/apply': {
        const payload = request.postDataJSON()
        if (fixture.delayedReviewFailure) {
          await fixture.delayedReviewFailure
          return send({ detail: '审核提交暂不可用' }, 503)
        }
        fixture.applies.push(payload)
        fixture.items = fixture.items.map(row => row.id === item.id ? { ...row, status: 'MANUAL_APPLIED' } : row)
        fixture.failBatchRead = true
        const applyLyrics = payload.fields.includes('lyrics')
        const applyCover = payload.fields.includes('cover')
        const cover = applyCover ? nextCoverUrl : oldCoverUrl
        const metadata = { ...song.metadata, fieldStates: undefined, track: { ...candidate.track, coverUrl: cover }, origins: { cover: { appliedAt: applyCover ? updatedCoverDate : date } } }
        return send({ metadata, updated: ['album', ...(applyCover ? ['cover'] : []), ...(applyLyrics ? ['lyrics'] : [])], skipped: [], retained: [], before: values,
          after: { ...values, album: '叶惠美', cover, lyrics: applyLyrics ? candidateLyrics : currentLyrics } })
      }
      default:
        return send({ detail: 'Fixture route unavailable' }, 404)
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
  page.setDefaultTimeout(7000)
  page.on('pageerror', error => errors.push(error.message))
  const fixture = await mockApi(page)
  const visit = path => page.goto(origin + '/admin/#' + path)
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const dialog = name => page.getByRole('dialog', { name, exact: true })
  const path = '/library/songs/metadata'
  await visit(path + '?songIds=one,two,one')
  await page.getByText('已选择 2 首歌曲，尚未开始本次匹配').waitFor()
  assert.equal(await page.getByRole('table', { name: '歌曲资料与匹配候选' }).isVisible(), false)
  await button('查看上一次匹配结果').click()
  await page.getByText('上一次匹配结果', { exact: true }).waitFor()
  await page.getByText('未找到可信匹配，低分候选仅供核对').waitFor()
  await button('开始匹配').click()
  const start = dialog('开始匹配歌曲资料')
  assert.equal(await start.getByRole('radio', { name: '从曲库选择的 2 首歌曲' }).isChecked(), true)
  const autoApply = start.getByRole('switch', { name: '自动应用高相似度候选', exact: true })
  assert.equal(await autoApply.isChecked(), true, 'The start dialog defaults to auto apply when the global setting is off')
  await start.getByText('第一项候选达到 95% 相似度时直接应用，其余结果可审核。 已应用的歌曲会跳过。', { exact: true }).waitFor()
  await autoApply.uncheck()
  await start.getByText('匹配完成后可在审核时确认应用。 已应用的歌曲会跳过。', { exact: true }).waitFor()
  await autoApply.check()
  await start.getByText(/查询间隔 0～0 秒/).waitFor()
  assert.equal(fixture.starts.length, 0)
  await button('确认开始匹配', start).click()
  await page.waitForURL(/batch=batch-one/)
  assert.deepEqual(fixture.starts[0], { all: false, songIds: ['one', 'two'], autoApply: true })
  assert.equal(new URL(page.url()).hash.includes('songIds='), false)
  await page.getByText('新批次读回暂时不可用').waitFor()
  await page.getByText('正在匹配', { exact: true }).waitFor()
  assert.equal(await button('开始匹配').isDisabled(), true)
  fixture.failStartedRead = false
  await button('重新读取进度').click()
  await page.getByText('新批次读回暂时不可用').waitFor({ state: 'hidden' })
  assert.equal(fixture.starts.length, 1)
  await button('暂停').click()
  await button('继续').waitFor()
  const pausedReads = fixture.reads.length
  await setTimeout(2400)
  assert.ok(fixture.reads.length <= pausedReads + 1, 'paused batches should stop periodic polling')
  await button('继续').click()
  await button('暂停').waitFor()
  await button('终止').click()
  await dialog('终止批次').getByText(/已完成的歌曲资料写入不会自动撤销/).waitFor()
  await button('终止批次', dialog('终止批次')).click()
  await page.getByText(/批次已终止，未处理歌曲不会继续匹配/).waitFor()
  assert.deepEqual(fixture.actions, ['pause', 'resume', 'cancel'])
  assert.equal(await button('继续').isVisible(), false)
  console.log('OK 曲库指定范围、历史批次、零秒间隔、暂停/继续/终止')

  fixture.status = 'COMPLETED'
  fixture.items = [{ ...item, coverAvailable: true }, old]
  fixture.coverMissing = true
  await visit('/library/review?batch=batch-one&songIds=one,two#song-a')
  await page.waitForURL(url => url.hash.startsWith('#' + path) && url.hash.includes('status=REVIEW') && url.hash.endsWith('#song-a'))
  await page.getByText('高相似度 · 待确认', { exact: true }).waitFor()
  const reviewRow = page.locator('[data-song-id="song-one"]')
  await reviewRow.getByText('审核时默认选中第一项', { exact: true }).waitFor()
  await reviewRow.getByRole('img', { name: '封面加载失败' }).waitFor()
  fixture.items = [{ ...item, coverAvailable: true, updatedAt: updatedCoverDate }, old]
  fixture.coverMissing = false
  await button('刷新进度').click()
  await page.waitForFunction(() => document.querySelector('[data-song-id="song-one"] img[alt="当前确认封面"]')?.naturalWidth > 0)
  assert.deepEqual(fixture.coverReads.slice(-2), [date, updatedCoverDate])
  await page.getByLabel('搜索批次歌名或歌手').fill('周杰伦')
  await button('查询').click()
  await page.getByLabel('批次排序').selectOption('SCORE_DESC')
  await page.waitForURL(url => {
    const params = new URLSearchParams(url.hash.split('?')[1]?.split('#')[0])
    return params.get('q') === '周杰伦' && params.get('sort') === 'SCORE_DESC'
  })
  await page.waitForFunction(() => document.querySelector('[aria-label="批次歌曲"]')?.getAttribute('aria-busy') === 'false')
  assert.ok(fixture.reads.some(params => params.get('status') === 'REVIEW' && params.get('q') === '周杰伦' && params.get('sort') === 'SCORE_DESC'))
  await reviewRow.getByRole('button', { name: '重新匹配', exact: true }).click()
  await dialog('重新匹配').getByText(/本批次已启用自动写入/).waitFor()
  await button('取消', dialog('重新匹配')).click()
  assert.equal(fixture.actions.includes('retry'), false)
  fixture.status = 'RUNNING'
  await button('刷新进度').click()
  await button('暂停').waitFor()
  const reviewTrigger = button('审核候选', reviewRow)
  const review = dialog('核对歌曲信息')
  const batchRows = page.getByRole('region', { name: '批次歌曲' })
  const beforeReviewUrl = page.url()
  await reviewTrigger.press('Enter')
  await review.getByRole('heading', { name: '字段核对与预览' }).waitFor()
  await review.getByRole('tab', { name: '查找匹配候选' }).click()
  const candidatePane = review.getByRole('region', { name: '匹配候选列表' })
  const selectedCandidate = candidatePane.getByRole('button', { name: /晴天/, pressed: true })
  const thumbnail = selectedCandidate.locator('img[src*="/candidates/candidate-one/cover"]')
  await thumbnail.evaluate(image => image.decode())
  assert.deepEqual(await thumbnail.evaluate(image => {
    const { width, height } = image.getBoundingClientRect()
    return { width, height }
  }), { width: 44, height: 44 })
  assert.match(await selectedCandidate.innerText(), /2003-07-31 · 4:30/)
  assert.doesNotMatch(await selectedCandidate.innerText(), /周杰伦|叶惠美/)
  assert.doesNotMatch(await candidatePane.innerText(), /版本未标注/)
  await candidatePane.getByText('现场', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await review.waitFor({ state: 'hidden' })
  await reviewTrigger.and(page.locator(':focus')).waitFor({ timeout: 3000 })
  assert.equal(page.url(), beforeReviewUrl)
  assert.equal(fixture.applies.length, 0)
  await page.getByRole('region', { name: '批次歌曲', busy: false }).waitFor()

  const readsBeforeReview = fixture.reads.length
  fixture.failCandidateLyrics = true
  await reviewTrigger.click()
  await review.getByRole('heading', { name: '字段核对与预览' }).waitFor()
  const retryLyrics = button('重试歌词', review)
  await review.getByText('候选歌词暂不可读').waitFor()
  const pendingReview = Promise.withResolvers()
  fixture.delayedReviewFailure = pendingReview.promise
  try {
    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/items/item-one/review/apply')),
      review.getByRole('button', { name: /^应用更新/ }).click(),
    ])
    await button('正在应用…', review).waitFor()
    assert.ok(await retryLyrics.isDisabled(), 'Saving the selected fields disables the pending lyrics retry')
  } finally {
    fixture.delayedReviewFailure = undefined
    pendingReview.resolve()
  }
  await review.getByText('审核提交暂不可用', { exact: true }).waitFor()
  await retryLyrics.click()
  const songKeyword = review.getByRole('searchbox', { name: '单曲搜索关键词' })
  assert.equal(await songKeyword.isVisible(), true)
  assert.equal(await review.getByRole('group', { name: '数据来源' }).isVisible(), true)
  const coverField = review.locator('[data-field="cover"]')
  const unchangedCover = review.getByRole('table', { name: '其他字段' }).locator('[data-field="cover"]')
  const draftCell = coverField.getByRole('group', { name: '草稿值', exact: true })
  const originalCover = unchangedCover.getByRole('img', { name: '当前有效封面', exact: true })
  const originalCoverKey = [oldCoverUrl, 'cover-rev1', date].join('|')
  const originalCoverSrc = new URL(await originalCover.getAttribute('src'), origin)
  assert.equal(originalCoverSrc.pathname, '/api/v1/metadata/songs/song-one/cover')
  assert.equal(originalCoverSrc.searchParams.get('v'), originalCoverKey)
  await originalCover.evaluate(image => image.decode())
  assert.equal(await unchangedCover.getByRole('checkbox', { name: '更新封面' }).count(), 0)
  await button('更换封面', unchangedCover).click()
  const coverPicker = review.getByRole('region', { name: '候选封面', exact: true })
  await coverPicker.getByRole('button', { name: /网易云音乐/ }).click()
  await coverField.getByRole('checkbox', { name: '更新封面', checked: true }).waitFor()
  const coverSize = draftCell.getByText('1 × 1', { exact: true })
  await coverSize.waitFor()
  await button('原图', coverPicker).click()
  assert.equal(await coverSize.isVisible(), true, 'Selecting the same quality keeps the decoded dimensions')
  await button('高清', coverPicker).click()
  const selectedImage = draftCell.getByRole('img', { name: '草稿封面', exact: true })
  await selectedImage.and(page.locator('img[src*="quality=HIGH"]')).waitFor()
  await coverSize.waitFor()
  const coverViewport = page.viewportSize()
  await page.setViewportSize({ width: 1280, height: 800 })
  const compareArt = button('对比大图', coverField)
  await compareArt.press('Enter')
  const artComparison = review.getByRole('region', { name: '封面对比', exact: true })
  await artComparison.getByRole('img', { name: '当前封面', exact: true }).waitFor()
  await artComparison.getByRole('img', { name: '草稿封面', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await artComparison.waitFor({ state: 'hidden' })
  await compareArt.and(page.locator(':focus')).waitFor()
  await coverPicker.waitFor({ state: 'visible' })
  const magnify = button('放大草稿封面', coverField)
  await magnify.click()
  const enlarged = review.getByRole('region', { name: '草稿封面', exact: true })
  const zoomIn = button('放大封面', enlarged)
  const enlargedImage = enlarged.getByRole('img', { name: '草稿封面', exact: true })
  await enlargedImage.evaluate(image => image.decode())
  await zoomIn.and(page.locator(':enabled')).waitFor({ timeout: 3500 })
  const originalWidth = await enlargedImage.evaluate(image => image.getBoundingClientRect().width)
  await zoomIn.click()
  assert.ok(await enlargedImage.evaluate(image => image.getBoundingClientRect().width) > originalWidth)
  await zoomIn.press('ArrowDown')
  assert.equal(await enlargedImage.evaluate(image => image.getBoundingClientRect().width), originalWidth)
  await enlarged.getByRole('region', { name: '封面预览区域' }).hover()
  await page.mouse.wheel(0, -120)
  await page.waitForFunction(({ image, width }) => image.getBoundingClientRect().width > width, {
    image: await enlargedImage.elementHandle(), width: originalWidth,
  })
  await button('向右旋转封面', enlarged).click()
  assert.match(await enlargedImage.evaluate(image => image.parentElement.parentElement.style.transform), /rotate\(90deg\)/)
  await button('显示原尺寸', enlarged).click()
  await button('适应窗口', enlarged).waitFor()
  await page.setViewportSize(coverViewport)
  await review.getByRole('tablist', { name: '审核工作区' }).waitFor()
  assert.deepEqual(await enlarged.evaluate(node => ({
    previewOverflow: node.scrollWidth - node.clientWidth,
    pageOverflow: document.documentElement.scrollWidth - innerWidth,
  })), { previewOverflow: 0, pageOverflow: 0 })
  await button('适应窗口', enlarged).press('Escape')
  await enlarged.waitFor({ state: 'hidden' })
  await magnify.and(page.locator(':focus')).waitFor()
  assert.equal(await selectedImage.and(page.locator('img[src*="quality=HIGH"]')).isVisible(), true)
  await button('保留当前封面', coverPicker).click()
  const updateCover = coverField.getByRole('checkbox', { name: '更新封面' })
  assert.equal(await updateCover.count(), 0)
  const sameAsSaved = originalCover.and(page.locator('img[src*="/songs/song-one/cover"]'))
  await sameAsSaved.waitFor()
  await sameAsSaved.evaluate(image => image.decode())
  await button('原图', coverPicker).click()
  assert.equal(await sameAsSaved.isVisible(), true, 'Platform quality only changes platform covers')
  await button('高清', coverPicker).click()
  await coverPicker.getByRole('button', { name: /网易云音乐/ }).click()
  assert.equal(await updateCover.isChecked(), true)
  await button('收起封面选择', coverField).click()
  await coverPicker.waitFor({ state: 'hidden' })
  const lyricsField = review.locator('[data-field="lyrics"]')
  await button('展开当前歌词预览', lyricsField).press('Enter')
  const currentRegion = review.getByRole('region', { name: '当前入库歌词', exact: true })
  await currentRegion.waitFor()
  assert.equal(await currentRegion.textContent(), currentLyrics.text)
  await button('完整预览', lyricsField).click()
  const candidateRegion = review.getByRole('region', { name: '候选歌词', exact: true })
  await candidateRegion.waitFor()
  assert.equal(await candidateRegion.textContent(), candidateLyrics.text)
  assert.equal(await candidateRegion.getAttribute('tabindex'), '0')
  assert.equal(await lyricsField.getByRole('checkbox', { name: '更新歌词' }).isChecked(), true)
  assert.equal(await page.getByRole('dialog').count(), 1)
  await setTimeout(2200)
  assert.equal(fixture.reads.length, readsBeforeReview, '打开审核抽屉期间应暂停批次读取')
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === base + '/batch-one' && response.status() === 503),
    review.getByRole('button', { name: /^应用更新/ }).click(),
  ])
  await review.getByText('歌曲资料已应用成功').waitFor()
  assert.equal(fixture.applies[0].candidateId, 'candidate-one')
  assert.ok(fixture.applies[0].fields.includes('album'))
  assert.ok(fixture.applies[0].fields.includes('lyrics'))
  assert.ok(fixture.applies[0].fields.includes('cover'))
  const savedCover = review.getByRole('img', { name: '已实际应用的歌曲封面' })
  const savedCoverKey = [nextCoverUrl, updatedCoverDate].join('|')
  assert.equal(new URL(await savedCover.getAttribute('src'), origin).searchParams.get('v'), savedCoverKey)
  await savedCover.evaluate(image => image.decode())
  assert.ok(fixture.coverReads.includes(originalCoverKey) && fixture.coverReads.includes(savedCoverKey))
  await review.locator('summary[aria-label="应用前的歌词，纯文本歌词"]').waitFor()
  await review.locator('summary[aria-label="已应用的歌词，同步歌词"]').waitFor()
  await button('完成', review).click()
  await review.waitFor({ state: 'hidden' })
  await batchRows.and(page.locator(':focus')).waitFor({ timeout: 3000 })
  await page.getByText('审核已保存，当前批次读取暂不可用').waitFor()
  await reviewRow.waitFor({ state: 'hidden' })
  await page.getByText('当前筛选 1 首', { exact: false }).waitFor()
  await button('待审核 1').waitFor()
  await button('已应用 1').waitFor()
  fixture.failBatchRead = false
  await button('重新读取进度').click()
  await page.getByText('审核已保存，当前批次读取暂不可用').waitFor({ state: 'hidden' })
  await button('已应用 1').click()
  await reviewRow.getByText('已确认应用', { exact: true }).waitFor()
  fixture.withReviewFileInfo = true
  await button('单曲处理', reviewRow).click()
  await page.waitForURL(url => url.hash.includes('reviewSongId=song-one') && url.hash.includes('returnBatch=batch-one'))
  const manual = dialog('核对歌曲信息')
  const fileInfo = manual.getByRole('group', { name: '媒体信息', exact: true })
  await fileInfo.getByText('文件格式 MKV', { exact: true }).waitFor()
  await fileInfo.getByText('文件大小 2.0 MiB', { exact: true }).waitFor()
  await fileInfo.getByText('平台时长 4:30', { exact: true }).waitFor()
  const fileLocation = manual.locator('summary').filter({ hasText: '文件位置' })
  await fileLocation.click()
  const filePath = manual.getByText('NAS / 晴天.mkv', { exact: true })
  await filePath.waitFor()
  await manual.getByText('媒体大小不符', { exact: true }).waitFor()
  await fileLocation.press('Escape')
  await filePath.waitFor({ state: 'hidden' })
  assert.equal(await manual.isVisible(), true)
  assert.equal(await fileLocation.evaluate(element => element === document.activeElement), true)
  const manualRoute = new URL(page.url()).hash
  await button('手工编辑歌曲资料', manual).click()
  const unsavedTitle = '仅在审核草稿中的歌名'
  const titleInput = manual.getByRole('textbox', { name: '编辑歌名' })
  await titleInput.fill(unsavedTitle)
  await titleInput.press('Enter')
  const candidatesTab = manual.getByRole('tab', { name: '查找匹配候选' })
  const platformSettings = button('平台设置', manual)
  const discardReview = dialog('有尚未应用的修改')
  await candidatesTab.click()
  await platformSettings.click()
  await button('继续审核', discardReview).click()
  assert.equal(new URL(page.url()).hash, manualRoute)
  await manual.getByRole('tab', { name: '核对与编辑字段' }).click()
  await manual.getByText(unsavedTitle, { exact: true }).waitFor()
  await candidatesTab.click()
  await platformSettings.click()
  await button('放弃修改', discardReview).click()
  await page.waitForURL(url => url.hash.startsWith('#/system/music-platforms?'))
  const returnToReview = button('返回原页面')
  await returnToReview.waitFor()
  const settingsQuery = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
  assert.equal(settingsQuery.get('returnTo'), manualRoute.slice(1))
  await page.goBack()
  await page.waitForURL(url => url.hash === manualRoute, { timeout: 3000 })
  await fileInfo.getByText('文件格式 MKV', { exact: true }).waitFor()
  assert.equal(await manual.getByText(unsavedTitle, { exact: true }).count(), 0)
  await platformSettings.click()
  await returnToReview.click()
  await page.waitForURL(url => url.hash === manualRoute)
  await fileInfo.getByText('文件格式 MKV', { exact: true }).waitFor()
  await manual.getByRole('tab', { name: '核对与编辑字段' }).click()
  const manualCoverField = manual.locator('[data-field="cover"]')
  await button('更换封面', manualCoverField).click()
  await button('搜索更多封面', coverPicker).click()
  const coverChoice = coverPicker.getByRole('button', { name: /封面验收图/ })
  await coverChoice.click()
  await manualCoverField.getByText('1200 × 800', { exact: true }).waitFor()
  const uploadFile = fileURLToPath(new URL('../public/assets/brand/logo-mark.png', import.meta.url))
  await coverPicker.getByLabel('上传本地封面文件').setInputFiles(uploadFile)
  await manualCoverField.getByText('本地上传', { exact: true }).waitFor()
  assert.equal(fixture.uploadedCover, true)
  assert.equal(await manualCoverField.getByRole('checkbox', { name: '更新封面' }).isChecked(), true)
  await coverChoice.click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await magnify.click()
  await button('显示原尺寸', enlarged).click()
  const panViewport = enlarged.getByRole('region', { name: '封面预览区域', exact: true })
  const readPan = () => panViewport.evaluate(node => ({ x: node.scrollLeft, y: node.scrollTop }))
  await panViewport.scrollIntoViewIfNeeded()
  const bounds = await panViewport.boundingBox()
  assert.ok(bounds)
  const panX = bounds.x + bounds.width / 2, panY = bounds.y + bounds.height / 2
  const beforePan = await readPan()
  assert.ok(beforePan.x > 0 && beforePan.y > 0, 'The full-size fixture must overflow on both axes')
  await page.mouse.move(panX, panY)
  await page.mouse.down()
  try { await page.mouse.move(panX - 55, panY - 40, { steps: 5 }) }
  finally { await page.mouse.up() }
  const afterPan = await readPan()
  assert.ok(afterPan.x > beforePan.x && afterPan.y > beforePan.y, 'Dragging the full-size cover must pan both axes')
  await page.mouse.move(panX, panY)
  assert.deepEqual(await readPan(), afterPan)
  await page.keyboard.press('Escape')
  await enlarged.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 390, height: 440 })
  const applyCover = button('应用更新 (1)', manual)
  const cancelCover = button('取消', manual)
  for (const control of [applyCover, cancelCover]) {
    const box = await control.boundingBox()
    assert.ok(box && box.y >= 0 && box.y + box.height <= 440)
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    assert.equal(await control.evaluate((node, point) => node.contains(document.elementFromPoint(point.x, point.y)), center), true)
  }
  await page.setViewportSize(coverViewport)
  const reviewPane = manual.getByRole('tabpanel', { name: '核对与编辑字段', exact: true })
  await reviewPane.getByRole('heading', { name: '字段核对与预览', exact: true }).waitFor()
  assert.equal(await manualCoverField.getByRole('checkbox', { name: '更新封面' }).isChecked(), true)
  assert.match(await manualCoverField.getByRole('img', { name: '草稿封面' }).getAttribute('src'), /\/candidates\/cover-only\/cover/)
  assert.match(await manualCoverField.getByRole('img', { name: '当前有效封面' }).getAttribute('src'), /\/songs\/song-one\/cover/)
  await applyCover.waitFor()
  await button('关闭', manual).click()
  await button('放弃修改', discardReview).click()
  fixture.withReviewFileInfo = false
  await page.getByRole('link', { name: '返回批次', exact: true }).click()
  await page.waitForURL(url => url.hash.startsWith('#' + path) && url.hash.includes('batch=batch-one'))
  const restoredBatch = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
  assert.equal(restoredBatch.get('status'), 'APPLIED')
  assert.equal(restoredBatch.get('q'), '周杰伦')
  assert.equal(restoredBatch.get('sort'), 'SCORE_DESC')
  assert.equal(await page.getByLabel('搜索批次歌名或歌手').inputValue(), '周杰伦')
  await reviewRow.getByText('已确认应用', { exact: true }).waitFor()
  assert.equal(fixture.applies.length, 1)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  console.log('OK 旧审核链接、服务端筛选与排序、封面恢复、审核写入后重读失败、单曲媒体证据、文件明细与返回批次')

  fixture.status = 'RUNNING'
  fixture.items = [
    { ...item, id: 'out-of-filter', songId: 'out-of-filter', title: '无关的已应用歌曲', status: 'MANUAL_APPLIED' },
    ...Array.from({ length: 45 }, (_, index) => ({ ...item, id: `page-item-${index + 1}`, songId: `page-song-${index + 1}`, title: `筛选歌曲 ${index + 1}` })),
  ]
  await visit(path + '?batch=batch-one&status=REVIEW')
  await page.reload()
  const paginator = page.getByRole('navigation', { name: '批次歌曲分页' })
  await button('第 3 页', paginator).click()
  const thirdPageRow = page.locator('[data-song-id="page-song-41"]')
  await thirdPageRow.waitFor()
  assert.equal(await button('第 3 页', paginator).getAttribute('aria-current'), 'page')
  assert.ok(fixture.reads.some(params => params.get('status') === 'REVIEW' && params.get('page') === '2'))
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('page'), '2')
  await page.reload()
  await thirdPageRow.waitFor()
  assert.equal(await button('第 3 页', paginator).getAttribute('aria-current'), 'page')

  let releaseRead
  fixture.pauseRead = new Promise(resolve => { releaseRead = resolve })
  try {
    await button('暂停').click()
    await button('继续').waitFor()
    assert.equal(await page.getByText('无关的已应用歌曲').isVisible(), false)
    assert.equal(await button('审核候选', thirdPageRow).isDisabled(), true)
  } finally {
    releaseRead()
    fixture.pauseRead = undefined
  }
  await page.waitForFunction(() => document.querySelector('[data-song-id="page-song-41"] button')?.disabled === false)
  assert.equal(await button('审核候选', thirdPageRow).isEnabled(), true)
  assert.equal(await button('第 3 页', paginator).getAttribute('aria-current'), 'page')

  await visit(path + '?batch=batch-one&status=REVIEW&status=FAILED')
  await page.getByText('无关的已应用歌曲').waitFor()
  assert.equal(await page.locator('button[data-status="ALL"]').getAttribute('aria-pressed'), 'true')

  fixture.status = 'RUNNING'
  await button('刷新进度').click()
  await button('终止').click()
  await dialog('终止批次').waitFor()
  const controlsBeforeSwitch = fixture.actions.length
  await visit(path + '?batch=batch-old')
  await dialog('终止批次').waitFor({ state: 'hidden' })
  await page.getByText('匹配完成', { exact: true }).waitFor()
  assert.equal(fixture.actions.length, controlsBeforeSwitch)
  console.log('OK 页码直达、暂停后保留筛选结果、重复状态回到全部、切换批次取消待确认操作')

  fixture.status = 'PAUSED'
  fixture.configReadFailed = true
  await visit(path + '?batch=batch-one&status=REVIEW')
  const unreadableConfig = page.getByText('切换批次后平台设置暂不可读', { exact: true })
  await unreadableConfig.waitFor({ timeout: 3000 })
  await button('继续').waitFor()
  assert.equal(await button('继续').isDisabled(), true)
  fixture.configReadFailed = false
  fixture.configOverride = { ...settings, enabled: false }
  await Promise.all([
    page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === base + '/batch-one' && url.searchParams.get('status') === 'REVIEW'
    }),
    button('重新读取配置').click(),
  ])
  await page.getByRole('link', { name: '平台未启用', exact: true }).waitFor()
  await unreadableConfig.waitFor({ state: 'hidden' })
  assert.equal(await button('继续').isDisabled(), true)
  assert.equal(fixture.actions.length, controlsBeforeSwitch)
  fixture.configOverride = undefined
  await page.evaluate(() => { location.hash = '#/library/songs/metadata?batch=batch-old' })
  await page.getByText('匹配完成', { exact: true }).waitFor()
  await page.getByRole('link', { name: '已启用 1 个平台', exact: true }).waitFor()

  fixture.status = 'PAUSED'
  fixture.items = [{ ...item, status: 'FAILED', candidates: [], error: '平台暂时不可用' }, old]
  await visit(path + '?batch=batch-one')
  await reviewRow.getByText('平台暂时不可用', { exact: true }).waitFor()
  await button('重试', reviewRow).click()
  await page.getByText('已进入等待处理；尚未完成匹配或写入', { exact: true }).waitFor()
  await page.getByText('重试已提交，当前批次读取暂不可用', { exact: true }).waitFor()
  await reviewRow.getByText('等待平台查询', { exact: true }).waitFor()
  assert.equal(await button('重试', reviewRow).isVisible(), false)
  fixture.failRetryRead = false
  await button('重新读取进度').click()
  await page.getByText('重试已提交，当前批次读取暂不可用', { exact: true }).waitFor({ state: 'hidden' })
  assert.equal(fixture.actions.filter(action => action === 'retry').length, 1)
  console.log('OK 默认页采纳重新匹配回执，读取失败不还原歌曲失败状态')

  await button('已应用 0').click()
  const reset = button('查看全部歌曲')
  await reset.waitFor()
  fixture.failStatus = 'FAILED'
  await button('失败 0').click()
  await page.getByText('失败歌曲暂不可读', { exact: true }).waitFor()
  assert.equal(await reset.isEnabled(), true)
  await page.getByText('当前筛选结果暂不可读', { exact: true }).waitFor()
  assert.equal(await page.getByText('没有匹配失败的歌曲', { exact: true }).isVisible(), false)
  const actionsBeforeReset = fixture.actions.length
  await reset.click()
  await reviewRow.getByText('等待平台查询', { exact: true }).waitFor()
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('status'), null)
  assert.equal(fixture.reads.at(-1).get('status'), '')
  assert.equal(fixture.actions.length, actionsBeforeReset)
  console.log('OK 切换筛选遇到 503 后可从空态查看全部歌曲，不发匹配写请求')

  fixture.failStatus = undefined
  fixture.items = [
    { ...item, status: 'FAILED', candidates: [], error: '平台暂时不可用' },
    { ...old, status: 'FAILED', candidates: [], error: '另一首歌曲仍待重试' },
    { ...old, id: 'unrelated', songId: 'song-unrelated', title: '不匹配的歌曲', artists: ['陈奕迅'], status: 'FAILED', candidates: [] },
  ]
  await visit(path + '?batch=batch-one&status=FAILED&sort=SCORE_DESC&q=' + encodeURIComponent(item.artists[0]))
  await reviewRow.getByText('平台暂时不可用', { exact: true }).waitFor()
  await button('重试', reviewRow).click()
  const retryReadError = page.getByText('重试已提交，当前批次读取暂不可用', { exact: true })
  await retryReadError.waitFor()
  assert.equal(await reviewRow.count(), 0)
  await page.getByText('另一首歌曲仍待重试', { exact: true }).waitFor()
  assert.equal(await page.getByText('不匹配的歌曲', { exact: true }).count(), 0)
  assert.equal(await button('失败 2').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByLabel('搜索批次歌名或歌手').inputValue(), item.artists[0])
  assert.equal(await page.getByLabel('批次排序').inputValue(), 'SCORE_DESC')
  fixture.failRetryRead = false
  await button('重新读取进度').click()
  await retryReadError.waitFor({ state: 'hidden' })
  assert.equal(await reviewRow.count(), 0)
  assert.equal(fixture.reads.at(-1).get('status'), 'FAILED')
  assert.equal(fixture.reads.at(-1).get('q'), item.artists[0])
  assert.equal(fixture.reads.at(-1).get('sort'), 'SCORE_DESC')
  assert.equal(fixture.actions.filter(action => action === 'retry').length, 2)
  console.log('OK 筛选页采纳重新匹配回执，读取失败仍保留关键词、排序和其他失败项')

  fixture.configReadFailed = true
  fixture.latestReadFailed = true
  await visit(path)
  const unreadableBatch = page.getByText('最近批次暂不可读', { exact: true })
  await unreadableConfig.waitFor()
  await unreadableBatch.waitFor()
  assert.equal(await button('开始匹配').isDisabled(), true)
  fixture.latestReadFailed = false
  await button('重新读取进度').click()
  await page.getByText('匹配完成', { exact: true }).waitFor()
  fixture.status = 'RUNNING'
  fixture.latestRunning = true
  fixture.configReadFailed = false
  let releaseLatest
  fixture.latestRead = new Promise(resolve => { releaseLatest = resolve })
  try {
    await button('重新读取配置').click()
    await unreadableConfig.waitFor({ state: 'hidden' })
    await page.getByRole('link', { name: '已启用 1 个平台', exact: true }).waitFor()
    assert.equal(await button('开始匹配').isDisabled(), true)
  } finally {
    releaseLatest()
    fixture.latestRead = undefined
  }
  await button('暂停').waitFor()
  assert.equal(await button('开始匹配').isDisabled(), true)
  assert.equal(fixture.starts.length, 1)
  console.log('OK 配置单次恢复同时重新获取最新批次，其他会话已运行时禁止再次启动')

  fixture.status = 'COMPLETED'
  fixture.items = [{ ...item, status: 'SKIPPED_EXISTING', candidates: [], error: '歌曲已有应用结果，本批次保留原资料' }, old]
  await visit(path + '?batch=batch-one')
  await button('已跳过 1').click()
  await page.waitForURL(/status=SKIPPED_EXISTING/)
  await reviewRow.getByText('已跳过', { exact: true }).waitFor()
  assert.equal(await button('审核候选', reviewRow).count(), 0)
  assert.equal(await button('重新匹配', reviewRow).count(), 0)
  await button('跳过原因', reviewRow).click()
  await dialog('处理结果').getByText('歌曲已有应用结果，本批次保留原资料', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('OK 已应用歌曲可按已跳过筛选和查看原因')
} catch (error) {
  console.error('Browser errors:', errors)
  console.error('Page:', await page?.locator('body').innerText())
  throw error
} finally {
  await browser?.close()
  await server.close()
}
