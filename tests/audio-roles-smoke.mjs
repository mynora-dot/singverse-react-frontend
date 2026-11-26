import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const fixtureDir = mkdtempSync(join(tmpdir(), 'singverse-audio-roles-'))
const base = '/api/v1/audio-processing'
const media = '/api/v1/media-songs/song-one'
const previewPath = '/api/v1/transcoding/playback/song-one'
const sessionPath = '/api/v1/transcoding/sessions/'
const activityPath = '/api/v1/playback-attempts'
const fixturePath = '/api/v1/roles-fixture/'
const previewAudioPath = '/api/v1/roles-fixture/index.m3u8'
let refuseSelection = false
let delaySelection = false
let heldPreview
let roleReadError = ''
let failJobFollowUp = false
let roleConflict = true
let versionConflict = true
let expirePlaybackOnPause = false
const stream1 = { id: 'stream:0', codec: 'aac', channels: 2, title: '合唱' }
const stream2 = { id: 'stream:1', codec: 'aac', channels: 2, title: '伴奏' }
const versionOld = { jobId: 'old-track', outputFormat: 'flac', preview: false, active: false, duration: 18, createdAt: 1732400000000 }
const versionCurrent = { jobId: 'current-track', outputFormat: 'aac', preview: false, active: true, duration: 18, createdAt: 1732400100000 }
const versionNext = { jobId: 'next-track', outputFormat: 'aac', preview: false, active: false, duration: 18, createdAt: 1732400200000 }
let state = {
  state: 'UNCONFIRMED', revision: 2, streams: [stream1, stream2], duration: 18,
  jobs: [{ id: 'last', kind: 'ANALYZE', state: 'SUCCEEDED', reason: 'CONFLICTING_LABELS', resultState: 'UNCERTAIN', evidence: { method: 'LABELS' } }],
  versions: [versionOld, versionCurrent, versionNext], backingResource: versionCurrent,
}
const row = { id: 'song-one', title: '音轨验收歌曲', artists: ['验收歌手'], sourceId: 'source', sourceName: '家庭 NAS', relativePath: 'tracks.mkv', category: 'ELIGIBLE' }
const node = {
  environment: { versions: {} }, backends: [], models: [], selected: null, model: { installed: false }, operation: { state: 'IDLE', bytes: 0 },
  separation: { version: 1, profiles: [{ id: 'DSP_FAST', ready: true, modelId: '' }, { id: 'LEGACY_DEMUCS', ready: false, modelId: 'legacy' }], backends: [] },
  fastClassifier: { ready: false },
}
const negotiation = []
const cancelled = []
const attempts = []
const events = []
const roleWrites = []
const jobs = []
const jobCancels = []
const versionActions = []
const errors = []
const reply = (route, json, status = 200) => route.fulfill({ status, json })

