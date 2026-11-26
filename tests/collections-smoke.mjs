import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const songs = [
  { id: 'library-1', title: '因为爱情', artists: ['陈奕迅', '王菲'], album: '电影原声', sourceName: '家庭曲库', relativePath: '爱情/录音室.mp3', durationMs: 215000, version: 'ORIGINAL' },
  { id: 'library-2', title: '因为爱情', artists: ['陈奕迅', '王菲'], album: '现场专辑', sourceName: '演唱会', relativePath: '现场/因为爱情.mp3', durationMs: 248000, version: 'LIVE' },
]
let playlistCoverVersion = 'a'.repeat(64)
const playlistCoverPath = id => `/api/v1/metadata/songs/${id}/cover`
const favorite = (song, available = true) => ({ ...song, available, addedAt: '2026-11-25T01:00:00Z' })
const createPlaylist = (name, songIds, extra = {}) => ({
  id: 'home-music', revision: 4, name, description: '', songIds, count: songIds.length, missingCount: 0,
  songs: songIds.map(id => ({
    ...songs.find(song => song.id === id),
    coverPath: playlistCoverPath(id),
    coverVersion: id === songs[0].id ? playlistCoverVersion : undefined,
  })), ...extra,
})

let selectedFavorites = [
  { ...favorite(songs[0]), coverVersion: 'previous-cover' },
  favorite({ id: 'missing', title: '已经移除的歌', artists: [] }, false),
]
const favoriteCover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64')
const missingFavoriteSong = '部分歌曲已不在曲库，请刷新后重试'
let favoriteLibrary = songs
let heldFavoriteRead
let currentPlaylist = createPlaylist('聚会歌单', [songs[1].id])
let extraPlaylists = []
let failFavoritesList = false
let failedFavoritePage
let failedCandidatePage
let failFavoriteMutation = true
let failPlaylistCreate = true
let playlistListError = ''
let playlistListErrorPage
let failPlaylistDetail = false
let heldPlaylistDetail
let heldPlaylistModels
let enablePlaylistModel = true
const playlistModelError = '模型服务暂不可读'
let failPlaylistGeneration = false
let heldPlaylistGeneration
let playlistDeleted = false
const playlistCreates = []
const playlistUpdates = []
const playlistPickerPages = []
let playlistPickerTotal = 42
let failPlaylistPickerFirstPage = false
const favoriteUpdates = []
const removals = []
let aiRequests = 0
const unanswered = []
const browserErrors = []

function reply(route, data, status = 200) {
  return route.fulfill({ status, json: data })
}

async function mock(route) {
  const request = route.request()
  const { pathname, searchParams } = new URL(request.url())
  const method = request.method()
  switch (pathname) {
    case '/api/v1/auth/session': return reply(route, { username: 'smoke-admin', defaultPassword: false, mfaEnabled: false, recoveryCodesRemaining: 0 })
    case '/api/v1/auth/csrf': return reply(route, { token: 'fixture-token' })
    case '/api/v1/admin/overview': return reply(route, {})
    case '/api/v1/compute/status': return reply(route, {})
    case '/api/v1/background-tasks': return reply(route, { items: [], totalElements: 0, activeCount: 0 })
    case '/api/v1/ai/features': return reply(route, [])
    case '/api/v1/ai/models':
      if (heldPlaylistModels) {
        await heldPlaylistModels.promise
        return reply(route, { detail: playlistModelError }, 503)
      }
      return reply(route, [{ id: 'model-playlist', name: '本机模型', enabled: enablePlaylistModel }])
    case '/api/v1/favorites/ids': return reply(route, { songIds: selectedFavorites.map(song => song.id), revision: 1 })
    case '/api/v1/metadata/songs/library-1/cover':
      return ['new-cover', playlistCoverVersion].includes(searchParams.get('v'))
        ? route.fulfill({ contentType: 'image/png', body: favoriteCover })
        : reply(route, { detail: '暂无歌曲封面' }, 404)
    case '/api/v1/metadata/songs/library-2/cover':
      return searchParams.has('v') ? reply(route, { detail: '暂无歌曲封面' }, 404) : route.fulfill({ contentType: 'image/png', body: favoriteCover })
    case '/api/v1/media-songs': {
      const page = Number(searchParams.get('page'))
      playlistPickerPages.push(page)
      if (page === 0 && failPlaylistPickerFirstPage) return reply(route, { detail: '退回第一页后暂时无法读取可选歌曲' }, 503)
      const items = page === 0 && playlistPickerTotal > 0 ? songs.slice(0, 1) : page === 2 && playlistPickerTotal > 40 ? songs.slice(1) : []
      return reply(route, { items: items.map(song => ({
        ...song, result: { title: song.title, artists: song.artists },
        metadata: { fields: ['album', 'cover'], track: { album: song.album, coverUrl: song.id === songs[0].id ? 'asset:' + playlistCoverVersion : 'https://legacy.example/cover.jpg' }, media: { durationMs: song.durationMs }, variant: { kind: song.version } },
      })), page, size: 20, totalElements: playlistPickerTotal })
    }
    case '/api/v1/mobile/library/songs': {
      const page = Number(searchParams.get('page'))
      if (page === failedCandidatePage) return reply(route, { detail: '退回第一页后暂时无法读取备选歌曲' }, 503)
      const q = searchParams.get('q')
      const matches = q ? favoriteLibrary.filter(song => [song.title, ...song.artists].some(field => field.includes(q))) : favoriteLibrary
      const items = matches.slice(page * 20, page * 20 + 20).map(song => favorite(song))
      return reply(route, { items, totalElements: matches.length })
    }
    case '/api/v1/favorites': {
      if (method === 'GET') {
        if (heldFavoriteRead) {
          const waiting = heldFavoriteRead
          heldFavoriteRead = undefined
          await waiting.promise
          return reply(route, { detail: '保存后收藏暂时不可读' }, 503)
        }
        if (failFavoritesList) return reply(route, { detail: '网络中断' }, 503)
        const q = searchParams.get('q')
        let found = q ? selectedFavorites.filter(song => [song.title, ...song.artists].some(field => field.includes(q))) : selectedFavorites
        if (searchParams.get('availability') === 'AVAILABLE') found = found.filter(song => song.available)
        const page = Number(searchParams.get('page'))
        if (page === failedFavoritePage) return reply(route, { detail: '退回有效页后暂时无法读取收藏' }, 503)
        return reply(route, { items: found.slice(page * 20, page * 20 + 20), page, size: 20, totalElements: found.length, totalFavorites: selectedFavorites.length, revision: 1 })
      }
      const body = request.postDataJSON()
      favoriteUpdates.push(body)
      if (failFavoriteMutation) {
        failFavoriteMutation = false
        return reply(route, { detail: '写入暂时失败' }, 503)
      }
      if (body.selected) {
        const existing = new Set(selectedFavorites.map(song => song.id))
        const additions = body.songIds.filter(id => !existing.has(id)).map(id => favoriteLibrary.find(song => song.id === id))
        if (additions.some(song => !song)) return reply(route, { detail: missingFavoriteSong }, 409)
        selectedFavorites.push(...additions.map(song => favorite(song)))
      } else selectedFavorites = selectedFavorites.filter(song => !body.songIds.includes(song.id))
      return reply(route, { songIds: selectedFavorites.map(song => song.id), revision: 2 })
    }
    case '/api/v1/playlists':
      if (method === 'GET') {
        const page = Number(searchParams.get('page'))
        if (playlistListError && (playlistListErrorPage === undefined || page === playlistListErrorPage)) {
          return reply(route, { detail: playlistListError }, 503)
        }
        const query = searchParams.get('q') ?? ''
        const size = Number(searchParams.get('size'))
        const offset = page * size
        const found = playlistDeleted ? [] : [currentPlaylist, ...extraPlaylists].filter(item => [item.name, item.description].some(value => value.includes(query)))
        return reply(route, { items: found.slice(offset, offset + size), totalElements: found.length })
      }
      playlistCreates.push(request.postDataJSON())
      if (failPlaylistCreate) {
        failPlaylistCreate = false
        return reply(route, { detail: '保存暂时失败' }, 503)
      }
      currentPlaylist = createPlaylist(playlistCreates.at(-1).name, playlistCreates.at(-1).songIds, { revision: 5 })
      return reply(route, currentPlaylist)
    case '/api/v1/playlists/home-music':
      if (method === 'DELETE') {
        removals.push(searchParams.get('revision'))
        if (Number(removals.at(-1)) !== currentPlaylist.revision) return reply(route, { detail: '内容已变化，请刷新后重试' }, 409)
        playlistDeleted = true
        return reply(route, {})
      }
      if (method === 'PUT') {
        const update = request.postDataJSON()
        playlistUpdates.push(update)
        if (update.revision !== currentPlaylist.revision) return reply(route, { detail: '内容已变化，请刷新后重试' }, 409)
        currentPlaylist = createPlaylist(update.name, update.songIds, { revision: update.revision + 1, description: update.description })
        return reply(route, currentPlaylist)
      }
      if (failPlaylistDetail) {
        failPlaylistDetail = false
        return reply(route, { detail: '编辑前歌单暂时不可读' }, 503)
      }
      if (heldPlaylistDetail) await heldPlaylistDetail.promise
      return reply(route, currentPlaylist)
    case '/api/v1/playlists/generate':
      aiRequests++
      assert.equal(request.postDataJSON().modelServiceId, 'model-playlist')
      if (failPlaylistGeneration) {
        failPlaylistGeneration = false
        return reply(route, { detail: 'AI 连接或结构化结果解析失败' }, 502)
      }
      if (heldPlaylistGeneration) await heldPlaylistGeneration.promise
      return reply(route, { ...createPlaylist('AI 聚会', [songs[1].id]), candidateCount: 2, libraryCount: 2 })
    default:
      if (/^\/api\/v1\/metadata\/songs\/[^/]+\/cover$/.test(pathname)) return reply(route, { detail: '暂无歌曲封面' }, 404)
      unanswered.push(pathname)
      return reply(route, { detail: '未配置模拟数据' }, 404)
  }
}

