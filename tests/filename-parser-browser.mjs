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
  const errors = []
  app.on('pageerror', error => errors.push(error.message))
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const base = '/api/v1/filename-parser'
  const route = '/admin/#/library/media/recognition'
  const profileInUse = '解析方案正被媒体来源使用，请先修改媒体来源的方案'
  const staleProfileRevision = '配置已被其他窗口修改，请加载最新配置并保留草稿'
  const catalogSample = '未匹配-测试歌名(消伴)-国语-流行.mkv'
  const presetName = '歌手-歌名-语种-曲库标签'
  const presetExpression = String.raw`(?P<artist>[^-]+)-(?P<title>[^()\[\]]+?)(?:\([^()]*\)|\[[^\[\]]*\])*-(?P<language>国语|普通话|粤语|广东话|英语|英文|日语|韩语|其他|其它|Mandarin|Cantonese|English|Japanese|Korean)-(?P<extra>.+)`
  const profiles = [
    { id: 'default', name: '默认方案', entries: [{ ruleId: 'forward', enabled: true }, { ruleId: 'reverse', enabled: false }] },
    { id: 'custom', name: '分享方案', entries: [{ ruleId: 'share', enabled: true }] },
    { id: 'spare', name: '备用方案', entries: [{ ruleId: 'reverse', enabled: true }] },
  ]
  const definitions = [
    { id: 'forward', name: '歌手-歌名', type: 'BUILTIN', expression: null, builtinId: 'hyphen', referencedBy: [{ id:'default',name:'默认方案' }] },
    { id: 'reverse', name: '歌名-歌手', type: 'BUILTIN', expression: null, builtinId: 'reverse-hyphen', referencedBy: [{ id:'default',name:'默认方案' }] },
    { id: 'share', name: '共享格式', type: 'TEMPLATE', expression: '{title}_{artist}', builtinId: null, referencedBy: [{ id:'custom',name:'分享方案' }] },
    { id: 'regex-preset', name: presetName, type: 'BUILTIN', expression: null, builtinId: 'library', referencedBy: [] },
  ]
  const builtinRules = [
    { id:'hyphen', type:'TEMPLATE', expression:'{artist}-{title}', name:'歌手-歌名', example:'周杰伦-晴天.mkv' },
    { id:'reverse-hyphen', type:'TEMPLATE', expression:'{title}-{artist}', name:'歌名-歌手', example:'晴天-周杰伦.mkv' },
    { id:'library', type:'REGEX', expression:presetExpression, name:presetName, example:'刀郎-孤独的牧羊人(消伴)-国语-流行.mkv' },
  ]
  let revision = 1, nextConflict = false, nextRuleConflict = false, nextLoadFailure = false
  let nextRuleDeleteConflict = false
  let nextProfileDeleteConflict = false
  let boundProfileId
  let pendingProfileLoad
  const previews = []
  const savedProfiles = []
  const profileDeletions = []
  const savedRules = []
  const sourceWrites = []
  const workspace = changedId => ({ revision, updatedAt:null, profiles, definitions, builtinRules, changedId })
  const row = { id:'dav', name:'媒体来源', type:'WEBDAV', location:'http://nas.test/music', parserProfileId:'default', username:'existing', passwordConfigured:true }
  const local = { id:'local', name:'本地歌曲', type:'LOCAL', location:'/media/华语', parserProfileId:'default' }
  const directoryReads = []
  await app.route('**/api/**', async route => {
    const req = route.request()
    const { pathname, searchParams } = new URL(req.url())
    const json = (value, status = 200) => route.fulfill({ json: value, status })
    const method = req.method()
    if (pathname === '/api/v1/auth/session') return json({ username:'admin',defaultPassword:false,mfaEnabled:false,recoveryCodesRemaining:0 })
    if (pathname === '/api/v1/auth/csrf') return json({ token:'csrf' })
    if (pathname === '/api/v1/media-sources') return json({ items:[row,local], totalElements:2 })
    if (pathname === '/api/v1/media-sources/local' && method === 'PUT') {
      sourceWrites.push(req.postDataJSON())
      return json({ ...local, ...sourceWrites.at(-1) })
    }
    if (pathname === '/api/v1/media-sources/local-directories') {
      const path = searchParams.get('path')
      directoryReads.push(path)
      if (!path) return json({ detail:'常用位置暂不可读' },503)
      const child = local.location + '/现场'
      if (path === local.location) return json({ path, parent:'/media', items:[{ name:'现场', path:child }], hasMore:false })
      if (path === child) return json({ path, parent:local.location, items:[], hasMore:false })
      return json({ detail:'目录不存在' },404)
    }
    if (pathname.endsWith('/embedded-metadata')) return json({ quality:{songs:1},counts:{},presence:{},budget:{},privateOrigins:[] })
    if (pathname.endsWith('/latest')) return route.fulfill({status:204})
    if (pathname === base + '/profiles/preview') {
      const request = req.postDataJSON()
      previews.push(request)
      if (nextConflict) { nextConflict = false; revision++; return json({detail:'配置变化'},409) }
      const attempts = request.entries.map(item => {
        const rule = definitions.find(rule => rule.id === item.ruleId)
        assert.ok(rule)
        const status = !item.enabled ? 'DISABLED' : request.filename === catalogSample && rule.builtinId !== 'library' ? 'NO_MATCH' : 'MATCHED'
        return { id: rule.id, name:rule.name, type:rule.type, status,
          detail:'测试匹配', captures:status === 'MATCHED'?{artist:'周杰伦',title:'晴天'}:{}, candidates:[] }
      })
      const selectedRule = attempts.find(item => item.status === 'MATCHED') ?? null
      return json({ revision, preview:{ selectedRule, attempts, matchTarget:request.filename, result:{
        originalFilename:request.filename, normalizedFilename:'匹配文件',title:selectedRule?'晴天':null,
        artists:selectedRule?['周杰伦']:[],confidence:0.8,unparsedTokens:[],needsReview:!selectedRule,
      } } })
    }
    if ([base + '/profiles',base + '/rule-definitions'].includes(pathname) && method === 'GET') {
      if (pathname === base + '/profiles') await pendingProfileLoad
      if (nextLoadFailure) { nextLoadFailure = false; return json({ detail:'配置暂时读取失败' },503) }
      return json(workspace(null))
    }
    if ((pathname === base + '/profiles' && method === 'POST') || (pathname.startsWith(base + '/profiles/') && method === 'PUT')) {
      const input = req.postDataJSON()
      savedProfiles.push(input)
      assert.equal(input.revision, revision)
      const id = method === 'POST' ? 'created' : pathname.split('/').at(-1)
      const index = profiles.findIndex(item => item.id === id)
      if (index < 0) profiles.push({ ...input.profile, id })
      else profiles[index] = { ...input.profile, id }
      revision++
      return json(workspace(id))
    }
    if (pathname.startsWith(base + '/profiles/') && method === 'DELETE') {
      const id = pathname.split('/').at(-1)
      const expected = Number(searchParams.get('revision'))
      profileDeletions.push({ id, revision: expected })
      if (nextProfileDeleteConflict) { nextProfileDeleteConflict = false; revision++ }
      if (expected !== revision) return json({ detail: staleProfileRevision }, 409)
      if (id === boundProfileId) return json({ detail: profileInUse }, 409)
      const index = profiles.findIndex(item => item.id === id)
      assert.ok(index >= 0)
      profiles.splice(index, 1)
      revision++
      return json(workspace(id))
    }
    if (pathname.startsWith(base + '/rule-definitions/') && method === 'DELETE') {
      assert.equal(Number(searchParams.get('revision')), revision)
      if (nextRuleDeleteConflict) { nextRuleDeleteConflict = false; revision++; return json({ detail:'规则库修订号变化' },409) }
      return json({ detail:'规则仍被使用', referencedBy:[{id:'custom',name:'分享方案'}] },409)
    }
    if ((pathname === base + '/rule-definitions' && method === 'POST') || (pathname.startsWith(base + '/rule-definitions/') && method === 'PUT')) {
      const input = req.postDataJSON()
      assert.equal(input.revision, revision)
      if (nextRuleConflict) { nextRuleConflict = false; revision++; return json({ detail:'规则修订号变化' },409) }
      if (input.definition.expression === '^无命名组$') return json({ detail:'正则缺少命名组', field:'expression' },400)
      const newId = savedRules.length === 0 ? 'new-rule' : `new-rule-${savedRules.length}`
      const id = method === 'POST' ? newId : pathname.split('/').at(-1)
      savedRules.push(input)
      const index = definitions.findIndex(rule => rule.id === id)
      if (index < 0) definitions.push({ id, ...input.definition, referencedBy:[] })
      else definitions[index] = { ...definitions[index], ...input.definition }
      revision++
      return json(workspace(id))
    }
    return json({detail:'Unexpected mock call: '+pathname},404)
  })

  const name = app.getByLabel('方案名称')
  const selectedProfile = app.getByLabel('当前方案')
  const initialProfileLoad = Promise.withResolvers()
  pendingProfileLoad = initialProfileLoad.promise
  try {
    await Promise.all([
      app.waitForRequest(request => new URL(request.url()).pathname === base + '/profiles'),
      app.goto(origin + route + '?profile=custom'),
    ])
    await app.getByText('正在读取解析方案…', { exact: true }).waitFor()
    const removedBookmark = '#/library/media/recognition?profile=removed'
    await Promise.all([
      app.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/auth/session'),
      app.evaluate(hash => { location.hash = hash }, removedBookmark),
    ])
    await app.waitForURL(url => url.hash === removedBookmark)
    await app.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await selectedProfile.count(), 0)
  } finally {
    pendingProfileLoad = undefined
    initialProfileLoad.resolve()
  }
  await app.getByRole('alert').getByText('指定方案不存在，已显示默认方案。', { exact: true }).waitFor()
  assert.equal(await selectedProfile.inputValue(), 'default')
  assert.equal(await name.inputValue(), '默认方案')
  await app.goto(origin + route + '?profile=custom&profile=spare')
  await name.waitFor()
  assert.equal(await selectedProfile.inputValue(), 'default')
  assert.equal(await name.inputValue(), '默认方案')
  await app.goto(origin + route + '?profile=custom')
  await selectedProfile.locator('option:checked').filter({ hasText:'分享方案' }).waitFor({ state:'attached' })
  assert.equal(await name.inputValue(), '分享方案')
  assert.equal(previews.length, 0)
  await app.getByRole('button', {name:'试解析'}).click()
  await app.getByTestId('parsed-title').getByText('晴天').waitFor()
  assert.deepEqual(previews[0], { filename:'周杰伦-晴天.mkv', revision:1, entries:[{ruleId:'share',enabled:true}] })
  await app.getByRole('button', { name:'周杰伦-晴天', exact:true }).click()
  assert.equal(await app.getByText('结果已过期，请重新试解析',{exact:true}).count(),0)
  assert.equal(previews.length,1)

  await name.fill('待保护')
  const leaveBookmark = app.getByRole('dialog', { name: '未保存草稿' })
  await app.evaluate(() => { location.hash = '#/library/media/recognition?profile=custom&profile=spare' })
  await leaveBookmark.getByRole('button', { name:'继续编辑' }).click()
  assert.equal(new URL(app.url()).hash, '#/library/media/recognition?profile=custom')
  assert.equal(await name.inputValue(), '待保护')
  await app.getByLabel('当前方案').selectOption('default')
  await app.getByRole('dialog', { name:'未保存草稿' }).getByRole('button', { name:'继续编辑' }).click()
  assert.equal(await name.inputValue(), '待保护')
  assert.equal(await app.getByLabel('当前方案').inputValue(), 'custom')
  await app.evaluate(() => { location.hash = '#/overview' })
  await leaveBookmark.getByRole('button', { name: '继续编辑' }).click()
  assert.equal(new URL(app.url()).hash, '#/library/media/recognition?profile=custom')
  assert.equal(await name.inputValue(), '待保护')
  assert.equal(await app.evaluate(() => {
    const event = new Event('beforeunload', { cancelable:true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }), true)
  const openCatalog = app.getByRole('button', { name:'添加格式', exact:true })
  await openCatalog.press('Enter')
  const formats = app.getByRole('dialog', {name:'添加格式'})
  const catalogSearch = formats.getByLabel('搜索格式', { exact:true })
  const clearCatalogSearch = formats.getByRole('button', { name:'清除格式搜索' })
  await catalogSearch.fill('没有这种格式')
  await formats.getByText('没有找到格式', { exact:true }).waitFor()
  await clearCatalogSearch.click()
  await catalogSearch.and(app.locator(':focus')).waitFor()
  assert.equal(await catalogSearch.inputValue(), '')
  await formats.locator('[data-catalog-id=forward]').getByRole('button',{name:'添加',exact:true}).click()
  await app.keyboard.press('Escape')
  await formats.waitFor({ state:'hidden' })
  await openCatalog.and(app.locator(':focus')).waitFor({ timeout:1800 })
  await openCatalog.press('Enter')
  await formats.getByRole('button', { name:'自定义格式', exact:true }).press('Enter')
  const formatEditor = app.getByRole('dialog', { name:'自定义格式' })
  await formatEditor.waitFor()
  await app.keyboard.press('Escape')
  await formatEditor.waitFor({ state:'hidden' })
  await openCatalog.and(app.locator(':focus')).waitFor({ timeout:1800 })
  await app.getByRole('button',{name:'上移 歌手-歌名'}).click()
  await app.getByRole('switch',{name:'启用 歌手-歌名'}).uncheck()
  await app.getByText('结果已过期，请重新试解析').waitFor()

  nextConflict = true
  await app.getByRole('button',{name:'试解析'}).click()
  await app.getByText('配置变化',{exact:true}).waitFor()
  await app.getByRole('button',{name:'加载最新配置，保留草稿'}).click()
  await app.getByText(/草稿已保留/).waitFor()
  assert.equal(await name.inputValue(), '待保护')
  const openFormat = app.getByRole('button', { name:'自定义格式', exact:true })
  await openFormat.press('Enter')
  await formatEditor.getByLabel('格式名称').fill('名字在前')
  await formatEditor.getByLabel('格式表达式').fill('{title}_{artist}')
  await formatEditor.getByRole('button',{name:'保存格式'}).click()
  await app.getByRole('switch',{name:'启用 名字在前'}).waitFor()
  await openFormat.and(app.locator(':focus')).waitFor({ timeout:1800 })
  assert.equal(savedRules[0].revision, 2)
  await name.fill('待保护中间候选')
  await name.dispatchEvent('compositionstart')
  await name.dispatchEvent('keydown', { key:'Enter', code:'Enter', isComposing:true })
  await name.dispatchEvent('compositionend', { data:'待保护' })
  await name.dispatchEvent('keyup', { key:'Enter', code:'Enter', isComposing:false })
  await app.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(savedProfiles.length, 0)
  await name.fill('待保护')
  await app.keyboard.down('Enter')
  await app.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(savedProfiles.length, 0)
  await app.keyboard.up('Enter')
  await app.getByText('已保存方案',{exact:true}).waitFor()
  assert.deepEqual(savedProfiles[0], { revision:3, profile:{name:'待保护', entries:[
    {ruleId:'forward',enabled:false},{ruleId:'share',enabled:true},{ruleId:'new-rule',enabled:true},
  ]} })

  await app.getByRole('button',{name:'复制',exact:true}).click()
  await app.getByRole('button',{name:'试解析'}).click()
  await app.getByTestId('parsed-title').getByText('晴天').waitFor()
  await app.getByRole('button',{name:'保存方案',exact:true}).first().click()
  await app.waitForURL('**/admin/#/library/media/recognition?profile=created')
  assert.equal(await app.getByTestId('parsed-title').textContent(),'晴天')
  assert.equal(await app.getByText('结果已过期，请重新试解析',{exact:true}).count(),0)
  assert.equal(savedProfiles[1].profile.name,'待保护（副本）')

  await app.goto(origin + '/admin/#/library/filename-parser-profiles?profile=created&view=compat#formats')
  await app.waitForURL('**/admin/#/library/media/recognition?profile=created&view=compat#formats')
  await name.waitFor()
  assert.equal(await app.getByLabel('当前方案').inputValue(), 'created')
  await app.goto(origin + '/admin/#/library/filename-parser?profile=custom&view=compat#definitions')
  await app.waitForURL('**/admin/#/library/media/recognition/rules?profile=custom&view=compat#definitions')
  await app.getByRole('heading',{name:'自定义规则'}).waitFor()
  const openSharedRule = app.getByRole('button', { name:'编辑 共享格式', exact:true })
  const ruleEditor = app.getByRole('dialog',{name:'编辑解析规则'})
  await app.setViewportSize({ width:320, height:700 })
  await openSharedRule.waitFor({ state:'attached' })
  const ruleActions = app.getByRole('row').filter({ has: openSharedRule })
  const actions = await ruleActions.evaluate(row => {
    const scroller = row.closest('table').parentElement
    const clip = scroller.getBoundingClientRect()
    return {
      fits: scroller.scrollWidth <= scroller.clientWidth,
      left: Math.max(0, clip.left),
      right: Math.min(innerWidth, clip.right),
      bounds: [...row.querySelectorAll('td:last-child button')].map(button => {
        const { left, right } = button.getBoundingClientRect()
        return { left, right }
      }),
    }
  })
  assert.equal(actions.fits, true)
  assert.equal(actions.bounds.length, 3)
  for (const bounds of actions.bounds) {
    assert.ok(bounds.left >= actions.left && bounds.right <= actions.right, JSON.stringify({ bounds, actions }))
  }
  const expression = ruleActions.locator('details')
  await expression.locator('summary').click()
  await expression.locator('code').waitFor()
  assert.match((await expression.locator('code').textContent()).trim(), /\S/)
  await openSharedRule.scrollIntoViewIfNeeded()
  const editRuleBounds = await openSharedRule.boundingBox()
  await app.mouse.click(editRuleBounds.x + editRuleBounds.width / 2, editRuleBounds.y + editRuleBounds.height / 2)
  await ruleEditor.waitFor()
  await app.keyboard.press('Escape')
  await ruleEditor.waitFor({state:'hidden'})
  await openSharedRule.and(app.locator(':focus')).waitFor({ timeout:1800 })
  await app.setViewportSize({ width:1440, height:900 })
  const deleteShared = app.getByRole('button',{name:'删除 共享格式'})
  const failure = app.getByRole('alert').filter({hasText:'规则仍被使用'})
  await deleteShared.click()
  await failure.getByRole('link',{name:/分享方案/}).waitFor()
  nextLoadFailure = true
  await app.getByRole('button',{name:'加载最新规则库，保留编辑内容'}).click()
  const ruleLoadFailure = app.getByRole('alert').filter({hasText:'配置暂时读取失败'})
  await ruleLoadFailure.waitFor()
  assert.equal(await ruleLoadFailure.getByRole('link').count(), 0)

  await deleteShared.click()
  await failure.waitFor()
  assert.equal(await app.getByRole('button',{name:`编辑 ${presetName}`,exact:true}).count(), 0)
  assert.equal(await app.getByRole('button',{name:`删除 ${presetName}`,exact:true}).count(), 0)
  await app.getByRole('button',{name:`复制 ${presetName}`,exact:true}).click()
  const ruleExpression = ruleEditor.getByLabel('规则表达式')
  const saveShared = ruleEditor.getByRole('button',{name:'保存规则'})
  assert.equal(await ruleEditor.getByLabel('规则名称').inputValue(), `${presetName}（副本）`)
  assert.equal(await ruleEditor.getByLabel('规则类型').inputValue(), 'REGEX')
  assert.equal(await ruleExpression.inputValue(), presetExpression)
  await ruleExpression.fill('^无命名组$')
  await saveShared.click()
  await ruleEditor.getByRole('alert').getByText('expression：正则缺少命名组').waitFor()
  assert.equal(await ruleExpression.inputValue(), '^无命名组$')
  await ruleExpression.fill(presetExpression)
  await saveShared.click()
  await ruleEditor.waitFor({state:'hidden'})
  await failure.waitFor({state:'hidden'})
  await app.getByRole('button',{name:`编辑 ${presetName}（副本）`}).waitFor()
  assert.deepEqual(savedRules.at(-1).definition, { name:`${presetName}（副本）`, type:'REGEX', expression:presetExpression, builtinId:null })

  nextRuleDeleteConflict = true
  await deleteShared.click()
  await app.getByRole('alert').getByText('规则库修订号变化').waitFor()
  assert.equal(await deleteShared.isDisabled(), true)
  await app.getByRole('button',{name:'编辑 共享格式'}).click()
  await ruleExpression.fill('{title} / {artist}')
  assert.equal(await saveShared.isDisabled(), true)
  const recoverLibrary = ruleEditor.getByRole('button',{name:'加载最新规则库，保留编辑内容'})
  nextLoadFailure = true
  await recoverLibrary.click()
  await ruleEditor.getByRole('alert').getByText('配置暂时读取失败').waitFor()
  assert.equal(await saveShared.isDisabled(), true)
  await recoverLibrary.click()
  assert.equal(await ruleExpression.inputValue(), '{title} / {artist}')
  await saveShared.click()
  await ruleEditor.waitFor({state:'hidden'})
  assert.equal(savedRules.at(-1).revision, revision - 1)
  assert.equal(savedRules.at(-1).definition.expression, '{title} / {artist}')

  await deleteShared.click()
  await failure.getByRole('link',{name:/分享方案/}).click()
  await app.getByLabel('方案名称').waitFor()
  assert.equal(await app.getByLabel('方案名称').inputValue(), '待保护')
  await app.getByLabel('方案名称').fill('应丢弃的草稿')
  await app.evaluate(() => { location.hash = '#/overview' })
  await leaveBookmark.getByRole('button', { name: '放弃修改' }).click()
  await app.waitForURL('**/admin/#/overview')
  await app.getByRole('heading', { name: '曲库概览' }).waitFor()
  await app.goBack()
  await app.waitForURL('**/admin/#/library/media/recognition?profile=custom')
  await app.getByLabel('方案名称').waitFor()
  assert.equal(await app.getByLabel('方案名称').inputValue(), '待保护')

  await app.getByRole('button',{name:'试解析'}).click()
  await app.getByTestId('parsed-title').getByText('晴天').waitFor()
  await name.fill('处理删除冲突时保留的草稿')
  const manageProfiles = app.getByRole('button',{name:'管理',exact:true})
  await manageProfiles.press('Enter')
  const manager = app.getByRole('dialog',{name:'方案管理'})
  const deleteSpare = manager.getByRole('button',{name:'删除方案 备用方案'})
  const confirmDelete = app.getByRole('dialog',{name:'删除方案',exact:true}).getByRole('button',{name:'删除方案',exact:true})
  const reloadManager = manager.getByRole('button',{name:'加载最新配置，保留草稿'})
  boundProfileId = 'spare'
  await deleteSpare.click()
  await confirmDelete.click()
  await manager.getByText(profileInUse,{exact:true}).waitFor()
  assert.equal(await reloadManager.count(),0)
  await manager.getByRole('button',{name:'完成',exact:true}).click()
  await manageProfiles.and(app.locator(':focus')).waitFor({ timeout:1800 })
  assert.equal(await app.getByText('结果已过期，请重新试解析',{exact:true}).count(),0)
  assert.equal(await app.getByRole('button',{name:'保存方案',exact:true}).first().isEnabled(),true)

  await manageProfiles.click()
  nextProfileDeleteConflict = true
  await deleteSpare.click()
  await confirmDelete.click()
  await manager.getByText(staleProfileRevision,{exact:true}).waitFor()
  assert.equal(await deleteSpare.isDisabled(),true)
  assert.equal(profileDeletions.at(-1).revision,revision - 1)
  nextLoadFailure = true
  await reloadManager.click()
  await manager.getByText('配置暂时读取失败',{exact:true}).waitFor()
  assert.equal(await deleteSpare.isDisabled(),true)
  await reloadManager.click()
  boundProfileId = undefined
  await deleteSpare.click()
  await confirmDelete.click()
  await manager.getByText('备用方案',{exact:true}).waitFor({state:'hidden'})
  assert.equal(profileDeletions.at(-1).revision,revision - 1)
  await manager.getByRole('button',{name:'完成',exact:true}).click()
  assert.equal(await name.inputValue(),'处理删除冲突时保留的草稿')
  await app.getByText('结果已过期，请重新试解析',{exact:true}).waitFor()
  assert.equal(await app.getByTestId('parsed-title').textContent(),'晴天')

  await app.getByLabel('文件名',{exact:true}).fill(catalogSample)
  await app.getByRole('button',{name:'试解析'}).click()
  await app.getByText('未提取到完整的歌名和歌手',{exact:true}).waitFor()
  await name.fill('候选冲突时保留草稿')
  nextConflict = true
  const openSuggestions = app.getByRole('button', { name:'找其他适合的格式' })
  await openSuggestions.press('Enter')
  await formats.getByText('配置变化',{exact:true}).waitFor()
  nextLoadFailure = true
  const reloadCandidates = formats.getByRole('button',{name:'加载最新配置，保留草稿'})
  await reloadCandidates.click()
  await formats.getByText('配置暂时读取失败',{exact:true}).waitFor()
  await reloadCandidates.click()
  await formats.getByRole('button',{name:'重新检测'}).click()
  await formats.locator('[data-catalog-id=forward]').getByText('未完整匹配').waitFor()
  assert.deepEqual(previews.at(-1), { filename:catalogSample, revision, entries:[{ ruleId:'forward', enabled:true },{ ruleId:'reverse', enabled:true },{ ruleId:'regex-preset', enabled:true }] })
  const candidateRows = formats.locator('[data-catalog-id]')
  assert.equal(await candidateRows.first().getAttribute('data-catalog-id'), 'regex-preset')
  const readsBeforeClear = previews.length
  const writesBeforeClear = savedProfiles.length
  await catalogSearch.fill('没有这种格式')
  await formats.getByText('没有找到格式', { exact:true }).waitFor()
  await clearCatalogSearch.click()
  await candidateRows.first().getByText('可完整提取，仍需核对字段方向', { exact:false }).waitFor()
  assert.equal(await candidateRows.first().getAttribute('data-catalog-id'), 'regex-preset')
  assert.equal(previews.length, readsBeforeClear)
  assert.equal(savedProfiles.length, writesBeforeClear)
  await formats.getByRole('button',{name:'完成'}).click()
  await openSuggestions.and(app.locator(':focus')).waitFor({ timeout:1800 })
  assert.equal(await name.inputValue(), '候选冲突时保留草稿')
  await app.getByRole('button',{name:'保存方案',exact:true}).first().click()
  await app.getByText('已保存方案',{exact:true}).waitFor()

  await app.evaluate(() => { location.hash = '#/library/media/recognition?profile=missing-profile' })
  await app.waitForURL('**?profile=missing-profile')
  await app.reload()
  const missingProfile = app.getByText('指定方案不存在，已显示默认方案。', { exact:true })
  await missingProfile.waitFor()
  assert.equal(await app.getByLabel('当前方案').inputValue(), 'default')
  await name.fill('默认方案的未保存草稿')
  for (const answer of ['继续编辑', '放弃修改']) {
    await app.evaluate(() => { location.hash = '#/library/media/recognition?profile=default' })
    await leaveBookmark.getByRole('button', { name:answer }).click()
    if (answer === '继续编辑') {
      await app.waitForURL('**?profile=missing-profile')
      assert.equal(await name.inputValue(), '默认方案的未保存草稿')
    }
  }
  await app.waitForURL('**?profile=default')
  await app.getByText('已保存方案', { exact:true }).waitFor()
  await missingProfile.waitFor({ state:'hidden' })
  assert.equal(await name.inputValue(), '默认方案')

  await app.goto(origin + '/admin/#/library/media')
  const localSource = app.getByRole('article', { name:'本地歌曲' })
  await localSource.getByRole('button', { name:'本地歌曲的更多操作' }).click()
  await localSource.getByRole('button', { name:'编辑', exact:true }).click()
  const localEditor = app.getByRole('dialog', { name:'编辑歌曲来源' })
  await localEditor.getByRole('button', { name:'选择文件夹' }).click()
  const picker = app.getByRole('dialog', { name:'选择歌曲文件夹' })
  const folders = picker.getByRole('group', { name:'文件夹列表' })
  await folders.getByRole('button', { name:'进入 现场' }).press('Enter')
  await picker.getByRole('navigation', { name:'目录位置' }).getByRole('button', { name:'现场' }).waitFor()
  assert.equal(await picker.getByRole('textbox', { name:'目录路径' }).inputValue(), local.location + '/现场')
  await app.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '文件夹列表')
  assert.deepEqual(directoryReads, ['', local.location, local.location + '/现场'])
  await picker.getByRole('button', { name:'取消', exact:true }).click()
  await localEditor.getByRole('button', { name:'取消', exact:true }).click()
  await localEditor.waitFor({ state:'hidden' })

  await localSource.getByRole('button', { name:'文件名识别：默认方案', exact:true }).click()
  const localWorkbench = app.getByRole('dialog', { name:'本地歌曲 · 文件名识别' })
  await localWorkbench.getByLabel('方案名称').fill('唱片目录识别')
  nextLoadFailure = true
  await localWorkbench.getByRole('button', { name:'保存并使用', exact:true }).first().click()
  await localEditor.getByText('配置暂时读取失败', { exact:true }).waitFor()
  const profileSaved = '解析方案已保存，不会自动重扫。'
  await localEditor.getByRole('status').getByText(profileSaved, { exact:true }).waitFor({ timeout:2000 })
  await localEditor.getByRole('button', { name:'重新加载解析方案' }).click()
  const localProfile = localEditor.getByLabel('解析方案')
  await localProfile.locator('option:checked').filter({ hasText:'唱片目录识别' }).waitFor({ state:'attached' })
  assert.equal(await localProfile.inputValue(), 'default')
  await localEditor.getByRole('button', { name:'取消', exact:true }).click()
  await localEditor.waitFor({ state:'hidden' })
  await localSource.getByRole('button', { name:'文件名识别：唱片目录识别', exact:true }).waitFor()
  assert.equal(sourceWrites.length, 0)

  profiles[0] = { ...profiles[0], name:'另一个窗口更新的方案' }
  revision++
  await app.getByRole('button', { name:'歌曲来源的更多操作' }).click()
  await app.getByRole('button', { name:'刷新', exact:true }).click()
  await localSource.getByRole('button', { name:'文件名识别：另一个窗口更新的方案', exact:true }).waitFor()

  const source = app.getByRole('article',{name:'媒体来源'})
  await source.getByRole('button',{name:'媒体来源的更多操作'}).click()
  await source.getByRole('button',{name:'维护与设置'}).click()
  await app.getByRole('dialog',{name:'媒体来源 · 维护与设置'}).getByRole('button',{name:'编辑来源'}).click()
  const sourceEditor = app.getByRole('dialog',{name:'编辑歌曲来源'})
  await sourceEditor.getByLabel('用户名（可选）').fill('还没保存的用户名')
  await sourceEditor.getByLabel('密码 / 应用密码（留空保留）').fill('test-password')
  await sourceEditor.getByRole('button',{name:'试验与调整'}).click()
  const workbench = app.getByRole('dialog',{name:'媒体来源 · 文件名识别'})
  await workbench.getByText('表达式与匹配诊断',{exact:true}).click()
  await workbench.getByRole('button',{name:'管理共享格式'}).click()
  const shared = app.getByRole('dialog',{name:'媒体来源 · 自定义规则'})
  const openEmbeddedRule = shared.getByRole('button',{name:'编辑 共享格式'})
  await openEmbeddedRule.press('Enter')
  const editRule = app.getByRole('dialog',{name:'编辑解析规则'})
  await editRule.getByText(/保存会影响 1 个引用方案/).waitFor()
  await editRule.getByLabel('规则表达式').fill('{title}__{artist}')
  nextRuleConflict = true
  const saveRule = editRule.getByRole('button',{name:'保存规则'})
  await saveRule.click()
  await editRule.getByText('规则修订号变化',{exact:true}).waitFor()
  assert.equal(await saveRule.isDisabled(),true)
  nextLoadFailure = true
  const reloadRules = editRule.getByRole('button',{name:'加载最新规则库，保留编辑内容'})
  await reloadRules.click()
  await editRule.getByText('配置暂时读取失败',{exact:true}).waitFor()
  assert.equal(await editRule.getByLabel('规则表达式').inputValue(),'{title}__{artist}')
  await reloadRules.click()
  await saveRule.click()
  await editRule.waitFor({state:'hidden'})
  await openEmbeddedRule.and(app.locator(':focus')).waitFor({ timeout:1800 })
  assert.deepEqual(savedRules.at(-1), { revision:revision - 1, definition:{ name:'共享格式',type:'TEMPLATE',expression:'{title}__{artist}',builtinId:null } })
  await shared.getByRole('button',{name:/返回识别方案/}).click()
  await workbench.getByLabel('当前方案').selectOption('custom')
  await workbench.getByRole('button',{name:'试解析'}).click()
  await workbench.getByTestId('parsed-title').getByText('晴天').waitFor()
  assert.equal(previews.at(-1).revision,revision)
  await workbench.getByRole('button',{name:'使用此方案并返回'}).click()
  assert.equal(await sourceEditor.getByLabel('解析方案').inputValue(), 'custom')
  assert.equal(await sourceEditor.getByText(profileSaved, { exact:true }).count(), 0)
  assert.equal(await sourceEditor.getByLabel('用户名（可选）').inputValue(), '还没保存的用户名')
  assert.equal(await sourceEditor.getByLabel('密码 / 应用密码（留空保留）').inputValue(), 'test-password')
  assert.deepEqual(errors, [])
  console.log('PASS React filename parser: legacy deep links, draft discard, preview freshness, preset copy, rule revision recovery, source credentials and folder discovery fallback')
} finally {
  await browser?.close()
  await server.close()
}
