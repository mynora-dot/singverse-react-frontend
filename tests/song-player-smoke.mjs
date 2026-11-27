import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
  chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync)
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
await server.listen()

let browser
try {
  browser = await chromium.launch({ executablePath })
  const app = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  app.setDefaultTimeout(5000)
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const errors = []
  app.on('pageerror', error => errors.push(error.message))
  await app.addInitScript(() => {
    const records = new WeakMap()
    const state = node => {
      if (!records.has(node)) records.set(node, { at: 0, paused: true, ready: 0, error: null, loads: 0 })
      return records.get(node)
    }
    const prototype = HTMLMediaElement.prototype
    Object.defineProperties(prototype, {
      paused: { get() { return state(this).paused } },
      currentTime: { get() { return state(this).at }, set(value) { state(this).at = value } },
      duration: { get: () => 240 },
      readyState: { get() { return state(this).ready } },
      seeking: { get: () => false },
      error: { get() { return state(this).error } },
      audioTracks: { get() { return state(this).audioTracks } },
    })
    prototype.canPlayType = () => 'probably'
    Object.defineProperty(window, 'MediaSource', { value: undefined })
    Object.defineProperty(window, 'ManagedMediaSource', { value: undefined })
    Object.defineProperty(window, 'WebKitMediaSource', { value: undefined })
    const addMediaListener = prototype.addEventListener
    prototype.addEventListener = function (type, listener, options) {
      // Older media engines accept listener options but ignore the AbortSignal.
      if (options?.signal) {
        const { signal, ...supportedOptions } = options
        return addMediaListener.call(this, type, listener, supportedOptions)
      }
      return addMediaListener.call(this, type, listener, options)
    }
    prototype.load = function () { state(this).loads++ }
    prototype.play = function () {
      state(this).paused = false
      this.dispatchEvent(new Event('play'))
      this.dispatchEvent(new Event('playing'))
      return Promise.resolve()
    }
    prototype.pause = function () {
      if (state(this).paused) return
      state(this).paused = true
      this.dispatchEvent(new Event('pause'))
    }
    window.playerFixture = {
      loaded(node) { state(node).ready = 4; node.dispatchEvent(new Event('loadedmetadata')) },
      readiness(node, ready, event) { state(node).ready = ready; node.dispatchEvent(new Event(event)) },
      audioTracks(node, tracks) { state(node).audioTracks = tracks },
      error(node, code) { state(node).error = { code }; node.dispatchEvent(new Event('error')) },
      snapshot(node) { return { ...state(node), source: node.getAttribute('src') } },
    }
    // The fixture drives decoder events explicitly, regardless of the local browser codecs.
    for (const type of ['loadedmetadata', 'canplay', 'pause', 'playing', 'waiting', 'error', 'timeupdate']) {
      document.addEventListener(type, event => {
        if (event.isTrusted && event.target instanceof HTMLMediaElement) event.stopImmediatePropagation()
      }, true)
    }
  })

  const song = (id, title, path) => ({ id, sourceName: '测试曲库', relativePath: path, result: { title, artists: ['测试歌手'] } })
  const songs = [
    { ...song('video', '视频回归', 'video.mp4'), metadata: { stale: false, fields: ['durationMs'], track: { durationMs: 108000 } } },
    song('dual', '双轨回归', 'dual.mkv'),
    song('prepared', '预载伴奏回归', 'prepared.mp4'), song('late', '迟到回归', 'late.flac'),
    song('cached', '缓存回归', 'cached.mkv'),
    song('seek-backing', '伴奏拖动回归', 'seek-backing.flac'),
    song('early-dual', '音轨准备回归', 'early-dual.mkv'),
  ]
  const formalBase = { schemaVersion: '1.0', revision: '1', states: {} }
  const formalSong = { ...formalBase, id: 'formal-song', type: 'SONG', fields: { title: '正式播放器验收' } }
  const formalVariant = { ...formalBase, id: 'formal-variant', type: 'VARIANT', parentId: formalSong.id, fields: { title: '录音室版' } }
  const formalMedia = { ...formalBase, id: songs[0].id, type: 'MEDIA', parentId: formalVariant.id, fields: {} }
  const confirmed = { state: 'CONFIRMED', originalId: 'stream:7', backingId: 'stream:11', streams: [{ id: 'stream:7' }, { id: 'stream:11' }] }
  const original = { kind: 'audio', sourceId: 'stream:7', outputIndex: 2 }
  const backing = { kind: 'audio', sourceId: 'stream:11', outputIndex: 1 }
  const subtitles = [
    { id: 'stream:2', kind: 'subtitle', title: '文字字幕', language: 'zh', codec: 'subrip' },
    { id: 'stream:3', kind: 'subtitle', title: '排版字幕', language: 'zh', codec: 'ass' },
  ]
  const requests = [], cancelled = [], attempts = [], events = [], preparedReads = [], embeddedExtractions = []
  const sessionReplies = new Map()
  let reviewContextAvailable = false
  let reviewContextReads = 0
  let embeddedReadAvailable = true
  let embeddedReadRevision = 0
  let embeddedExtractionAvailable = true
  let expireNextAttempt = false
  let expiredAttempt
  const late = Promise.withResolvers()
  const roleRead = Promise.withResolvers()
  const firstVideoResponse = Promise.withResolvers()
  const extractionStatus = Promise.withResolvers()
  await app.route('**/api/**', async route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const send = (json, status = 200) => route.fulfill({ json, status })
    if (pathname === '/api/v1/auth/session') return send({ username: 'admin', defaultPassword: false, mfaEnabled: true, recoveryCodesRemaining: 8 })
    if (pathname === '/api/v1/auth/csrf') return send({ token: 'fixture-csrf' })
    if (pathname === '/api/v1/media-songs') return send({ items: songs, page: 0, size: 20, totalElements: songs.length })
    if (pathname === '/api/v1/songs') return send({ items: [formalSong], totalElements: 1 })
    if (pathname === '/api/v1/metadata/statistics') return send({ SONG: 1, VARIANT: 1, MEDIA: 1 })
    if (pathname === '/api/v1/metadata/entities/formal-song') return send({ document: formalSong, children: [formalVariant] })
    if (pathname === '/api/v1/metadata/entities/formal-variant') return send({ document: formalVariant, children: [formalMedia], locations: [
      { media_id: formalMedia.id, source_id: 'studio', relative_path: 'video.mp4', state: 'PRESENT' },
    ] })
    if (pathname === '/api/v1/metadata/songs/video/review') {
      reviewContextReads++
      if (!reviewContextAvailable) return send({ detail: '审核资料暂不可读' }, 503)
      return send({ song: { ...songs[0], result: { ...songs[0].result, title: '来自详情链接的最新歌名' } } })
    }
    if (pathname === '/api/v1/media-songs/video/text-tracks') return send({ items: [], warnings: [] })
    if (pathname === '/api/v1/media-songs/seek-backing/accompaniment/generated-backing') return route.fulfill({ status: 204 })
    if (pathname === '/api/v1/media-songs/video/embedded-metadata') {
      if (embeddedExtractions.length) await extractionStatus.promise
      if (!embeddedReadAvailable) return send({ detail: '内嵌资料暂不可读' }, 503)
      if (embeddedExtractions.length) return send({ state: 'QUEUED' })
      return send({ state: 'PARTIAL', result: {
        cover: `fixture-cover-${embeddedReadRevision}`,
        lyrics: { text: embeddedReadRevision ? '重新读取的文件歌词' : '旧文件内嵌歌词' },
        technical: { container: 'mp4', duration: 42 + embeddedReadRevision },
      } })
    }
    if (pathname === '/api/v1/media-songs/video/embedded-metadata/cover') {
      return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aMroAAAAASUVORK5CYII=', 'base64') })
    }
    if (pathname === '/api/v1/media-songs/embedded-metadata/refresh') {
      if (!embeddedExtractionAvailable) return send({ detail: '提取请求暂不可提交' }, 503)
      embeddedExtractions.push(request.postDataJSON())
      return send({ accepted: 1 }, 202)
    }
    if (pathname === '/api/v1/classification/tags' || pathname === '/api/v1/ai/features') return send([])
    if (pathname === '/api/v1/media-sources' || pathname === '/api/v1/background-tasks') return send({ items: [], totalElements: 0 })
    if (pathname.endsWith('/audio-roles')) {
      if (pathname.includes('/late/')) await roleRead.promise
      return send(pathname.includes('/dual/') || pathname.includes('/early-dual/') || pathname.includes('/late/') ? confirmed : { state: 'UNKNOWN', jobs: [] })
    }
    if (pathname.startsWith('/api/v1/transcoding/playback/')) {
      const songId = pathname.split('/').at(-1)
      const input = request.postDataJSON()
      const execution = songId + '-' + (requests.length + 1)
      requests.push({ songId, execution, input })
      if (songId === 'video' && requests.length === 1) await firstVideoResponse.promise
      if (songId === 'late') await late.promise
      if (songId === 'prepared') {
        return send({ id: execution, mode: 'HLS', status: 'PREPARING', url: '', offset: 0,
          audioRoles: { state: 'CONFIRMED', originalId: original.sourceId, backingResource: { jobId: 'prepared-backing' } },
          backingUrl: '/fixture/authorized-backing.wav',
        })
      }
      if (songId === 'cached') {
        const media = input.quality === '1080p' ? { duration: 239.24, streams: subtitles } : { duration: 239.24 }
        return send({ id: execution, mode: 'HLS', status: 'READY', state: 'SUCCEEDED', url: '/fixture/' + execution + '.m3u8',
          offset: 0, execution: { cacheHit: true, media },
        })
      }
      if (songId === 'seek-backing') {
        return send({ mode: 'DIRECT', status: 'READY', url: '/fixture/seek-backing.flac', offset: 0,
          audioRoles: { state: 'CONFIRMED', originalSelection: { kind: 'UNIQUE_AUDIO' }, backingResource: { jobId: 'generated-backing' } },
        })
      }
      const dual = songId === 'dual' || songId === 'early-dual'
      const trackMapping = input.switchableAudio ? [backing, original] : [input.audioRole === 'backing' ? backing : original]
      return send({ id: execution, mode: dual ? 'HLS' : 'DIRECT', status: 'READY', url: '/fixture/' + execution + (dual ? '.m3u8' : '.mp4'), offset: dual && input.start >= 40 ? 40 : 0,
        media: { duration: 240, streams: songId === 'video' ? subtitles : [] }, ...(dual ? { audioRoles: confirmed, execution: { trackMapping } } : {}),
        ...(input.subtitle_id === 'stream:2' ? { subtitleUrl: '/fixture/captions.vtt' } : {}),
      })
    }
    if (pathname.endsWith('/cancel')) {
      cancelled.push(pathname.split('/').at(-2))
      return route.fulfill({ status: 204 })
    }
    if (pathname.startsWith('/api/v1/transcoding/sessions/prepared-')) {
      preparedReads.push(pathname)
      return send({ mode: 'HLS', status: 'READY', url: '/fixture/prepared.m3u8', offset: 0, media: { duration: 240, streams: [] } })
    }
    if (pathname.startsWith('/api/v1/transcoding/sessions/')) {
      const id = pathname.split('/').at(-1)
      const reply = sessionReplies.get(id)
      return reply ? send(reply.body, reply.status) : send({ id, status: 'READY', state: 'RUNNING' })
    }
    if (pathname === '/api/v1/playback-attempts') {
      attempts.push(request.postDataJSON())
      const attemptId = 'attempt-' + attempts.length
      if (expireNextAttempt) {
        expireNextAttempt = false
        expiredAttempt = attemptId
      }
      return send({ attemptId, writeToken: 'fixture-token', eventSeq: -1, leaseSeconds: 120, startedAt: Date.now(), serverTime: Date.now() })
    }
    if (pathname.endsWith('/events')) {
      events.push(request.postDataJSON())
      if (pathname.endsWith('/' + expiredAttempt + '/events')) return send({ detail: '播放实例已到期' }, 410)
      return route.fulfill({ status: 204 })
    }
    return send({ detail: '未定义测试接口' }, 404)
  })
  await app.route('**/fixture/**', route => route.request().url().endsWith('.vtt')
    ? route.fulfill({ contentType: 'text/vtt', body: 'WEBVTT\n\n00:00:00.000 --> 00:04:00.000\n字幕测试\n' })
    : route.fulfill({ status: 204 }))

  const dialog = app.getByRole('dialog')
  const main = dialog.locator('[data-media="main"]')
  const timeline = dialog.getByRole('slider', { name: '播放进度' })
  const playStage = () => dialog.getByRole('button', { name: '从画面播放' }).click()
  const pauseStage = () => dialog.getByRole('button', { name: '从画面暂停' }).click()
  const markLoaded = () => main.evaluate(node => window.playerFixture.loaded(node))
  const position = value => main.evaluate((node, at) => { node.currentTime = at; node.dispatchEvent(new Event('timeupdate')) }, value)
  const fail = code => main.evaluate((node, error) => window.playerFixture.error(node, error), code)
  const waitStart = () => app.waitForResponse(response => new URL(response.url()).pathname.startsWith('/api/v1/transcoding/playback/'))
  const waitEvent = (state, fn) => Promise.all([
    app.waitForResponse(response => new URL(response.url()).pathname.endsWith('/events') && response.request().postDataJSON().state === state),
    fn(),
  ])
  const waitCancel = (id, fn) => Promise.all([
    app.waitForResponse(response => new URL(response.url()).pathname.endsWith('/' + id + '/cancel')),
    fn(),
  ])
  async function closeScrolledPlayer() {
    const scrolled = await dialog.evaluate(node => {
      const scrollable = [node, ...node.querySelectorAll('*')].find(element =>
        getComputedStyle(element).overflowY === 'auto' && element.scrollHeight > element.clientHeight)
      if (!scrollable) return 0
      scrollable.scrollTop = scrollable.scrollHeight
      return scrollable.scrollTop
    })
    assert.ok(scrolled > 0, 'The player body should scroll on a short screen')
    const close = dialog.getByRole('button', { name: '关闭', exact: true })
    const center = await close.evaluate(button => {
      const { x, y, width, height } = button.getBoundingClientRect()
      const point = { x: x + width / 2, y: y + height / 2 }
      return button.contains(document.elementFromPoint(point.x, point.y)) ? point : null
    })
    assert.ok(center, 'The player close button should stay reachable after scrolling')
    await app.mouse.click(center.x, center.y)
  }
  async function reloadWith(gesture) {
    const prior = await main.elementHandle()
    await Promise.all([waitStart(), gesture()])
    await app.waitForFunction(previous => {
      const active = document.querySelector('[data-media="main"]')
      return active && previous !== active && active.getAttribute('src')
    }, prior)
    return prior
  }

  await app.goto(origin + '/admin/#/library/songs?lens=songs')
  const listedSong = app.getByRole('table', { name: '歌曲明细' }).getByRole('button', { name: '视频回归', exact: true })
  await listedSong.click()
  const songDetail = app.getByRole('dialog', { name: '歌曲详情', exact: true })
  await songDetail.getByRole('heading', { name: '视频回归', exact: true }).waitFor()
  assert.equal(reviewContextReads, 0, 'Opening a listed song should use its existing information')
  await songDetail.getByText('文件与技术信息', { exact: true }).click()
  const previousLyrics = songDetail.getByText('旧文件内嵌歌词', { exact: true })
  const durationBadge = (duration) => songDetail.getByTitle('媒体实际时长', { exact: true }).filter({ hasText: duration })
  const referenceBadge = songDetail.getByTitle('曲目参考时长，不作为播放时间轴', { exact: true })
  const artwork = songDetail.getByRole('img', { name: '视频回归的封面' })
  await previousLyrics.waitFor()
  await durationBadge('0:42').waitFor()
  await referenceBadge.getByText('曲目参考 1:48', { exact: true }).waitFor()
  await artwork.waitFor()
  embeddedExtractionAvailable = false
  await songDetail.getByRole('button', { name: '重新读取文件信息', exact: true }).click()
  await songDetail.getByRole('alert').filter({ hasText: '提取请求暂不可提交' }).waitFor()
  await previousLyrics.waitFor()
  await durationBadge('0:42').waitFor()
  await artwork.waitFor()

  embeddedExtractionAvailable = true
  embeddedReadAvailable = false
  await songDetail.getByRole('button', { name: '刷新状态', exact: true }).click()
  const readFailure = songDetail.getByRole('alert').filter({ hasText: '内嵌资料暂不可读' })
  await readFailure.waitFor()
  await previousLyrics.waitFor({ state: 'hidden' })
  await durationBadge('0:42').waitFor({ state: 'hidden' })
  await referenceBadge.getByText('曲目参考 1:48', { exact: true }).waitFor()
  await songDetail.getByRole('img', { name: '暂无歌曲封面' }).waitFor()
  await songDetail.getByRole('region', { name: '文件内歌曲信息' }).getByText('0:42', { exact: true }).waitFor()

  embeddedReadAvailable = true
  embeddedReadRevision++
  await readFailure.getByRole('button', { name: '重试' }).click()
  await songDetail.getByText('重新读取的文件歌词', { exact: true }).waitFor()
  await durationBadge('0:43').waitFor()
  await artwork.waitFor()
  await readFailure.waitFor({ state: 'hidden' })

  const readDeep = songDetail.getByRole('button', { name: '深入读取文件信息', exact: true })
  const confirmRead = app.getByRole('dialog', { name: '深入读取文件信息', exact: true })
  const cancelDeep = confirmRead.getByRole('button', { name: '取消', exact: true })
  await readDeep.press('Enter')
  await cancelDeep.and(app.locator(':focus')).waitFor()
  await app.keyboard.press('Escape')
  await confirmRead.waitFor({ state: 'hidden' })
  await readDeep.and(app.locator(':focus')).waitFor({ timeout: 2500 })
  assert.deepEqual(embeddedExtractions, [])
  await app.keyboard.press('Enter')
  await cancelDeep.click()
  await readDeep.and(app.locator(':focus')).waitFor()
  assert.deepEqual(embeddedExtractions, [])
  await app.keyboard.press('Enter')
  const readAgain = songDetail.getByRole('button', { name: '重新读取文件信息', exact: true })
  const refreshStatus = songDetail.getByRole('button', { name: '刷新状态', exact: true })
  try {
    await Promise.all([
      app.waitForRequest(request => new URL(request.url()).pathname === '/api/v1/media-songs/video/embedded-metadata'),
      confirmRead.getByRole('button', { name: '加入提取队列' }).click(),
    ])
    assert.equal(await readAgain.isDisabled(), true, 'Keep extraction actions locked while reading back the submitted job')
    assert.equal(await readDeep.isDisabled(), true)
    assert.equal(await refreshStatus.isDisabled(), true)
    embeddedReadAvailable = false
  } finally {
    extractionStatus.resolve()
  }
  await readFailure.waitFor()
  assert.equal(await readAgain.isEnabled(), true)
  assert.equal(await readDeep.isEnabled(), true)
  assert.equal(await refreshStatus.isEnabled(), true)
  embeddedReadAvailable = true
  await readFailure.getByRole('button', { name: '重试' }).click()
  await songDetail.getByText('等待提取', { exact: true }).waitFor()
  assert.deepEqual(embeddedExtractions, [{ songIds: ['video'], deep: true }])
  await app.setViewportSize({ width: 390, height: 360 })
  const scrolled = await songDetail.evaluate(node => {
    const scrollable = [node, ...node.querySelectorAll('*')].find(element =>
      getComputedStyle(element).overflowY === 'auto' && element.scrollHeight > element.clientHeight)
    if (!scrollable) return 0
    scrollable.scrollTop = scrollable.scrollHeight
    return scrollable.scrollTop
  })
  assert.ok(scrolled > 0, 'The song detail should scroll on a short screen')
  const closeSongDetail = songDetail.getByRole('button', { name: '关闭', exact: true })
  assert.equal(await closeSongDetail.evaluate(button => {
    const { x, y, width, height } = button.getBoundingClientRect()
    return button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
  }), true, 'Closing song detail should remain possible after scrolling to the bottom')
  await closeSongDetail.click()
  await songDetail.waitFor({ state: 'hidden' })
  await listedSong.and(app.locator(':focus')).waitFor()
  await app.setViewportSize({ width: 1440, height: 900 })
  const detailLink = origin + '/admin/#/library/songs?lens=songs&detailSongId=video'
  await app.goto(detailLink)
  await app.getByRole('alert').filter({ hasText: '审核资料暂不可读' }).waitFor()
  assert.equal(reviewContextReads, 1)
  await listedSong.click()
  await songDetail.getByRole('heading', { name: '视频回归', exact: true }).waitFor()
  assert.equal(reviewContextReads, 1)
  await songDetail.getByRole('button', { name: '关闭', exact: true }).click()
  await songDetail.waitFor({ state: 'hidden' })
  reviewContextAvailable = true
  await app.goto(detailLink)
  await songDetail.getByRole('heading', { name: '来自详情链接的最新歌名', exact: true }).waitFor()
  assert.equal(reviewContextReads, 2)
  await songDetail.getByRole('button', { name: '关闭', exact: true }).click()
  await songDetail.waitFor({ state: 'hidden' })
  await app.getByRole('button', { name: '播放 视频回归', exact: true }).click()
  try {
    await dialog.getByText('正在准备播放…', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: '播放', exact: true }).isDisabled(), true)
    assert.equal(await dialog.getByLabel('播放编码').isDisabled(), true)
    await dialog.getByRole('button', { name: '静音', exact: true }).click()
    await dialog.getByRole('button', { name: '取消静音', exact: true }).waitFor()
  } finally {
    firstVideoResponse.resolve()
  }
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  assert.equal(await main.evaluate(node => node.muted), true)
  await dialog.getByRole('button', { name: '取消静音', exact: true }).click()
  assert.equal(attempts.length, 0)
  assert.equal(await dialog.getByLabel('播放画质').count(), 0)
  const viewport = app.viewportSize()
  const fullScreen = dialog.getByRole('button', { name: '全屏', exact: true })
  const originalMedia = await main.elementHandle()
  await app.setViewportSize({ width: 1440, height: 720 })
  try {
    await fullScreen.click()
    await app.waitForFunction(() => document.fullscreenElement?.getAttribute('aria-label') === '歌曲播放器')
    assert.equal(await fullScreen.evaluate(button => button.getBoundingClientRect().bottom <= document.fullscreenElement.getBoundingClientRect().bottom), true,
      'The fullscreen toggle must stay inside the viewport')
    assert.equal(await dialog.getByLabel('播放编码').evaluate(select => select.getBoundingClientRect().bottom <= document.fullscreenElement.getBoundingClientRect().bottom), true)
    await fullScreen.click()
    await app.waitForFunction(() => document.fullscreenElement === null)
    assert.equal(await main.evaluate((current, previous) => current === previous, originalMedia), true)
    assert.equal(requests.length, 1)
  } finally {
    await app.evaluate(async () => { if (document.fullscreenElement) await document.exitFullscreen() })
    await app.setViewportSize(viewport)
  }
  await position(48)
  await app.waitForFunction(() => document.querySelector('input[aria-label="播放进度"]')?.value === '48')
  await timeline.press('ArrowRight')
  assert.equal(await main.evaluate(node => node.currentTime), 49)
  assert.equal(requests.length, 1)
  await position(48)
  await waitEvent('PLAYING', playStage)
  const volume = dialog.getByRole('slider', { name: '音量' })
  try {
    await app.setViewportSize({ width: 600, height: viewport.height })
    assert.equal(await volume.isHidden(), true)
    await app.setViewportSize({ width: 620, height: viewport.height })
    assert.equal(await volume.isVisible(), true, 'Volume should be adjustable above the 600 px breakpoint')
    await volume.press('End')
    await volume.press('ArrowLeft')
    assert.equal(await main.evaluate(node => node.volume), .99)
  } finally {
    await app.setViewportSize(viewport)
  }
  await dialog.getByRole('button', { name: '设置' }).click()
  const quality = dialog.getByLabel('播放画质')
  const previous = await reloadWith(() => quality.selectOption('720p'))
  await markLoaded()
  assert.deepEqual(await main.evaluate(node => ({ at: node.currentTime, volume: node.volume, paused: node.paused })), { at: 48, volume: .99, paused: false })
  await waitEvent('PAUSED', pauseStage)
  const paused = await reloadWith(() => fail(3))
  assert.equal(requests.at(-1).input.force, true)
  assert.equal(requests.at(-1).input.codec, 'h264')
  assert.equal(requests.at(-1).input.start, 48)
  await markLoaded()
  assert.equal(await main.evaluate(node => node.paused), true)
  assert.equal(attempts.length, 1)
  await paused.evaluate(node => window.playerFixture.error(node, 4))
  assert.equal(await previous.evaluate(node => window.playerFixture.snapshot(node).source), null)
  assert.equal(await dialog.getByText('媒体暂时无法播放').count(), 0)
  await dialog.getByText('已自动切换为兼容播放').waitFor()

  await reloadWith(() => quality.selectOption('auto'))
  await markLoaded()
  const subtitle = dialog.getByLabel('字幕')
  await reloadWith(() => subtitle.selectOption('stream:2'))
  assert.equal(requests.at(-1).input.subtitle_id, 'stream:2')
  assert.equal(requests.at(-1).input.burn_subtitle, false)
  const track = main.locator('track')
  assert.equal(await track.getAttribute('src'), '/fixture/captions.vtt')
  assert.equal(await track.evaluate(node => node.track.mode), 'showing')
  await app.waitForFunction(() => {
    const caption = document.querySelector('[data-media="main"] track')
    return caption?.readyState === HTMLTrackElement.LOADED && caption.track.cues?.[0]?.text === '字幕测试'
  })
  await markLoaded()
  const subtitled = await reloadWith(() => dialog.getByLabel('播放编码').selectOption('source'))
  await dialog.getByText('当前音轨、画质或字幕需要处理，已切换为自动编码').waitFor()
  assert.equal(await dialog.getByLabel('播放编码').inputValue(), 'auto')
  assert.equal(await subtitled.evaluate(node => node.querySelector('track')), null)
  await markLoaded()
  await reloadWith(() => subtitle.selectOption('stream:3'))
  assert.equal(requests.at(-1).input.burn_subtitle, true)
  assert.equal(await main.locator('track').count(), 0)
  await markLoaded()
  await waitEvent('PLAYING', playStage)
  await dialog.getByRole('button', { name: '静音', exact: true }).click()
  await waitEvent('STOPPED', () => app.keyboard.press('Escape'))
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(attempts.length, 1)
  assert.equal(events[0].actualPlayedMs, 0)
  assert.ok(events.every((event, index) => !index || event.eventSeq > events[index - 1].eventSeq && event.actualPlayedMs >= events[index - 1].actualPlayedMs))

  const mediaSound = () => main.evaluate(node => ({ volume: node.volume, muted: node.muted }))
  await app.getByRole('button', { name: '播放 视频回归', exact: true }).click()
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  assert.deepEqual(await mediaSound(), { volume: .99, muted: true }, 'Reopening the same song should retain the library page’s sound controls')
  assert.equal(await volume.inputValue(), '99')
  await waitCancel(requests.at(-1).execution, () => app.keyboard.press('Escape'))
  await dialog.waitFor({ state: 'hidden' })

  await Promise.all([
    app.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === '/api/v1/media-songs' && url.searchParams.get('search') === '声音设置'
    }),
    app.evaluate(() => { location.hash += '&search=' + encodeURIComponent('声音设置') }),
  ])
  await app.getByRole('button', { name: '播放 双轨回归', exact: true }).click()
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  assert.deepEqual(await mediaSound(), { volume: .99, muted: true }, 'Another song should share the library page’s sound controls')
  await dialog.getByRole('button', { name: '取消静音', exact: true }).click()
  await app.waitForFunction(() => document.querySelector('input[aria-label="播放进度"]')?.disabled === false)
  await timeline.scrollIntoViewIfNeeded()
  const slider = await timeline.boundingBox()
  assert.ok(slider)
  const centerY = slider.y + slider.height / 2
  const beforeSeek = requests.length
  await app.mouse.move(slider.x + slider.width / 4, centerY)
  await app.mouse.down()
  await app.waitForFunction(() => Number(document.querySelector('input[aria-label="播放进度"]')?.value) > 0)
  await app.waitForTimeout(350)
  assert.equal(requests.length, beforeSeek, 'holding a seek drag must not replace the HLS session')
  await app.mouse.move(slider.x + slider.width / 2, centerY)
  const target = Number(await timeline.inputValue())
  await reloadWith(() => app.mouse.up())
  assert.equal(requests.length, beforeSeek + 1)
  assert.equal(requests.at(-1).input.start, target)
  await markLoaded()
  assert.equal(await main.evaluate(node => node.currentTime), target - 40)
  await position(8)
  await playStage()
  await reloadWith(() => dialog.getByRole('button', { name: '伴奏', exact: true }).click())
  assert.equal(requests.at(-1).input.start, 48)
  assert.equal(requests.at(-1).input.audioRole, 'backing')
  assert.equal(requests.at(-1).input.switchableAudio, false)
  await markLoaded()
  assert.equal(await main.evaluate(node => node.currentTime), 8)
  assert.equal(await main.evaluate(node => node.paused), false)
  await dialog.getByRole('button', { name: '设置' }).click()
  await reloadWith(() => quality.selectOption('720p'))
  assert.equal(requests.at(-1).input.audioRole, 'backing')
  assert.equal(requests.at(-1).input.switchableAudio, false)
  await waitCancel(requests.at(-1).execution, () => app.keyboard.press('Escape'))
  await dialog.waitFor({ state: 'hidden' })

  await app.getByRole('button', { name: '播放 预载伴奏回归', exact: true }).click()
  const independent = dialog.locator('[data-media="backing"]')
  await independent.waitFor({ state: 'attached' })
  assert.deepEqual(preparedReads, ['/api/v1/transcoding/sessions/' + requests.at(-1).execution])
  assert.equal(await independent.getAttribute('src'), '/fixture/authorized-backing.wav')
  assert.equal(await independent.evaluate(node => node.muted), true)
  const readiness = (ready, event) => independent.evaluate((node, args) => window.playerFixture.readiness(node, ...args), [ready, event])
  await markLoaded()
  await readiness(4, 'canplay')
  await position(24)
  await waitEvent('PLAYING', playStage)
  await dialog.getByRole('button', { name: '伴奏', exact: true }).click()
  assert.equal(await main.evaluate(node => node.muted), true)
  assert.equal(await independent.evaluate(node => node.currentTime), 24)
  await readiness(1, 'waiting')
  assert.equal(await main.evaluate(node => node.paused), true)
  await pauseStage()
  await readiness(4, 'canplay')
  assert.equal(await main.evaluate(node => node.paused), true)
  assert.equal(await independent.evaluate(node => node.paused), true)
  await playStage()
  await readiness(1, 'waiting')
  await readiness(1, 'loadedmetadata')
  assert.equal(await main.evaluate(node => node.paused), true)
  await readiness(4, 'canplay')
  assert.equal(await main.evaluate(node => node.paused), false)
  await independent.evaluate(node => window.playerFixture.error(node, 2))
  await dialog.getByText('伴奏暂时无法播放，已恢复原唱，请再次切换重试').waitFor()
  assert.equal(await main.evaluate(node => node.paused || node.muted), false)
  assert.equal(await independent.evaluate(node => node.paused && node.muted), true)
  assert.equal(requests.filter(request => request.songId === 'prepared').length, 1)
  const retiredBacking = await independent.elementHandle()
  await dialog.getByRole('button', { name: '设置', exact: true }).click()
  await reloadWith(() => quality.selectOption('720p'))
  await markLoaded()
  await readiness(4, 'canplay')
  const chooseBacking = dialog.getByRole('button', { name: '伴奏', exact: true })
  await chooseBacking.click()
  await retiredBacking.evaluate(node => window.playerFixture.error(node, 2))
  assert.equal(await chooseBacking.getAttribute('aria-pressed'), 'true', 'A retired backing track cannot reset the active role')
  assert.equal(await main.evaluate(node => node.muted), true)
  await waitCancel(requests.at(-1).execution, () => app.keyboard.press('Escape'))
  await dialog.waitFor({ state: 'hidden' })

  await app.getByRole('button', { name: '播放 视频回归', exact: true }).click()
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  const autoNegotiations = requests.length
  await dialog.getByLabel('播放编码').selectOption('source')
  await app.waitForFunction(() => document.querySelector('[data-media="main"]')?.getAttribute('src') === '/api/v1/media-songs/video/video')
  await markLoaded()
  await fail(1)
  assert.equal(await dialog.getByText('媒体暂时无法播放').count(), 0)
  await fail(4)
  await dialog.getByText('播放器无法解码此媒体，请选择兼容编码重试').waitFor()
  assert.equal(requests.length, autoNegotiations)
  await Promise.all([waitStart(), dialog.getByRole('button', { name: '重新加载' }).click()])
  assert.equal(requests.at(-1).input.force, true)
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  const compatibleNegotiations = requests.length
  await fail(2)
  await dialog.getByText('媒体读取失败，请检查网络或媒体来源后重试').waitFor()
  assert.equal(requests.length, compatibleNegotiations)
  assert.equal(await dialog.getByRole('button', { name: '播放', exact: true }).isDisabled(), true)
  await dialog.getByRole('button', { name: '设置', exact: true }).click()
  await Promise.all([waitStart(), quality.selectOption('480p')])
  assert.equal(requests.at(-1).input.quality, '480p')
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  await reloadWith(() => quality.selectOption('auto'))
  await markLoaded()
  await fail(2)
  await dialog.getByText('媒体读取失败，请检查网络或媒体来源后重试').waitFor()
  const beforeSourceRecovery = requests.length
  await dialog.getByLabel('播放编码').selectOption('source')
  await app.waitForFunction(() => document.querySelector('[data-media="main"]')?.getAttribute('src') === '/api/v1/media-songs/video/video')
  assert.equal(requests.length, beforeSourceRecovery, 'A manual raw-source choice after failure must bypass transcoding')
  await app.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })

  await Promise.all([
    app.waitForRequest(request => new URL(request.url()).pathname.endsWith('/transcoding/playback/late')),
    app.getByRole('button', { name: '播放 迟到回归', exact: true }).click(),
  ])
  await app.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await waitCancel(requests.at(-1).execution, async () => { late.resolve(); roleRead.resolve() })
  assert.equal(await main.count(), 0)
  assert.deepEqual(errors, [])
  assert.ok(cancelled.length >= requests.length - 1)

  await app.getByRole('button', { name: '播放 视频回归', exact: true }).click()
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  const [beforeError] = await waitEvent('PLAYING', playStage)
  const [mediaError] = await waitEvent('ERROR', () => fail(2))
  assert.equal(mediaError.url(), beforeError.url())
  const beforeErrorRecovery = attempts.length
  await Promise.all([waitStart(), dialog.getByRole('button', { name: '重新加载' }).click()])
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  const [afterError] = await waitEvent('PLAYING', playStage)
  assert.equal(afterError.url(), beforeError.url(), 'A recoverable media error keeps the active history record')
  assert.equal(attempts.length, beforeErrorRecovery)
  assert.ok(afterError.request().postDataJSON().eventSeq > mediaError.request().postDataJSON().eventSeq)
  await waitEvent('STOPPED', () => app.keyboard.press('Escape'))
  await dialog.waitFor({ state: 'hidden' })

  const beforeReplay = attempts.length
  await app.getByRole('button', { name: '播放 视频回归', exact: true }).click()
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  await waitEvent('PLAYING', playStage)
  await waitEvent('COMPLETED', () => main.evaluate(node => node.dispatchEvent(new Event('ended'))))
  assert.equal(attempts.length, beforeReplay + 1)
  expireNextAttempt = true
  const [expired] = await waitEvent('PLAYING', playStage)
  assert.equal(expired.status(), 410)
  await main.evaluate(node => {
    node.dispatchEvent(new Event('waiting'))
    node.dispatchEvent(new Event('playing'))
  })
  assert.equal(attempts.length, beforeReplay + 2, 'Decoder recovery must not create another history entry after expiry')
  await pauseStage()
  await waitEvent('PLAYING', playStage)
  await dialog.getByText('正在播放 · 原唱', { exact: true }).waitFor()
  await waitEvent('STOPPED', () => app.keyboard.press('Escape'))
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(attempts.length, beforeReplay + 3, 'A fresh explicit play after expiry creates exactly one new attempt')

  await app.clock.install({ time: Date.now() })
  await app.getByRole('button', { name: '播放 双轨回归', exact: true }).click()
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  await reloadWith(() => dialog.getByRole('button', { name: '伴奏', exact: true }).click())
  await markLoaded()
  await position(48)
  await waitEvent('PLAYING', playStage)
  const beforeLeaseRenewal = attempts.length
  const lease = requests.at(-1).execution
  const streamsBeforeRenewal = requests.length
  const status = url => new URL(url).pathname === `/api/v1/transcoding/sessions/${lease}`
  sessionReplies.set(lease, { status: 503, body: { detail: '暂时无法续租' } })
  await Promise.all([app.waitForResponse(response => status(response.url())), app.clock.fastForward(10_000)])
  assert.equal(requests.length, streamsBeforeRenewal, 'A temporary renewal failure must keep the current stream')

  sessionReplies.set(lease, { status: 410, body: { detail: '缓存已清理，请重新开始播放' } })
  await reloadWith(() => waitCancel(lease, () => app.clock.fastForward(10_000)))
  assert.equal(requests.at(-1).input.start, 48)
  assert.equal(requests.at(-1).input.audioRole, 'backing')
  assert.equal(requests.at(-1).input.switchableAudio, false)
  await markLoaded()
  assert.deepEqual(await main.evaluate(node => ({ position: node.currentTime, paused: node.paused })), { position: 8, paused: false })
  await dialog.getByText('已恢复播放资源', { exact: true }).waitFor()
  assert.equal(attempts.length, beforeLeaseRenewal, 'Replacing an expired stream keeps the same playback attempt')
  await waitCancel(requests.at(-1).execution, () => app.keyboard.press('Escape'))
  await dialog.waitFor({ state: 'hidden' })

  await app.getByRole('button', { name: '播放 缓存回归', exact: true }).click()
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  assert.equal(await timeline.getAttribute('max'), '239.24')
  assert.equal(await dialog.getByRole('button', { name: '播放', exact: true }).isEnabled(), true)
  await dialog.getByRole('button', { name: '设置', exact: true }).click()
  assert.equal(await dialog.getByLabel('字幕').count(), 0)
  await reloadWith(() => quality.selectOption('1080p'))
  await markLoaded()
  assert.equal(await dialog.getByLabel('字幕').locator('option').count(), 3)
  await reloadWith(() => quality.selectOption('720p'))
  await markLoaded()
  assert.equal(await dialog.getByLabel('字幕').locator('option').count(), 3)
  assert.equal(await timeline.getAttribute('max'), '239.24')
  await waitCancel(requests.at(-1).execution, () => app.keyboard.press('Escape'))
  await dialog.waitFor({ state: 'hidden' })

  await app.getByRole('button', { name: '播放 音轨准备回归', exact: true }).click()
  await main.waitFor({ state: 'attached' })
  assert.equal(requests.at(-1).input.client.hls, true)
  assert.equal(requests.at(-1).input.client.fmp4, false)
  await app.waitForFunction(src => document.querySelector('[data-media="main"]')?.getAttribute('src') === src, '/fixture/' + requests.at(-1).execution + '.m3u8')
  assert.equal(await main.evaluate(node => node.readyState), 0)
  await reloadWith(() => dialog.getByRole('button', { name: '伴奏', exact: true }).click())
  assert.equal(requests.at(-1).input.switchableAudio, false, 'Switching before metadata should still ask Go for the selected role')
  assert.equal(requests.at(-1).input.audioRole, 'backing')
  await markLoaded()
  await dialog.getByRole('button', { name: '设置', exact: true }).click()
  const previousNativeMedia = await reloadWith(() => quality.selectOption('720p'))
  assert.equal(requests.at(-1).input.switchableAudio, true, 'An early switch must not disable alternate HLS renditions on later requests')
  const activeNativeMedia = await main.elementHandle()
  await previousNativeMedia.evaluate(node => window.playerFixture.error(node, 2))
  assert.equal(await activeNativeMedia.evaluate(node => node.isConnected), true, 'A late native media error must not stop the replacement stream')
  await main.evaluate(node => window.playerFixture.audioTracks(node, [
    { label: 'audio_2', enabled: true }, { label: 'audio_1', enabled: false },
  ]))
  await markLoaded()
  assert.deepEqual(await main.evaluate(node => Array.from(node.audioTracks, track => track.enabled)), [false, true])
  const beforeNativeSwitch = requests.length
  await dialog.getByRole('button', { name: '原唱', exact: true }).click()
  assert.deepEqual(await main.evaluate(node => Array.from(node.audioTracks, track => track.enabled)), [true, false])
  assert.equal(requests.length, beforeNativeSwitch, 'Once native tracks are available, switching roles should keep the current session')
  await waitCancel(requests.at(-1).execution, () => app.keyboard.press('Escape'))
  await dialog.waitFor({ state: 'hidden' })

  await app.getByRole('button', { name: '播放 伴奏拖动回归', exact: true }).click()
  await independent.waitFor({ state: 'attached' })
  assert.equal(await independent.getAttribute('src'), '/api/v1/media-songs/seek-backing/accompaniment/generated-backing')
  await markLoaded()
  await readiness(4, 'canplay')
  await waitEvent('PLAYING', () => dialog.getByRole('button', { name: '从唱片播放', exact: true }).click())
  await dialog.getByRole('button', { name: '伴奏', exact: true }).click()
  await position(24)
  await app.waitForFunction(() => document.querySelector('input[aria-label="播放进度"]')?.value === '24')
  const beforeDirectSeek = requests.length
  await timeline.press('ArrowRight')
  await main.evaluate(node => window.playerFixture.readiness(node, 2, 'seeking'))
  assert.equal(await independent.evaluate(node => node.paused), true)
  await main.evaluate(node => window.playerFixture.readiness(node, 2, 'seeked'))
  assert.deepEqual(await independent.evaluate(node => ({ paused: node.paused, at: node.currentTime })), { paused: false, at: 25 })
  assert.equal(await main.evaluate(node => node.muted && !node.paused), true)
  assert.equal(requests.length, beforeDirectSeek, 'A direct seek should continue using both existing media sources')
  await dialog.getByRole('button', { name: '静音', exact: true }).click()
  await waitEvent('STOPPED', () => app.keyboard.press('Escape'))
  await dialog.waitFor({ state: 'hidden' })

  await app.evaluate(() => { location.hash = '#/library/songs?lens=formal' })
  await app.getByRole('button', { name: '查看版本与文件', exact: true }).click()
  const formalDrawer = app.getByRole('dialog', { name: '版本与文件', exact: true })
  const audition = formalDrawer.getByRole('button', { name: '试听检查', exact: true })
  await audition.press('Enter')
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  assert.deepEqual(await mediaSound(), { volume: .7, muted: false }, 'The formal catalog starts its own player state')
  await volume.press('End')
  await dialog.getByRole('button', { name: '静音', exact: true }).click()
  await waitCancel(requests.at(-1).execution, () => app.keyboard.press('Escape'))
  await main.waitFor({ state: 'hidden' })
  await audition.and(app.locator(':focus')).waitFor({ timeout: 2500 })
  await app.keyboard.press('Enter')
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  assert.deepEqual(await mediaSound(), { volume: 1, muted: true }, 'The formal catalog retains its own audition sound controls')
  await app.setViewportSize({ width: 390, height: 360 })
  await dialog.getByRole('button', { name: '设置', exact: true }).click()
  await waitCancel(requests.at(-1).execution, closeScrolledPlayer)
  await main.waitFor({ state: 'hidden' })
  await audition.and(app.locator(':focus')).waitFor({ timeout: 2500 })
  await formalDrawer.getByRole('button', { name: '关闭', exact: true }).click()
  await app.setViewportSize({ width: 1440, height: 900 })
  await app.getByRole('button', { name: '按文件管理与筛选', exact: true }).click()
  await app.getByRole('button', { name: '播放 视频回归', exact: true }).click()
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  assert.deepEqual(await mediaSound(), { volume: .7, muted: false }, 'Returning to the file library creates a fresh page player')
  await waitCancel(requests.at(-1).execution, () => app.keyboard.press('Escape'))
  await main.waitFor({ state: 'hidden' })

  await app.setViewportSize({ width: 390, height: 360 })
  await app.goto(detailLink)
  await songDetail.getByRole('heading', { name: '来自详情链接的最新歌名', exact: true }).waitFor()
  const detailPlay = songDetail.getByRole('button', { name: '播放', exact: true })
  await detailPlay.press('Enter')
  await main.waitFor({ state: 'attached' })
  await markLoaded()
  assert.equal(requests.at(-1).input.audioRole, 'original')
  assert.equal(requests.at(-1).input.start, 0)
  assert.equal(requests.at(-1).input.subtitle_id, undefined)
  await position(36)
  await dialog.getByRole('button', { name: '设置', exact: true }).click()
  await reloadWith(() => subtitle.selectOption('stream:2'))
  assert.equal(requests.at(-1).input.start, 36)
  await markLoaded()
  assert.equal(await main.evaluate(node => node.currentTime), 36)
  await waitCancel(requests.at(-1).execution, closeScrolledPlayer)
  await main.waitFor({ state: 'hidden' })
  await detailPlay.and(app.locator(':focus')).waitFor()
  assert.equal(app.url(), detailLink)
  assert.deepEqual(errors, [])
  console.log('PASS React song player: volume while preparing, manual failure recovery, seek, early and unavailable track fallback, subtitles, backing and seek recovery, buffering, resource renewal and partial cache metadata')
} finally {
  await browser?.close()
  await server.close()
}
