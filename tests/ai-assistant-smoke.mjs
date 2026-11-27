import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { setTimeout } from 'node:timers/promises'
import { chromium } from 'playwright'
import { createServer as viteServer, preview as vitePreview } from 'vite'

const now = '2026-11-25T00:00:00Z'
const api = '/api/v1/ai'
const base = api + '/assistant'
const model = { id: 'model-1', kind: 'MODEL', name: '本地验收模型', provider: 'OPENAI', protocol: 'RESPONSES', endpoint: 'https://model.invalid', model: 'fixture-model', outputMode: 'JSON_SCHEMA', hasKey: true, enabled: true, timeoutSeconds: 60, maxResults: 5, revision: 1 }
const unusedModel = { ...model, id: 'model-extra', name: '未绑定的验收模型' }
const provider = { id: 'OPENAI', name: 'OpenAI', kind: 'MODEL', protocol: 'RESPONSES', endpoint: 'https://model.invalid', outputMode: 'JSON_SCHEMA' }
const searchProvider = { id: 'tavily', name: 'Tavily', kind: 'SEARCH', protocol: 'TAVILY', endpoint: 'https://search.invalid', outputMode: '' }
const searchService = { ...model, ...searchProvider, id: 'search-1', name: '本地验收搜索', model: '', provider: searchProvider.id }
const backupSearch = { ...searchService, id: 'search-2', name: '助手专用搜索' }
const disabledSearch = { ...searchService, id: 'search-disabled', name: '已停用的验收搜索', enabled: false }
const feature = { id: 'assistant', intervalSeconds: 3, modelServiceId: model.id, searchServiceId: null, enabled: true, revision: 9, displayMode: 'PET', petId: 'panda-note' }
const classification = { id: 'classification', intervalSeconds: 3, modelServiceId: null, searchServiceId: null, enabled: false, revision: 4 }
const defaultSearch = { id: 'default-search', intervalSeconds: 3, modelServiceId: null, searchServiceId: null, enabled: false, revision: 2 }
const featureConflictMessage = '功能配置已变化，请重新加载'
const discoveryConflictMessage = '配置已变化，请重新加载后获取模型列表'
const saveConflictMessage = '配置已变化，请重新加载后编辑'
const serviceInUseMessage = '服务被功能引用，请先替换或解除绑定再停用'
const state = { conversation: null, run: null, operation: null, messages: [], sends: [], decisions: [] }
const tools = [{ name: 'create_playlists', title: '创建歌单', group: '歌单', description: '预览歌单后确认创建', write: true, page: '/library/playlists', inputSchema: {} }]
const second = { id: 'conversation-two', title: '缓慢返回的会话', activeRunId: null, createdAt: now, updatedAt: now }
const third = { id: 'conversation-three', title: '最后选择的会话', activeRunId: null, createdAt: now, updatedAt: now }
const stopConversation = { id: 'conversation-stop', title: '停止回复验收', activeRunId: 'stop-run', createdAt: now, updatedAt: now }
const uncertain = { ...third, id: 'conversation-uncertain', title: '需要核对的历史会话' }
const reconnectRuns = [
  { id: 'dropped-waiting', status: 'WAITING', title: '等待确认前掉线', after: [] },
  { id: 'dropped-completed', status: 'COMPLETED', title: '完成前掉线', after: [] },
]
const awaitingOtherTab = reconnectRuns[0]
let approvedInOtherTab = false
const reconcileRetry = Promise.withResolvers()
const reconcileAfterSwitch = Promise.withResolvers()
const secondDetail = Promise.withResolvers()
const checkpointDetail = Promise.withResolvers()
const acceptedReceiptSeen = Promise.withResolvers()
const approvalDetail = Promise.withResolvers()
const decisionFailure = Promise.withResolvers()
const thirdRemoval = Promise.withResolvers()
const secondAfterRemoval = Promise.withResolvers()
const searchTestResponse = Promise.withResolvers()
const priorRun = { id: 'prior-run', conversationId: 'conversation-one', status: 'COMPLETED', error: '', createdAt: now, updatedAt: now }

function historyDetail(conversation) {
  const run = { id: conversation.id + '-run', conversationId: conversation.id, status: 'COMPLETED', error: '', createdAt: now, updatedAt: now }
  return { conversation, runs: [run], operations: [], messages: [{ id: run.id + '-message', runId: run.id, role: 'assistant', content: conversation.title, createdAt: now }] }
}

