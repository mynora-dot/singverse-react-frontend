import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const entity = '/api/v1/metadata/entities'
const coverId = 'a'.repeat(64)
const titleState = { decision: 'AUTO', status: 'PRESENT', revision: '7', origin: { kind: 'SHARED' } }
const base = { schemaVersion: '1.0', revision: '7', states: { title: titleState } }
const song = {
  ...base, id: 'song-1', type: 'SONG', fields: { title: '正式歌名', artists: ['验收歌手'], referenceDurationMs: 0 },
  states: { ...base.states, aliases: { decision: 'CLEAR', status: 'CLEARED', revision: '7', origin: { kind: 'MANUAL' } } },
}
const targetSong = { ...song, id: 'song-2', fields: { title: '合唱', artists: ['验收歌手'] } }
const makeVariant = (id, parentId, title, kind) => ({ ...base, id, parentId, type: 'VARIANT', fields: { title, kind } })
const variant1 = makeVariant('variant-1', song.id, '录音室', 'AUDIO')
let variant2 = makeVariant('variant-2', song.id, '现场完整版', 'LIVE')
const otherVersion = makeVariant('variant-3', targetSong.id, '其他录音室', 'AUDIO')
const laterVersion = makeVariant('variant-21', targetSong.id, '第 21 个版本', 'LIVE')
const file = { ...base, id: 'media-1', parentId: variant2.id, type: 'MEDIA', fields: { durationMs: 123000 } }
const location = { id: 'location-1', media_id: file.id, source_id: 'source-studio', relative_path: '中文 空格.mkv', state: 'PENDING' }
const splitMedia = { ...file, id: 'split-media', parentId: otherVersion.id }
const splitLocation = { ...location, id: 'split-location', media_id: splitMedia.id, relative_path: '仅应属于新版本.mkv', state: 'PRESENT' }
let laterFile = { ...file, id: 'media-21' }
const laterLocation = { ...location, id: 'location-21', media_id: laterFile.id, source_id: 'source-home', relative_path: '第二页文件.mkv' }
let addedVariant
let movedMedia
let replacementFile
let replacementLocation
let failNextSave = true
let conflictNextEdit = false
let failNextVariantReload = false
let conflictNextBinding = true
let failNextFileReload = false
let conflictNextSplit = true
let pendingSplit
let splitVariant
let failSplitSongRefresh = false
let failNextList = false
let failNextDifferences = false
let failNextCounts = false
let failNextSongDetail = false
let failNextMediaPage = false
let failNextVersionCreate = false
let failNextTargetVersionPage = true
let pendingFirstVariant
let detailRequests = 0
const writes = []
const lists = []
const covers = []
const requests = []
const mediaPages = []
const errors = []
const reply = (route, json, status = 200) => route.fulfill({ status, json })