async function verifySearch(page, scope, { label, submit, endpoint, parameter = 'q', query }) {
  const input = scope.getByRole('searchbox', { name: label })
  const requests = []
  function searchValue(request) {
    const { pathname, searchParams } = new URL(request.url())
    if (request.method() === 'GET' && pathname === endpoint) return searchParams.get(parameter) ?? ''
  }
  function noteRequest(request) {
    const value = searchValue(request)
    if (value !== undefined) requests.push(value)
  }
  page.on('request', noteRequest)
  try {
    await input.fill(query)
    await Promise.all([
      page.waitForResponse(response => searchValue(response.request()) === query),
      scope.getByRole('button', { name: submit, exact: true }).click(),
    ])
    await input.fill('')
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.deepEqual(requests, [query])
    await input.fill(query)
    await Promise.all([
      page.waitForResponse(response => searchValue(response.request()) === ''),
      scope.getByRole('button', { name: '清除搜索', exact: true }).click(),
    ])
    assert.equal(await input.inputValue(), '')
    assert.equal(await input.evaluate(node => node === document.activeElement), true)
  } finally { page.off('request', noteRequest) }
}

async function verifyFivePageJumps(pagination, readPage, afterForwardJump) {
  for (const [name, index] of [['向后跳 5 页', 5], ['向前跳 5 页', 0]]) {
    await Promise.all([
      readPage(String(index)),
      pagination.getByRole('button', { name, exact: true }).click({ timeout: 2000 }),
    ])
    await pagination.getByRole('button', { name: `第 ${index + 1} 页`, exact: true })
      .and(pagination.locator('[aria-current="page"]')).waitFor()
    if (index === 5) await afterForwardJump?.()
  }
  assert.equal(await pagination.getByRole('button', { name: /^第 \d+ 页$/ }).count(), 7)
}

