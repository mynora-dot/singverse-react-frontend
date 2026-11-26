import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { setTimeout } from 'node:timers/promises'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
  chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync)
const server = await createServer({ server: { host:'127.0.0.1', port:0 } })
await server.listen()
let browser
try {
  browser = await chromium.launch({ executablePath })
  const app = await browser.newPage({ viewport:{width:1440,height:900} })
  app.setDefaultTimeout(6000)
  await app.clock.install()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const errors = []
  app.on('pageerror', error => errors.push(error.message))
  let connection = { mode:'AUTO',endpoint:'',hasToken:false,automaticEndpoint:'http://compute.test:8090',automaticHasToken:true,revision:1,mappings:[] }
  let hardware = { backend:'auto',effectiveBackend:'qsv',deploymentBackend:'auto',revision:3,writable:true,cpuFallback:true,detectedBackends:['qsv'] }
  let failNextHardwareRead = false
  let capabilities = [{ backend:'qsv', installed:true, samplePassed:true, codecs:{ h264:{ samplePassed:true } }, decodeAcceleration:true, toneMappingAcceleration:false, zeroCopy:true }]
  let hardwareReads = 0
  const model = { id:'htdemucs',installed:false,writable:true,maxBytes:32,version:'fixture' }
  let node = {
    environment:{system:'Linux',architecture:'x86_64',processor:'fixture',versions:{}},
    memoryAvailableBytes:8*1024**3,diskFreeBytes:20*1024**3,selected:null,selection:'auto',cpuFallback:true,resourceReady:true,
    model,models:[model],backends:[{id:'cpu',state:'UNVERIFIED',detected:true,reason:''},{id:'openvino',state:'UNVERIFIED',detected:true,reason:''}],
    separation:{version:1,profiles:[{id:'DSP_FAST',ready:true},{id:'LEGACY_DEMUCS',ready:false}],backends:[]},
    operation:{state:'IDLE',bytes:0},instructions:{},
  }
  const tests = [], discoveries = [], pairs = [], saves = [], policies = [], videoTests = [], modelCalls = []
  const modelImports = []
  let nodeReads = 0
  let heldNodeRead
  let connectionReads = 0
  const base = '/api/v1/compute-node'
  const audio = '/api/v1/audio-processing'
  const transcode = '/api/v1/transcoding'
  const configurationConflict = '配置已被修改，请刷新后重试'
  const candidate = { id:'connection', name:'测试计算节点', endpoint:'http://192.168.5.5:18090', nodeId:'another', pairingAvailable:true,message:'' }
  await app.route('**/api/**', route => {
    const req = route.request()
    const { pathname } = new URL(req.url())
    const method = req.method()
    const json = (value, status = 200) => route.fulfill({json:value,status})
    if (pathname === '/api/v1/auth/session') return json({username:'admin',defaultPassword:false,mfaEnabled:false,recoveryCodesRemaining:0})
    if (pathname === '/api/v1/auth/csrf') return json({token:'csrf'})
    if (pathname === base && method === 'GET') {
      connectionReads++
      return json(connection)
    }
    if (pathname === base && method === 'PUT') {
      const input = req.postDataJSON()
      saves.push(input)
      if (input.revision !== connection.revision) return json({ detail: configurationConflict }, 409)
      connection = { ...connection, mode: input.mode, revision: connection.revision + 1 }
      if (input.mode === 'MANUAL') connection = { ...connection, endpoint: input.endpoint, mappings: input.mappings }
      return json(connection)
    }
    if (pathname === base + '/test') {
      const input = req.postDataJSON()
      tests.push(input)
      if (input.revision !== connection.revision) return json({ detail: configurationConflict }, 409)
      return input.endpoint.includes('offline.test') ? json({status:'CALLBACK_FAILED',message:'节点回源失败',capabilities:[],elapsedMs:40})
        : json({status:'AVAILABLE',message:'连接正常',capabilities:['transcode-hls','media-probe'],elapsedMs:20})
    }
    if (pathname === base + '/discovery') {
      discoveries.push(req.postDataJSON())
      return json({ items:[{ ...candidate, id: discoveries.length === 1 ? candidate.id : `ticket-${discoveries.length}` }], message:'发现一台可配对节点' })
    }
    if (pathname === base + '/pair') {
      pairs.push(req.postDataJSON())
      if (pairs.at(-1).revision !== connection.revision || pairs.length === 1) {
        if (pairs.length === 1) connection = { ...connection, revision:2 }
        return json({detail:configurationConflict},409)
      }
      if (pairs.length === 2) return json({detail:'发现结果已过期，请重新扫描'},404)
      if (pairs.length === 3) return json({detail:'节点身份已变化，请重新扫描'},409)
      connection = { ...connection, mode:'MANUAL', endpoint:candidate.endpoint, hasToken:true,revision:connection.revision+1 }
      return json(connection)
    }
    if (pathname === transcode + '/hardware-settings') {
      if (method === 'POST') {
        const input = req.postDataJSON()
        policies.push(input)
        if (input.revision !== hardware.revision) return json({detail:'硬件设置已经变化'},409)
        hardware = { ...hardware,...input,effectiveBackend:input.backend === 'auto' ? 'qsv' : input.backend,revision:hardware.revision+1 }
      } else {
        hardwareReads++
        if (failNextHardwareRead) {
          failNextHardwareRead = false
          return json({detail:'硬件配置重读暂不可用'},503)
        }
      }
      return json(hardware)
    }
    if (pathname === transcode + '/hardware-settings/test') {
      videoTests.push(req.postDataJSON())
      return json({passed:true,backend:'qsv',hardware:true,elapsedMs:5})
    }
    if (pathname === transcode + '/capabilities') return json({backends:capabilities})
    if (pathname === audio + '/node') {
      nodeReads++
      if (heldNodeRead) {
        const read = heldNodeRead
        const payload = node
        heldNodeRead = undefined
        read.started.resolve()
        return read.release.promise.then(() => json(payload))
      }
      return json(node)
    }
    if (pathname.startsWith(audio + '/model/')) {
      modelCalls.push(pathname)
      if (pathname.endsWith('/download')) node = { ...node, operation:{state:'DOWNLOADING',bytes:1} }
      if (pathname.endsWith('/cancel')) node = { ...node, operation:{state:'CANCELLED',bytes:1} }
      if (pathname.endsWith('/import')) {
        modelImports.push({
          csrf: req.headers()['x-csrf-token'],
          type: req.headers()['content-type'],
          bytes: req.postData(),
        })
        if (modelImports.length === 1) return json({detail:'模型校验暂时失败'},422)
        node = { ...node, model:{...model,installed:true},models:[{...model,installed:true}] }
      }
      return json({operation:node.operation})
    }
    return json({detail:'Unexpected fixture API: '+pathname},404)
  })

  await app.goto(origin + '/admin/#/system/compute')
  await app.getByRole('heading',{name:'计算服务已连接'}).waitFor()
  await app.getByRole('button', { name:'运行环境', exact:true }).click()
  const environment = app.getByRole('dialog', { name:'运行环境' })
  await environment.getByText('fixture', { exact:true }).waitFor()
  node = { ...node, environment: { ...node.environment, processor:'定时检测的处理器' } }
  await app.clock.runFor(31000)
  await environment.getByText('定时检测的处理器', { exact:true }).waitFor()
  const initialNodeReads = nodeReads
  await app.clock.runFor(20000)
  assert.equal(nodeReads, initialNodeReads)
  node = { ...node, environment: { ...node.environment, processor:'手动检测的处理器' } }
  await environment.getByRole('button', { name:'重新检测运行环境' }).click()
  await environment.getByText('手动检测的处理器', { exact:true }).waitFor()
  await app.clock.runFor(12000)
  await setTimeout(150)
  assert.equal(nodeReads, initialNodeReads + 1, 'The next idle read should be scheduled from the manual detection receipt')
  node = { ...node, environment: { ...node.environment, processor:'下一次定时检测的处理器' } }
  await app.clock.runFor(20000)
  await environment.getByText('下一次定时检测的处理器', { exact:true }).waitFor()
  assert.equal(nodeReads, initialNodeReads + 2)

  function holdNextNodeRead() {
    const read = { started: Promise.withResolvers(), release: Promise.withResolvers() }
    heldNodeRead = read
    const started = Promise.race([read.started.promise, setTimeout(6000, null, { ref: false }).then(() => {
      throw new Error('The expected node read did not start')
    })])
    return { started, release: read.release.resolve }
  }
  async function setHidden(hidden) {
    await app.evaluate(value => {
      Object.defineProperties(document, {
        hidden: { configurable: true, value },
        visibilityState: { configurable: true, value: value ? 'hidden' : 'visible' },
      })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  }

  node = { ...node, environment: { ...node.environment, processor: '离开前开始的检测' } }
  const hiddenRead = holdNextNodeRead()
  await app.clock.runFor(31000)
  await hiddenRead.started
  const readsBeforeHidden = nodeReads
  await setHidden(true)
  await setHidden(false)
  await setHidden(true)
  hiddenRead.release()
  await environment.getByText('离开前开始的检测', { exact: true }).waitFor()
  await app.clock.runFor(40000)
  await setTimeout(100)
  assert.equal(nodeReads, readsBeforeHidden, 'A queued resume read must not start after the page is hidden again')

  const resumedRead = holdNextNodeRead()
  await setHidden(false)
  await resumedRead.started
  const readsBeforeResume = nodeReads
  for (const hidden of [true, false, true, false]) await setHidden(hidden)
  assert.equal(nodeReads, readsBeforeResume)
  node = { ...node, environment: { ...node.environment, processor: '回到前台后的最新检测' } }
  resumedRead.release()
  await environment.getByText('回到前台后的最新检测', { exact: true }).waitFor()
  await app.clock.runFor(1000)
  await setTimeout(100)
  assert.equal(nodeReads, readsBeforeResume + 1, 'Rapid visibility changes must queue only one follow-up read')

  const manualWait = holdNextNodeRead()
  await app.clock.runFor(31000)
  await manualWait.started
  const readsBeforeManual = nodeReads
  const manualResponse = app.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname === audio + '/node' && url.searchParams.get('refresh') === 'true'
  })
  await environment.getByRole('button', { name: '重新检测运行环境' }).click()
  await setHidden(true)
  node = { ...node, environment: { ...node.environment, processor: '主动检测的最新响应' } }
  manualWait.release()
  await manualResponse
  await environment.getByText('主动检测的最新响应', { exact: true }).waitFor()
  assert.equal(nodeReads, readsBeforeManual + 1, 'An explicit recheck must finish even when the page is hidden')
  await setHidden(false)
  await app.keyboard.press('Escape')
  await environment.waitFor({state:'hidden'})
  await app.getByRole('button',{name:'编辑连接'}).click()
  const editor = app.getByRole('dialog',{name:'连接设置'})
  const address = editor.getByLabel('计算服务地址')
  assert.equal(await address.inputValue(), connection.automaticEndpoint)
  assert.equal(discoveries.length,0)
  await address.fill('http://offline.test:8090')
  await editor.getByLabel('计算节点认证凭据').fill('mock-only')
  const helpTrigger = editor.getByRole('button',{name:'如何获取连接信息？',exact:true})
  const connectionHelp = app.getByRole('dialog',{name:'获取连接信息',exact:true})
  await helpTrigger.press('Enter')
  await connectionHelp.getByText(/docker compose/).waitFor()
  await app.keyboard.press('Escape')
  await connectionHelp.waitFor({state:'detached'})
  await app.clock.runFor(25)
  await helpTrigger.and(app.locator(':focus')).waitFor({timeout:2000})
  await helpTrigger.press('Enter')
  await connectionHelp.getByRole('button',{name:'关闭',exact:true}).filter({hasText:'关闭'}).click()
  await connectionHelp.waitFor({state:'detached'})
  await app.clock.runFor(25)
  await helpTrigger.and(app.locator(':focus')).waitFor({timeout:2000})
  await app.keyboard.press('Tab')
  await editor.getByRole('button',{name:'显示连接密钥',exact:true}).and(app.locator(':focus')).waitFor()
  assert.equal(await address.inputValue(),'http://offline.test:8090')
  assert.equal(await editor.getByLabel('计算节点认证凭据').inputValue(),'mock-only')
  await editor.getByRole('button',{name:'保存设置'}).click()
  await editor.getByText('节点回源失败',{exact:true}).waitFor()
  assert.equal(saves.length,0)
  assert.equal(await editor.getByRole('button',{name:'仅保存配置，稍后连接'}).count(),1)
  await editor.getByText('指定扫描范围',{exact:true}).click()
  await editor.getByLabel('扫描网段').fill('192.168.5.11/24')
  await editor.getByRole('button',{name:'扫描局域网内计算节点'}).click()
  await editor.getByText('请填写局域网 IPv4 网段（/24～/32），例如 192.168.1.0/24。',{exact:true}).waitFor()
  assert.equal(discoveries.length,0)
  await editor.getByLabel('扫描网段').fill('192.168.5.0/24')
  await editor.getByLabel('扫描端口').fill('18090')
  await editor.getByRole('button',{name:'扫描局域网内计算节点'}).click()
  const pair = editor.getByRole('button',{name:/连接测试计算节点/})
  await pair.click()
  const confirm = app.getByRole('dialog',{name:'连接此节点？'})
  await confirm.getByRole('button',{name:'连接此节点',exact:true}).click()
  await editor.getByText(configurationConflict,{exact:true}).waitFor()
  assert.equal(await address.inputValue(),'http://offline.test:8090')
  assert.deepEqual(discoveries[0],{network:'192.168.5.0/24',port:18090})
  assert.deepEqual(pairs[0],{discoveryId:candidate.id,revision:1})
  const scan = editor.getByRole('button',{name:'扫描局域网内计算节点'})
  await scan.click()
  await pair.waitFor()
  assert.equal(await pair.isDisabled(),true)
  assert.equal(await address.inputValue(),'http://offline.test:8090')
  await editor.getByRole('button',{name:'放弃草稿，读取最新配置'}).click()
  await pair.waitFor({state:'hidden'})
  assert.equal(await address.inputValue(),connection.automaticEndpoint)
  await scan.click()
  await pair.click()
  await editor.getByText('发现结果已过期，请重新扫描',{exact:true}).waitFor()
  assert.equal(await pair.isDisabled(),true)
  assert.deepEqual(pairs[1],{discoveryId:'ticket-3',revision:2})
  await scan.click()
  await address.fill('http://offline.test:8090')
  const credential = editor.getByLabel('计算节点认证凭据')
  await credential.fill('draft-only')
  await pair.click()
  await confirm.getByRole('button',{name:'连接此节点',exact:true}).click()
  await editor.getByText('节点身份已变化，请重新扫描',{exact:true}).waitFor()
  assert.equal(await pair.isDisabled(),true)
  assert.deepEqual(pairs[2],{discoveryId:'ticket-4',revision:2})
  assert.equal(await address.inputValue(),'http://offline.test:8090')
  assert.equal(await credential.inputValue(),'draft-only')
  assert.equal(await editor.getByRole('button',{name:'放弃草稿，读取最新配置'}).count(),0)
  await scan.click()
  await pair.click()
  await confirm.getByRole('button',{name:'连接此节点',exact:true}).click()
  await editor.waitFor({state:'detached'})
  await app.getByText('配置已保存',{exact:true}).waitFor()
  assert.deepEqual(pairs[3],{discoveryId:'ticket-5',revision:2})
  assert.equal(tests.at(-1).endpoint,candidate.endpoint)

  const policySwitch = app.getByRole('switch', { name:'加速不可用时允许视频与伴奏使用 CPU' })
  await policySwitch.uncheck()
  await app.evaluate(() => { location.hash = '#/system/compute?probe=1#audio-models' })
  const linkedModels = app.getByRole('dialog', { name:'功能准备' })
  await linkedModels.waitFor()
  assert.equal(await app.getByRole('dialog', { name:'有未保存的设置' }).count(), 0)
  await app.keyboard.press('Escape')
  await linkedModels.waitFor({ state:'detached' })
  assert.equal(await policySwitch.isChecked(), false)
  await app.evaluate(() => { location.hash = '#/system/compute' })
  await app.waitForURL('**/#/system/compute')
  await app.evaluate(() => { location.hash = '#/system/tasks' })
  const leavePolicy = app.getByRole('dialog', { name:'有未保存的设置' })
  await leavePolicy.getByRole('button', { name:'继续编辑' }).click()
  await leavePolicy.waitFor({ state:'detached' })
  assert.equal(await policySwitch.isChecked(), false)
  assert.equal(policies.length,0)
  await app.getByRole('button',{name:'保存策略'}).click()
  await app.getByText('已保存',{exact:true}).waitFor()
  assert.deepEqual(policies[0],{backend:'auto',revision:3,cpuFallback:false})
  await app.getByRole('button',{name:'查看播放设置'}).click()
  const video = app.getByRole('dialog',{name:'播放设置'})
  const videoSelect = video.getByLabel('硬件加速方式')
  await videoSelect.selectOption('qsv')
  assert.equal(await videoSelect.locator('option[value=nvenc]').count(),0)
  await video.getByRole('button',{name:'测试所选方式'}).click()
  await video.getByText(/测试通过：Intel/).waitFor()
  assert.deepEqual(videoTests[0],{backend:'qsv'})
  await video.getByText('编码能力详情',{exact:true}).click()
  failNextHardwareRead = true
  hardware = { ...hardware, revision:hardware.revision+1 }
  await video.getByRole('button',{name:'检测当前硬件'}).click()
  await video.getByText('H264',{exact:true}).waitFor()
  await video.getByText('硬件配置重读暂不可用',{exact:true}).waitFor()
  const saveVideo = video.getByRole('button',{name:'保存硬件加速设置'})
  assert.equal(await saveVideo.isDisabled(),true)
  assert.equal(await videoSelect.inputValue(),'qsv')
  await video.getByRole('button',{name:'重试读取硬件设置'}).click()
  await video.getByRole('button',{name:'重新读取设置',exact:true}).waitFor()
  const readsAfterRecovery = hardwareReads
  await saveVideo.click()
  await video.getByText('硬件加速设置已保存。',{exact:true}).waitFor()
  assert.deepEqual(policies[1],{backend:'qsv',revision:5,cpuFallback:false})
  assert.equal(hardwareReads,readsAfterRecovery)
  assert.equal(await videoSelect.inputValue(),'qsv')
  capabilities = []
  await video.getByRole('button',{name:'检测当前硬件'}).click()
  await video.getByText('当前节点没有通过安装检查的编码方式，请检查媒体工具与驱动。',{exact:true}).waitFor()
  await video.getByRole('button',{name:'关闭',exact:true}).waitFor()
  await app.keyboard.press('Escape')
  await video.waitFor({state:'detached'})

  const savePolicy = app.getByRole('button', { name:'保存策略', exact:true })
  const rereadSharedPolicy = async cpuFallback => {
    hardware = { ...hardware, cpuFallback, revision:hardware.revision + 1 }
    await app.getByRole('button', { name:'查看播放设置' }).click()
    await videoSelect.waitFor()
    await app.keyboard.press('Escape')
    await video.waitFor({ state:'detached' })
  }
  await policySwitch.check()
  await savePolicy.waitFor()
  await policySwitch.uncheck()
  await savePolicy.waitFor({ state:'hidden' })
  await rereadSharedPolicy(true)
  assert.equal(await policySwitch.isChecked(), true, 'Reverting a draft must allow later server settings to appear')
  assert.equal(await savePolicy.isVisible(), false)

  await policySwitch.uncheck()
  await rereadSharedPolicy(true)
  assert.equal(await policySwitch.isChecked(), false, 'An unsaved edit must survive an unrelated hardware revision')
  assert.equal(await savePolicy.isVisible(), true)
  await rereadSharedPolicy(false)
  await savePolicy.waitFor({ state:'hidden' })
  await rereadSharedPolicy(true)
  assert.equal(await policySwitch.isChecked(), true, 'A newer confirmed policy must not recreate a draft the server already matched')
  assert.equal(await savePolicy.isVisible(), false)
  assert.equal(policies.length, 2)

  const quick = app.getByRole('tab',{name:'快速'})
  const advanced = app.getByRole('tab',{name:'高级'})
  await quick.focus()
  await quick.press('ArrowRight')
  assert.equal(await advanced.getAttribute('aria-selected'),'true')
  await app.getByRole('button',{name:'准备伴奏'}).click()
  const models = app.getByRole('dialog',{name:'功能准备'})
  const readsBeforeDownload = nodeReads
  await models.getByRole('button',{name:'自动安装伴奏通用版'}).click()
  const cancelModel = models.getByRole('button',{name:'取消当前操作'})
  await cancelModel.waitFor()
  await app.clock.runFor(750)
  assert.equal(nodeReads, readsBeforeDownload + 1)
  await Promise.all([app.waitForResponse(response => response.url().endsWith('/model/cancel')), models.getByRole('button',{name:'取消当前操作'}).click()])
  await models.getByRole('button',{name:'取消当前操作'}).waitFor({state:'detached'})
  assert.ok(modelCalls.includes(audio+'/model/download'))
  assert.ok(modelCalls.includes(audio+'/model/cancel'))
  const upload = models.getByLabel('离线导入伴奏通用版')
  await upload.setInputFiles({name:'too-big.th',mimeType:'application/octet-stream',buffer:Buffer.alloc(64)})
  await models.getByText('文件超过大小限制，请选择发布页中对应的下载文件。',{exact:true}).waitFor()
  assert.equal(modelCalls.includes(audio+'/model/import'),false)
  assert.equal(await models.getByRole('link',{name:/模型下载/}).getAttribute('href'),'https://github.com/mynora-dot/singverse-model/releases/latest')
  const modelFile = {name:'offline-model.th',mimeType:'application/octet-stream',buffer:Buffer.from('offline weights')}
  const modelImport = response => new URL(response.url()).pathname === audio+'/model/import'
  await app.evaluate(() => {
    window.fixtureAbortDescriptors = Object.fromEntries(['timeout','any'].map(key => {
      const descriptor = Object.getOwnPropertyDescriptor(AbortSignal,key)
      Reflect.deleteProperty(AbortSignal,key)
      return [key, descriptor]
    }))
  })
  try {
    await Promise.all([app.waitForResponse(modelImport), upload.setInputFiles(modelFile)])
    await models.getByText('离线导入失败，请核对文件对应的功能和设备后重试。',{exact:true}).waitFor()
    await Promise.all([app.waitForResponse(modelImport), upload.setInputFiles(modelFile)])
    await models.locator('[data-model="htdemucs"]').getByText('已安装',{exact:true}).waitFor()
    assert.deepEqual(modelImports, Array.from({length:2}, () => ({
      csrf:'csrf', type:'application/octet-stream', bytes:'offline weights',
    })))
  } finally {
    await app.evaluate(() => {
      for (const [key, descriptor] of Object.entries(window.fixtureAbortDescriptors)) {
        if (descriptor) Object.defineProperty(AbortSignal,key,descriptor)
      }
      Reflect.deleteProperty(window,'fixtureAbortDescriptors')
    })
  }
  await app.keyboard.press('Escape')
  await models.waitFor({state:'detached'})

  const historicalMappings = [{ localRoot: '/library', remoteRoot: '/mounted/library' }]
  const previousRevision = connection.revision
  connection = { ...connection, mode: 'DISABLED', revision: previousRevision + 1, mappings: historicalMappings }
  await app.getByRole('button',{name:'重新检查连接'}).click()
  await app.getByText(configurationConflict,{exact:true}).waitFor()
  assert.equal(tests.at(-1).revision, previousRevision)
  const beforeReload = connectionReads
  const checksBeforeReload = tests.length
  await app.getByRole('button',{name:'重新读取连接配置'}).click()
  await app.getByRole('heading',{name:'暂未启用计算服务'}).waitFor()
  assert.equal(connectionReads, beforeReload + 1)
  assert.equal(tests.length, checksBeforeReload)
  await app.getByRole('button',{name:'启用计算服务'}).click()
  assert.equal(await address.inputValue(), candidate.endpoint)
  assert.equal(await credential.inputValue(), '')
  await editor.getByRole('button',{name:'保存设置'}).click()
  await editor.waitFor({ state:'detached' })
  await app.getByRole('heading',{name:'计算服务已连接'}).waitFor()
  assert.deepEqual(saves.at(-1), {
    mode: 'MANUAL', endpoint: candidate.endpoint, token: '', clearToken: false,
    mappings: historicalMappings, revision: previousRevision + 1,
  })

  await app.setViewportSize({width:390,height:844})
  assert.equal(await app.evaluate(() => document.documentElement.scrollWidth > innerWidth),false)
  await app.setViewportSize({width:390,height:360})
  await app.getByRole('button',{name:'编辑连接',exact:true}).click()
  await editor.getByText('指定扫描范围',{exact:true}).click()
  await address.fill('http://short-drawer.test:8090')
  await credential.fill('mock-only')
  await editor.evaluate(node => {
    for (const area of [node, ...node.querySelectorAll('*')]) {
      if (area.scrollHeight > area.clientHeight && /auto|scroll/.test(getComputedStyle(area).overflowY)) area.scrollTop = 0
    }
  })
  const controls = editor.getByRole('button',{name:/^(仅测试连接|取消|保存设置)$/})
  const positions = await controls.evaluateAll(buttons => buttons.map(button => {
    const { left, top, width, height, bottom } = button.getBoundingClientRect()
    const x = left + width / 2, y = top + height / 2
    return { x, y, reachable: top >= 0 && bottom <= innerHeight && button.contains(document.elementFromPoint(x,y)) }
  }))
  assert.equal(positions.length,3)
  assert.ok(positions.every(button => button.reachable),'All connection actions must be reachable above the viewport edge without scrolling')
  const savesBeforeShortTest = saves.length
  await app.mouse.click(positions[0].x,positions[0].y)
  await editor.getByText('连接测试通过',{exact:true}).waitFor()
  assert.equal(saves.length,savesBeforeShortTest)
  await app.mouse.click(positions[2].x,positions[2].y)
  await editor.waitFor({state:'detached'})
  assert.equal(saves.length,savesBeforeShortTest+1)
  assert.equal(saves.at(-1).endpoint,'http://short-drawer.test:8090')
  assert.deepEqual(errors,[])
  console.log('PASS React compute settings: foreground polling, hidden manual refresh, connection validation, pairing, conflicts, mappings, CPU, video, models and drawer actions')
} finally {
  await browser?.close()
  await server.close()
}
