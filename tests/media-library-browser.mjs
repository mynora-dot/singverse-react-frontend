import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const browserPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
  chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync)
const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, watch: null } })
await server.listen()
let browser
try {
  browser = await chromium.launch({ executablePath: browserPath })
  const app = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  app.setDefaultTimeout(5500)
  const errors = []
  app.on('pageerror', error => errors.push(error.message))
  const home = 'http://127.0.0.1:' + server.httpServer.address().port
  const base = '/api/v1/media-sources'
  const local = { id: 'local', name: '家里曲库', type: 'LOCAL', location: '/media/家里曲库', username: '', parserProfileId: 'default', passwordConfigured: false }
  const linkedLocal = { ...local, id: 'linked-local', name: '其他页本地曲库', location: '/media/其他页', parserProfileId: 'default' }
  const webdav = { id: 'remote', name: '远程曲库', type: 'WEBDAV', location: 'http://nas.test/曲库/%E5%91%A8%E6%9D%B0%E4%BC%A6', username: 'tester', parserProfileId: 'default', passwordConfigured: true, scanEnabled: true, nextScanAt: '2026-09-20T16:00:00Z' }
  const otherWebdav = { ...webdav, id: 'other-remote', name: '第二远程曲库', location: 'http://other-nas.test/曲库' }
  const remoteShares = base + '/' + webdav.id + '/embedded-metadata/share-jobs'
  const sources = [local, webdav, otherWebdav]
  const saves = []
  const edits = []
  const deletions = []
  const uploads = []
  const exported = []
  const notices = []
  const differenceCursors = []
  const state = new Map()
  let currentScan
  let holdScan
  let failScanRead = false
  let failSummaryRead = false
  let failSourceList = false
  let failImportRead = false
  let loseUploadReceipt = false
  let replaceLatestImport = false
  let holdImportDifferences
  let holdImportUpload
  let rejectImportUpload = false
  let failHistoricalImport = false
  let exportJob
  let previousExportJob
  let holdExportLatest
  let failExportRead = false
  let failExportLatest = false
  let loseExportReceipt = ''
  let rejectEmptyConfirmation = true
  let rejectProxySave = false
  let holdProxySave
  let emptyConfirmations = 0
  let latestScanReads = 0
  let holdDirectoryLocations
  let filterDirectoryFails = true
  let ingestState = 'READ_FAILED'
  let failLocalSummary = false
  let localScanRequests = 0
  let linkedSourceReads = 0
  let linkedSourceRemoved = false
  let linkedSourcePagination = false
  const directoryReads = []
  const storeFor = id => ({
    enabled: true, paused: false, accessGroup: '', privateOrigins: [], counts: {}, presence: {}, budget: {},
    quality: { songs: 1, variants: 2, files: 3, identityComplete: 1, informationMissing: 0, pendingVerification: 0, mediaIssues: 0 },
    ...state.get(id),
  })
  state.set(webdav.id, { privateOrigins: ['https://proxy-original.test'], canConfirmEmpty: true })
  let job
  function importJob(patch) {
    return {
      id: 'job', state: 'PREVIEW', phase: 'PREVIEW', totalCount: 1, processedCount: 0, addedCount: 0, updatedCount: 0, preservedCount: 0,
      unchangedCount: 0, verifiedCount: 0, presentCount: 0, missingCount: 0, mismatchCount: 0, unreachableCount: 0, removePrefix: '', addPrefix: '',
      samples: [{ originalPath: '晴天.mp4', relativePath: '晴天.mp4', mediaURL: 'http://nas.test/曲库/晴天.mp4' }],
      preview: { total: 1, newSongs: 1, existingSongs: 0 }, ...patch,
    }
  }
  await app.route('**/api/**', async route => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const send = (json, status = 200) => route.fulfill({ json, status })
    const method = request.method()
    if (pathname === '/api/v1/auth/session') return send({ username: 'admin', defaultPassword: false, mfaEnabled: false, recoveryCodesRemaining: 0 })
    if (pathname === '/api/v1/auth/csrf') return send({ token: 'csrf' })
    if (pathname === '/api/v1/filename-parser/profiles') return send({
      revision: 1, updatedAt: null, changedId: null,
      profiles: [{ id: 'default', name: '默认方案', entries: [{ ruleId: 'hyphen', enabled: true }] }],
      definitions: [{ id: 'hyphen', name: '歌手-歌名', type: 'BUILTIN', expression: null, builtinId: 'hyphen', referencedBy: [{ id: 'default', name: '默认方案' }] }],
      builtinRules: [{ id: 'hyphen', name: '歌手-歌名', type: 'TEMPLATE', expression: '{artist}-{title}', example: '周杰伦-晴天.mkv' }],
    })
    if (pathname === '/api/v1/admin/background-tasks') return send({ items: [], totalElements: 0, counts: {} })
    if (pathname === '/api/v1/lx-downloads/status') return send({ target: { id: local.id, path: local.location } })
    if (pathname === base + '/local-directories') {
      const path = searchParams.get('path')
      const filter = searchParams.get('q')
      directoryReads.push(path)
      if (!path) {
        if (holdDirectoryLocations) await holdDirectoryLocations.promise
        return send({ path: '', parent: null, items: [], hasMore: false, containerized: true, locations: [{ name:'媒体',path:'/media',readable:true,writable:true,mounted:true }] })
      }
      if (path === '/media') {
        if (filter && filterDirectoryFails) return send({ detail:'筛选目录暂不可读' }, 503)
        const items = filter === '没有这个目录' ? [] : [{ path:'/media/华语', name:'华语' }]
        return send({ path, parent: '/', items, hasMore:false })
      }
      return send({ path, parent: '/media', items: [], hasMore: false })
    }
    if (pathname === base && method === 'GET') return failSourceList
      ? send({ detail:'来源列表重读暂不可用' }, 503)
      : send({ items: linkedSourcePagination && searchParams.get('page') === '1' && !linkedSourceRemoved ? [linkedLocal] : sources,
          totalElements: linkedSourcePagination && !linkedSourceRemoved ? 101 : sources.length })
    if (pathname === base && method === 'POST') {
      const input = request.postDataJSON()
      saves.push(input)
      const added = { id: 'source-' + saves.length, passwordConfigured: Boolean(input.password), ...input, password: undefined }
      sources.unshift(added)
      if (added.id === 'source-1' && input.startScan) {
        state.set(added.id, { quality:{ ...storeFor(added.id).quality, songs:0 } })
        return send({ ...added, initialTaskId:'initial-scan' }, 201)
      }
      if (added.id === 'source-2') state.set(added.id, { quality:{ ...storeFor(added.id).quality, songs:0 } })
      return send(added, 201)
    }
    if (pathname === base + '/' + webdav.id && method === 'PUT') {
      const input = request.postDataJSON()
      edits.push(input)
      const index = sources.findIndex(source => source.id === webdav.id)
      const previous = sources[index]
      const passwordConfigured = Object.hasOwn(input, 'password') ? Boolean(input.password) : previous.passwordConfigured
      sources[index] = { ...previous, ...input, passwordConfigured, password: undefined }
      return send(sources[index])
    }
    if (pathname === base + '/source-2' && method === 'DELETE') {
      deletions.push('source-2')
      sources.splice(sources.findIndex(source => source.id === 'source-2'), 1)
      failSourceList = true
      return route.fulfill({ status: 204 })
    }
    if (pathname === base + '/' + linkedLocal.id) {
      if (method === 'GET') {
        linkedSourceReads++
        return linkedSourceRemoved ? send({ detail:'来源不存在' }, 404) : send(linkedLocal)
      }
      if (method === 'DELETE') {
        linkedSourceRemoved = true
        return route.fulfill({ status: 204 })
      }
    }
    if (pathname === base + '/source-1/ingest-tasks/latest') {
      return ingestState === 'READ_FAILED' ? send({ detail:'入库任务暂不可读' }, 503) : send({ id:'initial-scan', state:ingestState })
    }
    if (pathname.endsWith('/ingest-tasks/latest')) return route.fulfill({ status: 204 })
    if (pathname === base + '/source-1/scan' && method === 'POST') {
      localScanRequests++
      failLocalSummary = true
      state.set('source-1', { quality:{ ...storeFor('source-1').quality, songs:6 } })
      return send({ sourceId:'source-1', totalSongs:6, needsReviewSongs:2, parserProfileId:'default' })
    }
    if (pathname === base + '/' + linkedLocal.id + '/scan' && method === 'POST') {
      state.set(linkedLocal.id, { quality:{ ...storeFor(linkedLocal.id).quality, songs:4 } })
      return send({ sourceId:linkedLocal.id, totalSongs:4, needsReviewSongs:1, parserProfileId:linkedLocal.parserProfileId })
    }
    if (pathname.endsWith('/scan-tasks/latest')) {
      if (pathname !== base + '/' + webdav.id + '/scan-tasks/latest') return route.fulfill({ status: 204 })
      latestScanReads++
      return currentScan ? send(currentScan) : route.fulfill({ status: 204 })
    }
    if (pathname.endsWith('/scan-tasks') && method === 'POST') {
      currentScan = { id: 'scan', sourceId: webdav.id, status: 'RUNNING', phase: 'SCANNING', totalSongs: 4, directories: 2, entries: 6, needsReviewSongs: 1, cancelRequested: false }
      return send(currentScan)
    }
    if (pathname.endsWith('/scan-tasks/scan/cancel')) {
      currentScan = { ...currentScan, status: 'CANCELLED', cancelRequested: true }
      return send(currentScan)
    }
    if (pathname.endsWith('/scan-tasks/scan')) {
      const sample = currentScan
      if (holdScan) await holdScan.promise
      if (failScanRead) return send({ detail: '扫描状态临时不可读' }, 503)
      return send(sample)
    }
    const id = pathname.split('/')[4]
    if (pathname.endsWith('/embedded-metadata/confirm-empty') && method === 'POST') {
      emptyConfirmations++
      if (rejectEmptyConfirmation) return send({ detail:'需要间隔至少 30 分钟的两次完整空扫描' }, 409)
      state.set(id, { ...storeFor(id), canConfirmEmpty: false })
      return route.fulfill({ status: 204 })
    }
    if (pathname.endsWith('/embedded-metadata')) {
      if (method === 'GET' && id === webdav.id && failSummaryRead) return send({ detail:'内嵌摘要暂不可读' }, 503)
      if (method === 'GET' && id === 'source-1' && failLocalSummary) return send({ detail:'本地摘要暂不可读' }, 503)
      if (method === 'PUT') {
        const payload = request.postDataJSON()
        notices.push(payload)
        if (Object.hasOwn(payload, 'privateOrigins')) {
          if (rejectProxySave) return send({ detail:'代理设置暂不可保存' }, 503)
          if (holdProxySave) await holdProxySave.promise
        }
        state.set(id, { ...storeFor(id), ...payload })
      }
      return send(storeFor(id))
    }
    if (pathname.endsWith('/share-jobs/latest')) {
      if (id === webdav.id && holdExportLatest) await holdExportLatest.promise
      if (id === webdav.id && failExportLatest) return send({ detail:'导出状态暂不可读' }, 503)
      return id === webdav.id && exportJob ? send(exportJob) : send({})
    }
    if (pathname.endsWith('/share-jobs') && method === 'POST') {
      exported.push('create')
      if (id === webdav.id && loseExportReceipt === 'create') {
        exportJob = { id:'export-without-receipt', state:'RUNNING', package_version:5, total_count:5, processed_count:2 }
        return send({ detail:'导出提交回执暂不可用' }, 503)
      }
      exportJob = { id:'export-v5', state:'WAITING', package_version:5, total_count:5, processed_count:0 }
      return send(exportJob, 202)
    }
    if (pathname.endsWith('/share-jobs/export-v5/resume') && method === 'POST') {
      exported.push('resume')
      exportJob = { ...exportJob, state:'QUEUED' }
      failExportRead = true
      return route.fulfill({ status:200 })
    }
    if (pathname.endsWith('/share-jobs/export-v5')) {
      return failExportRead ? send({ detail:'导出任务重读暂不可用' }, 503) : send(exportJob)
    }
    if (pathname.endsWith('/share-jobs/export-v5/download')) {
      exported.push('download')
      return route.fulfill({ status:200, body:'fixture ZIP', contentType:'application/zip', headers:{ 'Content-Disposition':'attachment; filename="singverse-share-set.zip"' } })
    }
    if (pathname === remoteShares + '/export-without-receipt/resume' && method === 'POST') {
      assert.equal(loseExportReceipt, 'resume')
      exported.push('resume')
      exportJob = { ...exportJob, state:'QUEUED' }
      return send({ detail:'导出重试回执暂不可用' }, 503)
    }
    if (pathname === remoteShares + '/' + previousExportJob?.id) return send(previousExportJob)
    if (pathname === remoteShares + '/' + exportJob?.id) return send(exportJob)
    if (pathname.endsWith('/import-jobs/latest')) {
      if (!job || job.source !== id) return route.fulfill({ status: 204 })
      return send(replaceLatestImport ? importJob({ id:'another-import', source:id }) : job)
    }
    if (pathname.endsWith('/import-jobs') && method === 'POST') {
      uploads.push({ id, mode: searchParams.get('applyMode'), type: request.headers()['content-type'], csrf: request.headers()['x-csrf-token'] })
      if (holdImportUpload) await holdImportUpload.promise
      if (rejectImportUpload) return send({ detail:'操作失败，请稍后重试' }, 500)
      job = importJob({ source: id, ...(loseUploadReceipt ? { id:'recovered-job' } : {}) })
      if (loseUploadReceipt) return send({ detail:'服务器回执暂未返回' }, 503)
      return send(job)
    }
    if (pathname === base + '/' + webdav.id + '/embedded-metadata/import-jobs/historical-job') {
      return failHistoricalImport ? send({ detail:'指定历史导入任务暂不可读' }, 503) : send(importJob({
        id:'historical-job', source:id, state:'SUCCEEDED', phase:'VERIFYING', verifiedCount:1, deletionCount:3, inputState:'RELEASED',
      }))
    }
    if (pathname.endsWith('/import-jobs/job/mapping')) {
      const mapping = request.postDataJSON()
      if (mapping.addPrefix === '不存在') return send({ detail:'没有找到此目录前缀，请核对包内路径' }, 422)
      job = { ...job, ...mapping }
      return send(job)
    }
    if (pathname.endsWith('/import-jobs/job/apply')) {
      const receipt = { ...job, state:'QUEUED', phase:'APPLYING' }
      job = { ...receipt, state:'SUCCEEDED',phase:'VERIFYING',processedCount:1,addedCount:1,verifiedCount:1,missingCount:1 }
      state.set(id, { ...storeFor(id), quality: { ...storeFor(id).quality, songs:1, mediaIssues:1, missingFiles:1 } })
      return send(receipt)
    }
    if (pathname.endsWith('/import-jobs/job/differences')) {
      if (holdImportDifferences) {
        await holdImportDifferences.promise
        return send({ items:[{ ordinal:123, relativePath:'迟到差异.mp4', fields:[] }], nextCursor:123, hasMore:false })
      }
      const cursor = searchParams.get('cursor')
      differenceCursors.push(cursor)
      if (differenceCursors.length === 1) return send({ detail:'差异服务暂不可用' }, 503)
      if (cursor === '7' && differenceCursors.length === 3) return send({ detail:'下一页差异暂不可用' }, 503)
      if (cursor === '0') return send({ items:[{ ordinal:7, relativePath:'晴天.mp4', fields:['title'], verification:'MISSING', local:{ title:'晴天' },incoming:{ title:'晴天新版' } }], nextCursor:7,hasMore:true })
      return send({ items:[{ ordinal:8, relativePath:'实际差异.mp4', fields:null, verification:'MISMATCH' }], nextCursor:8,hasMore:false })
    }
    if (pathname.endsWith('/import-jobs/job') || pathname.endsWith('/import-jobs/recovered-job')) {
      return failImportRead ? send({ detail:'导入回执重读暂不可用' }, 503) : send(job)
    }
    return send({ detail:'Mock route missing: ' + pathname }, 404)
  })

  await app.goto(home + '/admin/#/library/media')
  await app.getByRole('heading', { name:'歌曲来源' }).waitFor()
  const remote = app.getByRole('article', { name:'远程曲库', exact:true })
  await remote.getByText('周杰伦', { exact: false }).waitFor()
  await remote.getByRole('button', { name:'查看歌曲', description:'1 首' }).waitFor()
  const more = remote.getByRole('button', { name:'远程曲库的更多操作' })
  await more.click()
  await remote.getByRole('button', { name:'维护与设置' }).click()
  const maintenance = app.getByRole('dialog', { name:'远程曲库 · 维护与设置' })
  await maintenance.getByText('私有下载代理', { exact:true }).click()
  const origins = maintenance.getByRole('textbox', { name: '代理地址（每行一个）' })
  assert.equal(await origins.inputValue(), 'https://proxy-original.test')
  await origins.fill('  https://proxy-draft.test  \n\nhttps://proxy-backup.test')
  await maintenance.getByRole('button', { name:'暂停自动提取' }).click()
  await maintenance.getByRole('button', { name:'继续自动提取' }).waitFor()
  assert.deepEqual(notices[0], { enabled:true, paused:true })
  assert.equal(await origins.inputValue(), '  https://proxy-draft.test  \n\nhttps://proxy-backup.test')
  await maintenance.getByRole('button', { name:'保存代理设置' }).click()
  await maintenance.getByRole('status').filter({ hasText:'已保存' }).waitFor()
  assert.deepEqual(notices[1], { enabled:true, paused:true, privateOrigins:['https://proxy-draft.test', 'https://proxy-backup.test'] })
  assert.equal(await origins.inputValue(), 'https://proxy-draft.test\nhttps://proxy-backup.test')
  assert.equal(await app.getByText('已保存', { exact:true }).count(), 1, 'An open maintenance dialog should display one save receipt')

  const saveProxy = maintenance.getByRole('button', { name:'保存代理设置', exact:true })
  const retryProxy = '  https://proxy-retry.test  '
  rejectProxySave = true
  await origins.fill(retryProxy)
  await saveProxy.click()
  await maintenance.getByRole('alert').getByText('代理设置暂不可保存', { exact:true }).waitFor()
  assert.equal(await origins.inputValue(), retryProxy)
  assert.equal(await app.getByText('已保存', { exact:true }).count(), 0)
  rejectProxySave = false
  const pendingProxySave = Promise.withResolvers()
  holdProxySave = pendingProxySave
  const retryRequest = app.waitForRequest(request => request.method() === 'PUT' && new URL(request.url()).pathname === base + '/' + webdav.id + '/embedded-metadata')
  try {
    await saveProxy.click()
    assert.deepEqual((await retryRequest).postDataJSON(), { enabled:true, paused:true, privateOrigins:['https://proxy-retry.test'] })
    await maintenance.getByRole('button', { name:'关闭', exact:true }).click()
    await maintenance.waitFor({ state:'hidden' })
  } finally {
    pendingProxySave.resolve()
    holdProxySave = undefined
  }
  const pageReceipt = app.getByRole('status').filter({ hasText:'已保存“远程曲库”的提取设置' })
  await pageReceipt.waitFor()
  await pageReceipt.getByRole('button', { name:'关闭提示' }).click()
  await more.click()
  await remote.getByRole('button', { name:'维护与设置' }).click()
  await maintenance.getByText('私有下载代理', { exact:true }).click()
  assert.equal(await origins.inputValue(), 'https://proxy-retry.test')

  failScanRead = true
  await maintenance.getByRole('button', { name:'重新扫描歌曲' }).click()
  const scan = app.getByRole('dialog', { name:'扫描 WebDAV 歌曲' })
  await scan.getByRole('button', { name:'开始扫描' }).click()
  const detailToggle = maintenance.getByText('运行详情', { exact:true })
  const scanMetrics = maintenance.locator('[aria-label="曲库运行数据"]')
  await maintenance.getByRole('status').filter({ hasText:'正在扫描目录 · 4 首' }).waitFor()
  const scanReceiptText = '后台扫描已创建，可以离开页面，稍后查看结果'
  await maintenance.getByRole('status').filter({ hasText: scanReceiptText }).waitFor()
  assert.equal(await app.getByText(scanReceiptText, { exact: true }).count(), 1)
  assert.equal(await scanMetrics.isVisible(), false)
  await detailToggle.click()
  await scanMetrics.getByText('已扫描目录', { exact:true }).waitFor()
  assert.equal(await scanMetrics.locator('time').getAttribute('datetime'), webdav.nextScanAt)
  assert.equal(await scanMetrics.getByText('已扫描目录', { exact:true }).locator('..').locator('dd').textContent(), '2')
  const statusReadError = maintenance.getByRole('alert').filter({ hasText:'状态读取失败：扫描状态临时不可读，正在重试' })
  await statusReadError.waitFor()
  const rowInspect = remote.getByRole('button', { name:'查看', exact:true })
  await app.setViewportSize({ width: 390, height: 360 })
  const bodyScroll = await maintenance.evaluate(dialog => {
    const scrollable = [dialog, ...dialog.querySelectorAll('*')].find(node =>
      getComputedStyle(node).overflowY === 'auto' && node.scrollHeight > node.clientHeight)
    scrollable.scrollTop = scrollable.scrollHeight
    return scrollable.scrollTop
  })
  assert.ok(bodyScroll > 0, 'The maintenance controls must scroll in a short viewport')
  const closeMaintenance = maintenance.getByRole('button', { name:'关闭', exact:true })
  assert.equal(await closeMaintenance.evaluate(button => {
    const { x, y, width, height } = button.getBoundingClientRect()
    return button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
  }), true, 'The close button must remain reachable after scrolling the maintenance controls')
  await closeMaintenance.click()
  await maintenance.waitFor({ state:'hidden' })
  await more.and(app.locator(':focus')).waitFor()
  await app.setViewportSize({ width: 1440, height: 900 })
  const otherRemote = app.getByRole('article', { name: otherWebdav.name, exact: true })
  await otherRemote.getByRole('button', { name: otherWebdav.name + '的更多操作' }).click()
  await otherRemote.getByRole('button', { name:'维护与设置' }).click()
  const otherMaintenance = app.getByRole('dialog', { name: otherWebdav.name + ' · 维护与设置' })
  await otherMaintenance.waitFor()
  assert.equal(await otherMaintenance.getByText(scanReceiptText, { exact: true }).count(), 0)
  await otherMaintenance.getByRole('button', { name: '关闭', exact: true }).click()
  await rowInspect.click()
  await maintenance.waitFor()
  await app.keyboard.press('Escape')
  await maintenance.waitFor({ state:'hidden' })
  await rowInspect.and(app.locator(':focus')).waitFor()
  await rowInspect.click()
  failScanRead = false
  await statusReadError.waitFor({ state:'hidden' })
  await maintenance.getByRole('button', { name:'取消扫描' }).click()
  await maintenance.getByText('扫描已取消').waitFor({state:'visible'})
  await app.keyboard.press('Escape')
  await maintenance.waitFor({ state:'hidden' })
  await more.and(app.locator(':focus')).waitFor()
  await more.click()
  await remote.getByRole('button', { name:'维护与设置' }).click()
  const confirmEmpty = maintenance.getByRole('button', { name:'确认空库同步' })
  await confirmEmpty.click()
  const emptyDialog = app.getByRole('dialog', { name:'确认空库同步' })
  await emptyDialog.getByRole('button', { name:'取消', exact:true }).click()
  assert.equal(emptyConfirmations, 0)
  await confirmEmpty.click()
  await emptyDialog.getByRole('button', { name:'全部下架' }).click()
  await maintenance.getByRole('alert').filter({ hasText:'需要间隔至少 30 分钟的两次完整空扫描' }).waitFor()
  rejectEmptyConfirmation = false
  await confirmEmpty.click()
  await emptyDialog.getByRole('button', { name:'全部下架' }).click()
  await confirmEmpty.waitFor({ state:'hidden' })
  assert.equal(emptyConfirmations, 2)

  holdScan = Promise.withResolvers()
  const heldRequest = app.waitForRequest(request => new URL(request.url()).pathname.endsWith('/scan-tasks/scan'))
  await maintenance.getByRole('button', { name:'重新扫描歌曲' }).click()
  await scan.getByRole('button', { name:'开始扫描' }).click()
  await maintenance.getByRole('button', { name:'关闭', exact:true }).click()
  await heldRequest
  const countBeforeRefresh = latestScanReads
  currentScan = { ...currentScan, status:'SUCCEEDED' }
  failSummaryRead = true
  state.set(webdav.id, { ...storeFor(webdav.id), importProcessing:true })
  await app.getByRole('button', { name:'歌曲来源的更多操作' }).click()
  await Promise.all([app.waitForResponse(response => new URL(response.url()).pathname === base),
    app.getByRole('button', { name:'刷新', exact:true }).click()])
  await app.getByRole('region', { name:'歌曲来源' }).and(app.locator('[aria-busy="false"]')).waitFor()
  assert.equal(latestScanReads, countBeforeRefresh)
  const latest = app.waitForResponse(response => new URL(response.url()).pathname === base + '/' + webdav.id + '/scan-tasks/latest')
  holdScan.resolve()
  await latest
  await remote.getByRole('button', { name:'远程曲库的更多操作' }).click()
  await remote.getByRole('button', { name:'维护与设置' }).click()
  await maintenance.getByText('扫描完成', { exact:false }).waitFor()
  const summaryAlert = maintenance.getByRole('alert').filter({ hasText:'内嵌摘要暂不可读' })
  await summaryAlert.waitFor()
  failSummaryRead = false
  await summaryAlert.waitFor({ state:'hidden', timeout: 15000 })
  assert.equal(await maintenance.getByRole('button', { name:'重新扫描歌曲' }).isDisabled(), true)
  assert.equal(await maintenance.getByRole('button', { name:'继续自动提取' }).isDisabled(), true)

  await detailToggle.click()
  await scanMetrics.getByText('已扫描目录', { exact:true }).waitFor()
  await maintenance.getByText('私有下载代理', { exact:true }).click()
  const unfinishedProxy = 'https://proxy-draft-not-saved.test'
  await origins.fill(unfinishedProxy)
  const recognition = maintenance.getByRole('button', { name:'文件名识别', exact:true })
  await recognition.click()
  const workbench = app.getByRole('dialog', { name:'远程曲库 · 文件名识别' })
  await workbench.getByLabel('当前方案').waitFor()
  await workbench.getByRole('button', { name:'关闭', exact:true }).click()
  await workbench.waitFor({ state:'hidden' })
  await recognition.and(app.locator(':focus')).waitFor({ timeout:2000 })
  assert.equal(await scanMetrics.isVisible(), true)
  assert.equal(await origins.inputValue(), unfinishedProxy)

  const editFromMaintenance = maintenance.getByRole('button', { name:'编辑来源' })
  await editFromMaintenance.click()
  const edit = app.getByRole('dialog', { name:'编辑歌曲来源' })
  const password = edit.getByLabel(/密码 \/ 应用密码/)
  await password.waitFor()
  assert.equal(await password.inputValue(), '')
  await edit.getByRole('button', { name:'保存修改' }).click()
  await edit.waitFor({ state:'hidden' })
  assert.equal(Object.hasOwn(edits[0], 'password'), false)
  await editFromMaintenance.and(app.locator(':focus')).waitFor({ timeout:2000 })
  assert.equal(await scanMetrics.isVisible(), true)
  assert.equal(await origins.inputValue(), unfinishedProxy)
  await editFromMaintenance.click()
  await edit.getByLabel('用户名（可选）').fill('fresh-reader')
  await edit.getByRole('button', { name:'保存修改' }).click()
  await edit.getByText('更改账号时，请重新输入密码，或明确清除密码', { exact:true }).waitFor()
  assert.equal(edits.length, 1)
  await edit.getByRole('checkbox', { name:'清除已保存密码' }).check()
  await edit.getByRole('button', { name:'保存修改' }).click()
  await edit.waitFor({ state:'hidden' })
  assert.equal(edits[1].username, 'fresh-reader')
  assert.equal(edits[1].password, '')

  await maintenance.getByRole('button', { name:'关闭', exact:true }).click()
  await maintenance.waitFor({ state:'hidden' })
  await more.click()
  await remote.getByRole('button', { name:'导出资料包', exact:true }).click()
  await remote.getByRole('status').filter({ hasText:'正在准备资料包' }).waitFor()
  exportJob = { ...exportJob, state:'FAILED', processed_count:2 }
  await remote.getByRole('button', { name:'重试导出', exact:true }).click()
  await remote.getByText('导出任务重读暂不可用', { exact:true }).waitFor()
  await remote.getByRole('status').filter({ hasText:'正在准备资料包' }).waitFor()
  assert.equal(await remote.getByRole('button', { name:'重试导出', exact:true }).count(), 0)
  assert.deepEqual(exported, ['create', 'resume'])
  exportJob = { ...exportJob, state:'SUCCEEDED', processed_count:5 }
  failExportRead = false
  const download = remote.getByRole('link', { name:'下载资料包', exact:true })
  await download.waitFor()
  const archiveUrl = await download.getAttribute('href')
  assert.equal(archiveUrl, base + '/' + webdav.id + '/embedded-metadata/share-jobs/export-v5/download')
  assert.equal(await download.getAttribute('download'), 'singverse-share-set.zip')
  const archive = await app.evaluate(async href => {
    const response = await fetch(href)
    return { status:response.status, type:response.headers.get('content-type'), disposition:response.headers.get('content-disposition') }
  }, archiveUrl)
  assert.deepEqual(archive, { status:200, type:'application/zip', disposition:'attachment; filename="singverse-share-set.zip"' })
  assert.deepEqual(exported, ['create', 'resume', 'download'])

  const setTabHidden = hidden => app.evaluate(hidden => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  await setTabHidden(true)
  exportJob = { id:'previous-export', state:'RUNNING', package_version:5, total_count:5, processed_count:1 }
  await setTabHidden(false)
  const exportProgress = remote.getByRole('progressbar', { name:'导出进度' })
  await exportProgress.and(app.locator('[value="20"]')).waitFor()

  await setTabHidden(true)
  previousExportJob = { ...exportJob, state:'SUCCEEDED', processed_count:5 }
  exportJob = { ...exportJob, id:'latest-export', processed_count:3 }
  const [resumedExportRead] = await Promise.all([
    app.waitForRequest(request => new URL(request.url()).pathname.startsWith(remoteShares + '/')),
    setTabHidden(false),
  ])
  assert.equal(new URL(resumedExportRead.url()).pathname, remoteShares + '/latest')
  await exportProgress.and(app.locator('[value="60"]')).waitFor()
  assert.equal(await download.count(), 0)

  // Another administrator starts a new export after the last known one finishes.
  holdExportLatest = Promise.withResolvers()
  try {
    const latestRead = app.waitForRequest(request => new URL(request.url()).pathname === remoteShares + '/latest')
    previousExportJob = { ...exportJob, state:'SUCCEEDED', processed_count:5 }
    exportJob = { ...exportJob, id:'foreground-export', processed_count:4 }
    await latestRead
    assert.equal(await download.count(), 0, 'Polling must not advertise the older ZIP while reading the current export')
  } finally {
    holdExportLatest.resolve()
    holdExportLatest = undefined
  }
  await exportProgress.and(app.locator('[value="80"]')).waitFor({ timeout:4500 })
  assert.equal(await download.count(), 0)
  exportJob = { ...exportJob, state:'SUCCEEDED', processed_count:5 }
  await download.and(app.locator('a[href$="/foreground-export/download"]')).waitFor()

  const writesBeforeLostReceipts = exported.length
  loseExportReceipt = 'create'
  await more.click()
  await remote.getByRole('button', { name:'导出资料包', exact:true }).click()
  await exportProgress.and(app.locator('[value="40"]')).waitFor()
  assert.equal(await download.count(), 0, 'A lost create response must not leave the previous ZIP as the current download')
  assert.equal(await remote.getByText('导出提交回执暂不可用', { exact:true }).count(), 0)
  assert.deepEqual(exported.slice(writesBeforeLostReceipts), ['create'])

  exportJob = { ...exportJob, state:'FAILED' }
  const retryExport = remote.getByRole('button', { name:'重试导出', exact:true })
  await retryExport.waitFor()
  loseExportReceipt = 'resume'
  failExportLatest = true
  await retryExport.click()
  const rereadExport = remote.getByRole('button', { name:'重试读取导出任务', exact:true })
  await rereadExport.waitFor()
  assert.equal(await retryExport.isDisabled(), true, 'Retrying the write must stay disabled until the server status is known')
  failExportLatest = false
  await rereadExport.click()
  await exportProgress.waitFor()
  assert.equal(await remote.getByText('导出重试回执暂不可用', { exact:true }).count(), 0)
  assert.deepEqual(exported.slice(writesBeforeLostReceipts), ['create', 'resume'])
  exportJob = { ...exportJob, state:'SUCCEEDED', processed_count:5 }
  await download.and(app.locator('a[href$="/export-without-receipt/download"]')).waitFor()
  loseExportReceipt = ''

  await app.getByRole('button', { name:'添加来源' }).click()
  const editor = app.getByRole('dialog', { name:'添加歌曲来源' })
  holdDirectoryLocations = Promise.withResolvers()
  await editor.getByRole('button', { name:'选择文件夹' }).click()
  const picker = app.getByRole('dialog', { name:'选择歌曲文件夹' })
  const pathInput = picker.getByRole('textbox', { name:'目录路径' })
  try {
    await pathInput.fill('/media/华语')
  } finally { holdDirectoryLocations.resolve() }
  await picker.getByRole('button', { name:'前往媒体 /media' }).waitFor()
  assert.equal(await pathInput.inputValue(), '/media/华语')
  const confirmFolder = picker.getByRole('button', { name:'使用当前文件夹' })
  assert.equal(await confirmFolder.isDisabled(), true)
  await picker.getByRole('button', { name:'前往', exact:true }).click()
  await picker.getByRole('navigation', { name:'目录位置' }).getByRole('button', { name:'华语', exact:true }).waitFor()
  assert.deepEqual(directoryReads, ['', '/media/华语'])
  await picker.getByRole('button', { name:'前往媒体 /media' }).click()
  await picker.getByRole('button', { name:'进入 华语', exact:true }).waitFor()
  const literalPath = '/media/曲目\\现场'
  await app.evaluate(({ path }) => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    for (const [selector, value] of [['input[aria-label="筛选文件夹"]', '华'], ['#local-folder-path', path]]) {
      const input = document.querySelector(selector)
      setValue.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles:true }))
    }
  }, { path: literalPath })
  await picker.getByText('筛选目录暂不可读', { exact:true }).waitFor()
  assert.equal(await pathInput.inputValue(), literalPath)
  filterDirectoryFails = false
  await picker.getByRole('button', { name:'重试', exact:true }).click()
  await picker.getByRole('button', { name:'进入 华语', exact:true }).waitFor()
  assert.equal(await pathInput.inputValue(), literalPath)
  assert.equal(await confirmFolder.isDisabled(), true)
  const filterField = picker.getByLabel('筛选文件夹', { exact:true })
  const listing = picker.getByRole('group', { name:'文件夹列表', exact:true })
  await filterField.fill('没有这个目录')
  const emptyStatus = listing.getByRole('status').filter({ hasText:'没有匹配的子文件夹' })
  await emptyStatus.waitFor()
  await filterField.and(app.locator(':focus')).waitFor()
  assert.equal(await pathInput.inputValue(), literalPath)
  assert.equal(await confirmFolder.isDisabled(), true)
  await Promise.all([
    app.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname.endsWith('/local-directories') && url.searchParams.get('path') === '/media' && !url.searchParams.get('q')
    }),
    picker.getByRole('button', { name:'清除文件夹筛选', exact:true }).click(),
  ])
  await filterField.and(app.locator(':focus')).waitFor()
  assert.equal(await filterField.inputValue(), '')
  assert.equal(await pathInput.inputValue(), literalPath)
  assert.equal(await confirmFolder.isDisabled(), true)
  await picker.getByRole('button', { name:'前往', exact:true }).click()
  const literalCrumb = picker.getByRole('navigation', { name:'目录位置' }).getByRole('button', { name:'曲目\\现场', exact:true })
  await literalCrumb.waitFor()
  await listing.getByRole('status').filter({ hasText:'此目录没有子文件夹' }).waitFor()
  await Promise.all([app.waitForResponse(response => new URL(response.url()).searchParams.get('path') === literalPath), literalCrumb.click()])
  assert.equal(directoryReads.at(-1), literalPath)
  await picker.getByRole('button', { name:'清除目录路径', exact:true }).click()
  assert.equal(await pathInput.inputValue(), '')
  assert.equal(await confirmFolder.isDisabled(), true)
  await pathInput.and(app.locator(':focus')).waitFor()
  await pathInput.fill('/media/华语')
  await picker.getByRole('button', { name:'前往', exact:true }).click()
  await confirmFolder.click()
  const folderTrigger = editor.getByRole('button', { name:'选择文件夹' })
  await folderTrigger.and(app.locator(':focus')).waitFor()
  await app.keyboard.press('Enter')
  await picker.getByRole('button', { name:'前往媒体 /media' }).waitFor()
  await pathInput.and(app.locator(':focus')).waitFor()
  await app.keyboard.press('Escape')
  await picker.waitFor({ state:'hidden' })
  await folderTrigger.and(app.locator(':focus')).waitFor()
  await editor.getByRole('button', { name:'下一步' }).click()
  await editor.getByRole('checkbox', { name:'将下载的歌曲保存到此目录' }).check()
  await editor.getByRole('button', { name:'下一步' }).click()
  await editor.getByRole('button', { name:'保存并扫描' }).click()
  await app.getByRole('dialog', { name:'更改下载保存位置' }).getByRole('button', { name:'更改并保存' }).click()
  await app.getByRole('heading', { name:'华语', exact:true }).waitFor()
  assert.deepEqual(saves[0], { startScan:true, name:'华语', type:'LOCAL',location:'/media/华语',parserProfileId:'default',useForLxDownloads:true })

  const localSource = app.getByRole('article', { name:'华语', exact:true })
  await localSource.getByText('已保存，等待后台扫描入库', { exact:true }).waitFor()
  await localSource.getByText(/入库任务暂不可读/).waitFor()
  const localActions = localSource.getByRole('button', { name:'华语的更多操作', exact:true })
  const editLocal = localSource.getByRole('button', { name:'编辑', exact:true })
  const removeLocal = localSource.getByRole('button', { name:'移除', exact:true })
  await localActions.focus()
  await app.keyboard.press('ArrowDown')
  await editLocal.and(app.locator(':focus')).waitFor()
  assert.equal(await localSource.getByRole('button', { name:'扫描歌曲', exact:true }).isDisabled(), true)
  await app.keyboard.press('ArrowDown')
  await removeLocal.and(app.locator(':focus')).waitFor()
  await app.keyboard.press('ArrowDown')
  await editLocal.and(app.locator(':focus')).waitFor()
  await app.keyboard.press('ArrowUp')
  await removeLocal.and(app.locator(':focus')).waitFor()
  await app.keyboard.press('End')
  await removeLocal.and(app.locator(':focus')).waitFor()
  await app.keyboard.press('Home')
  await editLocal.and(app.locator(':focus')).waitFor()
  await app.keyboard.press('Escape')
  await localActions.and(app.locator(':focus')).waitFor()
  assert.equal(await localActions.getAttribute('aria-expanded'), 'false')
  await app.keyboard.press('ArrowDown')
  await editLocal.and(app.locator(':focus')).waitFor()
  await app.keyboard.press('Enter')
  const localEditor = app.getByRole('dialog', { name:'编辑歌曲来源' })
  await localEditor.waitFor()
  assert.equal(await localEditor.getByLabel('名称（可选）').inputValue(), '华语')
  await localEditor.getByRole('button', { name:'取消', exact:true }).click()
  await localEditor.waitFor({ state:'hidden' })
  assert.equal(localScanRequests, 0)
  const metadataOpener = localSource.getByRole('button', { name:'资料管理', exact:true })
  await metadataOpener.press('Enter')
  const localMetadata = app.getByRole('dialog', { name:'华语 · 资料管理' })
  await localMetadata.getByText('已保存，等待后台扫描入库', { exact:true }).waitFor()
  await app.keyboard.press('Escape')
  await localMetadata.waitFor({ state:'hidden' })
  await metadataOpener.and(app.locator(':focus')).waitFor()
  await app.keyboard.press('Enter')
  await localMetadata.getByText('已保存，等待后台扫描入库', { exact:true }).waitFor()
  const localScan = localMetadata.getByRole('button', { name:'扫描歌曲', exact:true })
  assert.equal(await localScan.isDisabled(), true)
  assert.equal(localScanRequests, 0)
  ingestState = 'SUCCEEDED'
  await localScan.click()
  await localMetadata.getByText('本地摘要暂不可读', { exact:true }).waitFor()
  await localMetadata.getByRole('heading', { name:'共 6 首歌曲' }).waitFor()
  await localMetadata.getByText('扫描完成：6 首，2 首文件名识别不完整', { exact:true }).waitFor()
  assert.equal(localScanRequests, 1)
  failLocalSummary = false
  await localMetadata.getByRole('button', { name:'重试读取状态', exact:true }).click()
  await localMetadata.getByText('本地摘要暂不可读', { exact:true }).waitFor({ state:'hidden' })
  await localMetadata.getByRole('button', { name:'关闭', exact:true }).last().click()
  await metadataOpener.and(app.locator(':focus')).waitFor()
  await localSource.getByText('扫描完成：6 首，2 首文件名识别不完整', { exact:true }).waitFor()

  await app.getByRole('button', { name:'歌曲来源的更多操作' }).click()
  await app.getByRole('button', { name:'导入资料包', exact:true }).first().click()
  const webdavAddress = editor.getByLabel('WebDAV 目录地址')
  const focused = app.locator(':focus')
  await webdavAddress.fill('http://auth:fake@nas.test/曲库?hidden=secret#segment')
  await editor.getByLabel('名称（可选）').fill('导入来源')
  await editor.getByRole('button', { name:'下一步' }).click()
  await editor.getByText('WebDAV 地址不能包含凭据、查询或片段。请在独立字段填写用户名和密码。', { exact:true }).waitFor()
  assert.equal(saves.length, 1)
  await webdavAddress.and(focused).waitFor()
  await webdavAddress.fill('http://nas.test/曲库/')
  const newPassword = editor.getByLabel(/密码 \/ 应用密码/)
  await newPassword.fill('fixture-password')
  await editor.getByRole('button', { name:'显示密码', exact:true }).click()
  assert.equal(await newPassword.getAttribute('type'), 'text')
  await editor.getByRole('button', { name:'隐藏密码', exact:true }).click()
  assert.equal(await newPassword.getAttribute('type'), 'password')
  await editor.getByRole('button', { name:'下一步' }).click()
  await editor.getByText('设置密码时需要填写用户名', { exact:true }).waitFor()
  const newUsername = editor.getByLabel('用户名（可选）')
  await newUsername.and(focused).waitFor()
  await newUsername.fill('import-reader')
  await editor.getByRole('button', { name:'下一步' }).click()
  await editor.getByLabel('新歌曲来源资料包').setInputFiles({ name:'sample.zip', mimeType:'application/zip',buffer: Buffer.from('tests only') })
  await editor.getByRole('checkbox', { name:'预览并调整目录' }).check()
  await app.setViewportSize({ width: 390, height: 360 })
  assert.ok(await editor.locator('[data-slot="dialog-scroll-body"]').evaluate(body => {
    body.scrollTop = 0
    return body.scrollHeight > body.clientHeight
  }), 'The source wizard must overflow in a short viewport')
  const nextStep = editor.getByRole('button', { name:'下一步' })
  const nextLocation = await nextStep.boundingBox()
  assert.ok(nextLocation)
  const x = nextLocation.x + nextLocation.width / 2
  const y = nextLocation.y + nextLocation.height / 2
  assert.ok(await nextStep.evaluate((button, point) => button.contains(document.elementFromPoint(point.x, point.y)), { x, y }),
    'The source wizard action must remain reachable without scrolling the form')
  await app.mouse.click(x, y)
  await editor.getByRole('heading', { name:'确认添加', exact:true }).and(focused).waitFor()
  await editor.getByRole('button', { name:'上一步', exact:true }).click()
  await editor.getByRole('heading', { name:'添加方式', exact:true }).and(focused).waitFor()
  await nextStep.click()
  await app.setViewportSize({ width: 1440, height: 900 })
  await editor.getByText(/http:\/\/nas\.test\/曲库\//).waitFor()
  assert.equal((await editor.innerText()).includes('fixture-password'), false)
  await editor.getByRole('button', { name:'保存并预览资料包' }).click()
  const incoming = app.getByRole('article', { name:'导入来源' })
  const details = incoming.getByRole('region', { name:'导入详情' })
  await details.getByText(/预计新增 1 首/).waitFor()
  assert.equal(saves[1].startScan, false)
  assert.equal(saves[1].scanEnabled, false)
  assert.equal(saves[1].location, 'http://nas.test/曲库/')
  assert.equal(saves[1].username, 'import-reader')
  assert.equal(saves[1].password, 'fixture-password')
  assert.deepEqual(uploads, [{ id:'source-2',mode:'preview',type:'application/zip',csrf:'csrf' }])
  await details.getByText('目录前缀', { exact:true }).click()
  const prefix = details.getByLabel('添加自己的目录前缀')
  const mapButton = details.getByRole('button', { name:'更新路径预览' })
  const applyButton = details.getByRole('button', { name:'确认导入资料' })
  await prefix.fill('不存在')
  assert.equal(await applyButton.isDisabled(), true)
  await Promise.all([
    app.waitForResponse(response => new URL(response.url()).pathname.endsWith('/import-jobs/job') && response.request().method() === 'GET' && response.ok()),
    mapButton.click(),
  ])
  await incoming.getByRole('alert').filter({ hasText:'没有找到此目录前缀，请核对包内路径' }).waitFor()
  assert.equal(await prefix.inputValue(), '不存在')
  assert.equal(await applyButton.isDisabled(), true)
  await prefix.fill('华语')
  await mapButton.click()
  await incoming.getByRole('button', { name:'查看歌曲', description:'0 首' }).waitFor()
  replaceLatestImport = true
  await applyButton.click()
  await incoming.getByRole('button', { name:'查看歌曲', description:'1 首' }).waitFor({ timeout:3000 })
  await incoming.getByRole('button', { name:'查看', exact:true }).click()
  await incoming.getByRole('alert').filter({ hasText:'差异服务暂不可用' }).waitFor()
  await details.getByRole('button', { name:'查看差异与待处理项' }).click()
  await details.getByText('未找到媒体文件', { exact:true }).waitFor()
  await details.getByRole('button', { name:'显示更多差异' }).click()
  await incoming.getByText('下一页差异暂不可用', { exact:true }).waitFor()
  await details.getByText('未找到媒体文件', { exact:true }).waitFor()
  await details.getByRole('button', { name:'显示更多差异' }).click()
  await details.getByText('媒体大小不符', { exact:true }).waitFor()
  await details.getByText('未找到媒体文件', { exact:true }).waitFor()
  assert.deepEqual(differenceCursors, ['0', '0', '7', '7'])
  assert.equal(await details.getByText('实际差异.mp4', { exact:true }).count(), 1)
  replaceLatestImport = false

  failImportRead = true
  await app.evaluate(() => { location.hash = '/library/media?source=source-2&import=job' })
  await incoming.getByText('导入回执重读暂不可用', { exact:true }).waitFor()
  assert.equal(await incoming.getByRole('button', { name:'确认导入资料' }).count(), 0)
  failImportRead = false
  await incoming.getByRole('button', { name:'重试读取导入任务' }).click()
  await details.getByRole('button', { name:'重试未通过的核验' }).waitFor()
  await app.evaluate(() => { location.hash = '/library/media' })
  await app.waitForURL(url => url.hash === '#/library/media')
  holdImportDifferences = Promise.withResolvers()
  try {
    await Promise.all([
      app.waitForRequest(request => new URL(request.url()).pathname.endsWith('/import-jobs/job/differences')),
      incoming.getByRole('button', { name:'查看', exact:true }).click(),
    ])
    loseUploadReceipt = true
    await incoming.getByLabel('选择资料包', { exact:true }).setInputFiles({ name:'receipt-lost.zip', mimeType:'application/zip', buffer:Buffer.from('fixture ZIP') })
    await incoming.getByRole('button', { name:'预览并调整目录' }).click()
    await incoming.getByText('服务器回执暂未返回', { exact:true }).waitFor()
    await details.getByRole('button', { name:'确认导入资料' }).waitFor()
    assert.equal(await details.getByRole('button', { name:'确认导入资料' }).isEnabled(), true)
    const released = app.waitForResponse(response => new URL(response.url()).pathname.endsWith('/import-jobs/job/differences'))
    holdImportDifferences.resolve()
    await released
  } finally {
    holdImportDifferences.resolve()
    holdImportDifferences = undefined
  }
  assert.equal(await details.getByText('迟到差异.mp4', { exact:true }).count(), 0)
  assert.equal(await incoming.getByRole('button', { name:'重试上传资料包' }).isDisabled(), true)
  await incoming.getByRole('button', { name:'清除上传记录' }).click()
  await incoming.getByText('服务器回执暂未返回', { exact:true }).waitFor({ state:'hidden' })
  await incoming.getByRole('button', { name:'导入来源的更多操作' }).click()
  await incoming.getByRole('button', { name:'维护与设置' }).click()
  await app.getByRole('dialog', { name:'导入来源 · 维护与设置' }).getByRole('button', { name:'移除来源' }).click()
  await app.getByRole('dialog', { name:'移除歌曲来源' }).getByRole('button', { name:'移除', exact:true }).click()
  await app.getByText('来源列表重读暂不可用', { exact:true }).waitFor()
  await incoming.waitFor({ state:'hidden' })
  assert.deepEqual(deletions, ['source-2'])
  failSourceList = false
  await app.getByRole('alert').filter({ hasText:'来源列表重读暂不可用' }).getByRole('button', { name:'重试', exact:true }).click()
  await app.getByText('来源列表重读暂不可用', { exact:true }).waitFor({ state:'hidden' })

  linkedSourcePagination = true
  await app.goto(home + '/admin/#/library/media?source=' + linkedLocal.id)
  const linkedDialog = app.getByRole('dialog', { name:'其他页本地曲库 · 资料管理' })
  const linkedCard = app.getByRole('article', { name:linkedLocal.name, exact:true })
  const linkedMenu = linkedCard.getByRole('button', { name:linkedLocal.name + '的更多操作' })
  await linkedDialog.getByRole('button', { name:'关闭', exact:true }).last().click()
  await linkedDialog.waitFor({ state:'hidden' })
  assert.equal(linkedSourceReads, 1)
  const sourceCards = app.getByRole('region', { name:'歌曲来源' }).getByRole('article')
  assert.equal(await sourceCards.first().and(linkedCard).count(), 1, 'An out-of-page bookmarked source should appear above the current source page')
  await linkedMenu.click()
  await linkedCard.getByRole('button', { name:'扫描歌曲', exact:true }).click()
  await Promise.all([
    app.waitForResponse(response => new URL(response.url()).pathname === base && response.request().method() === 'GET'),
    app.getByRole('dialog', { name:'扫描本地歌曲' }).getByRole('button', { name:'开始扫描' }).click(),
  ])
  await app.getByRole('region', { name:'歌曲来源', busy:false }).waitFor()
  await linkedCard.getByText('扫描完成：4 首，1 首文件名识别不完整', { exact:true }).waitFor()
  assert.equal(await linkedDialog.isVisible(), false)
  assert.equal(await linkedCard.getByRole('button', { name:'查看歌曲' }).isEnabled(), true)
  assert.equal(linkedSourceReads, 2)
  assert.equal(await sourceCards.first().and(linkedCard).count(), 1, 'A bookmarked source should keep its place when scanning reloads the list')
  await linkedMenu.click()
  await linkedCard.getByRole('button', { name:'移除', exact:true }).click()
  await app.getByRole('dialog', { name:'移除歌曲来源' }).getByRole('button', { name:'移除', exact:true }).click()
  await app.waitForURL(url => url.hash === '#/library/media')
  await linkedCard.waitFor({ state:'hidden' })
  assert.equal(linkedSourceRemoved, true)
  assert.equal(linkedSourceReads, 2)

  holdImportUpload = Promise.withResolvers()
  rejectImportUpload = true
  try {
    const uploadCount = uploads.length
    await otherRemote.getByLabel('选择资料包', { exact:true }).setInputFiles({ name:'keyboard-retry.zip', mimeType:'application/zip', buffer:Buffer.from('fixture ZIP') })
    await otherRemote.getByRole('button', { name:'预览并调整目录' }).press('Enter')
    const pendingStatus = otherRemote.getByRole('status').filter({ hasText:'正在上传 keyboard-retry.zip' }).locator('..')
    await pendingStatus.and(app.locator(':focus')).waitFor()
    const pendingFocus = await pendingStatus.elementHandle()
    holdImportUpload.resolve()
    await otherRemote.getByRole('alert').filter({ hasText:'操作失败，请稍后重试' }).waitFor()
    assert.equal(await pendingFocus.evaluate(node => document.activeElement === node), true)
    await app.keyboard.press('Tab')
    const retry = otherRemote.getByRole('button', { name:'重试上传资料包' }).and(app.locator(':focus'))
    await retry.waitFor()
    rejectImportUpload = false
    await retry.press('Enter')
    await otherRemote.getByRole('button', { name:'确认导入资料' }).waitFor()
    assert.deepEqual(uploads.slice(uploadCount).map(upload => [upload.id, upload.mode]), [[otherWebdav.id, 'preview'], [otherWebdav.id, 'preview']])
  } finally {
    rejectImportUpload = false
    holdImportUpload.resolve()
    holdImportUpload = undefined
  }

  loseUploadReceipt = false
  holdImportUpload = Promise.withResolvers()
  const importJobs = base + '/' + webdav.id + '/embedded-metadata/import-jobs'
  try {
    await remote.getByLabel('选择资料包', { exact:true }).setInputFiles({ name:'concurrent-import.zip', mimeType:'application/zip', buffer:Buffer.from('fixture ZIP') })
    await Promise.all([
      app.waitForRequest(request => new URL(request.url()).pathname === importJobs && request.method() === 'POST'),
      remote.getByRole('button', { name:'预览并调整目录' }).click(),
    ])
    const uploading = remote.getByRole('status').filter({ hasText:'正在上传 concurrent-import.zip' })
    await uploading.waitFor()
    failHistoricalImport = true
    await app.evaluate(() => { location.hash = '/library/media?source=remote&import=historical-job' })
    await remote.getByText('指定历史导入任务暂不可读', { exact:true }).waitFor()
    failHistoricalImport = false
    const retryHistory = remote.getByRole('button', { name:'重试读取导入任务' })
    await Promise.all([
      app.waitForResponse(response => new URL(response.url()).pathname === importJobs + '/historical-job' && response.ok()),
      retryHistory.click(),
    ])
    const receipt = remote.getByRole('region', { name:'导入详情' }).getByText(/共享方提示移除了 3 首歌曲/)
    await receipt.waitFor()
    assert.equal(await uploading.isVisible(), true)
    assert.equal(await uploading.getByRole('button', { name:'取消上传' }).isEnabled(), true)
    await Promise.all([
      app.waitForResponse(response => new URL(response.url()).pathname === importJobs && response.request().method() === 'POST'),
      holdImportUpload.resolve(),
    ])
    await uploading.waitFor({ state:'hidden' })
    assert.equal(await receipt.isVisible(), true)
    assert.equal(await remote.getByRole('button', { name:'确认导入资料' }).count(), 0)
    await app.waitForURL(url => url.hash === '#/library/media?source=remote&import=historical-job')
    await app.evaluate(() => history.back())
    await app.waitForURL(url => url.hash === '#/library/media')
    await remote.getByRole('button', { name:'确认导入资料' }).waitFor()
    assert.equal(await receipt.count(), 0)
  } finally {
    holdImportUpload.resolve()
    holdImportUpload = undefined
  }

  await app.setViewportSize({ width:390, height:844 })
  assert.equal(await app.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
  assert.deepEqual(errors, [])
  console.log('PASS React media library: WebDAV credentials, independent status updates, failed-read recovery, local folder wizard, linked source retained after scan, ZIP mapping and historical receipt isolation during upload')
} finally {
  await browser?.close()
  await server.close()
}