async function testFavorites(page, origin) {
  await page.goto(`${origin}/admin/#/library/favorites`)
  await page.getByRole('heading', { name: '收藏管理' }).waitFor()
  const sharedSong = page.getByRole('button', { name: '查看 因为爱情 的详情', exact: true })
  const unavailableSong = page.getByRole('button', { name: '查看 已经移除的歌 的详情', exact: true })
  await sharedSong.waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await sharedSong.getByText('电影原声', { exact: true }).isVisible(), true)
  assert.equal(await unavailableSong.getByText('专辑未知', { exact: true }).isVisible(), true)
  for (const row of [sharedSong, unavailableSong]) {
    const date = row.locator('time')
    assert.equal(await date.isVisible(), true)
    assert.equal(await date.getAttribute('datetime'), '2026-11-25T01:00:00Z')
    assert.equal(await date.evaluate(node => node.textContent === new Date(node.dateTime).toLocaleDateString('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit',
    })), true)
  }
  for (const row of [sharedSong, unavailableSong]) {
    assert.equal(await row.locator('..').locator('time:visible').count(), 1, 'A narrow favorite row must show one date')
  }
  await page.getByRole('button', { name: '批量管理' }).click()
  const all = page.getByRole('checkbox', { name: '选择当前页全部收藏' })
  const rowCheckbox = page.getByRole('checkbox', { name: '选择 因为爱情', exact: true })
  async function clickCheckboxEdge(checkbox) {
    const target = await checkbox.locator('..').boundingBox()
    assert.ok(target && target.width >= 44 && target.height >= 44)
    await page.mouse.click(target.x + 5, target.y + target.height / 2)
  }
  await clickCheckboxEdge(all)
  assert.equal(await rowCheckbox.isChecked(), true, 'The edge of the select-all checkbox must select the whole page')
  await clickCheckboxEdge(rowCheckbox)
  assert.equal(await rowCheckbox.isChecked(), false, 'The edge of the song checkbox must toggle the row')
  assert.equal(await all.evaluate(input => input.indeterminate), true)
  await rowCheckbox.press('Space')
  assert.equal(await all.isChecked(), true, 'Keyboard toggle must still select the song')
  await page.getByRole('button', { name: '完成', exact: true }).click()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.equal(await sharedSong.locator('time').isVisible(), false)
  await sharedSong.locator('..').locator(':scope > time').waitFor()
  await unavailableSong.click()
  let dialog = page.getByRole('dialog')
  await dialog.getByText('暂不可用，仍可取消收藏').waitFor()
  assert.equal(await dialog.getByRole('img', { name: '暂无歌曲封面' }).count(), 1)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })

  await sharedSong.getByRole('img', { name: '暂无歌曲封面' }).waitFor()
  selectedFavorites[0] = { ...selectedFavorites[0], coverVersion: 'new-cover' }
  await page.getByRole('button', { name: '刷新收藏' }).click()
  const revisedCover = sharedSong.getByRole('img', { name: '因为爱情的封面' })
  await revisedCover.waitFor()
  assert.match(await revisedCover.getAttribute('src'), /variant=thumbnail&v=new-cover$/)

  const search = page.getByRole('searchbox', { name: '搜索收藏' })
  const favoriteRead = index => page.waitForResponse(response => {
    const url = new URL(response.url())
    return response.request().method() === 'GET' && url.pathname === '/api/v1/favorites' && url.searchParams.get('page') === index
  })
  await search.fill('  已经移除的歌  ')
  failFavoritesList = true
  const [failedRead] = await Promise.all([favoriteRead('0'), page.getByRole('button', { name: '刷新收藏' }).click()])
  assert.equal(new URL(failedRead.url()).searchParams.get('q'), '已经移除的歌', 'Refresh should use the keyword currently in the search field')
  await page.getByText('当前显示上次成功读取的内容。').waitFor()
  assert.equal(await page.getByRole('button', { name: '查看 已经移除的歌 的详情' }).count(), 1)
  failFavoritesList = false
  await search.fill('  因为爱情  ')
  const [retriedRead] = await Promise.all([favoriteRead('0'), page.getByRole('button', { name: '重新读取' }).click()])
  assert.equal(new URL(retriedRead.url()).searchParams.get('q'), '因为爱情')
  await page.getByText('当前显示上次成功读取的内容。').waitFor({ state: 'hidden' })
  await page.getByText('找到 1 首', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '查看 已经移除的歌 的详情' }).count(), 0)
  await verifySearch(page, page, { label: '搜索收藏', submit: '搜索', endpoint: '/api/v1/favorites', query: '因为爱情' })

  await page.getByRole('combobox', { name: '收藏可用状态' }).selectOption('AVAILABLE')
  await page.getByRole('button', { name: '查看 已经移除的歌 的详情' }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '批量管理' }).click()
  await page.getByRole('checkbox', { name: '选择当前页全部收藏' }).check()
  await page.getByRole('button', { name: '取消所选收藏' }).click()
  dialog = page.getByRole('dialog', { name: '取消这首收藏？' })
  await dialog.getByRole('button', { name: '确认取消' }).click()
  await dialog.getByText('写入暂时失败').waitFor()
  await dialog.getByRole('button', { name: '确认取消' }).click()
  await page.getByText('已取消 1 首收藏').waitFor()
  assert.deepEqual(favoriteUpdates.slice(0, 2), Array.from({ length: 2 }, () => ({ songIds: ['library-1'], selected: false })))

  await page.getByRole('button', { name: '添加歌曲', exact: true }).click()
  dialog = page.getByRole('dialog', { name: '添加收藏歌曲' })
  const choice = dialog.getByRole('checkbox', { name: '添加 因为爱情' }).nth(1)
  await choice.waitFor()
  await verifySearch(page, dialog, { label: '搜索曲库', submit: '搜索', endpoint: '/api/v1/mobile/library/songs', query: '因为爱情' })
  await choice.check()
  await dialog.getByRole('button', { name: '添加所选' }).click()
  await page.getByText('已添加 1 首收藏').waitFor()
  assert.deepEqual(favoriteUpdates.at(-1), { songIds: ['library-2'], selected: true })

  const add = page.getByRole('button', { name: '添加歌曲', exact: true })
  await add.and(page.locator(':enabled')).waitFor()
  const pagination = page.getByRole('navigation', { name: '收藏分页' })
  const initialFavorites = selectedFavorites
  selectedFavorites = [...initialFavorites, ...Array.from({ length: 160 }, (_, i) => favorite({
    id: `favorite-jump-${i + 1}`, title: `远页收藏 ${i + 1}`, artists: ['分页歌手'],
  }))]
  await page.getByRole('button', { name: '刷新收藏' }).click()
  await page.getByRole('button', { name: '查看 远页收藏 1 的详情', exact: true }).waitFor()
  await verifyFivePageJumps(pagination, favoriteRead)
  selectedFavorites = initialFavorites
  selectedFavorites.push(...Array.from({ length: 40 }, (_, i) => favorite({
    id: 'favorite-page-' + (i + 1), title: '分页收藏 ' + (i + 1), artists: ['另一客户端'],
  })))
  await search.fill('  另一客户端  ')
  const [foregroundRead] = await Promise.all([favoriteRead('0'), page.evaluate(() => window.dispatchEvent(new Event('focus')))])
  assert.equal(new URL(foregroundRead.url()).searchParams.get('q'), '另一客户端')
  await search.fill('  分页收藏  ')
  const [nextPageRead] = await Promise.all([favoriteRead('1'), pagination.getByRole('button', { name: '第 2 页', exact: true }).click()])
  assert.equal(new URL(nextPageRead.url()).searchParams.get('q'), '分页收藏')
  await page.getByRole('button', { name: '查看 分页收藏 21 的详情', exact: true }).waitFor()
  await page.getByRole('button', { name: '清除搜索', exact: true }).click()
  await pagination.getByRole('button', { name: '第 3 页', exact: true }).click()
  const removeLast = page.getByRole('button', { name: '取消收藏 分页收藏 40', exact: true })
  await removeLast.waitFor()
  await search.fill('  另一客户端  ')
  await removeLast.click()
  dialog = page.getByRole('dialog', { name: '取消这首收藏？' })
  const waitForReread = Promise.withResolvers()
  heldFavoriteRead = waitForReread
  try {
    const [reread] = await Promise.all([
      page.waitForRequest(request => request.method() === 'GET' && new URL(request.url()).pathname === '/api/v1/favorites'),
      dialog.getByRole('button', { name: '确认取消' }).click(),
    ])
    assert.equal(new URL(reread.url()).searchParams.get('q'), '另一客户端')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await add.isDisabled(), true)
  } finally {
    waitForReread.resolve()
  }
  await page.getByText('收藏读取失败：保存后收藏暂时不可读').waitFor()
  assert.equal(await removeLast.isDisabled(), true)
  await page.getByRole('button', { name: '完成', exact: true }).click()
  const retryFavorites = page.getByRole('button', { name: '重新读取', exact: true })
  failedFavoritePage = 1
  try {
    const [outOfRange, fallback] = await Promise.all([favoriteRead('2'), favoriteRead('1'), retryFavorites.click()])
    assert.equal((await outOfRange.json()).totalElements, 39)
    assert.equal(fallback.status(), 503)
    await page.getByText('收藏读取失败：退回有效页后暂时无法读取收藏').waitFor()
    assert.equal(await removeLast.count(), 0, 'The last read should clear a removed favorite from an out-of-range page')
    await page.getByText('找到 39 首', { exact: true }).waitFor()
    await pagination.getByRole('button', { name: '第 2 页', exact: true }).and(page.locator('[aria-current="page"]')).waitFor()
    assert.equal(await pagination.getByRole('button', { name: '第 3 页', exact: true }).count(), 0)
  } finally { failedFavoritePage = undefined }
  await Promise.all([favoriteRead('1'), retryFavorites.click()])
  await pagination.getByRole('button', { name: '第 2 页', exact: true }).and(page.locator('[aria-current="page"]')).waitFor()
  assert.equal(await pagination.getByRole('button', { name: '第 3 页', exact: true }).count(), 0)
  assert.equal(await removeLast.count(), 0)
  await page.getByRole('button', { name: '清除搜索', exact: true }).click()

  favoriteLibrary = [...songs, ...Array.from({ length: 160 }, (_, i) => ({
    id: 'candidate-page-' + (i + 1), title: '候选歌曲 ' + (i + 1), artists: ['分页歌手'],
  }))]
  await add.click()
  dialog = page.getByRole('dialog', { name: '添加收藏歌曲' })
  const firstCandidate = dialog.getByRole('checkbox', { name: '添加 候选歌曲 1', exact: true })
  await firstCandidate.check()
  const candidateRead = index => page.waitForResponse(response => {
    const url = new URL(response.url())
    return response.request().method() === 'GET' && url.pathname === '/api/v1/mobile/library/songs' && url.searchParams.get('page') === index
  })
  const candidatePagination = dialog.getByRole('navigation', { name: '添加收藏分页' })
  await verifyFivePageJumps(candidatePagination, candidateRead, () => dialog.getByText('已选 1 / 500 首', { exact: true }).waitFor())
  await firstCandidate.waitFor()
  assert.equal(await firstCandidate.isChecked(), true)
  const candidateSearch = page.getByRole('searchbox', { name: '搜索曲库' })
  await candidateSearch.fill('  候选歌曲 40  ')
  failedCandidatePage = 0
  try {
    const [outOfRange, fallback] = await Promise.all([candidateRead('2'), candidateRead('0'),
      candidatePagination.getByRole('button', { name: '第 3 页', exact: true }).click(),
    ])
    assert.equal(new URL(outOfRange.url()).searchParams.get('q'), '候选歌曲 40')
    assert.deepEqual(await outOfRange.json(), { items: [], totalElements: 1 })
    assert.equal(fallback.status(), 503)
    await dialog.getByText('退回第一页后暂时无法读取备选歌曲', { exact: true }).waitFor()
    assert.equal(await firstCandidate.count(), 0, 'The last read should clear cards from the previous candidate query')
    assert.equal(await candidatePagination.count(), 0)
    await dialog.getByText('已选 1 / 500 首', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: '添加所选', exact: true }).isDisabled(), true)
  } finally { failedCandidatePage = undefined }
  await Promise.all([candidateRead('0'), dialog.getByRole('button', { name: '重新读取备选歌曲', exact: true }).click()])
  await dialog.getByRole('checkbox', { name: '添加 候选歌曲 40', exact: true }).check()
  assert.equal(await dialog.getByRole('navigation', { name: '添加收藏分页' }).count(), 0)
  await dialog.getByText('已选 2 / 500 首', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '添加所选' }).click()
  await page.getByText('已添加 2 首收藏').waitFor()
  assert.deepEqual(favoriteUpdates.at(-1), { songIds: ['candidate-page-1', 'candidate-page-40'], selected: true })

  await add.click()
  dialog = page.getByRole('dialog', { name: '添加收藏歌曲' })
  const validCandidate = dialog.getByRole('checkbox', { name: '添加 候选歌曲 2', exact: true })
  await validCandidate.check()
  await dialog.getByRole('navigation', { name: '添加收藏分页' }).getByRole('button', { name: '第 3 页', exact: true }).click()
  const removedCandidate = dialog.getByRole('checkbox', { name: '添加 候选歌曲 39', exact: true })
  await removedCandidate.check()
  favoriteLibrary = favoriteLibrary.filter(song => song.id !== 'candidate-page-39')
  await dialog.getByRole('button', { name: '添加所选' }).click()
  await dialog.getByText(missingFavoriteSong, { exact: true }).waitFor()
  assert.deepEqual(favoriteUpdates.at(-1), { songIds: ['candidate-page-2', 'candidate-page-39'], selected: true })
  assert.equal(selectedFavorites.some(song => song.id === 'candidate-page-2'), false)

  const chosen = dialog.getByRole('list', { name: '待添加收藏' })
  await chosen.getByRole('button', { name: '移除 候选歌曲 2', exact: true }).waitFor()
  await candidateSearch.fill('  候选歌曲 2  ')
  const [retriedCandidates] = await Promise.all([candidateRead('0'), dialog.getByRole('button', { name: '重新读取备选歌曲' }).click()])
  assert.equal(new URL(retriedCandidates.url()).searchParams.get('q'), '候选歌曲 2')
  await removedCandidate.waitFor({ state: 'hidden' })
  await chosen.getByRole('button', { name: '移除 候选歌曲 39', exact: true }).click()
  await dialog.getByText('已选 1 / 500 首', { exact: true }).waitFor()
  assert.equal(await chosen.getByRole('listitem').count(), 1)
  await dialog.getByRole('button', { name: '添加所选' }).click()
  await page.getByText('已添加 1 首收藏', { exact: true }).waitFor()
  assert.deepEqual(favoriteUpdates.at(-1), { songIds: ['candidate-page-2'], selected: true })
}