async function mock(route) {
  const request = route.request()
  const { pathname, searchParams } = new URL(request.url())
  const method = request.method()
  switch (pathname) {
    case '/api/v1/auth/session': return reply(route, { username: 'smoke-admin', defaultPassword: false, mfaEnabled: false, recoveryCodesRemaining: 0 })
    case '/api/v1/auth/csrf': return reply(route, { token: 'fixture-token' })
    case '/api/v1/background-tasks': return reply(route, { items: [], totalElements: 0, activeCount: 0 })
    case '/api/v1/media-sources': return reply(route, { items: [{ id: 'source-home', name: '家中 NAS' }, { id: 'source-studio', name: '录音棚 NAS' }], totalElements: 2 })
    case '/api/v1/media-songs': return reply(route, { items: [], totalElements: 0 })
    case '/api/v1/metadata/statistics':
      if (failNextCounts) { failNextCounts = false; return reply(route, { detail: '全库统计暂不可用' }, 503) }
      return reply(route, { SONG: 2, VARIANT: addedVariant ? 4 : 3, MEDIA: 1 })
    case '/api/v1/songs':
      lists.push(Object.fromEntries(searchParams))
      if (failNextList) { failNextList = false; return reply(route, { detail: '列表重读暂不可用' }, 503) }
      if (searchParams.get('search') === '同名') {
        const later = searchParams.get('page') === '1'
        const document = later ? targetSong : song
        return reply(route, { items: [{ ...document, fields: { title: '同名歌曲', artists: [later ? '另一位歌手' : '验收歌手'] } }], totalElements: 21 })
      }
      if (movedMedia && searchParams.get('sourceId') === 'source-home') {
        return reply(route, { items: searchParams.get('page') === '0' ? [targetSong] : [], totalElements: 1 })
      }
      return reply(route, { items: [song, targetSong], totalElements: 45 })
    case entity:
      requests.push({ path: pathname, body: request.postDataJSON() })
      if (failNextVersionCreate) { failNextVersionCreate = false; return reply(route, { detail: '版本登记暂不可用' }, 503) }
      addedVariant = makeVariant('new-variant', song.id, requests.at(-1).body.fields.title, requests.at(-1).body.fields.kind)
      return reply(route, addedVariant)
    case entity + '/song-1':
      detailRequests++
      if (failNextSongDetail) { failNextSongDetail = false; return reply(route, { detail: '原曲资料重读暂不可用' }, 503) }
      return reply(route, { document: song, children: [variant1, variant2, ...(addedVariant ? [addedVariant] : [])] })
    case entity + '/song-2': {
      const page = Number(searchParams.get('page'))
      if (failSplitSongRefresh) {
        failSplitSongRefresh = false
        return reply(route, { detail: '拆分成功，所属歌曲暂不可重读' }, 503)
      }
      if (page === 1 && failNextTargetVersionPage) {
        failNextTargetVersionPage = false
        return reply(route, { detail: '目标第二页暂不可用' }, 503)
      }
      const children = page === 1 ? [laterVersion] : [otherVersion, ...(splitVariant ? [splitVariant] : [])]
      return reply(route, { document: targetSong, children, childrenPage: { totalElements: splitVariant ? 22 : 21, page, size: 20 } })
    }
    case entity + '/song-1/differences':
      if (failNextDifferences) { failNextDifferences = false; return reply(route, { detail: '这首歌曲的资料差异暂不可用' }, 503) }
      return reply(route, { items: [
        { field_name: 'title', source_key: 'SHARED:new', incoming_json: '"共享曲名"' },
        { field_name: 'artists', source_key: 'PLATFORM:old', incoming_json: '未规范的导入值' },
        { field_name: 'referenceDurationMs', source_key: 'FILE', incoming_json: '205583' },
        { field_name: 'aliases', source_key: 'SHARED:new', incoming_json: 'null' },
        { field_name: 'externalIds', source_key: 'FILE', incoming_json: '{"source":"track-2"}' },
        { field_name: 'legacy', source_key: 'FILE', incoming_json: '<em>旧格式</em>' },
      ] })
    case entity + '/variant-1':
      detailRequests++
      if (pendingFirstVariant) {
        const pending = pendingFirstVariant
        pendingFirstVariant = undefined
        await pending.release.promise
        try { return await reply(route, { document: variant1, children: [] }) }
        finally { pending.finished.resolve() }
      }
      return reply(route, { document: variant1, children: [] })
    case entity + '/variant-2':
      if (method === 'PATCH') {
        const body = request.postDataJSON()
        writes.push(body)
        if (failNextSave) { failNextSave = false; return reply(route, { detail: '连接中断' }, 503) }
        if (conflictNextEdit) {
          conflictNextEdit = false
          failNextVariantReload = true
          variant2 = { ...variant2, revision: '9', fields: { ...variant2.fields, title: '其他窗口已确认的版本', languages: ['粤语'] } }
        }
        if (body.expectedRevision !== variant2.revision) return reply(route, { detail: '资料已变化，请重新加载后确认' }, 409)
        const title = body.operations.find(operation => operation.field === 'title').value
        variant2 = { ...variant2, revision: String(Number(variant2.revision) + 1), fields: { ...variant2.fields, title: writes.length === 2 ? '服务器已订正的版本' : title } }
        return reply(route, variant2)
      }
      detailRequests++
      const page = Number(searchParams.get('page'))
      mediaPages.push(page)
      if (failNextVariantReload) { failNextVariantReload = false; return reply(route, { detail: '最新版本暂不可用' }, 503) }
      if (page === 1 && failNextMediaPage) {
        failNextMediaPage = false
        return reply(route, { detail: '媒体列表重读暂不可用' }, 503)
      }
      const children = page === 0 ? [file, ...(replacementFile ? [replacementFile] : [])] : movedMedia ? [] : [laterFile]
      const locations = page === 0 ? [location, ...(replacementLocation ? [replacementLocation] : [])] : movedMedia ? [] : [laterLocation]
      const totalElements = (movedMedia ? 20 : 21) + Number(Boolean(replacementFile))
      return reply(route, { document: variant2, children, locations, childrenPage: { totalElements, page, size: 20 } })
    case entity + '/media-21': {
      if (method === 'GET') {
        if (failNextFileReload) { failNextFileReload = false; return reply(route, { detail: '最新媒体资料暂不可用' }, 503) }
        return reply(route, { document: laterFile, children: [], locations: [laterLocation] })
      }
      const body = request.postDataJSON()
      requests.push({ path: pathname, body })
      if (body.expectedRevision !== laterFile.revision) return reply(route, { detail: '资料已变化，请重新加载后确认' }, 409)
      movedMedia = { ...laterFile, parentId: body.parentId, revision: '10' }
      failNextList = true
      failNextCounts = true
      failNextSongDetail = true
      return reply(route, movedMedia)
    }
    case entity + '/media-21/location': {
      const body = request.postDataJSON()
      requests.push({ path: pathname, body })
      if (conflictNextBinding) {
        conflictNextBinding = false
        failNextFileReload = true
        laterFile = { ...laterFile, revision: '8' }
        laterLocation.relative_path = '其他窗口已绑定的文件.mkv'
      }
      if (body.expectedRevision !== laterFile.revision) return reply(route, { detail: '资料已变化，请重新加载后确认' }, 409)
      laterFile = { ...laterFile, revision: '9' }
      laterLocation.relative_path = body.relativePath
      failNextMediaPage = true
      return reply(route, { mediaId: laterFile.id, state: 'PENDING' })
    }
    case entity + '/variant-2/split': {
      const body = request.postDataJSON()
      requests.push({ path: pathname, body })
      if (conflictNextSplit) {
        conflictNextSplit = false
        variant2 = { ...variant2, revision: String(Number(variant2.revision) + 1) }
      }
      if (body.expectedRevision !== variant2.revision) return reply(route, { detail: '资料已变化，请重新加载后确认' }, 409)
      await pendingSplit?.promise
      return reply(route, file)
    }
    case entity + '/variant-3':
      return reply(route, { document: otherVersion, children: splitVariant ? [] : [splitMedia], locations: splitVariant ? [] : [splitLocation] })
    case entity + '/variant-3/split': {
      const body = request.postDataJSON()
      assert.deepEqual(body.mediaIds, [splitMedia.id])
      assert.equal(body.expectedRevision, otherVersion.revision)
      splitVariant = { ...base, id: body.requestId, type: 'VARIANT', parentId: targetSong.id, revision: '1', fields: {}, states: {} }
      failSplitSongRefresh = true
      return reply(route, splitVariant, 201)
    }
    case entity + '/' + splitVariant?.id:
      return reply(route, { document: splitVariant, children: [{ ...splitMedia, parentId: splitVariant.id }], locations: [splitLocation] })
    case entity + '/media-1':
    case entity + '/media-1/location':
      requests.push({ path: pathname, body: request.postDataJSON() })
      return reply(route, pathname.endsWith('/location') ? { state: 'PENDING' } : file)
    case entity + '/media-1/replacement': {
      const body = request.postDataJSON()
      requests.push({ path: pathname, body })
      assert.equal(body.expectedRevision, file.revision)
      replacementFile = { ...file, id: body.requestId, revision: '1', fields: {}, states: {} }
      replacementLocation = { ...location, id: 'replacement-location', media_id: replacementFile.id, state: 'PENDING' }
      location.source_id = null
      location.state = 'REPLACED'
      failNextSongDetail = true
      return reply(route, replacementFile, 201)
    }
    case '/api/v1/metadata/assets':
      covers.push(request.postDataBuffer().length)
      return reply(route, { id: coverId, mime: 'image/png' })
    default:
      return reply(route, { detail: '未配置模拟数据' }, 404)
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/v1/**', mock)
  const songsPath = `http://127.0.0.1:${port}/admin/#/library/songs`
  function bookmarkLens(url, lens, anchor) {
    const [query, fragment] = url.hash.slice(1).split('?')[1]?.split('#') ?? []
    const selected = new URLSearchParams(query).getAll('lens')
    return selected.length === 1 && selected[0] === lens && fragment === anchor
  }
  await page.goto(`${songsPath}?lens=songs&lens=formal&search=${encodeURIComponent('合唱')}#formal-result`)
  await page.waitForURL(url => bookmarkLens(url, 'formal', 'formal-result'), { timeout: 2000 })
  await page.getByRole('heading', { name: '歌曲与版本', exact: true }).waitFor()
  await page.goto(`${songsPath}?lens=formal&lens=songs&status=MATCHED#file-result`)
  await page.getByRole('heading', { name: '歌曲', exact: true }).waitFor()
  await page.goto(`${songsPath}/files?lens=formal&lens=formal&status=REVIEW#legacy-files`)
  await page.waitForURL(url => url.hash.startsWith('#/library/songs?') && bookmarkLens(url, 'songs', 'legacy-files'))
  await page.getByRole('heading', { name: '歌曲', exact: true }).waitFor()

  const rawFilters = new URLSearchParams({ lens: 'songs', search: '合唱', sourceId: 'source-home', page: '2' })
  await page.goto(`${songsPath}?${rawFilters}`)
  const historyLength = await page.evaluate(() => history.length)
  const addSource = page.getByRole('link', { name: '添加来源', exact: true })
  await addSource.waitFor()
  assert.equal(await addSource.getAttribute('href'), '#/library/media')
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/songs'),
    page.getByRole('link', { name: '资料管理', exact: true }).click(),
  ])
  rawFilters.set('lens', 'formal')
  await page.waitForURL(url => url.hash === `#/library/songs?${rawFilters}`)
  await page.getByRole('heading', { name: '歌曲与版本', exact: true }).waitFor()
  assert.equal(await page.getByRole('group', { name: '曲库视图' }).count(), 0)
  assert.equal(await page.getByRole('link', { name: '添加或导入歌曲', exact: true }).getAttribute('href'), '#/library/media')
  assert.equal(await page.evaluate(() => history.length), historyLength, 'Switching to the formal lens replaces the current history entry')
  assert.deepEqual(lists.at(-1), { search: '合唱', sourceId: 'source-home', page: '1', size: '20' })
  await page.getByRole('link', { name: '返回歌曲', exact: true }).click()
  rawFilters.set('lens', 'songs')
  await page.waitForURL(url => url.hash === `#/library/songs?${rawFilters}`)
  assert.equal(await page.evaluate(() => history.length), historyLength, 'Returning to file filters keeps the same history entry')

  const legacy = new URLSearchParams([
    ['search', '正式歌名'], ['search', '合唱'],
    ['sourceId', 'source-home'], ['sourceId', 'source-studio'],
    ['page', '2'], ['page', '3'],
  ])
  await page.setViewportSize({ width: 1280, height: 844 })
  await page.goto(`${songsPath}?${legacy}#saved-formal`)
  await page.waitForURL(url => url.hash.includes('lens=formal') && url.hash.endsWith('#saved-formal'))
  await page.getByRole('button', { name: '查看版本与文件' }).first().waitFor()
  assert.deepEqual(lists.at(-1), { search: '', page: '0', size: '20' })
  assert.equal(await page.getByRole('searchbox', { name: '搜索正式歌曲资料' }).inputValue(), '')
  const shellSearch = page.getByRole('searchbox', { name: '在曲库中搜索歌曲或歌手' })
  assert.equal(await shellSearch.inputValue(), '')
  assert.equal(await page.getByLabel('媒体来源', { exact: true }).inputValue(), '')
  await shellSearch.fill('未提交的顶栏检索')
  await page.evaluate(() => { location.hash = '#/library/songs?lens=formal#another-saved-link' })
  await page.waitForURL(url => url.hash.endsWith('#another-saved-link'))
  await page.waitForFunction(() => document.querySelector('input[aria-label="在曲库中搜索歌曲或歌手"]')?.value === '')
  await page.setViewportSize({ width: 390, height: 844 })

  await Promise.all([
    page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === '/api/v1/songs' && url.searchParams.get('sourceId') === 'source-home'
    }),
    page.goto(`${songsPath}?lens=formal&sourceId=source-home`),
  ])
  await page.getByRole('heading', { name: '歌曲与版本' }).waitFor()
  await page.getByText('全库 2 首歌曲 · 3 个版本 · 1 个媒体文件').waitFor()
  await page.getByRole('button', { name: '查看版本与文件' }).first().waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  const calls = lists.length
  const search = page.getByRole('searchbox', { name: '搜索正式歌曲资料' })
  await search.fill('未提交的检索')
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/auth/session'),
    page.evaluate(() => { location.hash += '&returnBatch=batch-id' }),
  ])
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(lists.length, calls)
  assert.equal(await search.inputValue(), '未提交的检索')
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/songs' && new URL(response.url()).searchParams.get('page') === '1'),
    page.evaluate(() => { location.hash += '&page=2' }),
  ])
  assert.equal(await search.inputValue(), '')
  const callsAfterPageChange = lists.length
  await page.getByRole('button', { name: '筛选', exact: true }).click()
  assert.equal(lists.length, callsAfterPageChange)
  await search.fill('演唱者')
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/songs'),
    page.getByRole('button', { name: '搜索', exact: true }).click(),
  ])
  await page.waitForURL(/search=/)
  assert.deepEqual(lists.at(-1), { search: '演唱者', sourceId: 'source-home', page: '0', size: '20' })

  const catalog = page.locator('[aria-label="正式歌曲列表"]')
  const filteredCatalogUrl = page.url()
  failNextList = true
  await catalog.getByRole('button', { name: '搜索', exact: true }).click()
  await catalog.getByText('列表重读暂不可用', { exact: true }).waitFor()
  const inspectDifferences = catalog.getByRole('row').filter({ hasText: '正式歌名' }).getByRole('button', { name: '查看差异' })
  failNextDifferences = true
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/song-1/differences') && response.status() === 503),
    inspectDifferences.click(),
  ])
  const difference = page.getByRole('dialog', { name: '待核对的资料差异' })
  await catalog.getByText('这首歌曲的资料差异暂不可用', { exact: true }).waitFor()
  assert.equal(await catalog.getByText('列表重读暂不可用', { exact: true }).isVisible(), true)
  assert.equal(await difference.isVisible(), false)
  assert.equal(page.url(), filteredCatalogUrl)
  await inspectDifferences.click()
  await difference.getByText('共享曲名').waitFor()
  await difference.getByText('未规范的导入值').waitFor()
  const changeRow = label => difference.getByRole('row').filter({ has: page.getByRole('rowheader', { name: label, exact: true }) })
  assert.deepEqual((await changeRow('曲目参考时长（毫秒）').getByRole('cell').allInnerTexts()).map(value => value.replace(/\n/g, ' ')), ['0', '205583 其他来源'])
  assert.deepEqual((await changeRow('别名').getByRole('cell').allInnerTexts()).map(value => value.replace(/\n/g, ' ')), ['已清空', '清空 共享资料'])
  await changeRow('外部标识').getByText(/"source": "track-2"/).waitFor()
  await changeRow('legacy').getByText('<em>旧格式</em>').waitFor()
  assert.equal(await changeRow('legacy').locator('em').count(), 0)
  await difference.getByRole('button', { name: '订正正式资料' }).click()
  const songEditor = page.getByRole('dialog', { name: '订正正式资料' })
  assert.equal(await songEditor.getByLabel('名称', { exact: true }).inputValue(), '正式歌名')
  await songEditor.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await catalog.getByText('这首歌曲的资料差异暂不可用', { exact: true }).isVisible(), false)
  await catalog.getByRole('button', { name: '重试读取歌曲列表' }).click()
  await catalog.getByText('列表重读暂不可用', { exact: true }).waitFor({ state: 'hidden' })
  assert.equal(page.url(), filteredCatalogUrl)
  assert.deepEqual(lists.at(-1), { search: '演唱者', sourceId: 'source-home', page: '0', size: '20' })
  await page.setViewportSize({ width: 1440, height: 900 })
  const viewVersions = page.getByRole('button', { name: '查看版本与文件' }).first()
  await viewVersions.click()
  const versions = page.getByRole('dialog', { name: '版本与文件' })
  await versions.waitFor()
  await versions.getByText('这个版本尚未关联媒体文件', { exact: true }).waitFor()
  const drawerBounds = await versions.boundingBox()
  assert.ok(drawerBounds.x > 0, 'The desktop drawer leaves space for the backdrop')
  const clickBackdrop = () => page.mouse.click(Math.floor(drawerBounds.x / 2), Math.floor(drawerBounds.height / 2))
  const filteredUrl = page.url()
  const filteredReads = lists.length
  await clickBackdrop()
  await versions.waitFor({ state: 'hidden' })
  await viewVersions.and(page.locator(':focus')).waitFor()
  assert.equal(page.url(), filteredUrl)
  assert.equal(lists.length, filteredReads)

  const firstVariant = { release: Promise.withResolvers(), finished: Promise.withResolvers() }
  pendingFirstVariant = firstVariant
  const select = versions.getByRole('combobox', { name: '选择媒体版本' })
  try {
    await viewVersions.click()
    await versions.getByText('正在读取版本…', { exact: true }).waitFor()
    assert.equal(await select.isEnabled(), true, '读取首个版本时应可切换到另一个版本')
    assert.equal(await versions.getByRole('button', { name: '新增版本' }).isEnabled(), true)
    await select.selectOption('variant-2')
    await versions.getByText('中文 空格.mkv').waitFor()
  } finally { firstVariant.release.resolve() }
  await firstVariant.finished.promise
  assert.equal(await select.inputValue(), 'variant-2')
  await versions.getByText('中文 空格.mkv').waitFor()
  await versions.getByText('实际媒体时长 123 秒').waitFor()
  assert.equal(await versions.getByRole('button', { name: '试听检查' }).isDisabled(), true)

  await versions.getByRole('button', { name: '订正版本资料' }).click()
  const edit = page.getByRole('dialog', { name: '订正版本资料' })
  await edit.getByRole('combobox', { name: '名称保存方式' }).selectOption('SET')
  await edit.getByRole('combobox', { name: '演唱署名保存方式' }).selectOption('CLEAR')
  await edit.getByRole('combobox', { name: '歌词资料保存方式' }).selectOption('RESET')
  await edit.getByLabel('上传正式封面原图').setInputFiles({ name: '原图.png', mimeType: 'image/png', buffer: Buffer.alloc(3 * 1024 * 1024) })
  await edit.getByText('原图已保存，确认资料后采用').waitFor()
  assert.deepEqual(covers, [3 * 1024 * 1024])
  assert.equal(writes.length, 0)
  await edit.getByRole('button', { name: '保存版本资料' }).click()
  await edit.getByText('连接中断').waitFor()
  const reads = detailRequests
  failNextList = true
  await edit.getByRole('button', { name: '保存版本资料' }).click()
  await edit.waitFor({ state: 'hidden' })
  assert.equal(await select.inputValue(), 'variant-2')
  assert.match(await select.locator('option:checked').textContent(), /服务器已订正的版本/)
  assert.equal(detailRequests, reads)
  assert.equal(writes[0].requestId, writes[1].requestId)
  assert.deepEqual(writes[1].operations, [
    { field: 'title', op: 'SET', value: '现场完整版' }, { field: 'artists', op: 'CLEAR' }, { field: 'lyrics', op: 'RESET' },
    { field: 'cover', op: 'SET', value: { assetId: coverId } },
  ])

  async function fileAction(name, path = '中文 空格.mkv') {
    if (await select.inputValue() !== 'variant-2') await select.selectOption('variant-2')
    await versions.getByText(path).waitFor()
    const management = versions.locator('details').filter({ has: page.getByText('管理文件', { exact: true }) })
    if (await management.getAttribute('open') === null) await management.locator('summary').click()
    await management.getByRole('button', { name, exact: true }).click()
  }
  const mediaPagination = versions.getByRole('navigation', { name: '媒体文件分页' })
  await mediaPagination.getByRole('button', { name: '下一页' }).click()
  await versions.getByText('第二页文件.mkv').waitFor()
  await versions.getByRole('button', { name: '订正版本资料' }).click()
  await edit.getByLabel('名称', { exact: true }).fill('本次订正的草稿')
  conflictNextEdit = true
  await edit.getByRole('button', { name: '保存版本资料' }).click()
  await edit.getByText('资料已变化，请重新加载后确认').waitFor()
  assert.equal(await edit.getByRole('button', { name: '保存版本资料' }).isDisabled(), true)
  await edit.getByRole('button', { name: '读取最新资料' }).click()
  await edit.getByText('最新版本暂不可用').waitFor()
  assert.equal(await edit.getByLabel('名称', { exact: true }).inputValue(), '本次订正的草稿')
  await edit.getByRole('button', { name: '读取最新资料' }).click()
  await edit.getByText('已读取最新资料并保留草稿，请核对后保存。').waitFor()
  assert.equal(writes.length, 3)
  assert.equal(await edit.getByLabel('名称', { exact: true }).inputValue(), '本次订正的草稿')
  assert.equal(await edit.getByLabel('语言', { exact: true }).inputValue(), '粤语')
  await edit.getByRole('region', { name: '版本识别' }).getByText('其他窗口已确认的版本', { exact: true }).waitFor()
  await edit.getByRole('button', { name: '保存版本资料' }).click()
  await edit.waitFor({ state: 'hidden' })
  assert.equal(writes.at(-2).expectedRevision, '8')
  assert.equal(writes.at(-1).expectedRevision, '9')
  assert.notEqual(writes.at(-2).requestId, writes.at(-1).requestId)
  assert.deepEqual(writes.at(-1).operations, [{ field: 'title', op: 'SET', value: '本次订正的草稿' }])
  await versions.getByText('第二页文件.mkv').waitFor()
  assert.equal(await select.inputValue(), 'variant-2')

  await fileAction('重新绑定位置', '第二页文件.mkv')
  const bind = page.getByRole('dialog', { name: '重新绑定媒体文件位置' })
  await bind.getByLabel('新的媒体相对路径').fill('新位置/媒体.mkv')
  await bind.getByRole('button', { name: '保存位置' }).click()
  await bind.getByText('资料已变化，请重新加载后确认').waitFor()
  assert.equal(await bind.getByRole('button', { name: '保存位置' }).isDisabled(), true)
  await bind.getByRole('button', { name: '读取最新媒体资料' }).click()
  await bind.getByText('最新媒体资料暂不可用').waitFor()
  await bind.getByRole('button', { name: '读取最新媒体资料' }).click()
  await bind.getByText('当前媒体位置为 家中 NAS / 其他窗口已绑定的文件.mkv。请核对后继续。').waitFor()
  assert.equal(await bind.getByLabel('新的媒体相对路径').inputValue(), '新位置/媒体.mkv')
  assert.equal(requests.filter(write => write.path.endsWith('/media-21/location')).length, 1)
  await bind.getByRole('button', { name: '保存位置' }).click()
  await bind.waitFor({ state: 'hidden' })
  assert.equal(requests.at(-1).body.relativePath, '新位置/媒体.mkv')
  assert.equal(requests.at(-1).body.expectedRevision, '8')
  assert.notEqual(requests.at(-2).body.requestId, requests.at(-1).body.requestId)
  await versions.getByText('媒体列表重读暂不可用').waitFor()
  await versions.getByText('新位置/媒体.mkv').waitFor()
  assert.equal(await select.inputValue(), 'variant-2')
  assert.equal(await versions.getByRole('button', { name: '关联其他版本' }).isDisabled(), true)
  await versions.getByRole('button', { name: '重试读取版本' }).click()
  await versions.getByText('媒体列表重读暂不可用').waitFor({ state: 'hidden' })
  await mediaPagination.getByRole('button', { name: '上一页' }).click()
  await versions.getByText('中文 空格.mkv').waitFor()
  assert.deepEqual(mediaPages.slice(-3), [1, 1, 0])

  await fileAction('拆为新版本')
  await versions.getByText('资料已变化，请重新加载后确认').waitFor()
  assert.equal(await versions.getByRole('button', { name: '拆为新版本' }).isDisabled(), true)
  await versions.getByRole('button', { name: '重试读取版本' }).click()
  pendingSplit = Promise.withResolvers()
  const splitResponse = page.waitForResponse(response => response.url().endsWith('/variant-2/split') && response.ok())
  try {
    await fileAction('拆为新版本')
    await versions.getByRole('button', { name: '关闭', exact: true }).waitFor({ state: 'hidden' })
    await clickBackdrop()
    assert.equal(await versions.isVisible(), true)
  } finally {
    pendingSplit.resolve()
  }
  await splitResponse
  pendingSplit = undefined
  await versions.getByRole('button', { name: '新增版本' }).waitFor()
  assert.deepEqual(requests.at(-1).body.mediaIds, ['media-1'])
  assert.equal(Number(requests.at(-1).body.expectedRevision), Number(requests.at(-2).body.expectedRevision) + 1)
  const addVersion = versions.getByRole('button', { name: '新增版本' })
  await addVersion.click()
  const newVersion = page.getByRole('dialog', { name: '新增媒体版本' })
  const newVersionTitle = newVersion.getByLabel('版本名称')
  const newVersionKind = newVersion.getByLabel('版本类型')
  const cancelVersion = newVersion.getByRole('button', { name: '取消', exact: true })
  const createVersion = newVersion.getByRole('button', { name: '创建版本' })
  const beforeCreate = requests.length
  await newVersionTitle.fill('验收新版本')
  await newVersionKind.selectOption('LIVE')
  await cancelVersion.click()
  await newVersion.waitFor({ state: 'hidden' })
  await addVersion.click()
  assert.equal(await newVersionTitle.inputValue(), '验收新版本')
  assert.equal(await newVersionKind.inputValue(), 'LIVE')
  assert.equal(requests.length, beforeCreate)

  failNextVersionCreate = true
  await createVersion.click()
  await newVersion.getByText('版本登记暂不可用', { exact: true }).waitFor()
  const firstCreate = requests.at(-1).body
  await page.keyboard.press('Escape')
  await newVersion.waitFor({ state: 'hidden' })
  await addVersion.click()
  assert.equal(await newVersionTitle.inputValue(), '验收新版本')
  assert.equal(await newVersionKind.inputValue(), 'LIVE')
  await createVersion.click()
  await newVersion.waitFor({ state: 'hidden' })
  await select.locator('option').filter({ hasText: '验收新版本' }).waitFor({ state: 'attached' })
  assert.deepEqual(requests.at(-1).body.fields, { title: '验收新版本', kind: 'LIVE' })
  assert.equal(requests.at(-1).body.requestId, firstCreate.requestId)
  await addVersion.click()
  assert.equal(await newVersionTitle.inputValue(), '')
  assert.equal(await newVersionKind.inputValue(), 'LIVE')
  assert.equal(await createVersion.isDisabled(), true)
  await cancelVersion.click()
  await newVersion.waitFor({ state: 'hidden' })

  await versions.getByRole('button', { name: '关闭' }).click()
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/songs' && new URL(response.url()).searchParams.get('page') === '1'),
    page.evaluate(() => { location.hash += '&page=2&returnBatch=keep-me' }),
  ])
  await search.fill('关联期间未提交的搜索')
  await page.getByRole('button', { name: '查看版本与文件' }).first().click()
  await select.selectOption('variant-2')
  await mediaPagination.getByRole('button', { name: '下一页' }).click()
  await fileAction('关联其他版本', '新位置/媒体.mkv')
  const move = page.getByRole('dialog', { name: '关联媒体版本' })
  await move.getByLabel('目标歌曲', { exact: true }).selectOption('song-2')
  await move.getByLabel('目标版本', { exact: true }).selectOption('variant-3')
  const targetSearch = move.getByLabel('搜索目标歌曲')
  const saveAssociation = move.getByRole('button', { name: '保存关联' })
  const ime = await page.context().newCDPSession(page)
  await targetSearch.focus()
  const priorSearches = lists.length
  for (const text of ['tong', '同']) {
    await ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    assert.equal(await targetSearch.inputValue(), text)
    await setTimeout(300)
    assert.equal(lists.length, priorSearches, 'Uncommitted composition should not search the catalog')
  }
  await ime.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  assert.equal(await targetSearch.inputValue(), '')
  assert.equal(await move.getByLabel('目标歌曲', { exact: true }).inputValue(), 'song-2')
  assert.equal(await move.getByLabel('目标版本', { exact: true }).inputValue(), 'variant-3')
  assert.equal(await saveAssociation.isEnabled(), true)
  const priorWrites = requests.length
  await targetSearch.press('Enter')
  await ime.send('Input.imeSetComposition', { text: 'tongming', selectionStart: 8, selectionEnd: 8 })
  await Promise.all([
    page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === '/api/v1/songs' && url.searchParams.get('search') === '同名'
    }),
    ime.send('Input.insertText', { text: '同名' }),
  ])
  await ime.detach()
  assert.deepEqual(lists.slice(priorSearches).map(query => query.search), ['同名'])
  assert.equal(requests.length, priorWrites, 'Enter in the search field should not move the file')
  assert.equal(await saveAssociation.isDisabled(), true)
  assert.equal(await move.getByLabel('目标版本', { exact: true }).inputValue(), '')
  await move.getByRole('navigation', { name: '目标歌曲分页' }).getByRole('button', { name: '下一页' }).click()
  await move.getByLabel('目标歌曲', { exact: true }).selectOption({ label: '同名歌曲 · 另一位歌手' })
  await move.getByRole('navigation', { name: '目标版本分页' }).getByRole('button', { name: '下一页' }).click()
  await move.getByText('目标第二页暂不可用').waitFor()
  await move.getByRole('button', { name: '重试读取目标版本' }).click()
  await move.getByLabel('目标版本', { exact: true }).selectOption('variant-21')
  await saveAssociation.click()
  await move.waitFor({ state: 'hidden' })
  assert.equal(requests.at(-1).body.parentId, 'variant-21')
  await versions.getByText('原曲资料重读暂不可用').waitFor()
  assert.equal(await select.inputValue(), 'variant-2')
  await versions.getByText('新位置/媒体.mkv').waitFor({ state: 'hidden' })
  await versions.getByRole('button', { name: '重试读取歌曲', exact: true }).click()
  await versions.getByText('中文 空格.mkv').waitFor()
  assert.deepEqual(mediaPages.slice(-2), [1, 0])
  await versions.getByRole('button', { name: '关闭' }).click()

  await page.getByText('已调整媒体版本关联').waitFor()
  await page.getByText('列表重读暂不可用').waitFor()
  await page.getByText('全库统计暂不可用').waitFor()
  assert.equal(await search.inputValue(), '关联期间未提交的搜索')
  const filteredList = page.getByRole('table', { name: '歌曲与版本' })
  await page.getByRole('button', { name: '重试读取歌曲列表' }).click()
  await page.waitForURL(url => !new URLSearchParams(url.hash.split('?')[1]).has('page'))
  await filteredList.getByRole('button', { name: '合唱', exact: true }).waitFor()
  assert.equal(await filteredList.getByRole('button', { name: '正式歌名', exact: true }).count(), 0)
  const finalQuery = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
  assert.equal(finalQuery.get('search'), '演唱者')
  assert.equal(finalQuery.get('sourceId'), 'source-home')
  assert.equal(finalQuery.get('returnBatch'), 'keep-me')
  assert.deepEqual(lists.slice(-3).map(item => [item.search, item.sourceId, item.page]), [
    ['演唱者', 'source-home', '1'], ['演唱者', 'source-home', '1'], ['演唱者', 'source-home', '0'],
  ])
  await page.getByRole('button', { name: '重试全库统计' }).click()
  await page.getByText('全库统计暂不可用').waitFor({ state: 'hidden' })

  await page.goto(`http://127.0.0.1:${port}/admin/#/library/songs?lens=formal`)
  location.state = 'PRESENT'
  await page.getByRole('button', { name: '正式歌名', exact: true }).click()
  await fileAction('文件内容已替换')
  const replace = page.getByRole('dialog', { name: '确认文件内容变更' })
  const replacedMedia = versions.getByRole('article').filter({ hasText: '实际媒体时长 123 秒' })
  await replace.getByRole('button', { name: '登记新媒体' }).click()
  await replace.waitFor({ state: 'hidden' })
  assert.match(requests.at(-1).path, /\/replacement$/)
  await versions.getByText('原曲资料重读暂不可用').waitFor()
  assert.equal(await replacedMedia.getByText('目录已核对', { exact: true }).count(), 0)
  await replacedMedia.getByText('文件已替换', { exact: true }).waitFor()
  await replacedMedia.getByText('位置已解绑', { exact: true }).waitFor()
  assert.equal(await replacedMedia.getByRole('button', { name: '试听检查' }).isDisabled(), true)
  await versions.getByRole('button', { name: '重试读取歌曲', exact: true }).click()
  const replacement = versions.getByRole('article').filter({ has: page.locator(`a[href*="reviewSongId=${replacementFile.id}"]`) })
  await replacement.getByText('待核对媒体路径', { exact: true }).waitFor()
  await replacement.getByText('中文 空格.mkv', { exact: true }).waitFor()
  await replacedMedia.getByText('文件已替换', { exact: true }).waitFor()

  await versions.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '合唱', exact: true }).click()
  const splitRow = versions.getByRole('article').filter({ hasText: splitLocation.relative_path })
  await splitRow.getByText('目录已核对', { exact: true }).waitFor()
  await splitRow.getByText('管理文件', { exact: true }).click()
  await splitRow.getByRole('button', { name: '拆为新版本', exact: true }).click()
  await versions.getByText('拆分成功，所属歌曲暂不可重读').waitFor()
  assert.equal(await select.inputValue(), otherVersion.id)
  assert.equal(await splitRow.count(), 0, 'An acknowledged split must remove the old relationship even if the next read fails')
  await versions.getByRole('button', { name: '重试读取歌曲', exact: true }).click()
  await versions.getByText('这个版本尚未关联媒体文件').waitFor()
  await select.selectOption(splitVariant.id)
  await splitRow.getByText('目录已核对', { exact: true }).waitFor()
  await splitRow.getByText('实际媒体时长 123 秒', { exact: true }).waitFor()
  await splitRow.getByText('录音棚 NAS', { exact: true }).waitFor()

  assert.deepEqual(errors, [])
  console.log('OK formal library: query and counts, revision/cover editor, independent list and difference recovery, pending playback guard, version creation, file moves and replacement state after confirmation')
} finally {
  await browser?.close()
  await vite.close()
}