async function mock(route) {
  const request = route.request()
  const { pathname } = new URL(request.url())
  const method = request.method()
  if (pathname.startsWith(fixturePath)) {
    const file = basename(pathname)
    if (!['index.m3u8', 'init.mp4', '0.m4s', '1.m4s', '2.m4s', '3.m4s', '4.m4s'].includes(file)) return reply(route, {})
    return route.fulfill({ contentType: file.endsWith('m3u8') ? 'application/vnd.apple.mpegurl' : 'audio/mp4', body: readFileSync(join(fixtureDir, file)) })
  }
  if (pathname.startsWith(sessionPath) && pathname.endsWith('/cancel')) {
    cancelled.push(pathname.split('/').at(-2))
    return reply(route, {})
  }
  if (pathname.startsWith(activityPath + '/attempt-') && pathname.endsWith('/events')) {
    const event = request.postDataJSON()
    events.push({ ...event, attemptId: pathname.split('/').at(-2) })
    if (expirePlaybackOnPause && event.state === 'PAUSED') {
      expirePlaybackOnPause = false
      return reply(route, { detail: '播放报告租约已到期，请重新开始' }, 410)
    }
    return reply(route, {})
  }
  switch (pathname) {
    case '/api/v1/auth/session': return reply(route, { username: 'test-admin', mfaEnabled: false, defaultPassword: false, recoveryCodesRemaining: 0 })
    case '/api/v1/auth/csrf': return reply(route, { token: 'mock-token' })
    case '/api/v1/background-tasks': return reply(route, { items: [], totalElements: 0 })
    case '/api/v1/media-sources': return reply(route, { items: [{ id: 'source', name: '家庭 NAS' }], totalElements: 1 })
    case base + '/node': return reply(route, node)
    case base + '/songs': return reply(route, { items: [{ ...row, audio: state }], totalElements: 1 })
    case media + '/audio-roles':
      if (method === 'PUT') {
        roleWrites.push(request.postDataJSON())
        if (roleConflict) {
          roleConflict = false
          state = { ...state, originalId: stream2.id, backingId: stream1.id, revision: 3, state: 'CONFIRMED', origin: 'AUTO' }
          return reply(route, { detail: '音轨标记已变化，请刷新后重试' }, 409)
        }
        state = { ...state, ...roleWrites.at(-1), revision: state.revision + 1, state: 'CONFIRMED', origin: 'MANUAL' }
        roleReadError = '保存后暂时无法读取音轨'
        return reply(route, state)
      }
      return roleReadError ? reply(route, { detail: roleReadError }, 503) : reply(route, state)
    case media + '/audio-jobs': {
      const input = request.postDataJSON()
      jobs.push(input)
      if (input.kind === 'SEPARATE') {
        const job = { id: 'new-job', kind: 'SEPARATE', state: 'QUEUED' }
        state = { ...state, jobs: [job, ...state.jobs.filter(item => item.id !== job.id)] }
        if (failJobFollowUp) roleReadError = '排队后暂时无法读取音轨'
        return reply(route, job)
      }
      return reply(route, {})
    }
    case media + '/audio-jobs/new-job/cancel':
      jobCancels.push('new-job')
      state = { ...state, jobs: state.jobs.map(job => job.id === 'new-job' ? { ...job, state: 'CANCELLED' } : job) }
      return reply(route, {})
    case media + '/accompaniment/next-track/activate':
      versionActions.push('activate-next')
      state = { ...state, backingResource: { ...versionNext, active: true }, versions: state.versions.map(version => ({ ...version, active: version.jobId === 'next-track' })) }
      roleReadError = '切换后暂时无法读取音轨'
      return reply(route, state)
    case media + '/accompaniment/old-track':
      if (method === 'DELETE') {
        versionActions.push('delete-old')
        if (versionConflict) {
          versionConflict = false
          return reply(route, { detail: '该版本暂时无法删除' }, 409)
        }
        state = { ...state, versions: state.versions.filter(version => version.jobId !== 'old-track') }
        roleReadError = '删除后暂时无法读取音轨'
        return route.fulfill({ status: 204 })
      }
      return reply(route, {})
    case media + '/accompaniment/current-track':
    case media + '/accompaniment/next-track':
      return route.fulfill({ contentType: 'audio/mp4', body: readFileSync(join(fixtureDir, 'backing.m4a')) })
    case previewPath: {
      const input = request.postDataJSON()
      negotiation.push(input)
      const id = `session-${negotiation.length}`
      const mode = refuseSelection ? 'DIRECT' : 'HLS'
      if (delaySelection) await new Promise(resolve => setTimeout(resolve, 600))
      if (heldPreview && input.audio_id === stream2.id) await heldPreview.promise
      return reply(route, { id, mode, status: 'READY', url: previewAudioPath, offset: 0, media: { duration: 18, streams: [] } })
    }
    case activityPath: {
      attempts.push(request.postDataJSON())
      const now = Date.now()
      return reply(route, { attemptId: `attempt-${attempts.length}`, writeToken: 'write-activity', eventSeq: 0, leaseSeconds: 120, startedAt: now, serverTime: now })
    }
    default: return reply(route, { detail: '本地验收没有此路由' }, 404)
  }
}

async function waitUntil(check, message) {
  for (let index = 0; index < 100; index++) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 40))
  }
  assert.fail(message)
}