async function testPlaylistRequestDeadlines(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const lateToken = Promise.withResolvers()
  const tokenSettled = Promise.withResolvers()
  const suggestion = Promise.withResolvers()
  let tokenReads = 0
  const claimedWrites = playlistCreates.length
  const requestsBefore = aiRequests
  const csrfPath = '/api/v1/auth/csrf'
  const generatePath = '/api/v1/playlists/generate'
  const requestTo = path => page.waitForRequest(request => new URL(request.url()).pathname === path)
  page.on('pageerror', error => browserErrors.push(error.message))
  try {
    await page.clock.install()
    await page.addInitScript(() => {
      // Use the fallback timer so the browser clock can advance the actual request deadlines.
      Object.defineProperty(AbortSignal, 'timeout', { configurable: true, value: undefined })
    })
    await page.route('**/api/v1/**', mock)
    await page.route('**' + csrfPath, async route => {
      if (++tokenReads > 1) return reply(route, { token: 'recovered-csrf' })
      await lateToken.promise
      await reply(route, { token: 'expired-fixture-csrf' }).catch(() => {})
      tokenSettled.resolve()
    })

    await page.goto(`${origin}/admin/#/library/playlists?create=1`)
    const editor = page.getByRole('dialog', { name: '创建歌单' })
    await editor.getByRole('button', { name: /AI 选歌/ }).click()
    const prompt = editor.getByRole('textbox', { name: '你的想法' })
    const draft = '适合今晚排练的合唱'
    await prompt.fill(draft)
    await editor.getByRole('combobox', { name: '歌单 AI 模型' }).selectOption('model-playlist')
    const generate = editor.getByRole('button', { name: '生成歌单建议' })
    await Promise.all([requestTo(csrfPath), generate.click()])
    await page.clock.runFor(9_000)
    assert.equal(await generate.isDisabled(), true)
    assert.equal(aiRequests, requestsBefore)
    await page.clock.runFor(1_100)
    await editor.getByText('连接超时，请稍后重试', { exact: true }).waitFor({ timeout: 2500 })
    assert.equal(await prompt.inputValue(), draft)
    assert.equal(await generate.isEnabled(), true)
    lateToken.resolve()
    await tokenSettled.promise
    assert.equal(aiRequests, requestsBefore, 'A timed-out CSRF read cannot start generation')

    heldPlaylistGeneration = suggestion
    const [generation] = await Promise.all([requestTo(generatePath), generate.click()])
    assert.equal(generation.headers()['x-csrf-token'], 'recovered-csrf')
    assert.equal(generation.postDataJSON().prompt, draft)
    await page.clock.runFor(11_000)
    assert.equal(await generate.isDisabled(), true, 'The generation phase retains its own longer deadline')
    suggestion.resolve()
    await editor.getByText('AI 聚会', { exact: true }).waitFor()
    assert.equal(tokenReads, 2)
    assert.equal(aiRequests, requestsBefore + 1)
    assert.equal(playlistCreates.length, claimedWrites)
  } finally {
    heldPlaylistGeneration = undefined
    await page.close()
    lateToken.resolve()
    suggestion.resolve()
  }
  console.log('OK playlist request deadlines: CSRF timeout, preserved prompt, fresh token and independent generation timeout')
}

