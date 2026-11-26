import assert from 'node:assert/strict'
import { setTimeout } from 'node:timers/promises'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createServer, preview } from 'vite'
const usingPreview = process.env.PARTY_PREVIEW === '1'
const csp = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`
const artwork = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64')
const server = usingPreview
  ? await preview({ build: { outDir: process.env.PARTY_PREVIEW_DIR ?? 'dist' }, preview: { host: '127.0.0.1', port: 0, headers: { 'Content-Security-Policy': csp } } })
  : await createServer({ server: { host: '127.0.0.1', port: 0 } })
if (!usingPreview) await server.listen()
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
  chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync)
const browser = await chromium.launch({ executablePath })
const oldRankingRead = Promise.withResolvers()
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && message.text().includes('Content Security Policy')) errors.push(message.text())
  })
  const calls = []
  const commands = []
  const feedback = []
  const audioRoleWrites = []
  const initialFavorites = Promise.withResolvers()
  const coverPath = '/api/v1/tv/library/songs/song/cover'
  const song = { id: 'song', title: '晴天', artists: ['周杰伦'], coverPath }
  const secondSong = { id: 'second-song', title: '翻页得到的歌', artists: [] }
  const newSong = { id: 'new-song', title: '新搜索得到的歌', artists: [] }
  const studySong = { id: 'study-song', title: '书房排行结果', artists: [] }
  const livingSong = { id: 'living-song', title: '客厅排行结果', artists: [] }
  const rankingRecoveryQuery = '排行恢复'
  const deepCategory = Array.from({ length: 30 }, (_, index) => ({ id: 'category-' + index, title: '分类歌曲 ' + index, artists: [] }))
  let bookmarks = []
  let party = 'party'
  let failAdd = true
  let failRestart = true
  let failFavorite = false
  let loseRoleReply = true
  let failMore = true
  let failTags = true
  let failArtist = true
  let failRanking = true
  let failedSnapshotParty
  let televisionOnline = true
  let revision = 1
  const playback = { attemptId: 'attempt-1', itemId: 'current', songId: 'song', state: 'PLAYING', positionMs: 1000, durationMs: 200000, audioRole: 'backing' }
  let queue = [{ id: 'current', songId: 'song', ownerId: 'other', ownerName: '家人', status: 'PLAYING', song }]
  let priorityItemId
  let execution = []
  const snapshot = () => ({
    id: party, revision, stateRevision: revision, snapshotWaitMs: 120, actorId: 'guest', host: false, status: 'ACTIVE',
    acceptingRequests: true, queuePolicy: 'FAIR', tvOnline: televisionOnline, capabilities: ['SEEK', 'AUDIO_ROLE', 'APPLY_AUDIO_ROLES', 'REACTIONS'],
    queue, priorityItemId, playback, commandResults: execution,
  })
  const tvs = [{ deviceId: 'living-tv', sessionId: 'party', deviceName: '客厅电视', acceptingRequests: true },
    { deviceId: 'study-tv', sessionId: 'study', deviceName: '书房电视', acceptingRequests: true }]
  const testRoom = path => path.startsWith('/api/v1/party/sessions/' + party + '/')
  await page.route('**/api/**', async route => {
    const req = route.request(), { pathname: path, searchParams } = new URL(req.url())
    const send = (json, status = 200) => route.fulfill({ json, status })
    const body = req.postDataJSON()
    calls.push([path, Object.fromEntries(searchParams), req.method(), req.headers().authorization])
    if (path === coverPath) {
      assert.match(req.headers().authorization ?? '', /^Bearer (?:test-token|living-tv|study-tv)$/)
      assert.equal(req.headers().cookie, undefined)
      return route.fulfill({ contentType: 'image/png', body: searchParams.get('v') === 'broken-image' ? 'invalid image' : artwork })
    }
    if (path === '/api/v1/admin/party/televisions') return send({ items: tvs })
    if (path === '/api/v1/auth/csrf') return send({ token:'csrf' })
    if (path.startsWith('/api/v1/admin/party/televisions/')) {
      const tv = tvs.find(tv => path.includes(tv.deviceId))
      assert.equal(body.sessionId, tv.sessionId)
      party = tv.sessionId
      return send({ token: tv.deviceId, sessionId: tv.sessionId, name: '网页点歌', deviceName: tv.deviceName })
    }
    if (path.endsWith('/invitations/preview')) return send({ sessionId: 'party', deviceName: '客厅电视' })
    if (path.endsWith('/party/join')) {
      assert.deepEqual(body, { invitation:'invite-id', name:'来客' })
      return send({ token: 'test-token', sessionId: 'party', name: '来客' })
    }
    if (path.endsWith('/favorites/ids')) {
      if (req.headers().authorization === 'Bearer test-token') await initialFavorites.promise
      return send({ songIds: bookmarks, revision })
    }
    if (path.endsWith('/favorites') && req.method() === 'PUT') {
      if (failFavorite) return send({ detail: '家庭收藏暂时不可用' }, 503)
      bookmarks = body.selected ? body.songIds : []
      return send({ songIds: bookmarks, revision: ++revision })
    }
    if (path.includes('audio-roles/songs/')) {
      if (req.method() === 'PUT') audioRoleWrites.push(body)
      const savedRoles = audioRoleWrites.at(-1)
      return send({ revision: savedRoles ? savedRoles.revision + 1 : 1, originalId: savedRoles?.originalId ?? 'stream:0', backingId: savedRoles?.backingId ?? 'stream:1',
        streams: [{ id:'stream:0', title:'人声' }, { id:'stream:1', title:'伴奏' }] })
    }
    if (testRoom(path) && path.endsWith('/snapshot')) {
      if (party === failedSnapshotParty) return send({ detail: '电视状态暂时无法读取' }, 503)
      if (searchParams.has('waitMs')) await setTimeout(100)
      return send(snapshot())
    }
    if (testRoom(path) && path.endsWith('/commands')) {
      commands.push(body)
      if (body.action === 'ADD' && failAdd) { failAdd = false; return route.abort('failed') }
      if (['NEXT', 'TOP'].includes(body.action) && body.expectedRevision !== revision) return send({ detail: '队列已更新，请核对后重试' }, 409)
      if (['NEXT', 'RESTART', 'SEEK'].includes(body.action) && body.attemptId !== playback.attemptId) return send({ detail: '当前歌曲已变化，请核对后重试' }, 409)
      if (body.action === 'RESTART' && failRestart) { failRestart = false; return route.abort('failed') }
      if (body.action === 'ADD') queue = [...queue, { id:'requested', songId:'song', ownerId:'guest', ownerName:'来客', status:'WAITING', song }]
      if (body.action === 'REMOVE') queue = queue.filter(item => item.id !== body.itemId)
      if (body.action === 'TOP') {
        if (!queue.some(item => item.id === body.itemId && item.status === 'WAITING')) return send({ detail: '只能调整待唱歌曲' }, 409)
        priorityItemId = body.itemId
        queue = queue.map(item => ({ ...item, priority: item.id === priorityItemId }))
      }
      if (body.action === 'SEEK') playback.positionMs = body.positionMs
      if (body.action === 'AUDIO_ROLE') playback.audioRole = body.role
      if (body.action === 'PAUSE') execution = [...execution, {
        id: 'pause-' + execution.length, requestId: body.requestId, attemptId: body.attemptId, action: 'PAUSE', status: 'SENT',
      }]
      if (body.action === 'APPLY_AUDIO_ROLES') {
        const prior = execution.find(receipt => receipt.requestId === body.requestId)
        if (prior) return send(snapshot())
        execution = [...execution, { id:'cmd-' + execution.length, requestId:body.requestId, attemptId:body.attemptId, action:body.action, status:'SENT' }]
        if (loseRoleReply) { loseRoleReply = false; return route.abort('failed') }
      }
      revision++
      return send(snapshot())
    }
    if (testRoom(path) && path.endsWith('/reactions')) return send({ ok:true })
    if (path.endsWith('/missing-song-feedback')) {
      feedback.push(body)
      return feedback.length === 1 ? route.abort('failed') : send({ id:'feedback' })
    }
    if (path.endsWith('/classification-tags')) {
      if (failTags) { failTags = false; return send({ detail: '分类暂不可读' }, 503) }
      return send([
        { id:'tag', name:'国语', dimension:'LANGUAGE', count:1 },
        { id:'rock', name:'摇滚', dimension:'GENRE', count:1 },
      ])
    }
    if (path.endsWith('/library/artists')) {
      const items = Array.from({ length: 29 }, (_, index) => ({ id: 'related-' + index, name: '周杰作品合作歌手 ' + index, count: 1 }))
      items.push({ id: 'artist', name: '周杰伦', count: 1 })
      return send({ items, totalElements: items.length })
    }
    if (path.endsWith('/library/artists/artist/songs') && failArtist) {
      failArtist = false
      return send({ detail: '暂时无法读取这位歌手' }, 503)
    }
    if (path.endsWith('/library/popular')) {
      if (req.headers().authorization === 'Bearer test-token' && searchParams.get('period') === '30d') {
        if (searchParams.get('q') === rankingRecoveryQuery && failRanking) {
          failRanking = false
          return send({ detail: '排行暂不可用' }, 503)
        }
        return send({ items: [searchParams.get('page') === '1' ? secondSong : song], totalElements: 31 })
      }
      if (searchParams.get('q') === '旧场搜索') await oldRankingRead.promise
      const rankingSong = req.headers().authorization === 'Bearer study-tv' ? studySong : livingSong
      return send({ items: [rankingSong], totalElements: 1 })
    }
    if (path.endsWith('/library/songs') || path.includes('/artist') || path.endsWith('/favorites') || path.endsWith('/library/recent')) {
      if (path.endsWith('/library/songs') && searchParams.get('q') === rankingRecoveryQuery) {
        return send({ items: deepCategory, totalElements: deepCategory.length })
      }
      if (searchParams.get('q') === '分页前') {
        if (searchParams.get('page') === '1') {
          if (failMore) { failMore = false; return send({ detail: '第二页歌曲暂不可读' }, 503) }
          return send({ items: [secondSong], totalElements: 61 })
        }
        return send({ items: [song], totalElements: 61 })
      }
      if (searchParams.get('q') === '新查询') {
        await setTimeout(300)
        return send({ items: [newSong], totalElements: 1 })
      }
      return send({ items:[song], totalElements:1 })
    }
    return send({ detail:'Unexpected path: ' + path }, 404)
  })

  await page.goto(origin + '/party/#invite=invite-id')
  await page.getByRole('heading', { name:'加入点歌台' }).waitFor()
  assert.equal(calls.filter(([path]) => path.endsWith('/invitations/preview')).length, 1)
  assert.equal(calls.filter(([path]) => path.endsWith('/party/join')).length, 0)
  await page.getByLabel('昵称').fill('来客')
  await page.getByRole('button', { name:'加入点歌' }).click()
  const songRow = page.locator('.song-row').filter({ has: page.getByRole('button', { name:'晴天，歌曲详情' }) })
  await songRow.waitFor()
  if (!calls.some(([path, query]) => path.endsWith('/snapshot') && query.waitMs === '120')) {
    await page.waitForRequest(req => req.url().includes('waitMs=120'))
  }
  initialFavorites.resolve()
  assert.equal(new URL(page.url()).hash, '')
  assert.equal(await page.evaluate(() => localStorage.getItem('singverse-party:nickname:v1')), '来客')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await page.getByText('分类暂不可读', { exact: true }).waitFor()
  assert.equal(await songRow.isVisible(), true)
  await page.getByRole('button', { name:'重新读取分类' }).click()
  await page.getByRole('button', { name:'筛选' }).click()
  await Promise.all([page.waitForRequest(req => req.url().includes('tagIds=tag')), page.getByRole('button', { name:'国语 1' }).click()])
  await page.waitForFunction(() => document.querySelector('.selected-tags')?.textContent.includes('国语'))
  const filterButton = page.locator('.filter-button')
  await filterButton.click()
  await songRow.getByRole('button', { name:'加入家庭收藏 晴天' }).click()
  await songRow.getByRole('button', { name:'取消家庭收藏 晴天' }).waitFor()
  assert.equal(calls.some(([path, query]) => path.endsWith('/library/songs') && query.tagIds === 'tag'), true)
  const search = page.getByRole('searchbox', { name:'搜索歌曲或歌手' })
  const ime = await page.context().newCDPSession(page)
  await search.focus()
  const searchesBeforeComposition = calls.filter(([path]) => path.endsWith('/library/songs')).length
  for (const text of ['qing', '晴']) {
    await ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    assert.equal(await search.inputValue(), text)
    await setTimeout(250)
    assert.equal(calls.filter(([path]) => path.endsWith('/library/songs')).length, searchesBeforeComposition)
    assert.equal(await songRow.isVisible(), true)
  }
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).searchParams.get('q') === '晴天'),
    ime.send('Input.insertText', { text: '晴天' }),
  ])
  assert.equal(await search.inputValue(), '晴天')
  await ime.send('Input.imeSetComposition', { text: 'q', selectionStart: 1, selectionEnd: 1 })
  await ime.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  await setTimeout(250)
  assert.equal(await search.inputValue(), '晴天')
  assert.deepEqual(calls.filter(([path]) => path.endsWith('/library/songs')).slice(searchesBeforeComposition).map(([, query]) => query.q), ['晴天'])
  await ime.detach()
  await search.fill('分页前')
  const more = page.getByRole('button', { name:'再看一些' })
  await more.click()
  await page.getByText('第二页歌曲暂不可读', { exact: true }).waitFor()
  assert.equal(await songRow.isVisible(), true)
  await page.getByRole('button', { name:'重新读取', exact:true }).click()
  await page.getByRole('button', { name:'翻页得到的歌，歌曲详情' }).waitFor()
  assert.equal(calls.filter(([path, query]) => path.endsWith('/library/songs') && query.q === '分页前' && query.page === '1').length, 2)
  await search.fill('新查询')
  assert.equal(await songRow.count(), 0)
  assert.equal(await more.count(), 0)
  await page.getByRole('button', { name:'新搜索得到的歌，歌曲详情' }).waitFor()
  assert.deepEqual(calls.filter(([path, query]) => path.endsWith('/library/songs') && query.q === '新查询').map(([, query]) => query.page), ['0'])
  await page.getByRole('button', { name:'清空搜索' }).click()
  await songRow.waitFor()
  const finder = page.getByRole('group', { name:'找歌方式' })
  const popular = finder.getByRole('button', { name:'热门', exact:true })
  await page.setViewportSize({ width: 390, height: 360 })
  await search.fill(rankingRecoveryQuery)
  await page.getByRole('button', { name:'分类歌曲 29，歌曲详情' }).waitFor()
  await popular.focus()
  await page.evaluate(() => window.scrollTo(0, 320))
  assert.ok(await page.evaluate(() => scrollY > 200))
  await page.keyboard.press('Enter')
  await page.getByRole('alert').getByText('排行暂不可用', { exact: true }).waitFor()
  await page.waitForFunction(() => scrollY === 0)
  await page.getByRole('button', { name:'重新读取', exact:true }).press('Enter')
  await songRow.waitFor()
  assert.equal(calls.filter(([path, query]) => path.endsWith('/library/popular') && query.q === rankingRecoveryQuery).length, 2)
  await page.getByRole('button', { name:'清空搜索' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await more.click()
  const rankedSong = page.getByRole('button', { name:'翻页得到的歌，歌曲详情' })
  await rankedSong.waitFor()
  const rankingReads = calls.filter(([path]) => path.endsWith('/library/popular')).length
  await page.getByRole('button', { name:'近 30 天', exact:true }).click()
  await setTimeout(250)
  assert.equal(await rankedSong.isVisible(), true)
  assert.equal(calls.filter(([path]) => path.endsWith('/library/popular')).length, rankingReads)
  await page.getByRole('button', { name:'近 7 天', exact:true }).click()
  await page.getByRole('button', { name:'客厅排行结果，歌曲详情' }).waitFor()
  assert.equal(calls.filter(([path]) => path.endsWith('/library/popular')).at(-1)?.[1].period, '7d')
  await page.getByRole('button', { name:'近 30 天', exact:true }).click()
  await finder.getByRole('button', { name:'分类', exact:true }).click()
  await songRow.waitFor()
  await search.fill('周杰')
  await page.setViewportSize({ width: 390, height: 360 })
  await finder.getByRole('button', { name:'歌手', exact:true }).click()
  const artist = page.locator('.artist-item').filter({ has:page.getByText('周杰伦', { exact:true }) })
  await artist.scrollIntoViewIfNeeded()
  assert.ok(await page.evaluate(() => scrollY > 200))
  await artist.press('Enter')
  await page.getByRole('alert').getByText('暂时无法读取这位歌手', { exact:true }).waitFor()
  await page.waitForFunction(() => scrollY === 0)
  await page.getByRole('button', { name:'重新读取', exact:true }).press('Enter')
  await songRow.waitFor()
  await page.getByRole('heading', { name:'周杰伦', exact:true }).waitFor()
  assert.equal(await search.inputValue(), '')
  await page.getByRole('button', { name:'返回歌手' }).click()
  assert.equal(await search.inputValue(), '周杰')
  await page.waitForFunction(() => scrollY > 200)
  await page.setViewportSize({ width: 390, height: 844 })
  await finder.getByRole('button', { name:'分类', exact:true }).click()
  await page.getByRole('button', { name:'清空搜索' }).click()
  await songRow.waitFor()
  const dialog = page.getByRole('dialog')
  const detailButton = songRow.getByRole('button', { name:'晴天，歌曲详情' })
  await detailButton.click()
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'dialog')
  await page.keyboard.press('Shift+Tab')
  assert.equal(await dialog.getByRole('button', { name:/纠正标记/ }).evaluate(button => button === document.activeElement), true)
  await page.keyboard.press('Tab')
  assert.equal(await dialog.getByRole('button', { name:'关闭', exact:true }).evaluate(button => button === document.activeElement), true)
  await dialog.getByRole('button', { name:'点这首歌' }).click()
  await dialog.getByRole('button', { name:'重试原请求' }).click()
  await dialog.getByRole('button', { name:'点这首歌' }).waitFor()
  await dialog.getByRole('button', { name:'重试原请求' }).waitFor({ state:'detached' })
  failFavorite = true
  await dialog.getByRole('button', { name:'已收藏' }).click()
  await dialog.getByText('家庭收藏暂时不可用').waitFor()
  await dialog.getByRole('button', { name:'已收藏' }).waitFor()
  assert.deepEqual(bookmarks, ['song'])
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), ['singverse-party:nickname:v1'])
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state:'detached' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '晴天，歌曲详情')
  await page.waitForFunction(() => document.querySelector('.bottom-nav .count')?.textContent === '1')
  assert.deepEqual(commands[0], commands[1])
  const mobileNav = page.getByRole('navigation', { name:'手机聚会导航' })
  await mobileNav.getByRole('button', { name:/已点/ }).click()
  await page.locator('.queue-row').getByRole('button', { name:'撤歌' }).click()
  await page.locator('.queue-row').waitFor({ state:'detached' })
  await mobileNav.getByRole('button', { name:'现场' }).click()
  const stage = page.locator('.stage')
  const pauseControl = stage.getByRole('button', { name:'暂停', exact:true })
  const pauseReceipt = response => response.ok() && response.url().endsWith('/commands') && response.request().postDataJSON()?.action === 'PAUSE'
  const feedbackOverlay = page.locator('.feedback')
  await Promise.all([page.waitForResponse(pauseReceipt), pauseControl.click()])
  await pauseControl.and(page.locator(':enabled')).waitFor()
  assert.equal(await feedbackOverlay.count(), 0, 'A sent playback command should not open a success overlay')
  assert.equal(commands.at(-1).attemptId, 'attempt-1')
  playback.state = 'PAUSED'
  execution.at(-1).status = 'EXECUTED'
  revision++
  await stage.getByRole('button', { name:'继续', exact:true }).waitFor()
  assert.equal(await feedbackOverlay.count(), 0, 'An executed command should update the remote state without a success overlay')
  playback.state = 'PLAYING'
  revision++
  await Promise.all([page.waitForResponse(pauseReceipt), pauseControl.click()])
  await pauseControl.and(page.locator(':enabled')).waitFor()
  execution.at(-1).status = 'FAILED'
  execution.at(-1).detail = '电视未能暂停，请重试'
  revision++
  await page.getByRole('status').filter({ hasText: /^电视未能暂停，请重试$/ }).waitFor()
  await page.getByRole('button', { name:'关闭提示' }).click()
  const stageCover = stage.locator('.record-sleeve img.cover')
  await stageCover.waitFor()
  assert.ok(calls.some(([path, query, , token]) => path === coverPath && !query.v && token === 'Bearer test-token'))
  const previousCover = await stageCover.getAttribute('src')
  async function replaceCover(version) {
    const changed = page.waitForRequest(request => {
      const url = new URL(request.url())
      return url.pathname === coverPath && url.searchParams.get('v') === version
    })
    song.coverVersion = version
    revision++
    assert.equal((await changed).headers().authorization, 'Bearer test-token')
  }
  await replaceCover('new-cover')
  await page.waitForFunction(url => {
    const image = document.querySelector('.stage .record-sleeve img.cover')
    return image?.complete && image.naturalWidth > 0 && image.getAttribute('src') !== url
  }, previousCover)
  await page.evaluate(() => {
    document.addEventListener('error', event => {
      if (event.target.matches?.('.stage .record-sleeve img.cover')) window.stageImageFailed = true
    }, true)
  })
  await replaceCover('broken-image')
  await page.waitForFunction(() => window.stageImageFailed)
  await stage.locator('.record-sleeve .artwork-placeholder').waitFor()
  await replaceCover('restored-cover')
  await stageCover.waitFor()
  await stage.getByRole('button', { name:'原唱' }).click()
  await stage.getByRole('button', { name:'原唱', pressed:true }).waitFor()
  const slider = stage.getByRole('slider', { name:'电视播放进度' })
  await slider.focus()
  await slider.press('ArrowRight')
  await page.waitForTimeout(150)
  assert.ok(commands.some(command => command.action === 'SEEK' && command.attemptId === 'attempt-1'), JSON.stringify(commands))

  const seekCommands = () => commands.filter(command => command.action === 'SEEK')
  const seekCount = seekCommands().length
  const { x, y, width, height } = await slider.boundingBox()
  await page.mouse.move(x + width * 0.35, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width * 0.7, y + height / 2, { steps: 4 })
  assert.ok(Number(await slider.inputValue()) > 90000, 'Native dragging previews the position before release')
  assert.equal(seekCommands().length, seekCount)
  playback.attemptId = 'attempt-during-drag'
  playback.state = 'PAUSED'
  playback.positionMs = 0
  revision++
  await slider.and(page.locator('[aria-valuetext="0:00 / 3:20"]')).waitFor()
  assert.deepEqual(seekCommands().slice(seekCount), [], 'Switching songs does not commit a drag')
  await page.mouse.up()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.deepEqual(seekCommands().slice(seekCount), [], 'Releasing a drag for the previous song sends no command')
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/commands') && response.request().postDataJSON()?.attemptId === 'attempt-during-drag'),
    slider.press('ArrowRight'),
  ])
  assert.equal(seekCommands().at(-1).positionMs, 1000)

  televisionOnline = false
  playback.attemptId = 'attempt-1'
  playback.state = 'PLAYING'
  playback.positionMs = 130000
  revision++
  await stage.getByRole('status').filter({ hasText:'电视离线' }).waitFor()
  assert.equal(await slider.isDisabled(), true)
  assert.equal(await stage.getByRole('button', { name:'暂停', exact:true }).count(), 0)
  assert.equal(await stage.getByRole('button', { name:'点赞', exact:true }).count(), 0)
  await stage.getByText('上次进度', { exact:true }).waitFor()
  await setTimeout(1100)
  assert.equal(await slider.getAttribute('aria-valuetext'), '2:10 / 3:20')
  assert.equal(await stage.getByRole('button', { name:'原伴不对？纠正音轨' }).isEnabled(), true)
  televisionOnline = true
  revision++
  await stage.getByRole('status').filter({ hasText:'正在唱' }).waitFor()
  assert.equal(await slider.isEnabled(), true)
  await stage.getByRole('button', { name:'点赞' }).click()
  await stage.getByRole('button', { name:'切歌', exact:true }).click()
  await dialog.getByText('当前没有下一首，切歌后会等待大家点歌。', { exact: true }).waitFor()
  const confirmedRevision = revision
  queue.push({ id:'new-waiting', songId:secondSong.id, ownerId:'other', ownerName:'家人', status:'WAITING', song:secondSong })
  playback.state = 'PAUSED'
  revision++
  await page.waitForFunction(() => document.querySelector('.stage .tv-status')?.textContent === '已暂停')
  assert.equal(await dialog.getByText('当前没有下一首，切歌后会等待大家点歌。', { exact: true }).isVisible(), true)
  await dialog.getByRole('button', { name:'确认切歌' }).click()
  await dialog.getByText('队列已更新，请核对后重试').waitFor()
  assert.equal(commands.at(-1).expectedRevision, confirmedRevision)
  assert.equal(commands.at(-1).attemptId, 'attempt-1')
  assert.equal(await dialog.getByRole('button', { name:'重试原请求' }).count(), 0)
  const staleNext = commands.at(-1)
  const commandsAfterConflict = commands.length
  const nextSong = '下一首是《翻页得到的歌》，由家人点唱。'
  await dialog.getByText(nextSong, { exact: true }).waitFor()
  assert.equal(commands.length, commandsAfterConflict, 'Reviewing an updated queue must not issue a command')
  const updatedRevision = revision
  await dialog.getByRole('button', { name:'确认切歌' }).click()
  await dialog.waitFor({ state:'detached' })
  assert.equal(commands.length, commandsAfterConflict + 1)
  assert.equal(commands.at(-1).expectedRevision, updatedRevision)
  assert.equal(commands.at(-1).attemptId, staleNext.attemptId)
  assert.notEqual(commands.at(-1).requestId, staleNext.requestId)
  await stage.getByRole('button', { name:'切歌', exact:true }).click()
  await dialog.getByText(nextSong, { exact: true }).waitFor()
  await dialog.getByRole('button', { name:'先不操作' }).click()

  priorityItemId = 'new-waiting'
  queue = queue.map(item => ({ ...item, priority: item.id === priorityItemId }))
  queue.push({ id: 'replacement', songId: newSong.id, ownerId: 'guest', ownerName: '来客', status: 'WAITING', song: newSong })
  revision++
  await mobileNav.getByRole('button', { name: /已点/ }).click()
  const priorityTarget = page.locator('.queue-row').filter({ hasText: newSong.title })
  await priorityTarget.getByRole('button', { name: '插队', exact: true }).click()
  await dialog.getByText('替换下一首优先位？', { exact: true }).waitFor()
  queue.push({ id: 'another-request', songId: livingSong.id, ownerId: 'other', ownerName: '家人', status: 'WAITING', song: livingSong })
  const replacementRevision = ++revision
  await page.locator('.queue-row').filter({ hasText: livingSong.title }).waitFor()
  const [priorityResponse] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/commands') && response.request().postDataJSON()?.action === 'TOP'),
    dialog.getByRole('button', { name: '替换插队位', exact: true }).click(),
  ])
  assert.equal(priorityResponse.status(), 200, 'Replacing the priority slot should use the queue version already refreshed in the dialog')
  assert.equal(commands.at(-1).expectedRevision, replacementRevision)
  assert.equal(commands.at(-1).itemId, 'replacement')
  await dialog.waitFor({ state: 'detached' })
  await priorityTarget.getByRole('button', { name: '取消插队', exact: true }).waitFor()
  queue = queue.filter(item => !['replacement', 'another-request'].includes(item.id)).map(item => ({ ...item, priority: false }))
  priorityItemId = undefined
  revision++
  await mobileNav.getByRole('button', { name: '现场', exact: true }).click()

  await stage.getByRole('button', { name:'重唱' }).click()
  playback.attemptId = 'attempt-2'
  playback.state = 'PLAYING'
  revision++
  await page.waitForFunction(() => document.querySelector('.stage .tv-status')?.textContent === '正在唱')
  await dialog.getByRole('button', { name:'确认重唱' }).click()
  await dialog.getByText('当前歌曲已变化，请核对后重试').waitFor()
  assert.equal(commands.at(-1).attemptId, 'attempt-1')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state:'detached' })
  await stage.getByRole('button', { name:'重唱' }).click()
  await dialog.getByRole('button', { name:'确认重唱' }).click()
  await dialog.getByRole('button', { name:'重试原请求' }).waitFor()
  assert.equal(await dialog.getByRole('button', { name:'确认重唱' }).isDisabled(), true)
  await dialog.getByRole('button', { name:'重试原请求' }).click()
  await dialog.waitFor({ state:'detached' })
  assert.deepEqual(commands.at(-1), commands.at(-2))
  await stage.getByRole('button', { name:'原伴不对？纠正音轨' }).click()
  await dialog.getByRole('button', { name:'一键对调' }).click()
  const retryRoleRequest = dialog.getByRole('button', { name:'重试原请求' })
  const appliedRoles = response => response.ok() && response.url().endsWith('/commands')
    && response.request().postDataJSON()?.action === 'APPLY_AUDIO_ROLES'
  await Promise.all([page.waitForResponse(appliedRoles), retryRoleRequest.click()])
  assert.deepEqual(commands.at(-1), commands.at(-2))
  await dialog.getByText('标记已保存，等待电视应用', { exact:true }).waitFor()
  execution.at(-1).status = 'FAILED'
  execution.at(-1).detail = '媒体重建失败'
  revision++
  await dialog.getByText('标记已保存，电视尚未应用').waitFor()
  await dialog.getByText(/媒体重建失败.*保存的标记会保留/).waitFor()
  const failedRequest = commands.at(-1).requestId
  const commandsBeforeReopen = commands.length
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state:'detached' })
  await feedbackOverlay.getByText('媒体重建失败', { exact:true }).waitFor()
  await stage.getByRole('button', { name:'原伴不对？纠正音轨' }).click()
  await dialog.getByText('标记已保存，电视尚未应用', { exact:true }).waitFor()
  await dialog.getByText(/媒体重建失败.*保存的标记会保留/).waitFor()
  assert.equal(await dialog.getByRole('combobox').first().inputValue(), 'stream:1')
  assert.equal(commands.length, commandsBeforeReopen)
  assert.equal(audioRoleWrites.length, 1)
  await Promise.all([page.waitForResponse(appliedRoles), dialog.getByRole('button', { name:'重新应用到电视' }).click()])
  await dialog.getByText('标记已保存，等待电视应用', { exact:true }).waitFor()
  assert.notEqual(commands.at(-1).requestId, failedRequest)
  execution.at(-1).status = 'EXECUTED'
  revision++
  await dialog.getByText('标记已保存，电视已应用', { exact:true }).waitFor()
  assert.deepEqual(audioRoleWrites, [{ originalId:'stream:1', backingId:'stream:0', revision:1 }])
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state:'detached' })
  await mobileNav.getByRole('button', { name:'点歌', exact:true }).click()
  await page.getByRole('button', { name:'缺歌反馈', exact:true }).click()
  await dialog.getByPlaceholder('想唱哪一首？').fill('没找到的歌')
  await dialog.getByRole('button', { name:'提交缺歌反馈' }).click()
  await dialog.getByRole('button', { name:'重试这条反馈' }).click()
  await dialog.getByText('缺歌反馈已记录').waitFor()
  assert.deepEqual(feedback[0], feedback[1])
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name:'本场信息' }).click()
  await dialog.getByRole('button', { name:'离开本场' }).click()
  await page.getByRole('heading', { name:'选择电视' }).waitFor()

  await page.setViewportSize({ width: 1250, height: 950 })
  await page.getByRole('button', { name:'书房电视' }).click()
  await page.getByRole('button', { name:'切换电视，当前书房电视' }).waitFor()
  assert.equal(await page.locator('.phone-screen').count(), 1)
  await page.getByLabel('手机比例').selectOption('custom')
  await page.locator('input[name=height]').fill('17.5')
  await page.locator('input[name=width]').fill('9')
  await page.getByRole('button', { name:'应用' }).click()
  const ratio = await page.locator('.phone-screen').evaluate(node => parseFloat(node.style.height) / parseFloat(node.style.width))
  assert.ok(Math.abs(ratio - 17.5 / 9) < 0.001)
  await page.locator('.now-open').click()
  await dialog.waitFor()
  assert.equal(await page.locator('.party-scroll').evaluate(node => node.style.overflow), 'hidden')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state:'detached' })
  assert.equal(await page.locator('.party-scroll').evaluate(node => node.style.overflow), '')
  await finder.getByRole('button', { name:'热门', exact:true }).click()
  await Promise.all([
    page.waitForRequest(req => req.url().includes('/library/popular?') && new URL(req.url()).searchParams.get('period') === '7d'),
    page.getByRole('button', { name:'近 7 天', exact:true }).click(),
  ])
  await page.getByRole('button', { name:'书房排行结果，歌曲详情' }).waitFor()
  await Promise.all([
    page.waitForRequest(req => new URL(req.url()).searchParams.get('q') === '旧场搜索'),
    search.fill('旧场搜索'),
  ])
  await page.getByRole('button', { name:'切换电视，当前书房电视' }).click()
  await page.getByRole('button', { name:'客厅电视' }).click()
  await page.getByRole('button', { name:'切换电视，当前客厅电视' }).waitFor()
  assert.equal(await page.getByLabel('手机比例').inputValue(), 'custom')
  assert.equal(await finder.getByRole('button', { name:'热门', exact:true }).getAttribute('aria-pressed'), 'true')
  assert.equal(await search.inputValue(), '')
  await page.getByRole('button', { name:'客厅排行结果，歌曲详情' }).waitFor()
  oldRankingRead.resolve()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.ok(calls.some(([path, query, , token]) => path.endsWith('/library/popular') && token === 'Bearer living-tv'
    && query.period === '7d' && query.page === '0' && query.q === ''))
  assert.equal(await page.getByRole('button', { name:'书房排行结果，歌曲详情' }).count(), 0)

  await finder.getByRole('button', { name:'分类', exact:true }).click()
  await filterButton.click()
  const genre = page.getByRole('button', { name:'风格', exact:true })
  const rock = page.getByRole('button', { name:'摇滚 1', exact:true })
  await genre.click()
  await Promise.all([
    page.waitForRequest(req => new URL(req.url()).searchParams.get('tagIds') === 'rock'),
    rock.click(),
  ])

  failedSnapshotParty = 'study'
  await page.getByRole('button', { name:'切换电视，当前客厅电视' }).click()
  await page.getByRole('button', { name:'书房电视' }).click()
  await page.getByRole('button', { name:'重新连接', exact:true }).waitFor()
  await page.getByText('电视状态暂时无法读取', { exact:true }).waitFor()
  await page.getByRole('button', { name:'切换电视', exact:true }).press('Enter')
  await page.getByRole('heading', { name:'选择电视' }).waitFor()
  const joinPage = page.locator('main.join-layout')
  assert.equal(await joinPage.evaluate(node => node === document.activeElement), true)
  assert.equal(await page.evaluate(() => sessionStorage.getItem('singverse-party')), null)
  await Promise.all([
    page.waitForRequest(req => {
      const { pathname, searchParams } = new URL(req.url())
      return pathname.endsWith('/library/songs') && req.headers().authorization === 'Bearer living-tv' && !searchParams.has('tagIds')
    }),
    page.getByRole('button', { name:'客厅电视' }).click(),
  ])
  await page.getByRole('button', { name:'切换电视，当前客厅电视' }).waitFor()
  assert.equal(await page.locator('main.layout').evaluate(node => node === document.activeElement), true)
  await filterButton.waitFor()
  assert.equal(await filterButton.getAttribute('aria-expanded'), 'true')
  assert.equal(await genre.getAttribute('aria-pressed'), 'true')
  assert.equal(await rock.getAttribute('aria-pressed'), 'false')

  assert.deepEqual(errors, [])
  console.log('PASS React Party: invite, catalog retries, favorites, artwork, version-bound confirms, roles, feedback, TV switching and desktop/custom ratio; ' + calls.length + ' mock API calls')
} finally {
  oldRankingRead.resolve()
  await browser.close()
  if (usingPreview) await new Promise(resolve => server.httpServer.close(resolve))
  else await server.close()
}