let server
let browser
try {
  const ffmpeg = process.env.SINGVERSE_FFMPEG || 'ffmpeg'
  execFileSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '18',
    '-c:a', 'aac', '-f', 'hls', '-hls_time', '4', '-hls_segment_type', 'fmp4', '-hls_playlist_type', 'vod',
    '-hls_segment_filename', join(fixtureDir, '%d.m4s'), join(fixtureDir, 'index.m3u8'),
  ])
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=320:sample_rate=44100', '-t', '18', '-c:a', 'aac', join(fixtureDir, 'backing.m4a')])
  server = await createServer({ root, cacheDir: join(fixtureDir, 'vite-cache'), server: { port: 0, watch: null, hmr: false } })
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
    chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome',
  ].find(existsSync)
  browser = await chromium.launch({ executablePath, args: ['--autoplay-policy=no-user-gesture-required'] })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.addInitScript(() => {
    Reflect.deleteProperty(AbortSignal, 'any')
    const prototype = HTMLMediaElement.prototype
    const addListener = prototype.addEventListener
    prototype.addEventListener = function (name, listener, options) {
      if (window.mockLegacyPreview && options?.signal) {
        const { signal, ...legacyOptions } = options
        return addListener.call(this, name, listener, legacyOptions)
      }
      return addListener.call(this, name, listener, options)
    }
    document.addEventListener('loadedmetadata', event => {
      if (window.mockLegacyPreview && event.isTrusted && event.target instanceof HTMLAudioElement) event.stopImmediatePropagation()
    }, true)
  })
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/v1/**', mock)
  await page.goto(origin + '/admin/#/library/audio-processing')
  const dialog = page.getByRole('dialog', { name: '原唱与伴奏', exact: true })
  const songTitle = page.getByRole('button', { name: new RegExp(row.title) })
  await songTitle.press('Enter')
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await songTitle.and(page.locator(':focus')).waitFor({ timeout: 3000 })
  const opener = page.getByRole('button', { name: '标记原唱', exact: true })
  await opener.press('Enter')
  const tracks = dialog.getByRole('region', { name: '原始音轨试听' })
  await tracks.getByRole('button', { name: '试听音轨 1' }).click()
  const audio = tracks.locator('audio')
  await waitUntil(() => events.some(event => event.state === 'PLAYING'), 'HLS audio should start a playback attempt')
  await audio.evaluate(element => { element.currentTime = 6 })
  await tracks.getByRole('button', { name: '试听音轨 2' }).click()
  await waitUntil(async () => !(await audio.evaluate(element => element.paused)) && events.filter(event => event.state === 'PLAYING').length >= 2, 'Switching tracks should keep audio playing')
  assert.deepEqual(negotiation.map(request => request.audio_id), ['stream:0', 'stream:1'])
  assert.ok(negotiation[1].start >= 5.5)
  assert.equal(attempts.length, 1)
  assert.ok(cancelled.includes('session-1'))
  await tracks.getByRole('button', { name: '停止试听' }).click()
  await waitUntil(() => cancelled.includes('session-2') && events.at(-1)?.state === 'STOPPED', 'Stop should release HLS and end playback accounting')
  refuseSelection = true
  await tracks.getByRole('button', { name: '试听音轨 1' }).click()
  await tracks.getByRole('alert').filter({ hasText: '当前无法选择原始音轨' }).waitFor()
  assert.equal(attempts.length, 1)
  refuseSelection = false
  delaySelection = true
  await tracks.getByRole('button', { name: '试听音轨 1' }).click()
  await waitUntil(() => negotiation.length === 4, 'The raw audio preview POST should be in flight')
  await tracks.getByRole('button', { name: '停止试听' }).click()
  await waitUntil(() => cancelled.includes('session-4'), 'A late server session should be cancelled after dismissal')
  delaySelection = false

  await page.evaluate(() => { window.mockLegacyPreview = true })
  heldPreview = Promise.withResolvers()
  try {
    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).pathname === previewAudioPath),
      tracks.getByRole('button', { name: '试听音轨 1' }).click(),
    ])
    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).pathname === previewPath && request.postDataJSON()?.audio_id === stream2.id),
      tracks.getByRole('button', { name: '试听音轨 2' }).click(),
    ])
    await audio.evaluate(element => element.dispatchEvent(new Event('loadedmetadata')))
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await tracks.getByText('正在准备音轨…', { exact: true }).isVisible(), true, 'A late metadata event from the first track must not finish the second track preparation')
    assert.equal(await audio.isHidden(), true)
  } finally {
    await page.evaluate(() => { window.mockLegacyPreview = false })
    heldPreview.resolve()
  }
  await waitUntil(async () => !(await audio.evaluate(element => element.paused)), 'The negotiated second track should still start')
  await tracks.getByRole('button', { name: '停止试听' }).click()
  heldPreview = undefined

  assert.equal(await dialog.getByRole('button', { name: '深度识别' }).isDisabled(), true)
  await dialog.getByRole('button', { name: '快速识别', exact: true }).click()
  await dialog.getByText(/已开始快速识别/).waitFor()
  assert.deepEqual(jobs[0], { kind: 'FAST' })
  await dialog.getByRole('radio').first().check()
  await dialog.getByRole('button', { name: '保存标记' }).click()
  await dialog.getByRole('alert').filter({ hasText: '音轨标记已变化，请刷新后重试' }).waitFor()
  assert.deepEqual(roleWrites[0], { originalId: 'stream:0', backingId: 'stream:1', revision: 2 })
  await dialog.getByRole('button', { name: '确认自动标记' }).waitFor()
  assert.equal(await dialog.getByRole('radio').nth(1).isChecked(), true)
  await dialog.getByRole('radio').first().check()
  await dialog.getByRole('button', { name: '保存标记' }).click()
  await dialog.getByText(/已保存，下次点这首歌时生效/).waitFor()
  assert.deepEqual(roleWrites[1], { originalId: 'stream:0', backingId: 'stream:1', revision: 3 })
  const readRetry = dialog.getByRole('button', { name: '重试读取音轨' })
  await dialog.getByRole('alert').filter({ hasText: '保存后暂时无法读取音轨' }).waitFor()
  assert.equal(await dialog.getByRole('button', { name: '保存标记' }).isDisabled(), true)
  roleReadError = ''
  await readRetry.click()
  await readRetry.waitFor({ state: 'hidden' })

  await dialog.getByText('从已有音轨提取伴奏', { exact: true }).click()
  await dialog.getByRole('combobox', { name: '已确认的源伴奏' }).selectOption('stream:1:LEFT')
  const generate = dialog.getByRole('button', { name: '生成 12 秒试听' })
  assert.equal(await generate.isDisabled(), true)
  await dialog.getByRole('checkbox', { name: /我已试听/ }).check()
  failJobFollowUp = true
  await generate.click()
  await dialog.getByText(/已加入 12 秒试听队列/).waitFor()
  assert.deepEqual(jobs.at(-1), { kind: 'SEPARATE', separationProfile: 'DSP_FAST', backend: '', preview: true, outputFormat: 'aac', sourceAudioId: 'stream:1:LEFT', sourceConfirmed: true })
  await dialog.getByRole('alert').filter({ hasText: '排队后暂时无法读取音轨' }).waitFor()
  await dialog.getByRole('list', { name: '进行中的任务' }).getByText(/排队中/).waitFor()
  assert.equal(await generate.isDisabled(), true)
  assert.equal(await dialog.getByRole('radio').first().isChecked(), true)
  await dialog.getByRole('region', { name: '试听当前伴奏' }).waitFor()
  failJobFollowUp = false
  roleReadError = ''
  await dialog.getByRole('button', { name: '取消任务', exact: true }).click()
  await dialog.getByText('已取消任务', { exact: true }).waitFor()
  assert.deepEqual(jobCancels, ['new-job'])
  await dialog.getByText('从源文件导出 FLAC', { exact: true }).click()
  await dialog.getByRole('button', { name: '生成 FLAC 导出' }).click()
  await dialog.getByText(/已加入 FLAC 导出队列/).waitFor()
  assert.equal(jobs.at(-1).outputFormat, 'flac')

  const compare = dialog.getByRole('region', { name: '试听当前伴奏' })
  const comparedAudio = compare.locator('audio')
  const sourceOfComparison = () => comparedAudio.evaluate(element => element.getAttribute('src') || '')
  const beforeCompare = attempts.length
  await compare.getByRole('button', { name: '播放试听' }).click()
  await compare.getByRole('button', { name: '暂停试听' }).waitFor()
  const firstComparison = `attempt-${beforeCompare + 1}`
  await waitUntil(() => events.some(event => event.attemptId === firstComparison && event.state === 'PLAYING'), 'Comparison playback should create an attempt')
  expirePlaybackOnPause = true
  const expiry = page.waitForResponse(response => new URL(response.url()).pathname === `${activityPath}/${firstComparison}/events` && response.status() === 410)
  await compare.getByRole('button', { name: '暂停试听' }).click()
  await (await expiry).finished()
  await compare.getByRole('button', { name: '播放试听' }).click()
  await compare.getByRole('button', { name: '暂停试听' }).waitFor()
  await waitUntil(() => events.some(event => event.attemptId === `attempt-${beforeCompare + 2}` && event.state === 'PLAYING'), 'Resuming after lease expiry should report playback under a new attempt')
  assert.match(await sourceOfComparison(), /current-track$/)
  await compare.getByRole('button', { name: '原唱', exact: true }).click()
  await compare.getByRole('button', { name: '暂停试听' }).waitFor()
  assert.equal(negotiation.at(-1).audioRole, 'original')
  await compare.getByRole('button', { name: '伴奏', exact: true }).click()
  await compare.getByRole('button', { name: '暂停试听' }).waitFor()
  assert.match(await sourceOfComparison(), /current-track$/)
  await dialog.getByText(/伴奏版本与删除/).click()
  await dialog.getByRole('button', { name: '设为当前伴奏', exact: true }).click()
  await dialog.getByText(/已切换当前伴奏，下次播放生效/).waitFor()
  await compare.getByText('当前伴奏已切换，下次播放时使用新版本。', { exact: true }).waitFor()
  await dialog.getByRole('alert').filter({ hasText: '切换后暂时无法读取音轨' }).waitFor()
  assert.match(await sourceOfComparison(), /current-track$/)
  roleReadError = ''
  await readRetry.click()
  await readRetry.waitFor({ state: 'hidden' })
  await compare.getByRole('button', { name: '暂停试听' }).click()
  await compare.getByRole('button', { name: '播放试听' }).click()
  await compare.getByRole('button', { name: '暂停试听' }).waitFor()
  assert.match(await sourceOfComparison(), /next-track$/)
  assert.equal(await dialog.getByRole('button', { name: '当前伴奏不能删除' }).isDisabled(), true)
  await dialog.getByRole('button', { name: /删除 .*FLAC/ }).click()
  const deletion = page.getByRole('dialog', { name: '删除这个伴奏版本？' })
  const deleteButton = deletion.getByRole('button', { name: '确认删除' })
  await deleteButton.click()
  await deletion.getByRole('alert').filter({ hasText: '该版本暂时无法删除' }).waitFor()
  await deleteButton.click()
  await deletion.waitFor({ state: 'hidden' })
  await dialog.getByRole('alert').filter({ hasText: '删除后暂时无法读取音轨' }).waitFor()
  assert.equal(await dialog.getByRole('button', { name: /删除 .*FLAC/ }).count(), 0)
  assert.deepEqual(versionActions, ['activate-next', 'delete-old', 'delete-old'])
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  const refreshedOpener = page.getByRole('button', { name: '查看标记', exact: true })
  await refreshedOpener.and(page.locator(':focus')).waitFor({ timeout: 3000 })

  roleReadError = ''
  state = { state: 'CONFIRMED', revision: 4, originalId: stream1.id, streams: [stream1], duration: 18, jobs: [] }
  node.backends = [{ id: 'cuda', state: 'AVAILABLE' }]
  node.separation.profiles.find(profile => profile.id === 'LEGACY_DEMUCS').ready = true
  await page.reload()
  await page.getByRole('button', { name: '生成伴奏', exact: true }).click()
  const generation = dialog.getByRole('region', { name: '生成与试听伴奏' })
  const device = generation.getByRole('combobox', { name: '生成伴奏使用的设备' })
  const advanced = generation.getByRole('radio', { name: '高级', exact: true })
  await advanced.check()
  await device.selectOption('cuda')
  assert.equal(await device.inputValue(), 'cuda')
  await generation.getByRole('radio', { name: '快速', exact: true }).check()
  await device.waitFor({ state: 'hidden' })
  await advanced.check()
  assert.equal(await device.inputValue(), '')
  await device.selectOption('cuda')
  const refreshNode = () => page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  node.backends = [{ id: 'cuda', state: 'FAILED' }]
  await refreshNode()
  await waitUntil(async () => await device.locator('option').count() === 1, 'The failed device should be removed from the device list')
  assert.equal(await device.inputValue(), '')
  node.backends = [{ id: 'cuda', state: 'AVAILABLE' }]
  await refreshNode()
  await waitUntil(async () => await device.locator('option').count() === 2, 'The device should become available again after refreshing')
  assert.equal(await device.inputValue(), '')
  await generation.getByRole('button', { name: '生成 12 秒试听' }).click()
  await dialog.getByText(/已加入 12 秒试听队列/).waitFor()
  assert.deepEqual(jobs.at(-1), { kind: 'SEPARATE', separationProfile: 'LEGACY_DEMUCS', backend: '', preview: true, outputFormat: 'aac' })
  assert.deepEqual(errors, [])

  console.log('OK audio roles: keyboard focus restoration, real HLS and cleanup, activity lease recovery, role revision recovery, fast recognition, source/AAC/FLAC, version acknowledgements and device reset')
} finally {
  await browser?.close()
  await server?.close()
  rmSync(fixtureDir, { recursive: true, force: true })
}