async function testPlaylistModelRead(page, origin) {
  const heldRead = Promise.withResolvers()
  heldPlaylistModels = heldRead
  const editor = page.getByRole('dialog', { name: '创建歌单' })
  const workspace = editor.getByRole('region', { name: 'AI 选歌工作区' })
  try {
    await page.goto(`${origin}/admin/#/library/playlists?create=1`)
    await editor.getByRole('button', { name: /AI 选歌/ }).click()
    await workspace.getByText('正在读取模型…', { exact: true }).first().waitFor()
    assert.equal(await workspace.getByText(/尚无可用模型/).count(), 0)
    const readFailure = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/ai/models' && response.status() === 503)
    heldRead.resolve()
    await readFailure
    await workspace.getByRole('alert').getByText(playlistModelError, { exact: true }).waitFor()
    assert.equal(await workspace.getByText(/尚无可用模型/).count(), 0)
    assert.equal(await workspace.getByRole('button', { name: '生成歌单建议' }).isDisabled(), true)
    await workspace.getByRole('button', { name: '返回歌曲' }).click()
    await editor.getByRole('button', { name: '选择歌曲' }).first().click()
    const picker = page.getByRole('dialog', { name: '选择歌单歌曲' })
    await picker.getByRole('checkbox', { name: '选择歌曲：因为爱情' }).waitFor()
    await picker.getByRole('button', { name: '取消', exact: true }).click()
    await editor.getByRole('button', { name: '取消', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
  } finally {
    heldPlaylistModels = undefined
    heldRead.resolve()
  }

  await page.goto(`${origin}/admin/#/library/favorites`)
  await page.getByRole('heading', { name: '收藏管理' }).waitFor()
  enablePlaylistModel = false
  try {
    await page.goto(`${origin}/admin/#/library/playlists?create=1`)
    await editor.getByRole('button', { name: /AI 选歌/ }).click()
    await workspace.getByText(/尚无可用模型/).waitFor()
    assert.equal(await workspace.getByRole('alert').count(), 0)
    await editor.getByRole('button', { name: '取消', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
  } finally {
    enablePlaylistModel = true
  }
}

async function testPlaylists(page, origin) {
  const editor = page.getByRole('dialog', { name: '创建歌单' })
  await page.goto(`${origin}/admin/#/library/playlists?create=1&create=0`)
  await page.getByRole('button', { name: '查看歌单 聚会歌单' }).waitFor()
  assert.equal(await editor.count(), 0)
  extraPlaylists = [
    ...Array.from({ length: 96 }, (_, index) => createPlaylist(`旧歌单 ${index + 1}`, [], { id: `old-${index + 1}` })),
    createPlaylist('夜场歌单', [], { id: 'night' }),
  ]
  try {
    const pages = page.getByRole('navigation', { name: '歌单分页' })
    await page.getByRole('button', { name: '搜索 / 刷新', exact: true }).click()
    await pages.getByText('共 98 张', { exact: true }).waitFor()
    const playlistRead = index => page.waitForResponse(response => {
      const url = new URL(response.url())
      return response.request().method() === 'GET' && url.pathname === '/api/v1/playlists' && url.searchParams.get('page') === index
    })
    await verifyFivePageJumps(pages, playlistRead)
    const oldPlaylist = page.getByRole('button', { name: '查看歌单 聚会歌单', exact: true })
    await oldPlaylist.waitFor()
    playlistListError = '退回第一页后暂时无法读取歌单'
    playlistListErrorPage = 0
    await page.getByRole('searchbox', { name: '搜索歌单' }).fill('夜场')
    const [outOfRange, fallback] = await Promise.all([
      playlistRead('1'), playlistRead('0'), pages.getByRole('button', { name: '第 2 页', exact: true }).click(),
    ])
    assert.deepEqual(await outOfRange.json(), { items: [], totalElements: 1 })
    assert.equal(fallback.status(), 503)
    await page.getByRole('alert').getByText(playlistListError, { exact: true }).waitFor()
    assert.equal(await oldPlaylist.count(), 0, 'A successful out-of-range response must clear the prior filter’s cards')
    await pages.getByText('共 1 张', { exact: true }).waitFor({ timeout: 2500 })
    await pages.getByText('1 / 1', { exact: true }).waitFor()
    playlistListError = ''
    await Promise.all([playlistRead('0'), page.getByRole('button', { name: '重新读取', exact: true }).click()])
    await page.getByRole('button', { name: '查看歌单 夜场歌单', exact: true }).waitFor()
  } finally {
    extraPlaylists = []
    playlistListError = ''
    playlistListErrorPage = undefined
  }
  await page.getByRole('button', { name: '清除搜索', exact: true }).click()
  await page.getByRole('button', { name: '查看歌单 聚会歌单' }).waitFor()
  await verifySearch(page, page, { label: '搜索歌单', submit: '搜索 / 刷新', endpoint: '/api/v1/playlists', query: '聚会' })
  await page.goto(`${origin}/admin/#/library/favorites`)
  await page.getByRole('heading', { name: '收藏管理' }).waitFor()
  await page.goto(`${origin}/admin/#/library/playlists?create=1&entry=dashboard#list`)
  await page.waitForURL(url => url.hash === '#/library/playlists?entry=dashboard#list')
  await editor.getByRole('textbox', { name: '歌单名称' }).fill('家庭合唱')
  const hasBeforeUnload = await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
  assert.equal(hasBeforeUnload, true)

  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/auth/session'),
    page.evaluate(() => { location.hash = '#/library/playlists?create=1&bookmark=kept' }),
  ])
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await editor.getByRole('textbox', { name: '歌单名称' }).inputValue(), '家庭合唱')
  assert.equal(new URL(page.url()).hash, '#/library/playlists?create=1&bookmark=kept')

  await editor.getByRole('button', { name: '选择歌曲' }).first().click()
  const selector = page.getByRole('dialog', { name: '选择歌单歌曲' })
  const chooseSong = selector.getByRole('checkbox', { name: '选择歌曲：因为爱情', exact: true })
  await chooseSong.waitFor()
  const pickerArt = selector.locator(`img[src*="${playlistCoverPath('library-1')}"]`)
  await pickerArt.waitFor()
  assert.equal(new URL(await pickerArt.getAttribute('src'), origin).searchParams.get('v'), playlistCoverVersion)
  const desktopViewport = page.viewportSize()
  const studioSource = selector.getByText('家庭曲库', { exact: true })
  const studioPath = selector.getByText('爱情/录音室.mp3', { exact: true })
  await page.setViewportSize({ width: 390, height: 750 })
  assert.equal(await studioSource.isVisible(), true, 'The media source should identify each recording on narrow screens')
  assert.equal(await studioPath.isVisible(), false)
  assert.equal(await selector.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth), true)
  await studioSource.click()
  assert.equal(await chooseSong.isChecked(), true)
  await page.setViewportSize({ width: 601, height: 750 })
  assert.equal(await studioPath.isVisible(), true)
  await verifySearch(page, selector, { label: '搜索歌名或歌手', submit: '搜索', endpoint: '/api/v1/media-songs', parameter: 'search', query: '因为爱情' })
  await selector.getByRole('searchbox', { name: '搜索歌名或歌手' }).fill('因为爱情')
  await selector.getByRole('button', { name: '搜索', exact: true }).click()
  await chooseSong.waitFor()
  assert.equal(await chooseSong.isChecked(), true)
  await selector.getByText('已选 1 首', { exact: true }).waitFor()
  for (const remaining of [1, 0]) {
    const beforeShrink = playlistPickerPages.length
    playlistPickerTotal = remaining
    const expectedPages = [2, 0]
    const correctedRead = page.waitForRequest(request => {
      const url = new URL(request.url())
      return url.pathname === '/api/v1/media-songs' && url.searchParams.get('page') === '0' && url.searchParams.get('search') === '因为爱情'
    })
    failPlaylistPickerFirstPage = remaining === 1
    try {
      await Promise.all([correctedRead, selector.getByRole('button', { name: '第 3 页', exact: true }).click()])
      if (failPlaylistPickerFirstPage) {
        await selector.getByRole('alert').getByText('退回第一页后暂时无法读取可选歌曲').waitFor()
        assert.equal(await selector.getByRole('navigation', { name: '选歌分页' }).count(), 0, 'A successful out-of-range response must replace the old page count')
        assert.equal(await selector.getByText('已选 1 首', { exact: true }).count(), 1)
        assert.equal(await selector.getByRole('checkbox', { name: '选择本页歌曲' }).isDisabled(), true)
      }
    } finally { failPlaylistPickerFirstPage = false }
    if (remaining === 1) {
      await selector.getByRole('button', { name: '重新加载', exact: true }).click()
      expectedPages.push(0)
    }
    await selector.getByText(remaining ? '第 1–1 首，共 1 首' : '共 0 首', { exact: true }).waitFor()
    assert.deepEqual(playlistPickerPages.slice(beforeShrink), expectedPages)
    assert.equal(await selector.getByText('已选 1 首', { exact: true }).count(), 1)
    if (remaining) assert.equal(await chooseSong.isChecked(), true)
    playlistPickerTotal = 42
    await selector.getByRole('button', { name: '搜索', exact: true }).click()
    await chooseSong.waitFor()
    assert.equal(await chooseSong.isChecked(), true)
  }
  await page.setViewportSize({ width: 390, height: 750 })
  await selector.getByRole('button', { name: '第 3 页', exact: true }).click()
  const liveSource = selector.getByText('演唱会', { exact: true })
  await liveSource.waitFor()
  assert.equal(await selector.getByText('现场/因为爱情.mp3', { exact: true }).isVisible(), false)
  const selectPage = selector.getByRole('checkbox', { name: '选择本页歌曲' })
  await selectPage.check()
  await selectPage.uncheck()
  assert.equal(await chooseSong.isChecked(), false)
  await liveSource.click()
  assert.equal(await chooseSong.isChecked(), true)
  assert.equal(playlistPickerPages.at(-1), 2)
  await selector.getByRole('button', { name: '确认选择（2 首）' }).click()
  await page.setViewportSize(desktopViewport)
  const order = editor.getByRole('list', { name: '歌单歌曲顺序' }).getByRole('listitem')
  await order.first().getByText('电影原声 · 3:35', { exact: true }).waitFor()
  await order.first().dragTo(order.last())
  await order.first().getByText('现场专辑 · 现场 · 4:08', { exact: true }).waitFor()
  await editor.getByRole('button', { name: '下移第1首' }).click()
  await order.first().getByText('电影原声 · 3:35', { exact: true }).waitFor()
  await editor.getByRole('button', { name: '撤销' }).click()
  await order.first().getByText('现场专辑 · 现场 · 4:08', { exact: true }).waitFor()
  await editor.getByRole('button', { name: '移除第2首' }).click()
  await editor.getByRole('button', { name: '撤销' }).click()
  assert.equal(await order.count(), 2)

  await page.setViewportSize({ width: 390, height: 460 })
  const scrollBody = await editor.getByRole('region', { name: '歌曲编排' }).locator('..').elementHandle()
  await scrollBody.evaluate(node => { node.scrollTop = node.scrollHeight })
  assert.ok(await scrollBody.evaluate(node => node.scrollTop > 0))
  await editor.getByRole('button', { name: /AI 选歌/ }).evaluate(node => node.click())
  await page.waitForFunction(node => node.scrollTop === 0 && document.activeElement?.tagName === 'TEXTAREA', scrollBody)
  await editor.getByRole('textbox', { name: '你的想法' }).fill('适合朋友合唱')
  await editor.getByRole('button', { name: '返回歌曲' }).click()
  await page.waitForFunction(node => node.scrollTop === 0 && document.activeElement?.textContent.includes('AI 选歌'), scrollBody)
  await editor.getByRole('button', { name: /AI 选歌/ }).click()
  assert.equal(await editor.getByRole('textbox', { name: '你的想法' }).inputValue(), '适合朋友合唱')
  const requestsBeforeGeneration = aiRequests
  failPlaylistGeneration = true
  await editor.getByRole('button', { name: '生成歌单建议' }).click()
  const failedGeneration = editor.getByText('AI 连接或结构化结果解析失败', { exact: true })
  await failedGeneration.waitFor()
  const delayedGeneration = Promise.withResolvers()
  heldPlaylistGeneration = delayedGeneration
  try {
    await editor.getByRole('button', { name: '生成歌单建议' }).click()
    await editor.getByText('正在从曲库挑选歌曲，请稍候…', { exact: true }).waitFor()
    assert.equal(await failedGeneration.count(), 0, 'Only the current generation attempt should be shown')
    assert.equal(await editor.getByRole('textbox', { name: '你的想法' }).inputValue(), '适合朋友合唱')
    assert.equal(playlistCreates.length, 0)
  } finally {
    heldPlaylistGeneration = undefined
    delayedGeneration.resolve()
  }
  await editor.getByText('AI 聚会', { exact: true }).waitFor()
  assert.equal(aiRequests, requestsBeforeGeneration + 2)
  assert.equal(playlistCreates.length, 0)
  await editor.getByRole('button', { name: '使用建议替换歌单' }).click()
  await page.waitForFunction(node => node.scrollTop === 0 && document.activeElement?.textContent === '歌曲', scrollBody)
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.equal(await editor.getByRole('textbox', { name: '歌单名称' }).inputValue(), 'AI 聚会')
  await editor.getByRole('button', { name: '撤销' }).click()
  assert.equal(await editor.getByRole('textbox', { name: '歌单名称' }).inputValue(), '家庭合唱')

  await editor.getByRole('button', { name: '取消', exact: true }).click()
  const confirmation = page.getByRole('dialog', { name: '关闭编辑' })
  await confirmation.getByRole('button', { name: '继续编辑' }).click()
  assert.equal(await editor.getByRole('textbox', { name: '歌单名称' }).inputValue(), '家庭合唱')
  await editor.getByRole('button', { name: '保存歌单' }).click()
  await editor.getByText('保存暂时失败').waitFor()
  playlistListError = '保存后暂时无法读取歌单'
  await editor.getByRole('button', { name: '保存歌单' }).click()
  await page.getByRole('alert').getByText(playlistListError).waitFor()
  const savedPlaylist = page.getByRole('button', { name: '查看歌单 家庭合唱' })
  await savedPlaylist.waitFor()
  playlistListError = ''
  await page.getByRole('button', { name: '重新读取' }).click()
  const delayedDetail = Promise.withResolvers()
  heldPlaylistDetail = delayedDetail
  try {
    await Promise.all([
      page.waitForRequest(request => request.method() === 'GET' && new URL(request.url()).pathname === '/api/v1/playlists/home-music'),
      savedPlaylist.click(),
    ])
    await page.locator('a[href="#/library/favorites"]').first().evaluate(link => link.click())
    await page.getByRole('alert').getByText('正在处理歌单，请稍候再离开。').waitFor()
    assert.match(new URL(page.url()).hash, /^#\/library\/playlists/)
  } finally {
    heldPlaylistDetail = undefined
    delayedDetail.resolve()
  }
  assert.equal(playlistCreates[0].requestId, playlistCreates[1].requestId)
  assert.deepEqual(playlistCreates[1].songIds, ['library-2', 'library-1'])

  const detail = page.getByRole('dialog', { name: '家庭合唱' })
  await detail.getByText('现场专辑 · 现场 · 4:08').waitFor()
  assert.equal(await detail.getByText('正在处理歌单，请稍候再离开。').count(), 0)
  assert.equal(await detail.getByRole('link', { name: '因为爱情' }).first().getAttribute('href'), '#/library/songs?lens=songs&detailSongId=library-2')
  const releasedArt = detail.locator(`img[src*="${playlistCoverPath('library-1')}"]`)
  const legacyArt = detail.locator(`img[src*="${playlistCoverPath('library-2')}"]`)
  const shownVersion = async (image) => {
    await image.waitFor()
    return new URL(await image.getAttribute('src'), origin).searchParams.get('v')
  }
  assert.equal(await shownVersion(releasedArt), playlistCoverVersion)
  assert.equal(await shownVersion(legacyArt), null)
  failPlaylistDetail = true
  await detail.getByRole('button', { name: '编辑歌单' }).click()
  await detail.getByRole('alert').getByText('编辑前歌单暂时不可读').waitFor()
  // A newly published cover changes the picture URL without changing the playlist revision.
  playlistCoverVersion = 'b'.repeat(64)
  currentPlaylist = createPlaylist(currentPlaylist.name, currentPlaylist.songIds, { revision: currentPlaylist.revision })
  await detail.getByRole('button', { name: '编辑歌单' }).click()
  const edit = page.getByRole('dialog', { name: '编辑歌单' })
  const editorSongs = edit.getByRole('list', { name: '歌单歌曲顺序' })
  const editedArt = editorSongs.locator(`img[src*="${playlistCoverPath('library-1')}"]`)
  assert.equal(await shownVersion(editedArt), playlistCoverVersion)
  await editedArt.evaluate(image => image.decode())
  await edit.getByRole('textbox', { name: '歌单名称' }).fill('离开时还有草稿')
  // Initiate a router transition while the editor owns keyboard focus.
  await page.locator('a[href="#/library/favorites"]').first().evaluate(link => link.click())
  const leave = page.getByRole('dialog', { name: '有未保存的歌单' })
  await leave.getByRole('button', { name: '继续编辑' }).click()
  assert.equal(await edit.getByRole('textbox', { name: '歌单名称' }).inputValue(), '离开时还有草稿')
  await edit.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('dialog', { name: '关闭编辑' }).getByRole('button', { name: '放弃编辑' }).click()

  await page.getByRole('button', { name: '编辑歌单', exact: true }).click()
  const draftOrder = edit.getByRole('list', { name: '歌单歌曲顺序' }).getByRole('listitem')
  await edit.getByRole('textbox', { name: '歌单名称' }).fill('本次手工编排')
  await draftOrder.nth(1).getByRole('button', { name: '上移第2首', exact: true }).click()
  currentPlaylist = createPlaylist('同伴更新的名称', ['library-2'], { revision: 6, description: '由家人更新的简介' })
  await edit.getByRole('button', { name: '保存歌单' }).click()
  await edit.getByText('内容已变化，请刷新后重试').waitFor()
  assert.equal(await edit.getByRole('button', { name: '保存歌单' }).isDisabled(), true)
  failPlaylistDetail = true
  await edit.getByRole('button', { name: '读取最新歌单' }).click()
  await edit.getByText('编辑前歌单暂时不可读').waitFor()
  assert.equal(await edit.getByRole('textbox', { name: '歌单名称' }).inputValue(), '本次手工编排')
  await edit.getByRole('button', { name: '读取最新歌单' }).click()
  await edit.getByText('已读取最新歌单并保留你的编辑，请核对后保存。').waitFor()
  assert.equal(playlistUpdates.length, 1)
  assert.equal(await edit.getByRole('textbox', { name: '歌单名称' }).inputValue(), '本次手工编排')
  assert.equal(await edit.getByRole('textbox', { name: '歌单简介' }).inputValue(), '由家人更新的简介')
  await edit.getByText('当前保存的名称为「同伴更新的名称」').waitFor()
  await edit.getByText('查看当前保存的歌曲顺序（1 首）').click()
  await edit.getByRole('list', { name: '当前保存的歌曲顺序' }).getByText('演唱会 · 现场/因为爱情.mp3').waitFor()
  await draftOrder.first().getByText('家庭曲库 · 爱情/录音室.mp3').waitFor()
  await edit.getByRole('button', { name: '保存歌单' }).click()
  await edit.waitFor({ state: 'hidden' })
  assert.deepEqual(playlistUpdates.at(-1), { name: '本次手工编排', description: '由家人更新的简介', songIds: ['library-1', 'library-2'], requestId: '', revision: 6 })
  const updatedPlaylist = page.getByRole('button', { name: '查看歌单 本次手工编排' })
  await updatedPlaylist.waitFor()

  const playlistSearch = page.getByRole('searchbox', { name: '搜索歌单' })
  const readPlaylistList = () => page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/v1/playlists')
  await playlistSearch.fill('重命名')
  await page.getByRole('button', { name: '删除', exact: true }).click()
  assert.deepEqual(removals, [])
  const remove = page.getByRole('dialog', { name: '删除歌单' })
  currentPlaylist = { ...currentPlaylist, revision: 8, name: '其他窗口重命名的歌单' }
  await remove.getByRole('button', { name: '删除歌单' }).click()
  await remove.getByText('内容已变化，请刷新后重试').waitFor()
  assert.equal(await remove.getByRole('button', { name: '删除歌单' }).isDisabled(), true)
  await Promise.all([readPlaylistList(), remove.getByRole('button', { name: '读取最新歌单' }).click()])
  await remove.getByText('删除歌单“其他窗口重命名的歌单”？歌曲文件和聚会队列会保留。').waitFor()
  assert.deepEqual(removals, ['7'])
  playlistListError = '删除后暂时无法读取歌单'
  const [failedDeleteRead] = await Promise.all([readPlaylistList(), remove.getByRole('button', { name: '删除歌单' }).click()])
  assert.equal(new URL(failedDeleteRead.url()).searchParams.get('q'), '重命名')
  await remove.waitFor({ state: 'hidden' })
  await page.getByRole('alert').getByText(playlistListError).waitFor()
  await page.getByRole('button', { name: '查看歌单 其他窗口重命名的歌单' }).waitFor({ state: 'hidden' })
  const createButton = await page.getByRole('button', { name: '创建歌单', exact: true }).elementHandle()
  await page.waitForFunction(button => button === document.activeElement, createButton)
  assert.deepEqual(removals, ['7', '8'])
  playlistListError = ''
  await playlistSearch.fill('聚会')
  const [retriedDeleteRead] = await Promise.all([readPlaylistList(), page.getByRole('button', { name: '重新读取' }).click()])
  assert.equal(new URL(retriedDeleteRead.url()).searchParams.get('q'), '聚会')
  await page.getByRole('heading', { name: '没有找到歌单', exact: true }).waitFor()
  await page.getByRole('button', { name: '清除搜索', exact: true }).click()
  await page.getByRole('heading', { name: '暂无歌单', exact: true }).waitFor()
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
  page.on('pageerror', error => browserErrors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) browserErrors.push(message.text())
  })
  await page.route('**/api/v1/**', mock)
  const origin = `http://127.0.0.1:${port}`
  await testPlaylistRequestDeadlines(browser, origin)
  await testFavorites(page, origin)
  await testPlaylistModelRead(page, origin)
  await testPlaylists(page, origin)
  assert.deepEqual(browserErrors, [])
  console.log('OK favorites: read and write retries, foreground refresh, direct paging, cross-page additions and unavailable selection recovery')
  console.log('OK playlists: deep link, cross-page same-title selection, versioned and legacy track covers, drag/undo, AI model read and mobile workspace, guarded drafts and recoverable save/edit/delete')
} catch (error) {
  if (unanswered.length) console.error('Unmatched mock calls:', [...new Set(unanswered)].join(', '))
  if (browserErrors.length) console.error('Browser errors:', browserErrors)
  throw error
} finally {
  await browser?.close()
  await vite.close()
}