function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(payload))
}
async function body(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function route(request, response) {
  const url = new URL(request.url, 'http://localhost')
  const { pathname } = url
  if (request.method !== 'GET' && request.headers['x-csrf-token'] !== 'fixture-csrf') return json(response, 403, { detail: 'Invalid fixture CSRF' })
  if (pathname === base + '/runs/' + awaitingOtherTab.id + '-run/operations/external-operation/decision' && request.method === 'POST') {
    const decision = await body(request)
    assert.deepEqual(decision, { requestId: 'other-tab-decision', revision: 'external-revision', approve: true })
    approvedInOtherTab = true
    return json(response, 200, { ...priorRun, id: awaitingOtherTab.id + '-run', conversationId: awaitingOtherTab.id, lastSequence: 6 })
  }
  const reconnect = reconnectRuns.find(item => pathname === base + '/conversations/' + item.id || pathname === base + '/runs/' + item.id + '-run/events')
  if (reconnect) {
    const runId = reconnect.id + '-run'
    const approved = reconnect === awaitingOtherTab && approvedInOtherTab
    if (!pathname.endsWith('/events')) {
      const status = approved ? 'COMPLETED' : reconnect.after.length ? reconnect.status : 'RUNNING'
      return json(response, 200, {
        conversation: { ...third, id: reconnect.id, title: reconnect.title, activeRunId: status === 'COMPLETED' ? null : runId },
        messages: [], operations: [],
        runs: [{ ...priorRun, id: runId, conversationId: reconnect.id, status, lastSequence: approved ? 6 : status === 'RUNNING' ? 2 : 4 }],
      })
    }
    const after = Number(url.searchParams.get('after'))
    reconnect.after.push(after)
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
    const send = (sequence, kind, data) => response.write(`id: ${sequence}\nevent: message\ndata: ${JSON.stringify({ runId, sequence, kind, data, createdAt: now })}\n\n`)
    const firstResult = { title: reconnect.title + '首批查询' }
    if (after === 0) {
      send(1, 'text_delta', { text: '连接断开前的输出' })
      send(2, 'tool_result', firstResult)
    } else if (after === 2) {
      // The resumed connection repeats one frame to check de-duplication.
      send(2, 'tool_result', firstResult)
      send(3, 'tool_result', { title: reconnect.title + '补读查询' })
      send(4, 'run_status', { status: reconnect.status })
    } else if (after === 4 && approved) {
      send(5, 'tool_result', { title: '另一个标签页确认后的查询结果' })
      send(6, 'run_status', { status: 'COMPLETED' })
    }
    return response.end()
  }
  switch (pathname) {
    case '/api/v1/auth/session': return json(response, 200, { username: 'assistant-admin', defaultPassword: false, mfaEnabled: true, recoveryCodesRemaining: 2 })
    case '/api/v1/auth/csrf': return json(response, 200, { token: 'fixture-csrf' })
    case '/api/v1/background-tasks': return json(response, 200, { items: [], totalElements: 0 })
    case '/api/v1/background-tasks/assistant-task':
      state.taskReads = (state.taskReads ?? 0) + 1
      if (state.failTask) return json(response, 503, { detail: '任务暂不可读' })
      return json(response, 200, { id: 'assistant-task', name: '助手业务任务', type: 'WEBDAV_SCAN', status: 'RUNNING', stage: 'SCANNING', relatedPath: '/library/media', progress: { percent: 40, completed: 2, total: 5, unit: 'SONGS' }, statistics: {}, businessId: 'scan-fixture' })
    case api + '/providers':
      if (state.holdSavedSettings) {
        const hold = state.holdSavedSettings
        state.holdSavedSettings = undefined
        state.settingsRereading = true
        await hold.promise
        return json(response, 503, { detail: '保存后配置暂不可读' })
      }
      return state.modelDeleted ? json(response, 503, { detail: '配置重新读取暂时失败' }) : json(response, 200, [provider, searchProvider])
    case api + '/models':
      if (state.failModelRead) {
        state.failModelRead = false
        return json(response, 503, { detail: '模型服务暂时不能重读' })
      }
      return json(response, 200, state.extraModel && !state.modelDeleted ? [model, unusedModel] : [model])
    case api + '/search-services': return json(response, 200, [searchService, backupSearch, disabledSearch])
    case api + '/search-services/' + searchService.id + '/test': {
      const query = await body(request)
      state.searchTests = [...(state.searchTests ?? []), query]
      await searchTestResponse.promise
      return json(response, 200, { success: true, message: '查询成功', elapsedMs: 15, results: [{ title: '搜索验收结果', url: 'https://result.invalid/song', snippet: '服务端返回的测试摘要' }] })
    }
    case api + '/features':
      if (state.failFeatureRead) {
        state.failFeatureRead = false
        return json(response, 503, { detail: '功能配置重读暂不可用' })
      }
      return json(response, 200, [feature, classification, defaultSearch])
    case api + '/features/default-search': {
      const input = await body(request)
      state.defaultSearchBindings = [...(state.defaultSearchBindings ?? []), input]
      if (input.revision !== defaultSearch.revision) return json(response, 409, { detail: featureConflictMessage })
      Object.assign(defaultSearch, input, { revision: defaultSearch.revision + 1 })
      return json(response, 200, defaultSearch)
    }
    case api + '/features/classification': {
      const input = await body(request)
      state.classificationBindings = [...(state.classificationBindings ?? []), input]
      if (input.revision !== classification.revision) return json(response, 409, { detail: featureConflictMessage })
      Object.assign(classification, input, { revision: classification.revision + 1 })
      return json(response, 200, classification)
    }
    case api + '/features/assistant': {
      state.binding = await body(request)
      if (state.binding.revision !== feature.revision) return json(response, 409, { detail: featureConflictMessage })
      Object.assign(feature, state.binding, { revision: feature.revision + 1 })
      return json(response, 200, feature)
    }
    case api + '/models/discover': {
      const data = await body(request)
      state.discoveries = [...(state.discoveries ?? []), data]
      if (data.serviceId === model.id && data.revision !== model.revision) return json(response, 409, { detail: discoveryConflictMessage })
      if (data.endpoint.endsWith('outdated.invalid')) {
        await setTimeout(350)
        return json(response, 200, { items: [{ id: 'stale-model', name: '迟到结果' }], truncated: false })
      }
      if (state.multipleModels) return json(response, 200, { items: [{ id: 'new-model', name: '新发现模型' }, { id: 'compatible-model', name: '兼容发布版' }], truncated: false })
      return json(response, 200, { items: [{ id: 'new-model', name: '新发现模型' }], truncated: false })
    }
    case api + '/models/' + model.id: {
      state.edit = await body(request)
      if (state.edit.revision !== model.revision) return json(response, 409, { detail: saveConflictMessage })
      Object.assign(model, { ...state.edit, revision: model.revision + 1, hasKey: !state.edit.clearKey })
      delete model.apiKey
      return json(response, 200, model)
    }
    case api + '/search-services/' + searchService.id: {
      const input = await body(request)
      state.searchEdits = [...(state.searchEdits ?? []), input]
      if (!input.enabled && defaultSearch.searchServiceId === searchService.id) return json(response, 409, { detail: serviceInUseMessage })
      if (input.revision !== searchService.revision) return json(response, 409, { detail: saveConflictMessage })
      Object.assign(searchService, input, { revision: searchService.revision + 1 })
      delete searchService.apiKey
      return json(response, 200, searchService)
    }
    case api + '/models/' + model.id + '/test':
      state.modelTest = await body(request)
      return json(response, 200, { success: true, message: '验证成功', elapsedMs: 8, results: [] })
    case api + '/models/' + unusedModel.id:
      if (request.method !== 'DELETE') break
      state.modelDeleted = true
      return response.writeHead(204).end()
    case base + '/status': return json(response, 200, { ready: true, message: '', model: 'new-model', toolCount: 1, settingsPage: '/system/ai/features/assistant' })
    case base + '/tools': return json(response, 200, tools)
    case base + '/conversations':
      if (request.method === 'GET') return json(response, 200, [...(state.conversation ? [state.conversation] : []), ...(state.extraHistory ? [second, uncertain, ...(state.thirdDeleted ? [] : [third])] : [])])
      if (request.method === 'POST') {
        const data = await body(request)
        state.conversation = { id: 'conversation-one', title: data.title || '新对话', activeRunId: null, createdAt: now, updatedAt: now }
        return json(response, 201, state.conversation)
      }
      break
    case base + '/conversations/conversation-one': {
      state.firstReads = (state.firstReads ?? 0) + 1
      if (state.hideAcceptedRun && state.run) return json(response, 503, { detail: '消息已接受，详情暂时不可读' })
      if (state.hideApprovedRun && state.operation?.state === 'SUCCEEDED') return json(response, 503, { detail: '审批已接受，详情暂时不可读' })
      const snapshot = structuredClone({ conversation: state.conversation, messages: state.messages, runs: state.run ? [priorRun, state.run] : [], operations: state.operation ? [state.operation] : [] })
      if (state.checkpointPreparing && !state.checkpointReadStarted) {
        state.checkpointReadStarted = true
        response.setHeader('x-fixture-detail', 'stale-checkpoint')
        await checkpointDetail.promise
      } else if (state.holdApprovalRead && !state.approvalReadStarted) {
        state.approvalReadStarted = true
        response.setHeader('x-fixture-detail', 'stale-approval')
        await approvalDetail.promise
      }
      return json(response, 200, snapshot)
    }
    case base + '/conversations/conversation-two':
      state.secondStarted = true
      if (state.holdSecondAfterRemoval) {
        state.secondAfterRemovalStarted = true
        await secondAfterRemoval.promise
      } else await secondDetail.promise
      return json(response, 200, historyDetail(second))
    case base + '/conversations/conversation-three':
      if (request.method === 'DELETE') {
        if (state.thirdWriteExecuting) return json(response, 409, { detail: '状态已变化，请重新加载后操作' })
        if (state.holdThirdRemoval) {
          state.thirdRemovalStarted = true
          await thirdRemoval.promise
        }
        state.thirdDeleted = true
        return response.writeHead(204).end()
      }
      return json(response, 200, historyDetail(third))
    case base + '/conversations/conversation-stop': {
      if (state.stopped && state.hideStoppedRun) return json(response, 503, { detail: '停止后详情暂时不可读' })
      const active = !state.stopped
      return json(response, 200, {
        conversation: { ...stopConversation, activeRunId: active ? 'stop-run' : null }, messages: [], operations: [],
        runs: [{ ...priorRun, id: 'stop-run', conversationId: stopConversation.id, status: active ? 'RUNNING' : 'STOPPED', error: active ? '' : '对话已停止，业务任务不会被取消' }],
      })
    }
    case base + '/runs/stop-run/stop':
      state.stopped = (state.stopped || 0) + 1
      return response.writeHead(204).end()
    case base + '/runs/stop-run/events':
      return response.writeHead(200, { 'Content-Type': 'text/event-stream' }).write(': stop fixture stream\n\n')
    case base + '/conversations/' + uncertain.id: {
      const detail = historyDetail(uncertain)
      detail.runs[0].status = 'INTERRUPTED'
      detail.operations = [{
        ...state.operation, id: 'op-uncertain', runId: detail.runs[0].id, state: 'UNCERTAIN',
        result: null, error: '操作执行结果需要核对', preview: { ...state.operation.preview, summary: '核对创建歌单回执' },
      }]
      return json(response, 200, detail)
    }
    case base + '/runs/' + uncertain.id + '-run/operations/op-uncertain/reconcile':
      assert.equal(request.method, 'GET')
      state.reconcileReads = (state.reconcileReads ?? 0) + 1
      if (state.reconcileReads === 1) return json(response, 503, { detail: '业务回执暂时无法读取' })
      if (state.reconcileReads === 2) {
        await reconcileRetry.promise
        return json(response, 200, { state: 'UNCERTAIN', page: '/library/playlists', evidence: { name: '业务页已找到验收歌单', count: 1 } })
      }
      await reconcileAfterSwitch.promise
      return json(response, 200, { state: 'UNCERTAIN', page: '/library/playlists', evidence: { name: '上次会话的迟到业务回执' } })
    case base + '/runs/' + uncertain.id + '-run/events':
    case base + '/runs/conversation-two-run/events':
    case base + '/runs/conversation-three-run/events':
      return response.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(': complete\n\n')
    case base + '/runs/prior-run/events':
      return response.writeHead(200, { 'Content-Type': 'text/event-stream' }).write(': held history\n\n')
    case base + '/conversations/conversation-one/messages': {
      const data = await body(request)
      state.sends.push(data)
      if (state.sends.length === 1) return json(response, 503, { detail: '本地测试注入失败' })
      state.conversation.activeRunId = 'run-one'
      state.run = { id: 'run-one', conversationId: 'conversation-one', requestId: data.requestId, status: 'RUNNING', lastSequence: 2, error: '', createdAt: now, updatedAt: now }
      state.operation = { id: 'op-one', runId: 'run-one', toolName: 'create_playlists', state: 'PENDING', revision: 'operation-revision', result: null, error: '', preview: { summary: '创建待确认歌单', targets: [{ id: 'song-one', title: '验收曲目' }], changes: { name: '验收歌单' }, impact: '创建一份歌单', page: '/library/playlists' } }
      state.messages = [{ id: 'user-message', role: 'user', runId: 'run-one', content: data.content, createdAt: now }]
      return json(response, 201, state.run)
    }
    case base + '/runs/run-one/events': {
      const after = Number(url.searchParams.get('after'))
      state.streams = [...(state.streams ?? []), after]
      const initial = state.streams.length === 1
      if (initial) await acceptedReceiptSeen.promise
      const resumed = after === 2 && state.run.status === 'RUNNING' && !state.checkpointPreparing
      if (resumed) {
        state.checkpointPreparing = true
        state.run.lastSequence = 3
      }
      const events = [
        { sequence: 1, kind: 'text_delta', data: { text: '已整理目标歌曲。' } },
        { sequence: 2, kind: 'tool_result', data: { title: '曲库实时结果', result: { items: [{ id: 'song-one', title: '验收曲目' }] }, page: '/library/songs' } },
        ...(state.checkpointPreparing ? [{ sequence: 3, kind: 'approval_required', data: { title: '需要确认' } }] : []),
        ...(state.run.status !== 'RUNNING' ? [{ sequence: 4, kind: 'run_status', data: { status: 'WAITING' } }] : []),
        ...(state.operation?.state === 'SUCCEEDED' ? [{ sequence: 5, kind: 'operation_result', data: { title: '完成' } }] : []),
      ]
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
      const sendEvent = event => response.write(`data: ${JSON.stringify({ runId: 'run-one', createdAt: now, ...event })}\n\n`)
      for (const event of events.filter(item => item.sequence > after || (resumed && item.sequence === 1))) {
        sendEvent(event)
      }
      if (resumed) {
        state.commitCheckpoint = () => {
          state.run.status = 'WAITING'
          state.run.lastSequence = 4
          sendEvent({ sequence: 4, kind: 'run_status', data: { status: 'WAITING' } })
        }
      }
      if (initial) return response.end(': interrupted\n\n')
      response.write(': keepalive\n\n')
      return
    }
    case base + '/runs/run-one/operations/op-one/decision': {
      const decision = await body(request)
      state.decisions.push(decision)
      if (state.decisions.length === 1) return json(response, 503, { detail: '确认请求暂时失败' })
      if (state.holdDecisionFailure) {
        state.decisionFailureStarted = true
        await decisionFailure.promise
        return json(response, 503, { detail: '先前会话的确认请求失败' })
      }
      state.operation.state = 'SUCCEEDED'
      state.failTask = true
      state.operation.result = { name: '验收歌单', tasks: [{ id: 'assistant-task' }] }
      state.conversation.activeRunId = null
      state.run.status = 'COMPLETED'
      state.messages.push({ id: 'saved-assistant-message', role: 'assistant', runId: 'run-one', content: '这是保存后的完整答复。', createdAt: now })
      return json(response, 200, { ...state.run, status: 'RUNNING' })
    }
  }
  return json(response, 404, { detail: 'Fixture endpoint missing' })
}

async function until(predicate) {
  const deadline = performance.now() + 7000
  while (performance.now() < deadline) {
    if (await predicate()) return
    await setTimeout(40)
  }
  assert.fail('Fixture did not observe the expected behavior')
}

const upstream = createServer((request, response) => { void route(request, response).catch(error => json(response, 500, { detail: error.message })) })
await new Promise((resolve, reject) => { upstream.once('error', reject); upstream.listen(0, '127.0.0.1', resolve) })
process.env.SINGVERSE_DEV_BACKEND = `http://127.0.0.1:${upstream.address().port}`
let vite
let browser
try {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
  if (process.env.SINGVERSE_SMOKE_PREVIEW === '1') vite = await vitePreview({ root, preview: { port: 0, headers: { 'Content-Security-Policy': csp } } })
  else {
    vite = await viteServer({ root, server: { port: 0, hmr: false, watch: null } })
    await vite.listen()
  }
  const local = `http://127.0.0.1:${vite.httpServer.address().port}/admin/`
  const chromePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find(existsSync)
  browser = await chromium.launch({ executablePath: chromePath })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(8000)
  await page.goto(local + '#/system/ai/models')
  const editModel = page.getByRole('button', { name: '编辑', exact: true })
  const editor = page.getByRole('dialog', { name: '编辑模型服务' })
  await editModel.press('Enter')
  await editor.waitFor()
  await page.keyboard.press('Escape')
  await editor.waitFor({ state: 'hidden' })
  await editModel.and(page.locator(':focus')).waitFor({ timeout: 2500 })
  const addModel = page.getByRole('button', { name: '添加模型服务' })
  const initialViewport = page.viewportSize()
  await page.setViewportSize({ width: 667, height: 375 })
  await addModel.press('Enter')
  const newModel = page.getByRole('dialog', { name: '添加模型服务' })
  const closeModel = newModel.getByRole('button', { name: '关闭', exact: true })
  await closeModel.waitFor()
  assert.ok(await closeModel.evaluate(button => {
    const body = button.closest('[role="dialog"]').querySelector('[data-slot="dialog-scroll-body"]')
    body.scrollTop = body.scrollHeight
    const { left, top, width, height } = button.getBoundingClientRect()
    return body.scrollTop > 0 && button.contains(document.elementFromPoint(left + width / 2, top + height / 2))
  }), 'The close button stays accessible while a long form scrolls in a short viewport')
  await page.setViewportSize(initialViewport)
  const invalidCreates = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST' && (path === api + '/models' || path === api + '/search-services')) invalidCreates.push(path)
  })
  await newModel.getByRole('button', { name: '保存服务', exact: true }).press('Enter')
  await newModel.getByRole('alert').getByText('请填写名称、服务地址及模型 ID。', { exact: true }).waitFor({ timeout: 2500 })
  const nameField = newModel.getByLabel('配置名称', { exact: true })
  await nameField.and(page.locator(':focus')).waitFor()
  assert.equal(await nameField.getAttribute('aria-invalid'), 'true')
  assert.equal(await nameField.getAttribute('aria-describedby'), 'ai-service-name-error')
  await newModel.getByText('请输入配置名称', { exact: true }).waitFor()
  assert.deepEqual(invalidCreates, [])
  await newModel.getByRole('button', { name: '取消', exact: true }).press('Enter')
  await newModel.waitFor({ state: 'hidden' })
  await addModel.and(page.locator(':focus')).waitFor({ timeout: 2500 })
  await editModel.press('Enter')
  assert.equal(await editor.getByLabel(/API 密钥/).inputValue(), '')
  const modelId = editor.getByLabel('模型 ID')
  await modelId.fill('private-manual-model')
  await modelId.evaluate(node => {
    window.modelFormSubmissions = 0
    node.form.addEventListener('submit', () => window.modelFormSubmissions++, { once: true })
  })
  await modelId.press('Enter')
  assert.equal(await page.evaluate(() => window.modelFormSubmissions), 0)
  assert.equal(await modelId.inputValue(), 'private-manual-model')
  assert.equal(state.edit, undefined)
  await modelId.clear()
  const endpoint = editor.getByLabel('服务地址')
  await endpoint.fill('https://outdated.invalid')
  await editor.getByRole('button', { name: '获取模型列表' }).click()
  await until(() => state.discoveries?.length === 1)
  await endpoint.fill('https://current.invalid/v1')
  await editor.getByRole('button', { name: '获取模型列表' }).click()
  await until(() => state.discoveries?.length === 2)
  await editor.getByText('https://current.invalid/v1/responses', { exact: true }).waitFor()
  await editor.getByText(/已获取 1 个模型/).waitFor()
  assert.equal(await editor.getByLabel('模型 ID').inputValue(), 'new-model')
  await editor.getByLabel('模型 ID').fill('unlisted-custom-id')
  state.multipleModels = true
  await editor.getByRole('button', { name: '获取模型列表' }).click()
  await editor.getByText(/已获取 2 个模型/).waitFor()
  const browse = editor.getByRole('button', { name: '浏览模型' })
  const search = editor.getByRole('combobox', { name: '搜索模型' })
  await modelId.press('ArrowDown')
  await search.and(page.locator(':focus')).waitFor({ timeout: 4000 })
  await search.press('Escape')
  await modelId.and(page.locator(':focus')).waitFor()
  assert.equal(await modelId.inputValue(), 'unlisted-custom-id')
  assert.equal(await browse.getAttribute('aria-expanded'), 'false')
  await modelId.press('ArrowUp')
  await search.and(page.locator(':focus')).waitFor()
  await search.fill('新发现模型')
  await search.press('Enter')
  await modelId.and(page.locator(':focus')).waitFor()
  assert.equal(await modelId.inputValue(), 'new-model')
  assert.equal(await page.evaluate(() => window.modelFormSubmissions), 0)
  await browse.click()
  assert.equal(await editor.getByRole('listbox').getByRole('option').count(), 2)
  await search.fill('兼容发布版')
  await search.press('ArrowDown')
  await search.press('Enter')
  assert.equal(await editor.getByLabel('模型 ID').inputValue(), 'compatible-model')
  assert.equal(await browse.evaluate(node => node === document.activeElement), true)
  await page.evaluate(() => { location.hash = '#/system/ai/models?probe=1#service' })
  await page.waitForURL('**/#/system/ai/models?probe=1#service')
  assert.equal(await editor.getByLabel('模型 ID').inputValue(), 'compatible-model')
  assert.equal(await page.getByRole('dialog', { name: '有未保存的配置' }).count(), 0)
  await page.evaluate(() => { location.hash = '#/system/ai/search' })
  const unsaved = page.getByRole('dialog', { name: '有未保存的配置' })
  await unsaved.getByRole('button', { name: '继续编辑' }).click()
  assert.equal(new URL(page.url()).hash, '#/system/ai/models?probe=1#service')
  assert.equal(await editor.getByLabel('模型 ID').inputValue(), 'compatible-model')
  const listModels = editor.getByRole('button', { name: '获取模型列表' })
  const saveModel = editor.getByRole('button', { name: '保存服务' })
  const reloadService = editor.getByRole('button', { name: '加载最新服务配置，保留草稿' })
  const modelAdvancedSettings = editor.getByText('更多设置', { exact: true })
  await modelAdvancedSettings.click()
  const modelTimeout = editor.getByLabel('请求超时（秒）', { exact: true })
  const increaseTimeout = editor.getByRole('button', { name: '增加请求超时（秒）', exact: true })
  const decreaseTimeout = editor.getByRole('button', { name: '减少请求超时（秒）', exact: true })
  await modelTimeout.fill('178')
  await increaseTimeout.hover()
  await page.mouse.down()
  await until(async () => await modelTimeout.inputValue() === '180')
  await page.mouse.up()
  assert.equal(await increaseTimeout.isDisabled(), true)
  await decreaseTimeout.press('Enter')
  assert.equal(await modelTimeout.inputValue(), '179')
  await modelTimeout.fill('5')
  assert.equal(await decreaseTimeout.isDisabled(), true)
  await increaseTimeout.hover()
  await page.mouse.down()
  assert.equal(await modelTimeout.inputValue(), '6')
  const timeoutLabel = await editor.getByText('请求超时（秒）', { exact: true }).boundingBox()
  await page.mouse.move(timeoutLabel.x + 8, timeoutLabel.y + 8)
  await setTimeout(840)
  assert.equal(await modelTimeout.inputValue(), '6')
  await page.mouse.up()
  await modelTimeout.fill('181')
  await modelAdvancedSettings.click()
  assert.equal(await modelTimeout.inputValue(), '180')
  await modelAdvancedSettings.click()
  await modelTimeout.fill('0')
  await modelTimeout.press('Tab')
  assert.equal(await modelTimeout.inputValue(), '5')
  await modelTimeout.clear()
  await modelAdvancedSettings.click()
  assert.equal(await modelTimeout.isVisible(), false)
  const previousSave = state.edit
  await saveModel.click()
  await modelTimeout.waitFor()
  assert.equal(await modelTimeout.evaluate(node => node === document.activeElement), true)
  assert.equal(state.edit, previousSave)
  const apiKey = editor.getByLabel(/API 密钥/)
  await modelTimeout.fill('85')
  await apiKey.fill('fixture-draft-key')
  Object.assign(model, { revision: 2, endpoint: 'https://other-admin.invalid/v1/chat/completions', protocol: 'CHAT_COMPLETIONS', name: '另一管理员更新的模型服务' })
  await listModels.click()
  await editor.getByText(discoveryConflictMessage, { exact: true }).waitFor()
  assert.equal(await listModels.isDisabled(), true)
  assert.equal(await saveModel.isDisabled(), true)
  assert.equal(state.discoveries.at(-1).revision, 1)
  const beforeModelReload = state.discoveries.length
  state.failModelRead = true
  await reloadService.click()
  await editor.getByText('模型服务暂时不能重读', { exact: true }).waitFor()
  assert.equal(await apiKey.inputValue(), 'fixture-draft-key')
  assert.equal(await listModels.isDisabled(), true)
  await reloadService.click()
  await editor.getByText('已读取最新服务配置，草稿已保留。请核对连接地址后重新获取模型列表。', { exact: true }).waitFor()
  assert.equal(state.discoveries.length, beforeModelReload)
  assert.equal(await editor.getByLabel('配置名称').inputValue(), model.name)
  assert.equal(await editor.getByLabel('接口协议').inputValue(), 'RESPONSES')
  assert.equal(await endpoint.inputValue(), 'https://current.invalid/v1')
  assert.equal(await editor.getByLabel('模型 ID').inputValue(), 'compatible-model')
  assert.equal(await modelTimeout.inputValue(), '85')
  assert.equal(await apiKey.inputValue(), 'fixture-draft-key')
  assert.equal(await apiKey.getAttribute('type'), 'password')
  assert.equal(await editor.getByText('fixture-draft-key', { exact: true }).count(), 0)
  await listModels.click()
  await editor.getByText(/已获取 2 个模型/).waitFor()
  assert.equal(state.discoveries.at(-1).revision, 2)
  assert.equal(state.discoveries.at(-1).endpoint, 'https://current.invalid/v1')
  assert.equal(state.discoveries.at(-1).protocol, 'RESPONSES')
  await editor.getByRole('checkbox', { name: '清除已保存密钥' }).check()
  const savedSettings = Promise.withResolvers()
  state.holdSavedSettings = savedSettings
  await editor.getByRole('button', { name: '保存服务' }).click()
  await editor.waitFor({ state: 'hidden' })
  assert.equal(state.edit.apiKey, '')
  assert.equal(state.edit.clearKey, true)
  assert.equal(state.edit.revision, 2)
  assert.equal(state.edit.timeoutSeconds, 85)
  assert.equal(state.edit.model, 'compatible-model')
  await until(() => state.settingsRereading)
  await page.getByText('compatible-model', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '编辑', exact: true }).isDisabled(), true)
  savedSettings.resolve()
  await page.getByText('保存后配置暂不可读', { exact: true }).waitFor()
  await page.getByText('compatible-model', { exact: true }).waitFor()

  await page.getByRole('button', { name: '测试服务' }).click()
  const modelTest = page.getByRole('dialog', { name: /测试 ·/ })
  await modelTest.getByLabel('验证类型').selectOption('tools')
  await modelTest.getByRole('button', { name: '开始测试' }).click()
  await modelTest.getByText('验证成功 · 8 ms').waitFor()
  assert.deepEqual(state.modelTest, { mode: 'tools', query: '' })
  await modelTest.getByRole('button', { name: '关闭', exact: true }).last().click()
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await editor.getByLabel('配置名称').fill('保留模型保存草稿')
  Object.assign(model, { revision: 4, timeoutSeconds: 95 })
  await saveModel.click()
  await editor.getByText(saveConflictMessage, { exact: true }).waitFor()
  assert.equal(state.edit.revision, 3)
  assert.equal(await saveModel.isDisabled(), true)
  assert.equal(await listModels.isDisabled(), true)
  await reloadService.click()
  await editor.getByText('已读取最新服务配置，草稿已保留。请核对连接地址后重新获取模型列表。', { exact: true }).waitFor()
  assert.equal(await editor.getByLabel('配置名称').inputValue(), '保留模型保存草稿')
  await editor.getByText('更多设置', { exact: true }).click()
  assert.equal(await modelTimeout.inputValue(), '95')
  await saveModel.click()
  await editor.waitFor({ state: 'hidden' })
  assert.equal(state.edit.revision, 4)
  assert.equal(state.edit.timeoutSeconds, 95)
  await until(() => page.getByRole('button', { name: '编辑', exact: true }).isEnabled())

  await page.goto(local + '#/system/ai/search/')
  const searchSetting = page.getByRole('combobox', { name: '默认搜索服务' })
  await searchSetting.waitFor()
  const searchTab = page.getByRole('navigation', { name: 'AI 设置分区' }).getByRole('link', { name: '搜索服务' })
  assert.equal(await searchTab.getAttribute('aria-current'), 'page')
  await page.getByRole('button', { name: '添加搜索服务', exact: true }).press('Enter')
  const newSearch = page.getByRole('dialog', { name: '添加搜索服务' })
  await newSearch.getByLabel('配置名称').fill('未填写地址的搜索服务')
  await newSearch.getByLabel('服务地址').fill('')
  await newSearch.getByRole('button', { name: '保存服务', exact: true }).click()
  await newSearch.getByRole('alert').getByText('请填写名称、服务地址及模型 ID。', { exact: true }).waitFor()
  assert.deepEqual(invalidCreates, [])
  await newSearch.getByRole('button', { name: '取消', exact: true }).click()
  await unsaved.getByRole('button', { name: '放弃修改', exact: true }).click()
  await newSearch.waitFor({ state: 'hidden' })
  assert.equal(await searchSetting.getByRole('option', { name: disabledSearch.name }).count(), 0)
  await searchSetting.selectOption(searchService.id)
  await page.getByText('默认搜索服务已更新', { exact: true }).waitFor()
  assert.deepEqual(state.defaultSearchBindings[0], { id: 'default-search', revision: 2, enabled: true, modelServiceId: null, searchServiceId: searchService.id, intervalSeconds: 3 })
  assert.equal(state.searchTests, undefined, 'Changing the default must not call the search service')
  const searchCard = page.locator('[data-slot="card"]').filter({ hasText: searchService.name })
  const editSearch = searchCard.getByRole('button', { name: '编辑', exact: true })
  await editSearch.press('Enter')
  const searchEditor = page.getByRole('dialog', { name: '编辑搜索服务' })
  await searchEditor.waitFor()
  await page.keyboard.press('Escape')
  await searchEditor.waitFor({ state: 'hidden' })
  await editSearch.and(page.locator(':focus')).waitFor({ timeout: 2500 })
  await editSearch.press('Enter')
  const saveSearch = searchEditor.getByRole('button', { name: '保存服务' })
  const reloadSearch = searchEditor.getByRole('button', { name: '加载最新服务配置，保留草稿' })
  const searchName = searchEditor.getByLabel('配置名称')
  const searchEnabled = searchEditor.getByRole('switch', { name: '启用此服务' })
  await searchEnabled.uncheck()
  await saveSearch.click()
  await searchEditor.getByText(serviceInUseMessage, { exact: true }).waitFor()
  assert.equal(await saveSearch.isEnabled(), true, 'A business binding conflict can be corrected in place')
  assert.equal(await reloadSearch.count(), 0)
  await searchEnabled.check()
  await searchName.fill('已保留的搜索服务草稿')
  Object.assign(searchService, { revision: 2, maxResults: 8 })
  await saveSearch.click()
  await searchEditor.getByText(saveConflictMessage, { exact: true }).waitFor()
  assert.equal(state.searchEdits.at(-1).revision, 1)
  assert.equal(await saveSearch.isDisabled(), true)
  await reloadSearch.click()
  await searchEditor.getByText('已读取最新服务配置，草稿已保留。请核对后保存。', { exact: true }).waitFor()
  assert.equal(await searchName.inputValue(), '已保留的搜索服务草稿')
  await searchEditor.getByText('更多设置', { exact: true }).click()
  const maxSearchResults = searchEditor.getByLabel('最多返回结果', { exact: true })
  assert.equal(await maxSearchResults.inputValue(), '8')
  await searchEditor.getByRole('button', { name: '增加最多返回结果', exact: true }).click()
  assert.equal(await maxSearchResults.inputValue(), '9')
  await maxSearchResults.fill('11')
  await maxSearchResults.press('Tab')
  assert.equal(await maxSearchResults.inputValue(), '10')
  await maxSearchResults.fill('8')
  await saveSearch.click()
  await searchEditor.waitFor({ state: 'hidden' })
  assert.equal(state.searchEdits.at(-1).revision, 2)
  assert.equal(state.searchEdits.at(-1).maxResults, 8)
  await page.getByRole('heading', { name: '已保留的搜索服务草稿', exact: true }).waitFor()
  const updatedSearchCard = page.locator('[data-slot="card"]').filter({ hasText: searchService.name })
  const searchTrigger = updatedSearchCard.getByRole('button', { name: '测试查询' })
  await searchTrigger.click()
  const searchDialog = page.getByRole('dialog', { name: '测试 · ' + searchService.name })
  const keyword = searchDialog.getByRole('textbox', { name: '查询关键词' })
  const startSearch = searchDialog.getByRole('button', { name: '开始测试' })
  await startSearch.click()
  await searchDialog.getByRole('alert').getByText('请输入测试关键词').waitFor()
  assert.equal(await keyword.getAttribute('aria-invalid'), 'true')
  assert.equal(await keyword.evaluate(node => node === document.activeElement), true)
  assert.equal(state.searchTests, undefined, 'An empty test must not reach the upstream service')
  await keyword.fill('   验收歌曲   ')
  await searchDialog.getByRole('alert').waitFor({ state: 'hidden' })
  await keyword.press('Enter')
  await until(() => state.searchTests?.length === 1)
  await page.keyboard.press('Escape')
  await searchDialog.getByRole('button', { name: '正在测试' }).waitFor()
  assert.equal(await keyword.isDisabled(), true)
  searchTestResponse.resolve()
  await searchDialog.getByText('查询成功 · 15 ms').waitFor()
  await searchDialog.getByText('服务端返回的测试摘要').waitFor()
  const hit = searchDialog.getByRole('link', { name: '搜索验收结果' })
  assert.equal(await hit.getAttribute('href'), 'https://result.invalid/song')
  assert.equal(await hit.getAttribute('target'), '_blank')
  assert.deepEqual(state.searchTests, [{ mode: 'generation', query: '验收歌曲' }])
  await searchDialog.getByRole('button', { name: '关闭', exact: true }).last().click()
  await searchDialog.waitFor({ state: 'hidden' })
  await until(() => searchTrigger.evaluate(node => node === document.activeElement))
  await searchSetting.selectOption('')
  await page.getByText('默认搜索服务已更新', { exact: true }).waitFor()
  assert.deepEqual(state.defaultSearchBindings.at(-1), { id: 'default-search', revision: 3, enabled: false, modelServiceId: null, searchServiceId: null, intervalSeconds: 3 })
  assert.equal(state.searchTests.length, 1)

  await page.goto(local + '#/system/ai/features')
  const interval = page.getByRole('spinbutton', { name: '分类任务请求间隔（秒）' })
  const classificationEnabled = page.getByRole('switch', { name: '启用歌曲 AI 分类' })
  const saveClassification = page.getByRole('button', { name: '保存功能配置' })
  const reloadFeature = page.getByRole('button', { name: '加载最新配置，保留草稿' })
  await interval.fill('3')
  await page.getByRole('button', { name: '减少分类任务请求间隔（秒）', exact: true }).click()
  assert.equal(await interval.inputValue(), '2')
  await interval.fill('301')
  await interval.press('Tab')
  assert.equal(await interval.inputValue(), '300')
  await interval.fill('17')
  Object.assign(classification, { revision: 5, enabled: true, modelServiceId: model.id })
  await saveClassification.click()
  await page.getByText(featureConflictMessage, { exact: true }).waitFor()
  assert.equal(await saveClassification.isDisabled(), true)
  assert.equal(await interval.inputValue(), '17')
  assert.equal(state.classificationBindings[0].revision, 4)
  state.failFeatureRead = true
  await reloadFeature.click()
  await page.getByText('功能配置重读暂不可用', { exact: true }).waitFor()
  assert.equal(await interval.inputValue(), '17')
  assert.equal(await saveClassification.isDisabled(), true)
  await reloadFeature.click()
  await page.getByText('已读取最新配置，草稿已保留。请核对后保存。', { exact: true }).waitFor()
  assert.equal(await classificationEnabled.isChecked(), true)
  assert.equal(await page.getByRole('combobox', { name: '分类模型服务' }).inputValue(), model.id)
  assert.equal(await interval.inputValue(), '17')
  await saveClassification.click()
  await page.getByText('功能配置已保存，活动分类任务已暂停', { exact: true }).waitFor()
  assert.deepEqual(state.classificationBindings.at(-1), {
    id: 'classification', revision: 5, intervalSeconds: 17, enabled: true, modelServiceId: model.id, searchServiceId: null,
  })

  await page.goto(local + '#/system/ai/features/assistant')
  const launcher = page.getByRole('complementary', { name: 'AI 助手' }).getByRole('button', { name: /打开 AI 助手|关闭 AI 助手面板/ })
  const widget = page.getByRole('dialog', { name: 'SingVerse AI 助手' })
  const sprite = launcher.locator('.sprite-ready .pet-sheet')
  await sprite.waitFor({ state: 'attached' })
  await sprite.evaluate(node => { node.dataset.smokeAsset = 'same' })
  await launcher.click()
  await widget.getByRole('button', { name: '收起 AI 助手' }).waitFor()
  const reaction = launcher.locator('.assistant-pet-reaction')
  assert.equal(await reaction.evaluate(node => node.getAnimations().length), 1)
  assert.equal(await sprite.getAttribute('data-smoke-asset'), 'same', 'Greeting must keep the loaded idle image')
  await page.keyboard.press('Escape')
  await widget.waitFor({ state: 'hidden' })
  assert.equal(await launcher.evaluate(node => node === document.activeElement), true)
  await launcher.click()
  const launchBox = await launcher.boundingBox()
  assert.ok(launchBox)
  await page.mouse.move(launchBox.x + launchBox.width / 2, launchBox.y + launchBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(0, 0)
  await launcher.locator('.assistant-pet.paused').waitFor()
  assert.equal(await reaction.evaluate(node => node.getAnimations().length), 0)
  await page.mouse.up()
  await widget.waitFor({ state: 'hidden' })
  const dragged = await launcher.boundingBox()
  assert.ok(dragged && dragged.x >= 8 && dragged.y >= 8)
  assert.equal(await sprite.getAttribute('data-smoke-asset'), 'same')
  await launcher.click()
  await widget.waitFor()
  await launcher.evaluate(button => {
    Object.defineProperty(button, 'setPointerCapture', { configurable: true, value: undefined })
    button.addEventListener('pointerdown', event => { button.dataset.fixturePointer = String(event.pointerId) }, { once: true })
  })
  const viewport = page.viewportSize()
  assert.ok(viewport)
  await page.mouse.move(dragged.x + dragged.width / 2, dragged.y + dragged.height / 2)
  await page.mouse.down()
  await page.mouse.move(viewport.width - 1, viewport.height - 1)
  await launcher.locator('.assistant-pet.paused').waitFor()
  const withoutCapture = await launcher.boundingBox()
  assert.ok(withoutCapture && withoutCapture.x > dragged.x && withoutCapture.y > dragged.y, 'Dragging must continue outside the launcher without pointer capture')
  assert.ok(withoutCapture.x + withoutCapture.width <= viewport.width - 8 && withoutCapture.y + withoutCapture.height <= viewport.height - 8)
  const pointerId = await launcher.getAttribute('data-fixture-pointer')
  assert.ok(pointerId)
  await page.evaluate(id => window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: Number(id) })), pointerId)
  await launcher.locator('.assistant-pet.paused').waitFor({ state: 'hidden' })
  await page.mouse.up()
  await widget.waitFor({ state: 'hidden' })
  await launcher.evaluate(button => { Reflect.deleteProperty(button, 'setPointerCapture') })
  await launcher.click()
  await widget.waitFor()
  await widget.getByRole('button', { name: '收起 AI 助手' }).click()
  await page.getByRole('radio', { name: '聊天框形态' }).check()
  const assistantSearch = page.getByRole('combobox', { name: '助手搜索服务' })
  await assistantSearch.selectOption(backupSearch.id)
  const saveAssistant = page.getByRole('button', { name: '保存助手配置' })
  Object.assign(feature, { revision: 10, intervalSeconds: 8 })
  await saveAssistant.click()
  await page.getByText(featureConflictMessage, { exact: true }).waitFor()
  assert.equal(await saveAssistant.isDisabled(), true)
  await reloadFeature.click()
  await page.getByText('已读取最新配置，草稿已保留。请核对后保存。', { exact: true }).waitFor()
  assert.equal(await page.getByRole('radio', { name: '聊天框形态' }).isChecked(), true)
  assert.equal(await assistantSearch.inputValue(), backupSearch.id)
  await saveAssistant.click()
  await page.getByText('助手配置已保存', { exact: true }).waitFor()
  assert.equal(state.binding.displayMode, 'CHAT')
  assert.equal(state.binding.revision, 10)
  assert.equal(state.binding.intervalSeconds, 8)
  assert.equal(state.binding.searchServiceId, backupSearch.id)
  assert.equal(state.searchTests.length, 1, 'Updating the assistant search binding must not query the service')
  await page.getByRole('button', { name: '打开 AI 助手' }).click()
  await widget.getByRole('link', { name: '展开工作台' }).click()
  await page.getByRole('heading', { name: '管理助手', exact: true }).waitFor()
  const toolsButton = page.getByRole('button', { name: '工具目录' })
  await toolsButton.click()
  const directory = page.getByRole('dialog', { name: '内置工具目录' })
  const toolSearch = directory.getByLabel('搜索工具目录')
  await toolSearch.fill('歌单')
  await directory.getByText('创建歌单', { exact: true }).waitFor()
  await directory.getByText('需要确认', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await directory.waitFor({ state: 'hidden' })
  await until(() => toolsButton.evaluate(node => node === document.activeElement))
  await toolsButton.click()
  assert.equal(await toolSearch.inputValue(), '歌单')
  await toolSearch.fill('未收录的工具')
  await directory.getByText('没有符合条件的工具。', { exact: true }).waitFor()
  await directory.getByRole('button', { name: '清除搜索', exact: true }).click()
  assert.equal(await toolSearch.inputValue(), '')
  assert.equal(await toolSearch.evaluate(node => node === document.activeElement), true)
  await directory.getByText('创建歌单', { exact: true }).waitFor()
  await directory.getByRole('button', { name: '关闭', exact: true }).click()
  await directory.waitFor({ state: 'hidden' })
  await until(() => toolsButton.evaluate(node => node === document.activeElement))

  const input = page.getByLabel('给助手发送消息')
  await input.fill('请整理验收歌单')
  await input.dispatchEvent('compositionstart', { data: '' })
  await input.press('Enter')
  assert.equal(state.sends.length, 0, 'IME confirmation must not send the draft')
  await input.dispatchEvent('compositionend', { data: '歌单' })
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText('本地测试注入失败', { exact: true }).waitFor()
  state.hideAcceptedRun = true
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText('消息已接受，详情暂时不可读', { exact: true }).waitFor()
  await page.getByRole('log').getByText('请整理验收歌单', { exact: true }).waitFor()
  await page.getByRole('button', { name: '停止对话', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '发送', exact: true }).count(), 0)
  state.hideAcceptedRun = false
  acceptedReceiptSeen.resolve()
  await page.getByText('已整理目标歌曲。', { exact: true }).waitFor()
  await page.getByRole('heading', { name: '曲库实时结果' }).waitFor()
  assert.deepEqual(state.sends[0], state.sends[1])
  await until(() => state.streams?.includes(2))
  await until(() => state.checkpointReadStarted)
  const card = page.getByRole('article', { name: '创建待确认歌单' })
  const approve = card.getByRole('button', { name: '确认执行' })
  assert.equal(await approve.isDisabled(), true, 'The visible preview cannot execute before the checkpoint commits')
  await card.getByText('正在保存确认内容…').waitFor()
  state.commitCheckpoint()
  await until(() => approve.isEnabled())
  const staleCheckpoint = page.waitForResponse(response => response.headers()['x-fixture-detail'] === 'stale-checkpoint')
  checkpointDetail.resolve()
  await (await staleCheckpoint).finished()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await approve.isEnabled(), true, 'The older checkpoint snapshot must not disable a committed confirmation')
  const runPicker = page.getByLabel('查看哪次运行的结果')
  await runPicker.selectOption(priorRun.id)
  await card.waitFor({ state: 'hidden' })
  const historyReads = state.firstReads
  await until(() => state.firstReads > historyReads)
  assert.equal(await runPicker.inputValue(), priorRun.id, 'Polling must preserve a deliberately selected historical run')
  const desktopViewport = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  try {
    const mobileViews = page.getByRole('navigation', { name: '助手视图' })
    await mobileViews.getByRole('button', { name: '对话', exact: true }).click()
    await mobileViews.getByRole('button', { name: '结果与操作 1 待确认', exact: true }).press('Enter')
    assert.equal(await runPicker.inputValue(), 'run-one', 'The mobile pending count must open the run awaiting approval')
    await approve.waitFor()
    assert.equal(await approve.isEnabled(), true)
  } finally {
    await page.setViewportSize(desktopViewport)
  }
  await runPicker.selectOption(priorRun.id)
  await page.getByRole('button', { name: '查看待确认操作' }).click()
  assert.equal(await runPicker.inputValue(), 'run-one')
  await approve.waitFor()
  await page.getByText('已整理目标歌曲。', { exact: true }).waitFor()
  assert.equal(await page.getByText('已整理目标歌曲。', { exact: true }).count(), 1)
  const historyButton = page.getByRole('button', { name: '会话历史' })
  await historyButton.click()
  const history = page.getByRole('dialog', { name: '会话历史' })
  assert.equal(await history.getByRole('button', { name: '删除会话 请整理验收歌单' }).isDisabled(), true)
  await page.mouse.click(12, 12)
  assert.equal(await history.isVisible(), true, 'Clicking the backdrop must keep conversation history open')
  await page.keyboard.press('Escape')
  await history.waitFor({ state: 'hidden' })
  await until(() => historyButton.evaluate(node => node === document.activeElement))
  await page.goto(local + '#/system/ai/models')
  await page.getByRole('button', { name: '打开 AI 助手' }).click()
  await widget.getByText('已整理目标歌曲。', { exact: true }).waitFor()
  await widget.getByRole('link', { name: '展开工作台' }).click()
  await page.getByRole('heading', { name: '管理助手', exact: true }).waitFor()
  await approve.click()
  await page.getByText('确认请求暂时失败', { exact: true }).waitFor()
  await until(() => approve.isEnabled())
  state.holdDecisionFailure = true
  await approve.click()
  await until(() => state.decisionFailureStarted)
  await page.evaluate(() => { location.hash = '#/system/assistant?conversation=conversation-three' })
  const conversationLog = page.locator('main').getByRole('log')
  await conversationLog.getByText(third.title, { exact: true }).waitFor()
  const oldDecision = page.waitForResponse(response => response.url().endsWith('/operations/op-one/decision') && response.status() === 503)
  decisionFailure.resolve()
  await (await oldDecision).finished()
  await page.getByRole('button', { name: '新建对话' }).waitFor()
  await until(() => page.getByRole('button', { name: '新建对话' }).isEnabled())
  assert.equal(await page.getByText('先前会话的确认请求失败', { exact: true }).count(), 0)
  state.holdDecisionFailure = false
  await page.evaluate(() => { location.hash = '#/system/assistant?conversation=conversation-one' })
  await approve.waitFor()
  state.holdApprovalRead = true
  await until(() => state.approvalReadStarted)
  state.hideApprovedRun = true
  await approve.click()
  await card.getByText('已确认，等待执行', { exact: true }).waitFor()
  await page.getByText('审批已接受，详情暂时不可读', { exact: true }).waitFor()
  const staleApproval = page.waitForResponse(response => response.headers()['x-fixture-detail'] === 'stale-approval')
  approvalDetail.resolve()
  await (await staleApproval).finished()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await approve.count(), 0, 'A pre-approval snapshot must not restore the confirmation buttons')
  state.hideApprovedRun = false
  await page.getByRole('button', { name: '重新加载', exact: true }).click()
  await card.getByText('执行完成', { exact: true }).waitFor()
  assert.deepEqual(state.decisions[0], state.decisions[1])
  assert.deepEqual(state.decisions[1], state.decisions[2])
  assert.equal(state.decisions[2].revision, 'operation-revision')
  await page.getByText('这是保存后的完整答复。', { exact: true }).waitFor()
  assert.equal(await page.getByText('已整理目标歌曲。', { exact: true }).count(), 0)
  const taskPanel = page.getByRole('region', { name: '业务任务进度' })
  await taskPanel.getByText('有 1 项任务状态暂时无法读取。').waitFor()
  assert.equal(await taskPanel.getByRole('link', { name: '打开任务中心' }).getAttribute('href'), '#/system/tasks')
  state.failTask = false
  await taskPanel.getByRole('button', { name: '重新读取' }).click()
  await taskPanel.getByRole('progressbar', { name: '助手业务任务进度' }).waitFor()
  assert.equal(await taskPanel.getByRole('progressbar').getAttribute('value'), '40')
  assert.ok(state.taskReads >= 2)

  state.extraHistory = true
  await page.goto(local + '#/system/ai/models')
  const refreshedHistory = page.waitForResponse(response => response.url().endsWith(base + '/conversations') && response.request().method() === 'GET')
  await page.goto(local + '#/system/assistant?conversation=conversation-one')
  await refreshedHistory
  await page.getByLabel('给助手发送消息').waitFor()
  await until(async () => !(await page.getByLabel('给助手发送消息').isDisabled()))
  await page.evaluate(() => { location.hash = '#/system/assistant?conversation=conversation-two' })
  await page.getByRole('heading', { name: '管理助手' }).waitFor()
  await until(() => state.secondStarted)
  const mainInput = page.locator('main').getByLabel('给助手发送消息')
  assert.equal(await mainInput.isDisabled(), true)
  assert.equal(new URL(page.url()).hash, '#/system/assistant?conversation=conversation-two')
  const oldReads = state.firstReads
  await setTimeout(5300)
  assert.equal(state.firstReads, oldReads, 'Switching must suspend polling of the previous conversation')
  await page.getByRole('button', { name: '会话历史' }).click()
  await history.getByRole('button', { name: /最后选择的会话/ }).first().click()
  const mainLog = page.locator('main').getByRole('log')
  await mainLog.getByText('最后选择的会话', { exact: true }).waitFor()
  const slowResponse = page.waitForResponse(response => response.url().endsWith(base + '/conversations/conversation-two'))
  secondDetail.resolve()
  await (await slowResponse).finished()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await mainLog.getByText('缓慢返回的会话', { exact: true }).count(), 0)
  assert.equal(new URL(page.url()).hash, '#/system/assistant?conversation=conversation-three')
  await page.getByRole('button', { name: '会话历史' }).click()
  const deleteThird = history.getByRole('button', { name: `删除会话 ${third.title}` })
  await deleteThird.click()
  const deletingConversation = page.getByRole('dialog', { name: '删除会话' })
  await deletingConversation.getByRole('button', { name: '保留' }).click()
  assert.equal(state.thirdDeleted, undefined)
  await deleteThird.click()
  state.thirdWriteExecuting = true
  await deletingConversation.getByRole('button', { name: '删除会话' }).click()
  const deletionError = history.getByRole('alert').getByText('状态已变化，请重新加载后操作')
  await deletionError.waitFor()
  assert.equal(await deleteThird.isEnabled(), true)
  assert.equal(state.thirdDeleted, undefined)
  state.thirdWriteExecuting = false
  await deleteThird.click()
  state.holdThirdRemoval = true
  await deletingConversation.getByRole('button', { name: '删除会话' }).click()
  await until(() => state.thirdRemovalStarted)
  await deletionError.waitFor({ state: 'hidden' })
  state.holdSecondAfterRemoval = true
  await page.evaluate(() => { location.hash = '#/system/assistant?conversation=conversation-two' })
  await until(() => state.secondAfterRemovalStarted)
  thirdRemoval.resolve()
  await deleteThird.waitFor({ state: 'hidden' })
  assert.equal(state.thirdDeleted, true)
  await page.keyboard.press('Escape')
  assert.equal(new URL(page.url()).hash, '#/system/assistant?conversation=conversation-two')
  secondAfterRemoval.resolve()
  await mainLog.getByText(second.title, { exact: true }).waitFor()
  assert.equal(await mainLog.getByText(third.title, { exact: true }).count(), 0)

  const ambiguous = '#/system/assistant?conversation=conversation-stop&conversation=conversation-one'
  const ambiguousRead = page.waitForRequest(request => {
    const path = new URL(request.url()).pathname
    return path === base + '/conversations/conversation-stop' || path === base + '/conversations/conversation-one'
  }, { timeout: 1500 }).then(() => true, () => false)
  await page.evaluate(hash => { location.hash = hash }, ambiguous)
  await page.waitForURL(url => url.hash === ambiguous)
  assert.equal(await ambiguousRead, false, 'An ambiguous conversation query must not select either ID')
  await mainLog.getByText(second.title, { exact: true }).waitFor()

  await page.evaluate(() => { location.hash = '#/system/assistant?conversation=conversation-stop' })
  const stopButton = page.getByRole('button', { name: '停止对话', exact: true })
  await stopButton.waitFor()
  state.hideStoppedRun = true
  await stopButton.click()
  await page.getByText('停止请求已接受，正在读取最终状态', { exact: true }).waitFor()
  await page.getByText('停止后详情暂时不可读', { exact: true }).waitFor()
  assert.equal(await stopButton.isDisabled(), true)
  assert.equal(state.stopped, 1)
  state.hideStoppedRun = false
  await page.getByText('对话已停止，业务任务不会被取消', { exact: true }).waitFor()
  assert.equal(await stopButton.count(), 0)

  await historyButton.click()
  await history.getByText(uncertain.title, { exact: true }).click()
  const uncertainCard = page.getByRole('article', { name: '核对创建歌单回执' })
  const checkReceipt = uncertainCard.getByRole('button', { name: '核对业务结果', exact: true })
  const checkingReceipt = uncertainCard.getByRole('button', { name: '正在核对业务结果…', exact: true })
  const decisionCount = state.decisions.length
  await checkReceipt.click()
  await uncertainCard.getByRole('alert').getByText('业务回执暂时无法读取').waitFor()
  await checkReceipt.click()
  await until(() => state.reconcileReads === 2)
  assert.equal(await checkingReceipt.isDisabled(), true)
  assert.equal(await checkingReceipt.getAttribute('aria-busy'), 'true')
  reconcileRetry.resolve()
  await uncertainCard.getByText('业务页已找到验收歌单', { exact: true }).waitFor()
  assert.equal(await uncertainCard.getByText('执行结果需要核对', { exact: true }).count(), 1)
  assert.equal(await uncertainCard.getByRole('link', { name: '打开业务页面' }).getAttribute('href'), '#/library/playlists')
  await checkReceipt.click()
  await until(() => state.reconcileReads === 3)
  await historyButton.click()
  await history.getByText(second.title, { exact: true }).click()
  await mainLog.getByText(second.title, { exact: true }).waitFor()
  const lateReconcile = page.waitForResponse(response => response.url().endsWith('/op-uncertain/reconcile'))
  reconcileAfterSwitch.resolve()
  await (await lateReconcile).finished()
  assert.equal(await page.getByText('上次会话的迟到业务回执', { exact: true }).count(), 0)
  await historyButton.click()
  await history.getByText(uncertain.title, { exact: true }).click()
  await checkReceipt.waitFor()
  assert.equal(await uncertainCard.getByText('上次会话的迟到业务回执', { exact: true }).count(), 0)
  assert.equal(state.decisions.length, decisionCount, 'Read-only reconciliation must not resubmit an approval')

  for (const run of reconnectRuns) {
    await page.evaluate(id => { location.hash = '#/system/assistant?conversation=' + id }, run.id)
    const initialResult = page.getByRole('heading', { name: run.title + '首批查询' })
    await initialResult.waitFor()
    await page.getByRole('heading', { name: run.title + '补读查询' }).waitFor()
    assert.deepEqual(run.after, [0, 2], 'A closed stream must request the missing records from the last locally received sequence')
    assert.equal(await initialResult.count(), 1, 'Replayed events must be de-duplicated')
    if (run === awaitingOtherTab) {
      await page.waitForTimeout(2300)
      assert.deepEqual(run.after, [0, 2], 'A caught-up WAITING run should leave its stream closed')
      const reply = await page.request.post(new URL(base + '/runs/' + run.id + '-run/operations/external-operation/decision', local).href, {
        headers: { 'x-csrf-token': 'fixture-csrf' },
        data: { requestId: 'other-tab-decision', revision: 'external-revision', approve: true },
      })
      assert.equal(reply.status(), 200)
      await page.getByRole('heading', { name: '另一个标签页确认后的查询结果' }).waitFor({ timeout: 12000 })
      assert.deepEqual(run.after, [0, 2, 4], 'Polling should resume the same run from its last received event after another client approves it')
      assert.equal(await initialResult.count(), 1)
    }
  }
  await page.waitForTimeout(2400)
  assert.deepEqual(reconnectRuns[1].after, [0, 2], 'A terminal catch-up must stop after receiving the final sequence')

  state.extraModel = true
  await page.goto(local + '#/system/ai/models')
  const unused = page.locator('[data-slot="card"]').filter({ hasText: unusedModel.name })
  await unused.getByRole('button', { name: '删除', exact: true }).click()
  const deletingModel = page.getByRole('dialog', { name: '删除服务配置' })
  await deletingModel.getByRole('button', { name: '删除', exact: true }).click()
  await page.getByText('配置重新读取暂时失败', { exact: true }).waitFor()
  assert.equal(state.modelDeleted, true)
  assert.equal(await unused.count(), 0)
  await page.setViewportSize({ width: 320, height: 700 })
  await page.route(url => url.pathname === base + '/status', route => route.fulfill({
    json: { ready: false, message: '助手尚未启用，请先完成配置', model: '', toolCount: 1, settingsPage: '/system/ai/features/assistant' },
  }))
  await page.goto(local + '?layout=unconfigured#/system/assistant?conversation=' + uncertain.id)
  const setupLink = page.getByRole('link', { name: '前往助手设置', exact: true })
  await setupLink.waitFor()
  assert.equal(await setupLink.evaluate(link => {
    const { top, bottom } = link.getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight
  }), true, 'The setup action should be reachable in the first mobile viewport')
  assert.equal(await page.getByRole('textbox', { name: '给助手发送消息' }).count(), 0)
  await mainLog.getByText(uncertain.title, { exact: true }).waitFor()
  await page.getByRole('button', { name: '结果与操作', exact: true }).click()
  await uncertainCard.waitFor()
  assert.deepEqual(errors, [])
  console.log('AI assistant smoke passed: service settings, pet interaction, SSE recovery at run transitions, approvals, tasks and conversation write ordering')
} finally {
  await browser?.close()
  await vite?.close()
  upstream.closeAllConnections()
  await new Promise(resolve => upstream.close(resolve))
}
