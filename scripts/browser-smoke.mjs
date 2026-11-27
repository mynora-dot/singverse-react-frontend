import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout } from 'node:timers/promises'
import { chromium } from 'playwright'
import { createServer as createViteServer, preview as previewVite } from 'vite'

const project = fileURLToPath(new URL('..', import.meta.url))
const testHost = 'singverse-smoke.test'
const songId = 'smoke-song'
const songTitle = '迁移验收歌曲'
const originalUrl = `/api/v1/media-songs/${songId}/video`
const backingUrl = `/api/v1/media-songs/${songId}/accompaniment/generated`
const attemptId = 'smoke-attempt'
const csrfToken = 'local-smoke-csrf'
const hlsDirectoryUrl = '/api/v1/transcoding/sessions/hls-fixture/hls/'

const mobileAbis = ['arm64-v8a', 'armeabi-v7a', 'x86_64']
const tvAbis = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64']
const qrFixture = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64',
)

function release(platform, abis) {
  const apk = `/api/v1/client-releases/${platform}/apk`
  const variants = abis.map((abi, index) => ({
    abi, size: (index + 1) * 1048576, sha256: String(index + 1).repeat(64), url: `${apk}?abi=${abi}`,
  }))
  const entry = variants.find(variant => variant.abi === (platform === 'tv' ? 'armeabi-v7a' : 'arm64-v8a'))
  return {
    available: true, versionCode: 1000, versionName: '0.1.0', packageName: `com.mynora.singverse.${platform}`,
    minSdk: platform === 'tv' ? 21 : 24, abis: [entry.abi], size: entry.size,
    url: apk, sha256: entry.sha256, certificateSha256: 'b'.repeat(64), variants,
  }
}

function json(response, status, data, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers })
  response.end(JSON.stringify(data))
}

function makeWav() {
  const sampleRate = 8000
  const bytesPerSample = 2
  const dataLength = 20 * sampleRate * bytesPerSample
  const buffer = Buffer.alloc(44 + dataLength)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(buffer.length - 8, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20) // PCM
  buffer.writeUInt16LE(1, 22) // mono
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * bytesPerSample, 28)
  buffer.writeUInt16LE(bytesPerSample, 32)
  buffer.writeUInt16LE(8 * bytesPerSample, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataLength, 40)
  return buffer
}

function serveMedia(request, response, file, contentType = 'audio/wav') {
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '')
  let start = 0
  let end = file.length - 1
  let status = 200
  const headers = { 'Content-Type': contentType, 'Accept-Ranges': 'bytes' }
  if (range) {
    start = Number(range[1])
    if (range[2]) end = Math.min(end, Number(range[2]))
    if (start > end) {
      response.writeHead(416, { 'Content-Range': `bytes */${file.length}` }).end()
      return
    }
    status = 206
    headers['Content-Range'] = `bytes ${start}-${end}/${file.length}`
  }
  const part = file.subarray(start, end + 1)
  response.writeHead(status, { ...headers, 'Content-Length': part.length })
  response.end(request.method === 'HEAD' ? undefined : part)
}

async function readJson(request) {
  const parts = []
  for await (const chunk of request) parts.push(chunk)
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}

function makeHls(directory) {
  execFileSync(process.env.SINGVERSE_FFMPEG || 'ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=240x136:rate=15',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=44100',
    '-t', '12', '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-sc_threshold', '0',
    '-c:a', 'aac', '-f', 'hls', '-hls_segment_type', 'fmp4', '-hls_time', '2', '-hls_playlist_type', 'vod',
    '-var_stream_map', 'v:0,agroup:audio,name:video a:0,agroup:audio,name:audio0,default:yes,language:zh a:1,agroup:audio,name:audio1,default:no,language:en',
    '-master_pl_name', 'master.m3u8', join(directory, 'stream_%v.m3u8'),
  ])
}

async function startFixture(hlsDirectory) {
  const state = { tvStatus: 'error', attempts: [], events: [], qrRequests: [], searches: [], misses: [] }
  const wav = makeWav()
  const roles = { state: 'CONFIRMED', originalId: 'stream:0', backingResource: { jobId: 'generated' }, jobs: [] }
  const song = {
    id: songId, sourceId: 'smoke-source', sourceName: '验收曲库', relativePath: 'Smoke.wav', fileSize: wav.length,
    metadata: { fields: ['title', 'artists'], track: { title: songTitle, artists: ['验收歌手'] } },
    result: { title: songTitle, artists: ['验收歌手'], parseStatus: 'MATCHED' },
  }
  const listRecord = {
    ...song, fileSize: null,
    metadata: {
      ...song.metadata, fields: [...song.metadata.fields, 'album', 'releaseDate', 'durationMs', 'cover'],
      track: { ...song.metadata.track, album: '现场专辑', releaseDate: '2004-11-01', durationMs: 310000, coverUrl: 'asset:page-old' },
      media: { durationMs: 304000 },
    },
    result: { ...song.result, language: 'CANTONESE', versionType: 'LIVE', qualityTags: ['1080P'], songCode: '00061' },
  }
  const listSong = () => ({ ...listRecord, metadata: state.listMetadata ?? listRecord.metadata, classification: state.listClassification })
  const detailSong = () => state.listParity ? listSong() : state.detailScenario ? {
    ...song,
    result: { ...song.result, language: 'CANTONESE', versionType: 'LIVE' },
    metadata: {
      ...song.metadata, fields: [...song.metadata.fields, 'cover'], track: { ...song.metadata.track, coverUrl: null },
      ...(state.detailScenario === 'fallback' ? {} : { variant: state.detailScenario === 'attachment' ? { lyricsAsset: { assetId: 'saved-lyrics' } } : { lyrics: null } }),
    },
  } : song
  const reviewValues = { title: songTitle, artists: ['验收歌手'], album: null, releaseDate: null, aliases: [], durationMs: null, cover: null }
  const candidateLyrics = { text: '[00:02.00]候选验收歌词', timing: 'lrc' }
  const candidate = { id: 'review-candidate', score: .98, track: { ...reviewValues, album: '验收专辑', provider: 'NETEASE', coverUrl: null } }
  const coverUrl = 'https://p1.music.126.net/smoke-cover.jpg'
  const illustrated = { ...candidate, track: { ...candidate.track, coverUrl } }
  const alternate = { id: 'review-alternate', score: .86, track: { ...candidate.track, title: '另一个录音', provider: 'QQ', releaseDate: '2004-11-01', durationMs: 222000 } }
  const hlsSong = { ...song, id: 'fixture-hls-song', relativePath: 'HLS.mp4', metadata: null, result: { title: 'HLS 双音轨验收', artists: ['验收歌手'] } }
  const hlsRoles = { state: 'CONFIRMED', originalId: 'stream:1', backingId: 'stream:2', streams: [{}, {}], jobs: [] }
  const hlsResource = {
    id: 'hls-fixture', mode: 'HLS', status: 'READY', url: hlsDirectoryUrl + 'master.m3u8', offset: 0,
    audioRoles: hlsRoles, execution: { cacheHit: true, media: { duration: 12 }, trackMapping: [
      { kind: 'audio', sourceId: 'stream:1', outputIndex: 1 }, { kind: 'audio', sourceId: 'stream:2', outputIndex: 2 },
    ] },
  }
  const serve = async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    const { pathname } = url
    const cookies = request.headers.cookie?.split(/;\s*/) ?? []
    const signedIn = cookies.includes('smoke-session=1')
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) && request.headers['x-csrf-token'] !== csrfToken) {
      return json(response, 403, { detail: 'Missing mock CSRF header' })
    }
    if (hlsDirectory && pathname.startsWith(hlsDirectoryUrl)) {
      const filename = pathname.slice(hlsDirectoryUrl.length)
      if (!/^[\w.]+\.(m3u8|m4s|mp4)$/.test(filename)) return json(response, 404, { detail: 'Invalid fixture asset' })
      state.hlsRequests = [...(state.hlsRequests ?? []), filename]
      const type = filename.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4'
      return serveMedia(request, response, readFileSync(join(hlsDirectory, filename)), type)
    }
    switch (pathname) {
      case '/api/v1/client-releases/mobile': {
        const info = release('mobile', mobileAbis)
        if (state.mobileLegacy) {
          delete info.variants
          info.abis = ['universal']
        }
        if (state.delayedMobileBody) {
          const body = JSON.stringify(info)
          response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          response.write(body.slice(0, -1))
          await state.delayedMobileBody
          return response.end(body.slice(-1))
        }
        return json(response, 200, info)
      }
      case '/api/v1/client-releases/tv': {
        if (state.tvStatus === 'error') return json(response, 503, { detail: 'Mock release temporarily unavailable' })
        if (state.tvStatus === 'empty') return json(response, 200, { available: false })
        const info = release('tv', tvAbis)
        if (state.tvStatus === 'invalid') info.variants[0].url += '&abi=x86'
        return json(response, 200, info)
      }
      case '/api/v1/client-releases/mobile/qr':
      case '/api/v1/client-releases/tv/qr':
        state.qrRequests.push({ pathname, origin: url.searchParams.get('origin') })
        if (pathname.endsWith('/tv/qr') && state.tvQrFailed) return json(response, 503, { detail: 'Mock QR temporarily unavailable' })
        return response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }).end(qrFixture)
      case '/api/v1/client-releases/mobile/apk':
      case '/api/v1/client-releases/tv/apk':
        state.apkAbi = url.searchParams.get('abi')
        return response.writeHead(200, {
          'Content-Type': 'application/vnd.android.package-archive', 'Content-Disposition': 'attachment; filename=fixture.apk',
        }).end('Local test fixture')
      case '/api/v1/auth/session':
        if (cookies.includes('smoke-revoked-session=1')) {
          await setTimeout(120)
          return json(response, 401, { detail: 'Session required', type: 'urn:singverse:auth:session-required' })
        }
        if (signedIn && state.sessionRejected) {
          state.sessionRejected = false
          return json(response, 401, { detail: 'Session required', type: 'urn:singverse:auth:session-required' }, {
            'Set-Cookie': 'smoke-session=; Path=/; HttpOnly; Max-Age=0',
          })
        }
        if (signedIn && state.sessionReadsToFail > 0) {
          state.sessionReadsToFail--
          return json(response, 503, { detail: '会话暂时无法读取' })
        }
        if (signedIn && state.filterSessionResponse) await state.filterSessionResponse
        return signedIn
          ? json(response, 200, { username: state.firstDeployment ? 'admin' : 'smoke-admin', defaultPassword: !!state.firstDeployment, mfaEnabled: !state.passwordOnly && !state.firstDeployment, recoveryCodesRemaining: 0 })
          : json(response, 401, { detail: 'Session required', type: 'urn:singverse:auth:session-required' })
      case '/api/v1/auth/csrf':
        return json(response, 200, { token: csrfToken })
      case '/api/v1/auth/login': {
        const input = await readJson(request)
        state.autoLogin = input.autoLogin
        const expected = state.firstDeployment ? { username: 'admin', password: 'admin' } : { username: 'smoke-admin', password: 'local-smoke-password' }
        if (input.username !== expected.username || input.password !== expected.password) {
          return json(response, 401, { detail: 'Mock credentials refused' })
        }
        if (state.passwordOnly || state.firstDeployment) {
          if (state.passwordOnly) state.passwordOnlyAttempts = (state.passwordOnlyAttempts ?? 0) + 1
          return json(response, 200, { state: 'authenticated' }, { 'Set-Cookie': 'smoke-session=1; Path=/; HttpOnly; SameSite=Lax' })
        }
        return json(response, 200, { state: 'mfaRequired' }, { 'Set-Cookie': 'smoke-challenge=1; Path=/; HttpOnly; SameSite=Lax' })
      }
      case '/api/v1/auth/mfa/verify': {
        const input = await readJson(request)
        state.verificationAttempts = (state.verificationAttempts ?? 0) + 1
        if (!cookies.includes('smoke-challenge=1') || input.code !== '123456') return json(response, 401, { detail: '动态码错误' })
        return json(response, 200, { state: 'authenticated' }, { 'Set-Cookie': [
          'smoke-session=1; Path=/; HttpOnly; SameSite=Lax', 'smoke-challenge=; Path=/; HttpOnly; Max-Age=0',
        ] })
      }
      case '/api/v1/auth/password/reset': {
        state.reset = await readJson(request)
        return response.writeHead(204).end()
      }
      case '/api/v1/auth/logout':
        return response.writeHead(204, { 'Set-Cookie': 'smoke-session=; Path=/; HttpOnly; Max-Age=0' }).end()
      case '/api/v1/system/parameters/mfa/setup':
        if (request.method === 'DELETE') {
          state.canceledBinding = true
          return response.writeHead(204).end()
        }
        state.binding = await readJson(request)
        return json(response, 200, { secret: 'FIXTURE-SECRET', qrDataUrl: 'data:image/png;base64,' + qrFixture.toString('base64'), expiresAt: '2026-11-25T11:00:00Z' })
      case '/api/v1/system/parameters/mfa/confirm': {
        state.confirmedBinding = await readJson(request)
        if (state.bindingResponse) await state.bindingResponse.promise
        if (state.expiredBinding) return json(response, 401, { detail: 'Session required', type: 'urn:singverse:auth:session-required' }, { 'Set-Cookie': 'smoke-session=; Path=/; HttpOnly; Max-Age=0' })
        return json(response, 200, { recoveryCodes: ['fixture-code-one', 'fixture-code-two'] }, { 'Set-Cookie': 'smoke-session=; Path=/; HttpOnly; Max-Age=0' })
      }
      case '/api/v1/background-tasks':
        return json(response, 200, { items: [], totalElements: 0 })
      case '/api/v1/classification/tags':
        return json(response, 200, [
          { id: 'test-tag', name: '测试标签', active: true, dimension: 'GENRE', aliases: ['Genre Alias'], revision: 1, count: 7 },
          { id: 'test-language', name: '国语', active: true, dimension: 'LANGUAGE', aliases: ['普通话'], revision: 1, count: 12 },
          { id: 'test-custom', name: '家庭常唱', active: true, dimension: 'CUSTOM', aliases: [], revision: 1, count: 0 },
        ])
      case `/api/v1/classification/songs/${songId}`:
        if (request.method === 'PUT') {
          const body = await readJson(request)
          const tags = body.dimensions.GENRE
          state.listClassification = { songId, revision: 1, dimensions: { GENRE: { tagIds: tags, origin: 'MANUAL', confirmed: true, locked: body.lockedDimensions.includes('GENRE') } } }
          state.failNextList = '分类保存后曲库暂不可读'
        }
        return json(response, 200, state.listClassification ?? { songId, revision: 0, dimensions: {} })
      case `/api/v1/classification/songs/${songId}/history`:
        return json(response, 200, [])
      case '/api/v1/ai/features':
        return json(response, 200, [])
      case '/api/v1/media-sources':
        return json(response, 200, { items: [
          { id: 'smoke-source', name: '验收曲库', location: '/media/smoke' },
          { id: 'remote-source', name: '城市影像曲库', location: '/media/city' },
        ], totalElements: 2 })
      case '/api/v1/filename-parser/rule-definitions':
        return json(response, 200, { revision: 1, updatedAt: null, definitions: [], profiles: [], builtinRules: [], changedId: null })
      case '/api/v1/admin/overview':
        return json(response, 200, { library: { formalSongs: 37, totalSongs: 41, formalVariants: 41, reviewSongs: 2 }, sources: { total: 3, failed: [] }, recentSongs: [], review: { metadataBatch: null, classification: { reviewItems: 0 }, missingFeedbackPending: 0 }, errors: {} })
      case '/api/v1/media-songs':
        if (!signedIn) return json(response, 401, { detail: 'Session required', type: 'urn:singverse:auth:session-required' })
        state.searches.push(url.searchParams.get('search'))
        state.songFilter = url.searchParams
        if (state.listParity) {
          state.listReads = (state.listReads ?? 0) + 1
          if (state.failNextList) {
            const error = state.failNextList
            state.failNextList = undefined
            const barrier = Promise.withResolvers()
            state.releaseList = barrier.resolve
            await barrier.promise
            return json(response, 503, { detail: error })
          }
          if (state.manualListRead) await state.manualListRead
          return json(response, 200, { items: [listSong(), { ...song, id: 'neighbor-song', fileSize: 42, metadata: null, result: { title: '同页另一首歌' } }], page: Number(url.searchParams.get('page')), size: Number(url.searchParams.get('size')), totalElements: state.listPageTotal ?? 45 })
        }
        return json(response, 200, { items: [state.video ? hlsSong : detailSong()], page: 0, size: 20, totalElements: 1 })
      case `/api/v1/metadata/songs/${songId}/review`: {
        state.reviewReads = (state.reviewReads ?? 0) + 1
        const values = { ...reviewValues }
        if (state.listParity) {
          const { album, releaseDate, coverUrl } = listRecord.metadata.track
          Object.assign(values, { album, releaseDate, cover: coverUrl })
        } else if (state.reviewSearchMode) {
          values.title = state.reviewServerTitle ?? songTitle + ' (Live)'
          if (state.reviewSearchMode === 'same-cover') values.cover = 'asset:same-review-cover'
        }
        return json(response, 200, { song: detailSong(), fingerprint: 'fixture-fingerprint', version: state.reviewVersion ?? 'fixture-revision', values })
      }
      case '/api/v1/metadata/settings':
        return json(response, 200, { enabled: true, providers: ['NETEASE', 'QQ'], threshold: .8, autoApply: false })
      case `/api/v1/metadata/songs/${songId}/search`: {
        const input = await readJson(request)
        state.reviewProviders = [...(state.reviewProviders ?? []), ...input.providers]
        if (state.reviewSearchMode === 'failure') return json(response, 503, { detail: '平台暂不可用' })
        if (state.reviewSearchMode === 'empty') return json(response, 200, { candidates: [], errors: [] })
        if (['covers', 'same-cover'].includes(state.reviewSearchMode)) return json(response, 200, { candidates: input.providers.includes('NETEASE') ? [illustrated] : [alternate], errors: [] })
        return json(response, 200, { candidates: input.providers.includes('NETEASE') ? [candidate] : [], errors: [] })
      }
      case '/api/v1/metadata/candidates/review-candidate/cover':
        state.reviewCoverCalls = [...(state.reviewCoverCalls ?? []), Object.fromEntries(url.searchParams)]
        if (state.reviewSearchMode !== 'same-cover' && !url.searchParams.has('retry')) return json(response, 404, { detail: '封面暂不可用' })
        return response.writeHead(200, { 'Content-Type': 'image/png' }).end(qrFixture)
      case '/api/v1/metadata/cover-assets/page-old':
        return json(response, 404, { detail: '旧封面暂不可读' })
      case `/api/v1/metadata/songs/${songId}/cover`:
        if (state.reviewSearchMode === 'same-cover') return response.writeHead(200, { 'Content-Type': 'image/png' }).end(qrFixture)
        if (state.listParity) {
          const version = url.searchParams.get('v') ?? ''
          state.listCoverReads = [...(state.listCoverReads ?? []), version]
          if (version.startsWith('asset:page-new')) return response.writeHead(200, { 'Content-Type': 'image/png' }).end(qrFixture)
          return json(response, 404, { detail: '旧封面暂不可读' })
        }
        state.savedCoverReads = (state.savedCoverReads ?? 0) + 1
        return json(response, 404, { detail: '已应用封面暂不可预览' })
      case `/api/v1/metadata/songs/${songId}/candidates/review-candidate/lyrics`:
      case `/api/v1/metadata/songs/${songId}/candidates/review-alternate/lyrics`:
        state.candidateLyricReads = (state.candidateLyricReads ?? 0) + 1
        if (state.failNextCandidateLyrics) {
          state.failNextCandidateLyrics = false
          return json(response, 502, { detail: '暂时无法读取候选歌词' })
        }
        return json(response, 200, { status: 'AVAILABLE', lyrics: candidateLyrics })
      case `/api/v1/metadata/songs/${songId}/review/apply`: {
        const input = await readJson(request)
        state.reviewAttempts = [...(state.reviewAttempts ?? []), input]
        if (state.listParity) {
          const title = input.edits.title
          state.listMetadata = { ...listRecord.metadata, track: { ...listRecord.metadata.track, title, coverUrl: 'asset:page-new' }, fieldStates: { cover: { revision: 'next-cover' } } }
          state.failNextList = '资料保存后曲库暂不可读'
          return json(response, 200, { metadata: state.listMetadata, updated: ['title'], skipped: [], retained: ['artists', 'cover'], before: reviewValues, after: { ...reviewValues, title } })
        }
        if (state.reviewAttempts.length === 1) return json(response, 503, { detail: '审核服务暂不可用' })
        if (state.reviewVersion && input.version !== state.reviewVersion) {
          return json(response, 409, { detail: '歌曲文件或确认元数据已变化，请重新加载后审核；编辑内容尚未应用' })
        }
        return json(response, 200, { metadata: song.metadata, updated: input.fields, skipped: [], retained: ['artists'], before: reviewValues, after: { ...reviewValues, title: input.edits.title ?? reviewValues.title, album: '验收专辑', ...(input.fields.includes('cover') ? { cover: coverUrl } : {}), ...(input.fields.includes('lyrics') ? { lyrics: candidateLyrics } : {}) } })
      }
      case `/api/v1/media-songs/${songId}/text-tracks`:
        state.fileLyricReads = (state.fileLyricReads ?? 0) + 1
        if (state.detailScenario === 'fallback') return json(response, 502, { detail: '文件文本轨暂不可读' })
        return json(response, 200, { items: [{ id: 'test-text-track', format: 'lrc', text: '[00:06.00]验收歌词' }], warnings: [] })
      case `/api/v1/metadata/entities/${songId}/lyrics`:
        state.savedLyricReads = (state.savedLyricReads ?? 0) + 1
        return json(response, 502, { detail: '已整理歌词附件暂不可读' })
      case `/api/v1/media-songs/${songId}/embedded-metadata`:
        state.embeddedReads = (state.embeddedReads ?? 0) + 1
        return json(response, 200, { state: 'COMPLETE', result: { technical: { container: 'WAV', duration: 20 }, ...(state.detailScenario ? { cover: 'cached-cover', lyrics: { text: '文件内嵌的其他歌词', timing: 'none' } } : {}) } })
      case '/api/v1/media-songs/embedded-metadata/refresh': {
        state.extraction = await readJson(request)
        if (state.extractionGate) await state.extractionGate
        if (state.extractionError) return json(response, 503, { detail: state.extractionError })
        if (state.listParity) return json(response, 202, { accepted: state.extraction.songIds.length })
        return json(response, 202, { accepted: 1 })
      }
      case `/api/v1/media-songs/${songId}/audio-roles`:
        return json(response, 200, roles)
      case `/api/v1/transcoding/playback/${songId}`:
        return json(response, 200, { mode: 'DIRECT', status: 'READY', url: originalUrl, offset: 0, audioRoles: roles, backingUrl })
      case '/api/v1/media-songs/fixture-hls-song/audio-roles':
        return json(response, 200, hlsRoles)
      case '/api/v1/transcoding/playback/fixture-hls-song':
        state.hlsNegotiations = (state.hlsNegotiations ?? 0) + 1
        return json(response, 200, hlsResource)
      case '/api/v1/transcoding/sessions/hls-fixture':
        return json(response, 200, hlsResource)
      case '/api/v1/transcoding/sessions/hls-fixture/cancel':
        state.hlsCanceled = true
        return response.writeHead(204).end()
      case originalUrl:
      case backingUrl:
        return serveMedia(request, response, wav)
      case '/api/v1/playback-attempts': {
        const input = await readJson(request)
        state.attempts.push(input)
        return json(response, 201, {
          attemptId, writeToken: 'fixture-write-token', eventSeq: -1, leaseSeconds: 120,
          startedAt: input.startedAt, serverTime: Date.now(),
        })
      }
      case `/api/v1/playback-attempts/${attemptId}/events`:
        state.events.push(await readJson(request))
        return response.writeHead(204).end()
      default:
        state.misses.push(`${request.method} ${pathname}`)
        return json(response, 404, { detail: 'Unexpected mock endpoint' })
    }
  }
  const server = createServer((request, response) => {
    serve(request, response).catch(error => json(response, 500, { detail: error.message }))
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return { url: `http://127.0.0.1:${server.address().port}`, state, server }
}

async function eventually(label, condition, timeout = 7500) {
  const deadline = performance.now() + timeout
  while (performance.now() < deadline) {
    if (await condition()) return
    await setTimeout(60)
  }
  assert.fail(label)
}

async function checkResponsive(page) {
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    assert.equal(overflow, false, `Document should fit within ${width}px`)
  }
}

async function savePreview(page, filename) {
  const directory = process.env.SINGVERSE_SMOKE_SCREENSHOTS
  if (!directory) return
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: join(directory, filename), animations: 'disabled' })
}

async function checkLegacyBrowserPreferences(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const oldTheme = 'singverse.admin.theme'
  const newTheme = 'singverse.react.theme'
  const oldLogin = 'singverse:login-preferences:v1'
  const newLogin = 'singverse-react:login-preferences:v1'
  const oldPreferences = { username: 'vue-admin', rememberPassword: true, autoLogin: true }
  const writePreferences = values => page.evaluate(entries => {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value)
  }, values)
  const downloads = origin + '/downloads/'
  const home = origin + '/admin/#/'
  const theme = page.locator('html')
  try {
    await page.goto(downloads)
    await writePreferences({
      [oldTheme]: 'graphite', [newTheme]: 'unknown-theme',
      [oldLogin]: JSON.stringify(oldPreferences), [newLogin]: '{',
    })
    await page.reload()
    await page.getByRole('heading', { name: '客户端下载', exact: true }).waitFor()
    assert.equal(await theme.getAttribute('data-theme'), 'dark', 'A corrupt React theme cannot hide the saved Vue theme')
    assert.equal(await page.evaluate(key => localStorage.getItem(key), newTheme), 'dark')
    assert.equal(await page.evaluate(key => localStorage.getItem(key), oldTheme), 'graphite')

    await page.context().addCookies([{ name: 'smoke-session', value: '1', url: origin }])
    await page.goto(home)
    await page.waitForURL(url => url.hash === '#/overview', { timeout: 3000 })
    assert.equal(await theme.getAttribute('data-theme'), 'dark')

    await writePreferences({
      [oldLogin]: JSON.stringify({ ...oldPreferences, autoLogin: false }),
      [newLogin]: JSON.stringify({ username: 42, rememberPassword: 'invalid' }),
    })
    await page.goto(home)
    const openLogin = page.getByRole('button', { name: '管理员登录' })
    await openLogin.click()
    const form = page.getByRole('dialog', { name: '登录管理中心' })
    assert.equal(await form.getByLabel('账号', { exact: true }).inputValue(), 'vue-admin')
    assert.equal(await form.getByRole('checkbox', { name: '记住密码', exact: true }).isChecked(), true)

    await writePreferences({
      [newTheme]: 'light', [oldLogin]: JSON.stringify(oldPreferences),
      [newLogin]: JSON.stringify({ username: '', rememberPassword: false, autoLogin: false }),
    })
    await page.goto(downloads)
    assert.equal(await theme.getAttribute('data-theme'), 'light')
    await page.goto(home)
    await openLogin.click()
    assert.equal(new URL(page.url()).hash, '#/')
    assert.equal(await form.getByLabel('账号', { exact: true }).inputValue(), 'admin')
    assert.equal(await form.getByRole('checkbox', { name: '记住密码', exact: true }).isChecked(), false)
    assert.equal(await form.getByRole('checkbox', { name: '自动登录（30 天）', exact: true }).isChecked(), false)
  } finally {
    await page.close()
  }
  console.log('OK browser preferences: damaged React records use legacy theme and login settings, valid React choices remain authoritative')
}

async function checkDownloads(page, loopback, lanUrl, state) {
  await page.goto(`${loopback}/admin/`)
  const publicLink = page.getByRole('link', { name: '下载客户端', exact: true })
  assert.equal(await publicLink.getAttribute('href'), '/downloads/')
  await publicLink.click()
  await page.waitForURL(`${loopback}/downloads/`)
  await page.getByRole('heading', { name: '客户端下载', exact: true }).waitFor()
  await page.getByText(/本机地址/).waitFor()
  assert.equal(await page.getByRole('img', { name: /二维码/ }).count(), 0)

  const mobile = page.locator('#mobile')
  const television = page.locator('#tv')
  const retry = television.getByRole('button', { name: '重新读取电视端安装包' })
  await retry.waitFor()
  state.tvStatus = 'invalid'
  await retry.click()
  await television.getByText('分架构安装包信息或下载地址无效', { exact: true }).waitFor()
  assert.equal(await television.getByRole('link', { name: /下载.*APK/ }).count(), 0)
  state.tvStatus = 'empty'
  await retry.click()
  await page.getByText(/尚未提供电视端安装包/).waitFor()
  await mobile.getByRole('combobox').selectOption('armeabi-v7a')
  const download = mobile.getByRole('link', { name: /下载.*APK/ })
  assert.equal(await download.getAttribute('href'), '/api/v1/client-releases/mobile/apk?abi=armeabi-v7a')
  await mobile.getByText(/2\.0 MB/).waitFor()
  assert.equal(await mobile.getByRole('option').count(), 3)
  await mobile.locator('summary').click()
  await mobile.getByText('2'.repeat(64), { exact: true }).waitFor()
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
  assert.equal(file.suggestedFilename(), 'fixture.apk')
  assert.equal(state.apkAbi, 'armeabi-v7a')
  await checkResponsive(page)
  await page.getByRole('button', { name: '切换深色外观' }).click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  state.tvStatus = 'ready'
  await page.reload()
  await page.getByRole('button', { name: '切换浅色外观' }).waitFor()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  const downloadTv = television.getByRole('link', { name: /下载.*APK/ })
  await downloadTv.waitFor()
  assert.equal(await television.getByRole('combobox').inputValue(), 'armeabi-v7a')
  assert.equal(await television.getByRole('option').count(), 4)
  assert.equal(await television.getByRole('option', { name: 'x86_64（64 位）', exact: true }).count(), 1)
  await page.getByRole('button', { name: '切换浅色外观' }).click()
  await savePreview(page, 'downloads.png')
  await page.getByRole('button', { name: '切换深色外观' }).click()

  await page.setViewportSize({ width: 390, height: 720 })
  const mobileManifest = '**/api/v1/client-releases/mobile'
  const firstRelease = Promise.withResolvers()
  await page.route(mobileManifest, async route => {
    // The first card can expand after the browser follows the second card's QR link.
    await firstRelease.promise
    await route.continue()
  })
  state.tvQrFailed = true
  await page.goto(`${lanUrl}/downloads/#tv`)
  const retryQr = television.getByRole('button', { name: '重新读取电视端二维码' })
  await retryQr.waitFor()
  firstRelease.resolve()
  await mobile.getByRole('link', { name: /下载.*APK/ }).waitFor()
  await eventually('The initial TV QR destination should stay visible while the first card grows', async () => {
    const tv = await television.boundingBox()
    return tv && tv.y >= 0 && tv.y < 360
  })
  await television.getByRole('combobox').selectOption('x86')
  assert.equal(await downloadTv.getAttribute('href'), '/api/v1/client-releases/tv/apk?abi=x86')
  state.tvQrFailed = false
  await retryQr.press('Enter')
  const qr = page.getByRole('img', { name: /电视端.*二维码/ })
  await qr.waitFor()
  assert.equal(await television.getByRole('combobox').inputValue(), 'x86')
  assert.equal(await page.getByText(/本机地址/).count(), 0)
  await eventually('The TV QR should load as a same-origin image', async () => {
    return qr.evaluate(image => image.complete && image.naturalWidth > 0)
  })
  assert.ok(state.qrRequests.some(request => request.pathname.endsWith('/tv/qr') && request.origin === lanUrl))
  await eventually('Keyboard focus should stay on the recovered QR', () => qr.evaluate(image => image.parentElement === document.activeElement))
  await page.unroute(mobileManifest)

  // A fragment change on the same document must keep its card in view too.
  const nextRelease = Promise.withResolvers()
  await page.route(mobileManifest, async route => {
    await nextRelease.promise
    await route.continue()
  })
  await page.setViewportSize({ width: 320, height: 520 })
  await page.goto(`${lanUrl}/downloads/?entry=shared`)
  await downloadTv.waitFor()
  await page.evaluate(() => { window.location.hash = 'tv' })
  await page.waitForURL(`${lanUrl}/downloads/?entry=shared#tv`)
  nextRelease.resolve()
  await mobile.getByRole('link', { name: /下载.*APK/ }).waitFor()
  await eventually('The TV QR destination should remain in view after the mobile release loads', async () => {
    const tv = await television.boundingBox()
    return tv && tv.y >= 0 && tv.y < 260
  })
  await page.mouse.move(160, 240)
  await page.mouse.wheel(0, -3000)
  await eventually('Wheel input should release the QR alignment', () => page.evaluate(() => window.scrollY === 0))
  await mobile.locator('details').evaluate(details => { details.open = true })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await page.evaluate(() => window.scrollY), 0)
  await page.unroute(mobileManifest)

  state.mobileLegacy = true
  await page.goto(`${loopback}/downloads/`)
  await mobile.getByText(/universal/).waitFor()
  assert.equal(await mobile.getByRole('combobox').count(), 0)
  assert.equal(await mobile.getByRole('link', { name: /下载.*APK/ }).getAttribute('href'), '/api/v1/client-releases/mobile/apk')
  state.mobileLegacy = false

  const mappedLoopback = loopback.replace('127.0.0.1', '[::ffff:7f00:1]')
  const mappedRequest = url => url.origin === mappedLoopback
  await page.route(mappedRequest, async route => {
    const { pathname, search } = new URL(route.request().url())
    await route.fulfill({ response: await route.fetch({ url: loopback + pathname + search }) })
  })
  try {
    const qrCount = state.qrRequests.length
    await page.goto(`${mappedLoopback}/downloads/#mobile`)
    await mobile.getByRole('link', { name: /下载.*APK/ }).waitFor()
    await page.getByText(/本机地址/).waitFor()
    assert.equal(await page.getByRole('img', { name: /二维码/ }).count(), 0)
    assert.equal(state.qrRequests.length, qrCount)
  } finally { await page.unroute(mappedRequest) }
  await page.setViewportSize({ width: 1440, height: 900 })
  console.log('OK /downloads/ · public entry, invalid and legacy manifests, ABI/APK/checksum, QR recovery and fragment navigation')
}

async function checkDownloadsWithoutAbortSignalAny(browser, origin) {
  const page = await browser.newPage()
  const release = Promise.withResolvers()
  let waiting = true
  try {
    await page.addInitScript(() => { Reflect.deleteProperty(AbortSignal, 'any') })
    await page.route('**/api/v1/client-releases/mobile', async route => {
      if (!waiting) return route.continue()
      await release.promise
      await route.abort().catch(() => {})
    })
    await page.goto(origin + '/downloads/')
    await page.locator('#tv').getByRole('link', { name: /下载.*APK/ }).waitFor({ timeout: 7500 })
    const mobile = page.locator('#mobile')
    await mobile.getByText('连接超时，请稍后重试', { exact: true }).waitFor({ timeout: 7500 })
    waiting = false
    release.resolve()
    await mobile.getByRole('button', { name: '重新读取手机端安装包' }).click()
    await mobile.getByRole('link', { name: /下载.*APK/ }).waitFor({ timeout: 7500 })
    console.log('OK /downloads/ · compatible request cancellation and timeout recovery without AbortSignal.any')
  } finally {
    release.resolve()
    await page.close()
  }
}

async function checkDownloadsWithoutNativeTimeout(browser, origin, state) {
  const page = await browser.newPage()
  const body = Promise.withResolvers()
  try {
    state.delayedMobileBody = body.promise
    await page.addInitScript(() => {
      Reflect.deleteProperty(AbortSignal, 'any')
      Reflect.deleteProperty(AbortSignal, 'timeout')
      const timers = new Set()
      const schedule = window.setTimeout.bind(window)
      const clear = window.clearTimeout.bind(window)
      window.downloadTimeouts = timers
      window.setTimeout = (callback, delay, ...args) => {
        if (delay !== 5000 || typeof callback !== 'function') return schedule(callback, delay, ...args)
        const id = schedule(() => { timers.delete(id); callback(...args) }, delay)
        timers.add(id)
        return id
      }
      window.clearTimeout = id => { timers.delete(id); clear(id) }
    })
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/client-releases/mobile' && response.ok(), { timeout: 7500 }),
      page.goto(origin + '/downloads/'),
    ])
    await page.locator('#tv').getByRole('link', { name: /下载.*APK/ }).waitFor()
    const mobile = page.locator('#mobile')
    await mobile.getByText('连接超时，请稍后重试', { exact: true }).waitFor({ timeout: 7500 })
    assert.equal(await page.evaluate(() => window.downloadTimeouts.size), 0)
    delete state.delayedMobileBody
    body.resolve()
    await mobile.getByRole('button', { name: '重新读取手机端安装包' }).click()
    await mobile.getByRole('link', { name: /下载.*APK/ }).waitFor()
    assert.equal(await page.evaluate(() => window.downloadTimeouts.size), 0)
    console.log('OK /downloads/ · partial response times out and retry releases timers without native AbortSignal helpers')
  } finally {
    delete state.delayedMobileBody
    body.resolve()
    await page.close()
  }
}

async function openSongReview(page) {
  await page.getByRole('button', { name: `更多操作 ${songTitle}`, exact: true }).press('ArrowDown')
  await page.getByRole('link', { name: `编辑 ${songTitle}`, exact: true }).and(page.locator(':focus')).press('Enter')
}

async function checkPlayer(page, origin, state) {
  const songHash = '#/library/songs?lens=songs#sample-anchor'
  const priorVerifications = state.verificationAttempts ?? 0
  await page.goto(`${origin}/admin/${songHash}`)
  await page.getByRole('heading', { name: '登录管理中心', exact: true }).waitFor()
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('redirect'), songHash.slice(1))
  await page.evaluate(() => {
    window.smokeCredentialStores = 0
    Object.defineProperty(window, 'PasswordCredential', { configurable: true, value: class {
      constructor(value) { Object.assign(this, value) }
    } })
    Object.defineProperty(navigator.credentials, 'store', { configurable: true, value: async () => {
      window.smokeCredentialStores++
      throw new DOMException('Test browser password storage unavailable', 'NotAllowedError')
    } })
  })
  await page.getByLabel('账号', { exact: true }).fill('smoke-admin')
  await page.getByLabel('密码', { exact: true }).fill('local-smoke-password')
  await page.getByRole('checkbox', { name: '记住密码' }).check()
  await page.getByRole('checkbox', { name: /自动登录/ }).check()
  await page.getByRole('button', { name: '登录管理中心', exact: true }).click()
  const code = page.getByLabel('动态码 / 恢复码')
  await code.waitFor()
  assert.equal(await page.getByLabel('密码', { exact: true }).count(), 0)
  await code.fill('111111')
  await page.getByRole('button', { name: '验证并登录' }).click()
  await page.getByText('动态码错误', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.smokeCredentialStores), 0)
  state.sessionReadsToFail = 1
  await code.fill('123456')
  await page.getByRole('button', { name: '验证并登录' }).click()
  await page.getByText('会话暂时无法读取', { exact: true }).waitFor()
  assert.equal(await code.count(), 0)
  assert.equal(await page.getByLabel('密码', { exact: true }).count(), 0)
  assert.equal(await page.evaluate(() => window.smokeCredentialStores), 0)
  assert.equal(state.verificationAttempts - priorVerifications, 2)
  await page.getByRole('button', { name: '重试读取会话' }).click()
  await page.getByText(songTitle, { exact: true }).waitFor()
  assert.equal(state.verificationAttempts - priorVerifications, 2, 'Retrying a session read must not submit the consumed MFA challenge again')
  await page.getByText('如需记住密码，请在浏览器的密码管理器中保存此账号。', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.smokeCredentialStores), 1)
  const savedPreferences = await page.evaluate(() => JSON.parse(localStorage.getItem('singverse-react:login-preferences:v1')))
  assert.deepEqual(savedPreferences, { username: 'smoke-admin', rememberPassword: true, autoLogin: true })
  assert.equal(new URL(page.url()).hash, songHash)
  assert.equal(state.autoLogin, true)
  await page.reload()
  await page.getByText(songTitle, { exact: true }).waitFor()
  await page.getByRole('searchbox', { name: '在曲库中搜索歌曲或歌手', exact: true }).fill('验收')
  await page.getByRole('button', { name: '搜索曲库', exact: true }).click()
  await eventually('Search should reach the same-origin song-list endpoint', () => state.searches.includes('验收'))
  await checkResponsive(page)
  await page.getByRole('button', { name: '列表整理' }).click()
  const versionHeader = page.getByRole('table', { name: '歌曲明细' }).getByRole('columnheader', { name: '版本', exact: true })
  const headerColor = () => versionHeader.evaluate(element => getComputedStyle(element).backgroundColor)
  const wasDark = await page.locator('html').getAttribute('data-theme') === 'dark'
  for (const useDark of [!wasDark, wasDark]) {
    await page.getByRole('button', { name: useDark ? '切换深色外观' : '切换浅色外观', exact: true }).click()
    const expected = useDark ? 'rgb(32, 46, 70)' : 'rgb(239, 242, 248)'
    await eventually('The table should follow the selected theme', async () => await headerColor() === expected)
  }
  const previewTrigger = page.getByRole('button', { name: `播放 ${songTitle}` })
  await previewTrigger.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('heading', { name: songTitle, exact: true }).waitFor()
  const main = dialog.locator('[data-media="main"]')
  const backing = dialog.locator('[data-media="backing"]')
  await main.waitFor({ state: 'attached' })
  await backing.waitFor({ state: 'attached' })
  await eventually('Both real WAV tracks should reach playable state', async () => {
    const [mainReady, backingReady] = await Promise.all([main, backing].map(track => track.evaluate(audio => audio.readyState >= 2)))
    return mainReady && backingReady
  })
  assert.equal(state.attempts.length, 0, 'Opening the preview should not start playback accounting')
  await dialog.getByRole('button', { name: '播放', exact: true }).click()
  await eventually('Started media should send one PLAYING activity', () => state.events.some(event => event.state === 'PLAYING'))
  const mainNode = await main.elementHandle()
  await main.evaluate(audio => { audio.currentTime = 6 })
  await eventually('The original track should seek and keep playing', async () => main.evaluate(audio => audio.currentTime >= 6 && !audio.paused))
  const beforeSwitch = await main.evaluate(audio => audio.currentTime)
  await dialog.getByRole('button', { name: '伴奏', exact: true }).click()
  await eventually('Backing track should match the original position and become audible', async () => {
    const [original, accompaniment] = await Promise.all([main, backing].map(track => track.evaluate(audio => ({
      muted: audio.muted, paused: audio.paused, seconds: audio.currentTime,
    }))))
    return original.muted && !accompaniment.muted && !original.paused && !accompaniment.paused
      && original.seconds >= beforeSwitch && Math.abs(original.seconds - accompaniment.seconds) < 0.5
  })
  assert.equal(await main.evaluate((now, previous) => now === previous, mainNode), true)
  await savePreview(page, 'player.png')
  const original = dialog.getByRole('button', { name: '原唱', exact: true })
  await original.click()
  assert.equal(await main.evaluate(audio => audio.muted), false)
  assert.equal(state.attempts.length, 1)
  assert.equal(state.attempts[0].songId, songId)

  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await eventually('Keyboard focus should return to the playback button', () => previewTrigger.evaluate(node => document.activeElement === node))
  await eventually('Closing the player should send STOPPED', () => state.events.some(event => event.state === 'STOPPED'))
  assert.equal(await mainNode.evaluate(audio => audio.paused), true)
  assert.equal(state.events.at(-1).state, 'STOPPED')
  assert.ok(state.events.every((event, index, events) => index === 0 || event.eventSeq > events[index - 1].eventSeq))
  const details = page.getByRole('button', { name: songTitle, exact: true })
  await details.click()
  const drawer = page.getByRole('dialog', { name: '歌曲详情' })
  await drawer.getByLabel('歌词内容').waitFor()
  assert.equal(await drawer.getByLabel('歌词内容').textContent(), '验收歌词')
  const detailHref = page.url()
  assert.ok(detailHref.includes('detailSongId=smoke-song'))
  await page.reload()
  await drawer.getByRole('heading', { name: songTitle }).waitFor()
  await drawer.getByText('文件与技术信息', { exact: true }).click()
  await drawer.getByRole('button', { name: '深入读取文件信息' }).click()
  await page.getByRole('dialog', { name: '深入读取文件信息' }).getByRole('button', { name: '加入提取队列' }).click()
  await eventually('Deep extraction should submit the target song', () => state.extraction?.deep === true)
  assert.deepEqual(state.extraction, { songIds: [songId], deep: true })
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  const filterTrigger = page.getByRole('button', { name: /^来源与分类筛选/ })
  await filterTrigger.click()
  const filterPanel = page.getByRole('region', { name: '来源与分类筛选', exact: true })
  const language = filterPanel.getByRole('group', { name: '语种', exact: true }).getByRole('checkbox', { name: '国语' })
  await language.waitFor()
  const genre = filterPanel.getByRole('group', { name: '风格', exact: true })
  const sourceSearch = page.getByRole('searchbox', { name: '搜索歌曲来源' })
  const sourceSelect = page.getByRole('combobox', { name: '歌曲来源', exact: true })
  const sourceSearchReads = state.searches.length
  await sourceSearch.fill('未命中的来源')
  await page.getByText('未找到匹配来源').waitFor()
  await sourceSearch.fill('收曲')
  assert.deepEqual(await sourceSelect.locator('option').allTextContents(), ['全部来源', '验收曲库'])
  assert.equal(state.searches.length, sourceSearchReads)
  await sourceSelect.selectOption('smoke-source')
  await eventually('Source filter must reach the API', () => state.songFilter?.get('sourceId') === 'smoke-source')
  assert.equal(await sourceSearch.inputValue(), '')
  const tag = genre.getByRole('checkbox', { name: '测试标签' })
  assert.equal(await tag.getAttribute('aria-description'), '全库 7 首')
  const pendingFilter = Promise.withResolvers()
  state.filterSessionResponse = pendingFilter.promise
  try {
    await language.click()
    await tag.click()
  } finally {
    delete state.filterSessionResponse
    pendingFilter.resolve()
  }
  await eventually('Consecutive picks must preserve both tags while the route checks the session', () => state.songFilter?.getAll('tagIds').join(',') === 'test-language,test-tag')
  assert.equal(await tag.isChecked(), true)
  await page.keyboard.press('Escape')
  await filterPanel.waitFor({ state: 'hidden' })
  await filterTrigger.and(page.locator(':focus')).waitFor()
  await page.getByRole('button', { name: '移除筛选 测试标签', exact: true }).click()
  await eventually('Removing a tag must keep the selected source and other tags', () =>
    state.songFilter?.get('sourceId') === 'smoke-source' && state.songFilter?.getAll('tagIds').join(',') === 'test-language')
  assert.equal(await filterTrigger.getAttribute('aria-label'), '来源与分类筛选 · 已选 2 项')
  await filterTrigger.click()
  await filterPanel.getByRole('button', { name: '重置面板筛选' }).click()
  await eventually('Resetting the panel should leave the search term in place', () =>
    state.songFilter?.get('search') === '验收' && !state.songFilter.has('sourceId') && !state.songFilter.has('tagIds'))
  await filterPanel.getByRole('button', { name: '收起', exact: true }).click()
  await filterTrigger.and(page.locator(':focus')).waitFor()
  await page.getByRole('button', { name: '封面浏览' }).click()
  await page.getByRole('button', { name: '批量操作' }).click()
  await page.getByRole('checkbox', { name: `选择 ${songTitle}`, exact: true }).check()
  await page.getByText('已选 1 项', { exact: true }).waitFor()
  await page.getByRole('button', { name: '退出批量' }).click()
  await page.getByRole('button', { name: '列表整理' }).click()
  await page.getByRole('table', { name: '歌曲明细' }).waitFor()
  await page.getByRole('button', { name: '批量操作' }).click()
  await page.getByRole('checkbox', { name: '全选本页', exact: true }).check()
  assert.equal(await page.getByRole('checkbox', { name: `选择 ${songTitle}` }).isChecked(), true)
  await page.getByRole('button', { name: '读取文件标签', exact: true }).click()
  await page.getByText('已提交 1 首文件标签读取任务', { exact: true }).waitFor()
  assert.deepEqual(state.extraction, { songIds: [songId], deep: false })
  await openSongReview(page)
  const review = page.getByRole('dialog', { name: '核对歌曲信息' })
  await review.getByRole('heading', { name: '字段核对与预览' }).waitFor()
  await review.getByRole('heading', { name: '核对歌曲信息', exact: true }).and(page.locator(':focus')).waitFor()
  assert.deepEqual(new Set(state.reviewProviders), new Set(['NETEASE', 'QQ']))
  const reviewField = field => review.locator(`[data-field="${field}"]`)
  const lyrics = reviewField('lyrics').getByRole('checkbox', { name: '更新歌词' })
  await lyrics.and(page.locator(':checked')).waitFor()
  await reviewField('artists').getByRole('rowheader').waitFor()
  assert.equal(await reviewField('artists').getByRole('checkbox').count(), 0)
  assert.equal(await reviewField('releaseDate').getByRole('checkbox').count(), 0)
  assert.doesNotMatch(await review.getByRole('table', { name: '其他字段' }).innerText(), /无变化|无候选值/)
  await reviewField('lyrics').getByRole('group', { name: '草稿值' }).getByText('LRC 滚动歌词', { exact: true }).waitFor()
  await reviewField('album').getByText('新增', { exact: true }).waitFor()
  assert.deepEqual(await review.locator('[data-field]').evaluateAll(rows => rows.slice(0, 2).map(row => row.dataset.field)), ['lyrics', 'album'])
  await review.getByText('将更新：同步歌词、专辑', { exact: true }).waitFor()
  const onlyChanges = review.getByRole('switch', { name: '仅看有变更项' })
  await onlyChanges.press('Space')
  assert.equal(await review.locator('[data-field]').count(), 2)
  await onlyChanges.press('Space')
  await lyrics.uncheck()
  const album = reviewField('album').getByRole('checkbox', { name: '更新专辑' })
  await album.uncheck()
  assert.equal(await album.isChecked(), false)
  await reviewField('album').getByText('新增', { exact: true }).waitFor()
  assert.equal(await review.getByRole('button', { name: '应用更新 (0)', exact: true }).isDisabled(), true)
  assert.equal(await review.locator('[data-slot="dialog-fixed-footer"]').getByRole('status').textContent(), '')
  await album.check()
  await reviewField('title').getByRole('button', { name: '编辑歌名', exact: true }).click()
  const titleInput = reviewField('title').getByRole('textbox', { name: '编辑歌名', exact: true })
  await titleInput.fill('验收新歌名')
  await titleInput.press('Enter')
  await titleInput.waitFor({ state: 'hidden' })
  await reviewField('title').getByText('修改', { exact: true }).waitFor()
  await review.getByText('将更新：歌名、专辑', { exact: true }).waitFor()
  assert.equal(state.reviewAttempts, undefined)
  const apply = review.getByRole('button', { name: '应用更新 (2)', exact: true })
  await apply.click()
  await review.getByText('审核服务暂不可用', { exact: true }).waitFor()
  await apply.click()
  await review.getByText('歌曲资料已应用成功').waitFor()
  assert.equal(state.reviewAttempts.length, 2)
  assert.deepEqual(state.reviewAttempts[0], state.reviewAttempts[1])
  assert.deepEqual(state.reviewAttempts[1].edits, { title: '验收新歌名' })
  assert.equal(state.reviewAttempts[1].version, 'fixture-revision')
  await review.getByRole('button', { name: '完成' }).click()
  await review.waitFor({ state: 'hidden' })
  console.log('OK /admin/#/library/songs · MFA and session, API search, real WAV switching, one playback attempt, Escape cleanup')
}

async function checkReviewEdgeCases(page, state) {
  state.reviewSearchMode = 'failure'
  await openSongReview(page)
  const review = page.getByRole('dialog', { name: '核对歌曲信息' })
  await review.getByText('平台请求失败', { exact: true }).waitFor()
  assert.equal(await review.getByText('未找到匹配结果', { exact: true }).count(), 0)
  const title = review.getByRole('textbox', { name: '编辑歌名', exact: true })
  const editTitle = review.getByRole('button', { name: '编辑歌名', exact: true })
  const discard = page.getByRole('dialog', { name: '有尚未应用的修改' })
  await review.getByRole('button', { name: '手工编辑', exact: true }).click()
  await title.fill('平台失败后的手工草稿')
  const retrySearch = review.getByRole('button', { name: '重试搜索' })
  const keyword = review.getByRole('searchbox', { name: '单曲搜索关键词' })
  const previousKeyword = await keyword.inputValue()
  await keyword.fill('  ')
  await title.waitFor({ state: 'hidden' })
  assert.equal(await retrySearch.isDisabled(), true)
  await keyword.press('Enter')
  assert.equal(await discard.isVisible(), false)
  await keyword.fill(previousKeyword)
  const earlierPlatforms = state.reviewProviders.length
  const sources = review.getByRole('group', { name: '数据来源', exact: true })
  const netease = sources.getByRole('button', { name: '网易云音乐', exact: true })
  const qq = sources.getByRole('button', { name: 'QQ 音乐', exact: true })
  assert.equal(await qq.isVisible(), true)
  assert.equal(await sources.getByRole('button', { name: '咪咕音乐', exact: true }).isDisabled(), true)
  assert.equal(await sources.getByRole('checkbox').count(), 0)
  assert.equal(await sources.getByTitle('未在设置中启用').filter({ hasText: '咪咕音乐' }).count(), 1)
  assert.equal(await netease.getAttribute('aria-pressed'), 'true')
  await netease.press('Space')
  assert.equal(await netease.getAttribute('aria-pressed'), 'false')
  await qq.click()
  assert.equal(await retrySearch.isDisabled(), true)
  assert.equal(state.reviewProviders.length, earlierPlatforms)
  await review.getByText('平台失败后的手工草稿', { exact: true }).waitFor()

  state.reviewSearchMode = 'empty'
  await qq.click()
  await retrySearch.click()
  await discard.getByRole('button', { name: '继续审核' }).click()
  await discard.waitFor({ state: 'hidden' })
  assert.equal(state.reviewProviders.length, earlierPlatforms)
  await retrySearch.click()
  await discard.getByRole('button', { name: '放弃修改' }).click()
  await review.getByText('未找到匹配结果', { exact: true }).waitFor()
  assert.deepEqual(state.reviewProviders.slice(earlierPlatforms), ['QQ'])
  assert.equal(await review.getByText('平台请求失败', { exact: true }).count(), 0)
  await netease.click()

  state.reviewSearchMode = 'covers'
  await review.getByRole('button', { name: '重新匹配', exact: true }).click()
  await review.getByRole('img', { name: /候选未标记现场版/ }).waitFor()
  assert.equal(await review.getByText(/自动选中，待确认|候选分数接近/).count(), 0)
  const matches = review.getByRole('region', { name: '匹配候选列表' })
  const first = matches.getByRole('button', { name: /98%/ })
  const alternate = matches.getByRole('button', { name: /另一个录音/ })
  const platformReads = state.reviewProviders.length
  assert.match(await alternate.innerText(), /2004-11-01 · 3:42/)
  assert.doesNotMatch(await matches.innerText(), /日期未知|时长未知|版本未标注/)
  await netease.click()
  await first.waitFor({ state: 'hidden' })
  await alternate.waitFor()
  assert.equal(await review.getByRole('button', { name: '取消候选', exact: true }).isVisible(), true)
  assert.equal(state.reviewProviders.length, platformReads)
  await netease.click()
  assert.equal(await first.getAttribute('aria-pressed'), 'true')
  const coverField = review.locator('[data-field="cover"]')
  await coverField.getByText('新增', { exact: true }).waitFor()
  assert.equal(await coverField.getByRole('checkbox', { name: '更新封面' }).isChecked(), true)
  await coverField.getByRole('button', { name: '重试封面', exact: true }).click()
  await eventually('Cover retry should request a distinct image URL', () => state.reviewCoverCalls?.some(call => call.quality === 'ORIGINAL' && call.retry === '0-1'))
  const existingAttempts = state.reviewAttempts.length
  await editTitle.click()
  await title.fill('文字与封面一起审核')
  await coverField.getByRole('button', { name: '更换封面', exact: true }).click()
  await review.getByText('文字与封面一起审核', { exact: true }).waitFor()
  const picker = review.getByRole('region', { name: '候选封面', exact: true })
  await picker.getByRole('button', { name: '高清', exact: true }).click()
  const enlarged = review.getByRole('region', { name: '草稿封面', exact: true })
  const magnify = coverField.getByRole('button', { name: '放大草稿封面', exact: true })
  assert.equal(await magnify.textContent(), '')
  await magnify.click()
  const image = enlarged.getByRole('img', { name: '草稿封面', exact: true })
  await eventually('The inline preview should show the selected quality', () => image.evaluate(node => node.naturalWidth > 0 && new URL(node.src).searchParams.get('quality') === 'HIGH'))
  assert.equal(await page.getByRole('dialog').count(), 1)
  await page.keyboard.press('Escape')
  await enlarged.waitFor({ state: 'hidden' })
  await picker.waitFor({ state: 'visible' })
  await magnify.and(page.locator(':focus')).waitFor()
  assert.equal(await magnify.getAttribute('aria-expanded'), 'false')
  await coverField.getByRole('button', { name: '收起封面选择', exact: true }).click()
  await picker.waitFor({ state: 'hidden' })
  const editDate = review.getByRole('button', { name: '编辑发行日期', exact: true })
  await editDate.click()
  const dateInput = review.getByRole('textbox', { name: '编辑发行日期', exact: true })
  await dateInput.fill('2026-02-30')
  await dateInput.press('Enter')
  await review.locator('[data-field="releaseDate"]').getByRole('alert').getByText('日期不存在').waitFor()
  assert.equal(await dateInput.getAttribute('aria-invalid'), 'true')
  await dateInput.press('Escape')
  await editDate.and(page.locator(':focus')).waitFor()
  const lyrics = review.getByRole('checkbox', { name: '更新歌词' })
  await lyrics.and(page.locator(':checked')).waitFor()
  await lyrics.uncheck()
  assert.equal(state.reviewAttempts.length, existingAttempts)

  await first.focus()
  await page.keyboard.press('End')
  assert.equal(await alternate.evaluate(node => node === document.activeElement), true)
  await page.keyboard.press('Enter')
  await discard.getByRole('button', { name: '继续审核' }).click()
  await discard.waitFor({ state: 'hidden' })
  assert.equal(await first.getAttribute('aria-pressed'), 'true')
  assert.equal(await alternate.getAttribute('aria-pressed'), 'false')
  await review.getByRole('button', { name: '应用更新 (3)', exact: true }).click()
  await review.getByText('封面已应用，图片暂不可预览', { exact: true }).waitFor()
  await review.getByText('文字与封面一起审核', { exact: true }).waitFor()
  assert.equal(state.reviewAttempts.length, existingAttempts + 1)
  assert.equal(state.reviewAttempts.at(-1).coverQuality, 'HIGH')
  assert.deepEqual(state.reviewAttempts.at(-1).edits, { title: '文字与封面一起审核' })
  assert.deepEqual([...state.reviewAttempts.at(-1).fields].sort(), ['album', 'cover', 'title'])
  await review.getByRole('button', { name: '完成' }).click()
  await review.waitFor({ state: 'hidden' })

  state.reviewSearchMode = 'empty'
  await openSongReview(page)
  await editTitle.click()
  await title.fill('修订冲突时保留草稿')
  await title.press('Enter')
  state.reviewVersion = 'fixture-next-revision'
  state.reviewServerTitle = '另一位管理员已确认的歌名'
  await review.getByRole('button', { name: '应用更新 (1)', exact: true }).click()
  await review.getByText('歌曲文件或确认元数据已变化，请重新加载后审核；编辑内容尚未应用', { exact: true }).waitFor()
  assert.equal(state.reviewAttempts.at(-1).version, 'fixture-revision')
  const reloadSong = review.getByRole('button', { name: '重新加载歌曲' })
  await reloadSong.click()
  await discard.getByRole('button', { name: '继续审核' }).click()
  await review.getByText('修订冲突时保留草稿', { exact: true }).waitFor()
  await reloadSong.click()
  await discard.getByRole('button', { name: '放弃修改' }).click()
  await review.getByText(state.reviewServerTitle, { exact: true }).first().waitFor()
  assert.equal(await review.getByText('修订冲突时保留草稿', { exact: true }).count(), 0)
  assert.equal(state.reviewAttempts.length, existingAttempts + 2)
  await page.keyboard.press('Escape')
  await review.waitFor({ state: 'hidden' })
  state.reviewVersion = undefined
  state.reviewServerTitle = undefined

  await page.setViewportSize({ width: 390, height: 844 })
  state.reviewSearchMode = 'empty'
  await openSongReview(page)
  await review.getByText('未找到匹配结果', { exact: true }).waitFor()
  const candidatesTab = review.getByRole('tab', { name: '查找匹配候选' })
  const fieldsTab = review.getByRole('tab', { name: '核对与编辑字段' })
  const candidatePanel = review.getByRole('tabpanel', { name: '查找匹配候选' })
  const fieldsPanel = review.getByRole('tabpanel', { name: '核对与编辑字段' })
  assert.equal(await candidatePanel.count(), 1, 'The active candidate tab must name its panel')
  assert.equal(await candidatePanel.getAttribute('id'), await candidatesTab.getAttribute('aria-controls'))
  assert.equal(await fieldsPanel.count(), 0)
  await candidatesTab.press('Home')
  assert.equal(await fieldsTab.getAttribute('aria-selected'), 'true')
  assert.equal(await fieldsTab.evaluate(node => node === document.activeElement), true)
  assert.equal(await fieldsPanel.getAttribute('id'), await fieldsTab.getAttribute('aria-controls'))
  assert.equal(await candidatePanel.count(), 0)
  await fieldsTab.press('End')
  assert.equal(await candidatesTab.getAttribute('aria-selected'), 'true')
  assert.equal(await candidatesTab.evaluate(node => node === document.activeElement), true)
  await candidatesTab.press('ArrowLeft')
  assert.equal(await fieldsTab.evaluate(node => node === document.activeElement), true)
  state.reviewSearchMode = 'covers'
  await review.getByRole('button', { name: '重新匹配', exact: true }).click()
  await review.getByRole('img', { name: /候选未标记现场版/ }).waitFor()
  assert.equal(await fieldsTab.getAttribute('aria-selected'), 'true')
  await page.setViewportSize({ width: 1440, height: 900 })
  await review.getByRole('tablist', { name: '审核工作区' }).waitFor({ state: 'hidden' })
  await review.getByRole('region', { name: '歌曲候选', exact: true }).waitFor()
  await review.getByRole('region', { name: '歌曲资料预览与审核', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await review.waitFor({ state: 'hidden' })
  state.reviewSearchMode = undefined

  const lyricsField = review.locator('[data-field="lyrics"]')
  const availableLyrics = lyrics.and(page.locator(':enabled'))
  const previousReads = state.candidateLyricReads
  state.failNextCandidateLyrics = true
  await openSongReview(page)
  await lyricsField.getByText(/暂时无法读取候选歌词/).waitFor()
  assert.equal(await lyrics.isDisabled(), true)
  await lyricsField.getByRole('button', { name: '重试歌词' }).click()
  await availableLyrics.waitFor()
  await first.click()
  await eventually('Reselecting the candidate should reload its lyrics', () => state.candidateLyricReads === previousReads + 3)
  await availableLyrics.waitFor()
  await lyricsField.getByRole('button', { name: '完整预览', exact: true }).click()
  const candidateLyrics = review.getByRole('region', { name: '候选歌词', exact: true })
  await candidateLyrics.waitFor()
  assert.equal(await candidateLyrics.textContent(), '[00:02.00]候选验收歌词')
  assert.equal(await lyrics.isChecked(), true)
  await review.getByRole('button', { name: '应用更新 (2)', exact: true }).click()
  await review.getByText('歌曲资料已应用成功').waitFor()
  assert.equal(state.reviewAttempts.at(-1).candidateId, 'review-candidate')
  assert.deepEqual([...state.reviewAttempts.at(-1).fields].sort(), ['album', 'lyrics'])
  await review.getByLabel('已应用的歌词，同步歌词', { exact: true }).click()
  const appliedLyrics = review.getByRole('region', { name: '已应用的歌词', exact: true })
  await appliedLyrics.waitFor()
  assert.equal(await appliedLyrics.textContent(), '候选验收歌词')
  await review.getByRole('button', { name: '完成' }).click()
  await review.waitFor({ state: 'hidden' })

  state.reviewSearchMode = 'same-cover'
  try {
    await openSongReview(page)
    const unchanged = review.getByRole('table', { name: '其他字段' }).locator('[data-field="cover"]')
    const saved = unchanged.getByRole('img', { name: '当前有效封面', exact: true })
    await saved.waitFor()
    await saved.evaluate(image => image.decode())
    assert.equal(await coverField.getByRole('checkbox', { name: '更新封面' }).count(), 0)
    await unchanged.getByRole('button', { name: '更换封面', exact: true }).click()
    await review.getByRole('switch', { name: '仅看有变更项' }).press('Space')
    await coverField.waitFor({ state: 'hidden' })
    await review.getByRole('region', { name: '候选封面', exact: true }).waitFor({ state: 'hidden' })
    await review.getByRole('button', { name: '取消', exact: true }).click()
    await review.waitFor({ state: 'hidden' })
  } finally {
    state.reviewSearchMode = undefined
  }
  console.log('OK song review · search errors, recording warning, text and cover edits, revision conflicts, mobile keyboard tabs and candidate lyrics retries')
}

async function checkDetailSavedLyrics(page, origin, state) {
  const fileReads = state.fileLyricReads
  const coverReads = state.savedCoverReads
  state.detailScenario = 'attachment'
  await page.goto(`${origin}/admin/#/library/songs?lens=songs&detailSongId=${songId}`)
  const drawer = page.getByRole('dialog', { name: '歌曲详情' })
  await drawer.getByText('本机歌词资源暂时无法读取', { exact: true }).waitFor()
  await drawer.getByText('文件与技术信息', { exact: true }).click()
  await drawer.getByText('已处理，有内嵌信息', { exact: true }).waitFor()
  await drawer.getByText('粤语', { exact: true }).waitFor()
  await drawer.getByText('现场', { exact: true }).waitFor()
  assert.equal(await drawer.getByLabel('歌词内容').count(), 0)
  assert.ok(state.savedLyricReads > 0)
  assert.equal(state.fileLyricReads, fileReads)

  state.detailScenario = 'cleared'
  await page.reload()
  await drawer.getByText('文件与技术信息', { exact: true }).click()
  await drawer.getByText('已处理，有内嵌信息', { exact: true }).waitFor()
  await drawer.getByText('暂无可显示的歌词', { exact: true }).waitFor()
  assert.equal(await drawer.getByLabel('歌词内容').count(), 0)
  assert.equal(state.fileLyricReads, fileReads)

  state.detailScenario = 'fallback'
  await page.reload()
  await drawer.getByLabel('歌词内容').waitFor()
  assert.equal(await drawer.getByLabel('歌词内容').textContent(), '文件内嵌的其他歌词')
  assert.equal(state.savedCoverReads, coverReads)
  await drawer.getByText('文件与技术信息', { exact: true }).click()
  await drawer.getByText('已处理，有内嵌信息', { exact: true }).waitFor()
  const technical = await drawer.locator('details').elementHandle()
  const detailReads = state.embeddedReads
  const playFromDetail = drawer.getByRole('button', { name: '播放', exact: true })
  await playFromDetail.click()
  const playback = page.getByRole('dialog', { name: songTitle, exact: true })
  await playback.waitFor()
  assert.equal(await technical.evaluate(element => element.isConnected && element.open), true)
  await page.keyboard.press('Escape')
  await playback.waitFor({ state: 'hidden' })
  await playFromDetail.and(page.locator(':focus')).waitFor()
  await drawer.getByText('已处理，有内嵌信息', { exact: true }).waitFor()
  assert.equal(state.embeddedReads, detailReads)
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  state.detailScenario = undefined

  const detailOpener = page.getByRole('button', { name: songTitle, exact: true })
  await detailOpener.press('Enter')
  await drawer.waitFor()
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  await detailOpener.and(page.locator(':focus')).waitFor()

  state.listParity = true
  const listContext = { lens: 'songs', search: '验收歌手', sourceId: 'smoke-source', page: '2', size: '20', returnBatch: 'fixture-batch' }
  const detailQuery = new URLSearchParams({ ...listContext, detailSongId: songId })
  await page.goto(`${origin}/admin/#/library/songs?${detailQuery}#source-list`)
  await drawer.getByRole('link', { name: /^(编辑信息|核对信息)$/ }).click()
  const review = page.getByRole('dialog', { name: '核对歌曲信息' })
  await review.waitFor()
  const reviewQuery = new URLSearchParams({ ...listContext, reviewSongId: songId })
  assert.equal(new URL(page.url()).hash, `#/library/songs?${reviewQuery}#source-list`)
  await page.keyboard.press('Escape')
  await review.waitFor({ state: 'hidden' })
  assert.equal(new URL(page.url()).hash, `#/library/songs?${new URLSearchParams(listContext)}#source-list`)
  await page.getByRole('link', { name: '返回批次' }).waitFor()
  await page.getByRole('button', { name: songTitle, exact: true }).waitFor()
  assert.equal(state.songFilter.get('page'), '1')
  assert.equal(state.songFilter.get('sourceId'), 'smoke-source')

  const reviewReads = state.reviewReads
  for (const key of ['detailSongId', 'reviewSongId', 'returnBatch']) {
    const ambiguous = new URLSearchParams(listContext)
    ambiguous.delete('returnBatch')
    ambiguous.append(key, songId)
    ambiguous.append(key, 'unrelated-id')
    await page.goto(`${origin}/admin/#/library/songs?${ambiguous}#source-list`)
    await page.getByRole('button', { name: songTitle, exact: true }).waitFor()
    assert.equal(new URL(page.url()).hash, `#/library/songs?${ambiguous}#source-list`)
    assert.equal(await drawer.count(), 0)
    assert.equal(await review.count(), 0)
    assert.equal(await page.getByRole('link', { name: '返回批次' }).count(), 0)
    assert.equal(state.reviewReads, reviewReads)
    assert.equal(state.songFilter.get('sourceId'), 'smoke-source')
  }

  const ambiguousFilters = new URLSearchParams({ lens: 'songs', status: 'REVIEW' })
  for (const [key, values] of Object.entries({
    search: ['歌曲甲', '歌曲乙'], q: ['a', 'b'], sourceId: ['smoke-source', 'other-source'],
    tagIds: ['tag-a', 'tag-b'], unclassified: ['true', 'false'], sort: ['UPDATED_DESC', 'SCANNED_DESC'],
    page: ['2', '3'], size: ['50', '100'],
  })) for (const value of values) ambiguousFilters.append(key, value)
  const bookmark = `#/library/songs?${ambiguousFilters}#original-bookmark`
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/media-songs'),
    page.goto(`${origin}/admin/${bookmark}`),
  ])
  assert.equal(new URL(page.url()).hash, bookmark)
  assert.deepEqual(Object.fromEntries(state.songFilter), { page: '0', size: '20', status: 'REVIEW' })
  assert.equal(await page.getByRole('searchbox', { name: '在曲库中搜索歌曲或歌手', exact: true }).inputValue(), '')
  state.listParity = false
  console.log('OK song detail · saved lyrics failure, explicit clear, embedded fallback, recording facts, filtered return from review and ambiguous bookmark rejection')
}

async function checkSongHeaderActions(page) {
  const heading = page.getByRole('heading', { name: '歌曲', exact: true })
  const subnav = page.getByRole('navigation', { name: '曲库分区', exact: true }).locator('xpath=..')
  const management = subnav.getByRole('link', { name: '资料管理', exact: true })
  const addSource = subnav.getByRole('link', { name: '添加来源', exact: true })
  assert.ok(await heading.evaluate(element => element.getBoundingClientRect().height <= 1), 'The song title should only be available to assistive technology')
  assert.equal(await page.getByRole('main').locator('[data-slot="page-actions"]').count(), 0)
  assert.equal(await page.getByRole('region', { name: '当前页歌曲统计', includeHidden: true }).count(), 0)
  assert.equal(await management.getAttribute('href'), '#/library/songs?lens=formal&sourceId=smoke-source&page=2')
  assert.equal(await addSource.getAttribute('href'), '#/library/media')
}

async function checkSongTableLayout(page, table, state) {
  const region = page.getByRole('region', { name: '歌曲明细表', exact: true })
  const viewport = page.viewportSize()
  const reads = state.listReads
  const scroll = () => region.evaluate(element => {
    const cells = [...element.querySelector('tbody tr').cells]
    const positions = () => [cells[0], cells[1], cells[2], cells.at(-1)].map(cell => cell.getBoundingClientRect().left)
    element.scrollLeft = 0
    const before = positions()
    element.scrollLeft = 160
    return {
      distance: element.scrollLeft, movement: positions().map((left, index) => left - before[index]),
      checkboxTarget: cells[0].querySelector('input').labels[0]?.getBoundingClientRect().height ?? 0,
      titleTarget: cells[1].querySelector('button').getBoundingClientRect().height,
    }
  })
  try {
    await page.setViewportSize({ width: 1024, height: 900 })
    const desktop = await scroll()
    assert.ok(desktop.distance >= 100, 'The desktop table must be wide enough to scroll')
    assert.ok([0, 1, 3].every(index => Math.abs(desktop.movement[index]) < 1), 'Selection, song and actions must stay pinned on desktop')
    assert.ok(Math.abs(desktop.movement[2] + desktop.distance) < 1, 'Metadata columns must still scroll')
    await table.getByText(/文件实际时长 5:04/).waitFor({ timeout: 2000 })
    await table.getByText('资料参考时长 5:10', { exact: true }).waitFor({ timeout: 2000 })

    for (const width of [390, 375, 320]) {
      await page.setViewportSize({ width, height: 700 })
      const mobile = await region.evaluate(element => {
        const cells = [...element.querySelector('tbody tr').cells]
        const controls = [...cells.at(-1).querySelectorAll('button, a')].filter(control => control.getClientRects().length)
        return {
          fits: element.scrollWidth <= element.clientWidth,
          checkboxTarget: cells[0].querySelector('input').labels[0].getBoundingClientRect().height,
          titleTarget: cells[1].querySelector('button').getBoundingClientRect().height,
          actionsFit: controls.every(control => {
            const { left, right, height } = control.getBoundingClientRect()
            return left >= 0 && right <= document.documentElement.clientWidth && height >= 44
          }),
        }
      })
      assert.ok(mobile.fits && mobile.actionsFit, `Song rows and actions should fit the ${width}px viewport`)
      assert.ok(mobile.checkboxTarget >= 44 && mobile.titleTarget >= 44, 'The mobile selection and song title need 44 px touch targets')
    }
    const testedRow = table.getByRole('row').filter({ has: page.getByRole('button', { name: songTitle, exact: true }) })
    const detailsButton = testedRow.getByRole('button', { name: songTitle, exact: true })
    await page.evaluate(() => window.scrollBy(0, 120))
    await detailsButton.scrollIntoViewIfNeeded()
    const returnPosition = await page.evaluate(() => window.scrollY)
    assert.ok(returnPosition > 0, 'Open song details while the document is scrolled')
    await detailsButton.click()
    const details = page.getByRole('dialog', { name: '歌曲详情', exact: true })
    await details.waitFor()
    await eventually('Song details should be reflected in the URL', () => new URL(page.url()).hash.includes('detailSongId='))
    await page.keyboard.press('Escape')
    await details.waitFor({ state: 'hidden' })
    await eventually('Closing the drawer should remove its query parameter', () => !new URL(page.url()).hash.includes('detailSongId='))
    assert.equal(await page.evaluate(() => window.scrollY), returnPosition)
    await detailsButton.and(page.locator(':focus')).waitFor()
    assert.equal(state.listReads, reads, 'Changing columns and viewport must keep the same loaded page')
  } finally {
    await page.setViewportSize(viewport)
    await region.evaluate(element => { element.scrollLeft = 0 })
  }
}

async function checkSongToolbarLayout(page) {
  const results = page.getByRole('region', { name: '搜索结果', exact: true })
  const dataPanel = results.locator('[data-slot="data-panel"]')
  const dataTop = () => dataPanel.evaluate(node => node.getBoundingClientRect().top + window.scrollY)
  const header = page.getByRole('banner')
  const search = header.getByRole('search', { name: '曲库搜索', exact: true })
  const searchToggle = header.getByRole('button', { name: '打开曲库搜索', exact: true })
  const subnav = page.getByRole('navigation', { name: '曲库分区', exact: true })
  const sort = results.getByRole('combobox', { name: '歌曲排序', exact: true })
  const filter = page.getByRole('button', { name: /^来源与分类筛选/ })
  const panel = page.getByRole('region', { name: '来源与分类筛选', exact: true })
  const batchEntry = results.getByRole('button', { name: '批量操作', exact: true })
  const batch = results.getByRole('region', { name: '歌曲批量操作', exact: true })
  const focus = page.locator(':focus')
  const viewport = page.viewportSize()
  const theme = () => page.locator('html').getAttribute('data-theme')
  const initialTheme = await theme()
  async function setTheme(value) {
    if (await theme() === value) return
    await page.getByRole('button', { name: value === 'dark' ? '切换深色外观' : '切换浅色外观', exact: true }).click()
    await eventually('The new theme must be applied', async () => await theme() === value)
  }
  try {
    for (const width of [1440, 375, 320]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 812 })
      await setTheme(width === 1440 ? 'light' : 'dark')
      await page.evaluate(() => window.scrollTo(0, 0))
      assert.equal(await page.getByRole('main').getByRole('search', { includeHidden: true }).count(), 0)
      if (width === 1440) {
        assert.equal((await search.boundingBox()).height, 36)
        assert.equal(await searchToggle.isVisible(), false)
      } else {
        const beforeSearch = await dataTop()
        assert.equal(await search.isVisible(), false)
        await searchToggle.press('Enter')
        await search.getByRole('searchbox').and(focus).waitFor()
        assert.ok(Math.abs(await dataTop() - beforeSearch) < 0.5)
        await page.keyboard.press('Escape')
        await searchToggle.and(focus).waitFor()
        await search.waitFor({ state: 'hidden' })
      }
      const navBox = await subnav.boundingBox()
      for (const name of ['资料管理', '添加来源']) {
        const action = await page.getByRole('link', { name, exact: true }).boundingBox()
        assert.ok(action.x >= navBox.x + navBox.width && action.x + action.width <= width)
        assert.ok(Math.abs(action.y + action.height / 2 - navBox.y - navBox.height / 2) < 0.5)
      }
      const sortBox = await sort.boundingBox()
      const batchBox = await batchEntry.boundingBox()
      assert.equal(batchBox.height, 36)
      assert.equal((await filter.boundingBox()).height, 36)
      if (width === 1440) assert.ok(batchBox.x + batchBox.width <= sortBox.x)
      else assert.ok(batchBox.y + batchBox.height <= sortBox.y)
      if (width !== 320) await savePreview(page, `song-toolbar-${width}.png`)
      const closedTop = await dataTop()
      await filter.press('Enter')
      await panel.getByRole('combobox', { name: '歌曲来源', exact: true }).and(focus).waitFor()
      await eventually('The inline filters must push the results below their bottom edge', async () => {
        const panelBottom = await panel.evaluate(node => node.getBoundingClientRect().bottom + window.scrollY)
        return panelBottom > closedTop && await dataTop() >= panelBottom
      })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      assert.equal(await panel.evaluate(node => getComputedStyle(node).backgroundColor), width === 1440 ? 'rgb(248, 250, 252)' : 'rgb(32, 46, 70)')
      if (width !== 320) await savePreview(page, `song-filters-${width}.png`)
      await page.keyboard.press('Escape')
      await filter.and(focus).waitFor()
      await eventually('Closing inline filters must return the data to its prior position', async () => Math.abs(await dataTop() - closedTop) < 0.5)
      await batchEntry.press('Enter')
      const selectAll = batch.getByRole('checkbox', { name: '全选本页', exact: true })
      await selectAll.and(focus).waitFor()
      assert.ok(Math.abs(await dataTop() - closedTop) < 0.5, 'Entering batch mode must keep the list in place')
      assert.deepEqual(await batch.getByRole('group', { name: '批量动作' }).getByRole('button').evaluateAll(nodes => nodes.map(node => node.disabled)), [true, true, true, true])
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      if (width === 1440) await selectAll.press('Space')
      if (width !== 320) await savePreview(page, `song-batch-${width}.png`)
      await batch.getByRole('button', { name: '退出批量', exact: true }).press('Enter')
      await batchEntry.and(focus).waitFor()
      assert.ok(Math.abs(await dataTop() - closedTop) < 0.5, 'Exiting batch mode must keep the list in place')
    }
  } finally {
    await page.setViewportSize(viewport)
    if (initialTheme) await setTheme(initialTheme)
  }
}

async function checkSongListPreservesSavedPage(page, origin, state) {
  state.listParity = true
  const viewUrl = `${origin}/admin/#/library/songs?lens=songs&sourceId=smoke-source&page=2`
  await page.goto(viewUrl)
  const result = page.getByRole('heading', { name: '搜索结果', exact: true })
  await result.waitFor()
  assert.equal(await page.getByRole('button', { name: '封面浏览' }).getAttribute('aria-pressed'), 'true')
  const mainCard = page.getByRole('article').filter({ has: page.getByRole('button', { name: songTitle, exact: true }) })
  await mainCard.getByText('现场 · 现场专辑', { exact: true }).waitFor()
  assert.doesNotMatch(await mainCard.innerText(), /2004|WAV|Smoke\.wav|验收曲库/)
  const cardGrid = mainCard.locator('xpath=..')
  const viewport = page.viewportSize()
  try {
    for (const [width, columns] of [[320, 2], [640, 3], [768, 4], [1024, 5], [1280, 6]]) {
      await page.setViewportSize({ ...viewport, width })
      assert.equal(await cardGrid.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length), columns)
      const cards = await cardGrid.getByRole('article').evaluateAll(nodes => nodes.map(node => ({
        metaHeight: node.lastElementChild.getBoundingClientRect().height,
        bottom: node.getBoundingClientRect().bottom,
      })))
      assert.equal(cards[0].metaHeight, cards[1].metaHeight, 'The card without an album must reserve the same metadata height')
      assert.ok(Math.abs(cards[0].bottom - cards[1].bottom) < 1)
    }
  } finally {
    await page.setViewportSize(viewport)
  }
  const duration = mainCard.getByTitle('文件实际时长')
  await duration.waitFor()
  assert.equal(await duration.textContent(), '5:04')
  assert.match(await duration.evaluate(element => getComputedStyle(element).backdropFilter), /blur\(/)
  const playCover = mainCard.getByRole('button', { name: `播放 ${songTitle}`, exact: true })
  const playOpacity = () => playCover.evaluate(element => Number(getComputedStyle(element).opacity))
  await page.mouse.move(0, 0)
  await eventually('The cover play button should be hidden at rest', async () => await playOpacity() === 0)
  await mainCard.hover()
  await eventually('Hover should reveal the cover play button', async () => await playOpacity() === 1)
  await page.mouse.move(0, 0)
  await playCover.focus()
  await eventually('Keyboard focus should reveal the cover play button', async () => await playOpacity() === 1)
  await playCover.press('Enter')
  const player = page.getByRole('dialog', { name: songTitle, exact: true })
  await player.waitFor()
  await page.keyboard.press('Escape')
  await player.waitFor({ state: 'hidden' })
  await playCover.and(page.locator(':focus')).waitFor()

  const touchContext = await page.context().browser().newContext({
    hasTouch: true, isMobile: true, viewport: { width: 320, height: 700 }, storageState: await page.context().storageState(),
  })
  try {
    const touch = await touchContext.newPage()
    await touch.goto(viewUrl)
    const touchPlay = touch.getByRole('button', { name: `播放 ${songTitle}`, exact: true })
    await touchPlay.waitFor()
    assert.equal(await touchPlay.evaluate(node => getComputedStyle(node).opacity), '1', 'Touch users need the play button without hovering')
    assert.equal(await touch.evaluate(() => document.documentElement.scrollWidth), 320)
    await touchPlay.tap()
    await touch.getByRole('dialog', { name: songTitle, exact: true }).waitFor()
    await touch.keyboard.press('Escape')
  } finally {
    await touchContext.close()
  }
  await eventually('Initial artwork should query the current revision', () => state.listCoverReads?.includes('asset:page-old'))
  await mainCard.getByRole('img', { name: '暂无歌曲封面' }).waitFor()
  await mainCard.getByRole('button', { name: `查看 ${songTitle} 的详情`, exact: true }).click()
  const cardDetail = page.getByRole('dialog', { name: '歌曲详情' })
  const cardOverview = cardDetail.getByRole('region', { name: '歌曲概览' })
  await cardOverview.getByText('WAV', { exact: true }).waitFor()
  await cardOverview.getByText('验收曲库', { exact: true }).waitFor()
  await cardDetail.getByText('2004-11-01', { exact: true }).waitFor()
  await cardDetail.getByText('文件与技术信息', { exact: true }).click()
  await cardDetail.getByText('Smoke.wav', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await cardDetail.waitFor({ state: 'hidden' })
  await checkSongToolbarLayout(page)

  const searchScope = page.getByRole('combobox', { name: '歌曲搜索范围', exact: true })
  await searchScope.selectOption('path')
  const pathSearch = page.getByRole('searchbox', { name: '搜索文件路径', exact: true })
  await pathSearch.fill('archive/Smoke.wav')
  await pathSearch.press('Enter')
  await eventually('Header path search should keep the source and reset the page', () =>
    state.songFilter.get('q') === 'archive/Smoke.wav' && !state.songFilter.has('search') &&
    state.songFilter.get('sourceId') === 'smoke-source' && state.songFilter.get('page') === '0')
  await page.goto(viewUrl)
  await mainCard.waitFor()

  await page.getByRole('button', { name: '来源与分类筛选 · 已选 1 项', exact: true }).click()
  const tagSearch = page.getByRole('searchbox', { name: '搜索筛选分类标签' })
  const reads = state.listReads
  await tagSearch.fill('Genre Alias')
  await page.getByRole('checkbox', { name: '测试标签' }).waitFor()
  assert.equal(state.listReads, reads)
  await tagSearch.fill('未命中标签')
  await page.getByText('未找到匹配标签').waitFor()
  await tagSearch.clear()
  await page.getByRole('button', { name: '收起', exact: true }).click()
  const sort = page.getByRole('combobox', { name: '歌曲排序', exact: true })
  await sort.selectOption('UPDATED_DESC')
  await eventually('Sorting should fetch the first page with the same source', () =>
    state.songFilter.get('sort') === 'UPDATED_DESC' && state.songFilter.get('page') === '0' && state.songFilter.get('sourceId') === 'smoke-source')
  await Promise.all([
    page.waitForResponse(response => {
      const { pathname, searchParams } = new URL(response.url())
      return pathname === '/api/v1/media-songs' && searchParams.get('sourceId') === 'smoke-source' &&
        searchParams.get('page') === '0' && !searchParams.has('sort')
    }),
    sort.selectOption('SCANNED_DESC'),
  ])
  const bottomSize = page.getByRole('navigation', { name: '歌曲分页', exact: true }).getByRole('combobox', { name: '每页歌曲数', exact: true })
  await bottomSize.waitFor()
  assert.equal(await page.getByRole('combobox', { name: '每页歌曲数', exact: true }).count(), 1)
  await bottomSize.selectOption('50')
  await eventually('Footer size change should fetch the first 50 rows', () => state.songFilter.get('page') === '0' && state.songFilter.get('size') === '50')
  await bottomSize.waitFor()
  assert.equal(await bottomSize.inputValue(), '50')
  await bottomSize.selectOption('20')
  await page.getByRole('button', { name: '第 2 页', exact: true }).click()
  await page.getByText('第 21–22 首', { exact: true }).waitFor()
  await page.getByRole('button', { name: '列表整理' }).click()
  const table = page.getByRole('table', { name: '歌曲明细' })
  await page.getByLabel('显示列', { exact: true }).click()
  for (const column of ['文件格式与大小', '专辑与发行信息', '歌曲来源', '文件名解析细节', '扫描与修改时间']) {
    await page.getByRole('checkbox', { name: column, exact: true }).check()
  }
  await page.getByLabel('显示列', { exact: true }).click()
  await page.getByRole('button', { name: '批量操作' }).click()
  const batchActions = page.getByRole('region', { name: '歌曲批量操作', exact: true })
  const selectAll = batchActions.getByRole('checkbox', { name: '全选本页', exact: true })
  await table.getByRole('checkbox', { name: `选择 ${songTitle}`, exact: true }).check()
  await eventually('A partial selection should set the toolbar checkbox to mixed', () => selectAll.evaluate(node => node.indeterminate))
  assert.deepEqual(await batchActions.getByRole('group', { name: '批量动作' }).getByRole('button').evaluateAll(nodes => nodes.map(node => node.disabled)), [false, false, false, false])
  await selectAll.click()
  await batchActions.getByText('已选 2 项', { exact: true }).waitFor()
  await selectAll.click()
  await table.getByRole('checkbox', { name: `选择 ${songTitle}`, exact: true }).check()
  await table.getByText('大小未提供', { exact: true }).waitFor()
  await table.getByText('42 B', { exact: true }).waitFor()
  await checkSongTableLayout(page, table, state)
  await checkSongHeaderActions(page)

  await openSongReview(page)
  const review = page.getByRole('dialog', { name: '核对歌曲信息' })
  await review.getByRole('button', { name: '编辑歌名', exact: true }).click()
  const savedTitleInput = review.getByRole('textbox', { name: '编辑歌名', exact: true })
  await savedTitleInput.fill('第二页确认歌名')
  await savedTitleInput.press('Enter')
  for (const name of ['更新专辑', '更新歌词']) {
    await review.getByRole('checkbox', { name, exact: true }).uncheck()
  }
  await review.getByRole('button', { name: '应用更新 (1)', exact: true }).click()
  await review.getByRole('button', { name: '完成' }).click()
  await eventually('The post-save re-read should be pending', () => typeof state.releaseList === 'function')
  const savedRow = table.getByRole('row').filter({ has: page.getByRole('button', { name: '第二页确认歌名', exact: true }) })
  await savedRow.waitFor()
  assert.equal(await savedRow.getByRole('checkbox').isChecked(), true)
  await page.getByText('第 21–22 首', { exact: true }).waitFor()
  const newCover = savedRow.getByRole('img', { name: '第二页确认歌名的封面' })
  await eventually('A changed cover should recover the failed thumbnail with its new revision', () => newCover.evaluate(image => image.complete && image.naturalWidth > 0 && new URL(image.src).searchParams.get('v') === 'asset:page-new|next-cover'))
  state.releaseList()
  state.releaseList = undefined
  await page.getByText('资料保存后曲库暂不可读', { exact: true }).waitFor()
  await savedRow.waitFor()

  await savedRow.getByRole('button', { name: '详情', exact: true }).click()
  const drawer = page.getByRole('dialog', { name: '歌曲详情' })
  await drawer.getByRole('button', { name: '编辑标签' }).click()
  const classification = page.getByRole('dialog', { name: /手动整理分类/ })
  await classification.getByRole('checkbox', { name: '修改风格' }).check()
  await classification.getByRole('checkbox', { name: '测试标签' }).check()
  await classification.getByRole('button', { name: '保存分类修改' }).click()
  await classification.getByText('已保存 1 首歌曲的分类').waitFor()
  await classification.getByRole('button', { name: '关闭', exact: true }).last().click()
  await eventually('The classification re-read should be pending', () => typeof state.releaseList === 'function')
  await savedRow.getByText('测试标签', { exact: true }).filter({ visible: true }).waitFor()
  state.releaseList()
  state.releaseList = undefined
  await page.getByText('分类保存后曲库暂不可读', { exact: true }).waitFor()
  assert.equal(await savedRow.getByRole('checkbox').isChecked(), true)
  const route = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
  assert.equal(route.get('sourceId'), 'smoke-source')
  assert.equal(route.get('page'), '2')

  const manualListRead = Promise.withResolvers()
  state.manualListRead = manualListRead.promise
  const readsBeforeRetry = state.listReads
  try {
    await page.getByRole('alert').getByRole('button', { name: '重新读取', exact: true }).click()
    await page.getByText('正在读取曲库…', { exact: true }).waitFor()
    await eventually('The explicit retry is still reading the same page', () => state.listReads === readsBeforeRetry + 1)
    assert.equal(state.songFilter.get('sourceId'), 'smoke-source')
    assert.equal(state.songFilter.get('page'), '1')
    await batchActions.getByText('已选 0 项', { exact: true }).waitFor()
    for (const name of ['匹配歌曲资料', '读取文件标签', '深入读取标签', 'AI 分类']) {
      assert.equal(await batchActions.getByRole('button', { name, exact: true }).isDisabled(), true)
    }
  } finally {
    manualListRead.resolve()
    delete state.manualListRead
  }
  await savedRow.waitFor()
  assert.equal(await savedRow.getByRole('checkbox').isChecked(), false)
  await page.getByText('第 21–22 首', { exact: true }).waitFor()

  const pagination = page.getByRole('navigation', { name: '歌曲分页', exact: true })
  await savedRow.getByRole('checkbox').check()
  state.failNextList = '第三页歌曲暂不可读'
  await pagination.getByRole('button', { name: '下一页', exact: true }).click()
  await eventually('The requested page should retain its source and use a zero-based API index', () =>
    typeof state.releaseList === 'function' && state.songFilter.get('sourceId') === 'smoke-source' && state.songFilter.get('page') === '2')
  state.releaseList()
  state.releaseList = undefined
  await page.getByText('第三页歌曲暂不可读', { exact: true }).waitFor()
  await table.waitFor({ state: 'hidden' })
  await batchActions.getByText('已选 0 项', { exact: true }).waitFor()
  assert.equal(await pagination.isVisible(), true)
  assert.equal(await pagination.getByRole('button', { name: '第 3 页', exact: true }).getAttribute('aria-current'), 'page')
  await pagination.getByRole('button', { name: '上一页', exact: true }).click()
  await page.getByText('第 21–22 首', { exact: true }).waitFor()
  assert.equal(state.songFilter.get('sourceId'), 'smoke-source')
  assert.equal(state.songFilter.get('page'), '1')
  assert.equal(await savedRow.getByRole('checkbox').isChecked(), false)

  await selectAll.check()
  await batchActions.getByRole('button', { name: '深入读取标签', exact: true }).click()
  const extraction = page.getByRole('dialog', { name: '深入读取文件标签' })
  await extraction.getByText(/选中的 2 首歌曲/).waitFor()
  await page.evaluate(() => { window.location.hash = '#/library/songs?lens=songs&sourceId=smoke-source&page=3' })
  await page.waitForURL(/page=3/)
  await eventually('Opening a different list page should read its results before confirmation', () => state.songFilter.get('page') === '2')
  assert.equal(await extraction.getByText(/选中的 2 首歌曲/).isVisible(), true)
  const accepted = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/embedded-metadata/refresh') && response.status() === 202)
  await extraction.getByRole('button', { name: '加入提取队列', exact: true }).click()
  assert.deepEqual((await accepted).request().postDataJSON(), { songIds: [songId, 'neighbor-song'], deep: true })
  await page.getByText('已提交 2 首文件标签读取任务', { exact: true }).waitFor()
  await batchActions.getByText('已选 0 项', { exact: true }).waitFor()

  await selectAll.check()
  const extractionGate = Promise.withResolvers()
  state.extractionGate = extractionGate.promise
  state.extractionError = '文件标签队列暂不可用'
  try {
    await batchActions.getByRole('button', { name: '读取文件标签', exact: true }).click()
    await batchActions.getByRole('button', { name: '退出批量', exact: true }).click()
  } finally {
    extractionGate.resolve()
  }
  await page.getByRole('alert').getByText('文件标签队列暂不可用', { exact: true }).waitFor()
  delete state.extractionGate
  delete state.extractionError
  state.listPageTotal = 205
  try {
    const currentPage = number => pagination.getByRole('button', { name: `第 ${number} 页`, exact: true }).and(page.locator('[aria-current="page"]'))
    await page.goto(`${origin}/admin/#/library/songs?lens=songs&sourceId=smoke-source&search=验收`)
    await currentPage(1).waitFor()
    await pagination.getByRole('button', { name: '向后跳 5 页', exact: true }).click()
    await eventually('Jumping ahead should request the sixth page with a zero-based index', () => state.songFilter.get('page') === '5')
    await currentPage(6).waitFor()
    assert.equal(state.songFilter.get('sourceId'), 'smoke-source')
    assert.equal(state.songFilter.get('search'), '验收')
    await pagination.getByRole('button', { name: '向前跳 5 页', exact: true }).click()
    await eventually('Jumping back should request the first page', () => state.songFilter.get('page') === '0')
    await currentPage(1).waitFor()
  } finally {
    delete state.listPageTotal
    state.listParity = false
  }
  console.log('OK song library · page failure recovery, five-page jumps with filters, mixed selection, saved edits and extraction feedback')
}

async function checkHomeAndRecovery(page, origin, state) {
  await page.goto(`${origin}/admin/#/system?day=7&day=14#chart`)
  await page.getByRole('heading', { name: '登录管理中心', exact: true }).waitFor()
  const loginQuery = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
  assert.equal(loginQuery.get('redirect'), '/overview?day=7&day=14#chart')
  await page.goto(`${origin}/admin/`)
  await page.getByRole('heading', { name: '管理中心', exact: true }).waitFor()
  assert.equal(await page.getByRole('link', { name: '亲友点歌' }).getAttribute('href'), '/party/')
  const shortcut = page.getByRole('button', { name: '登录后打开歌单' })
  await shortcut.click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await eventually('Close should restore focus to the shortcut', () => shortcut.evaluate(element => document.activeElement === element))
  await page.getByRole('button', { name: '管理员登录' }).click()
  await page.getByRole('button', { name: /忘记密码/ }).click()
  await page.getByRole('heading', { name: '忘记密码' }).waitFor()
  await page.getByText('如何获取重置码', { exact: true }).click()
  await page.getByLabel('运行方式').selectOption('native')
  await page.getByText('bin/singverse --issue-password-reset', { exact: true }).waitFor()
  await page.evaluate(() => {
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const execCommand = document.execCommand
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { async writeText() { throw Error('Fixture blocked clipboard API') } } })
    document.execCommand = function (command, ...args) {
      if (command !== 'copy') return execCommand.call(this, command, ...args)
      const field = document.querySelector('textarea[readonly]')
      window.copiedRecoveryCommand = field?.value.slice(field.selectionStart, field.selectionEnd)
      return true
    }
    window.restoreRecoveryClipboard = () => {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
      else delete navigator.clipboard
      document.execCommand = execCommand
    }
  })
  const copy = page.getByRole('button', { name: '复制命令', exact: true })
  await copy.click()
  await page.getByText('命令已复制', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.copiedRecoveryCommand), 'bin/singverse --issue-password-reset')
  await eventually('The recovery command must return focus after clipboard fallback', () => copy.evaluate(button => button === document.activeElement))
  await page.evaluate(() => window.restoreRecoveryClipboard())
  await page.getByLabel('账号', { exact: true }).fill('smoke-admin')
  await page.getByLabel('一次性重置码').fill('A'.repeat(43))
  await page.getByLabel('新密码', { exact: true }).fill('test-password-updated')
  await page.getByLabel('确认新密码', { exact: true }).fill('test-password-mismatch')
  await page.getByRole('button', { name: '重置密码' }).click()
  await page.getByText('两次输入的新密码不一致').waitFor()
  assert.equal(state.reset, undefined)
  await page.getByLabel('确认新密码', { exact: true }).fill('test-password-updated')
  await page.getByRole('button', { name: '重置密码' }).click()
  await page.getByText(/密码已重置/).waitFor()
  assert.deepEqual(state.reset, { username: 'smoke-admin', resetToken: 'A'.repeat(43), newPassword: 'test-password-updated' })
  const stored = await page.evaluate(() => localStorage.getItem('singverse-react:login-preferences:v1'))
  assert.ok(!stored?.includes(state.reset.resetToken) && !stored?.includes(state.reset.newPassword))
  console.log('OK public home · login shortcut, modal focus, recovery command with clipboard fallback and reset validation')
}

async function checkPasswordSession(browser, origin, state) {
  const page = await browser.newPage()
  page.setDefaultTimeout(7500)
  state.passwordOnly = true
  try {
    await page.goto(`${origin}/admin/#/system/parameters`)
    const password = page.getByLabel('密码', { exact: true })
    const submit = page.getByRole('button', { name: '登录管理中心', exact: true })
    await page.getByLabel('账号', { exact: true }).fill('smoke-admin')
    await password.fill('local-smoke-password')
    state.sessionRejected = true
    await submit.click()
    await page.getByText('会话未建立，请重新登录', { exact: true }).waitFor()
    assert.equal(await password.inputValue(), '')
    assert.equal(await page.getByRole('button', { name: '重试读取会话' }).count(), 0)

    await password.fill('local-smoke-password')
    state.sessionReadsToFail = 1
    await submit.click()
    await page.getByText('会话暂时无法读取', { exact: true }).waitFor()
    const retry = page.getByRole('button', { name: '重试读取会话', exact: true })
    await eventually('Keyboard focus should move to the session retry', () => retry.evaluate(element => document.activeElement === element))
    await page.keyboard.press('Enter')
    await page.getByRole('heading', { name: '账号与安全', exact: true }).waitFor()
    assert.equal(state.passwordOnlyAttempts, 2, 'Retrying after the second login must only read the already-issued session')
  } finally {
    state.passwordOnly = false
    state.sessionRejected = false
    state.sessionReadsToFail = 0
    await page.close()
  }
  console.log('OK password login · definitive missing session resets the form, transient failure retries only the read')
}

async function checkRevokedRememberedSession(browser, origin) {
  const page = await browser.newPage()
  page.setDefaultTimeout(7500)
  await page.context().addCookies([{ name: 'smoke-revoked-session', value: '1', url: origin }])
  await page.addInitScript(() => {
    localStorage.setItem('singverse-react:login-preferences:v1', JSON.stringify({
      username: 'smoke-admin', rememberPassword: false, autoLogin: true,
    }))
  })
  let reads = 0
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/v1/auth/session') reads++
  })
  const destination = '/system/parameters?mode=return#security'
  try {
    await page.goto(`${origin}/admin/#${destination}`)
    await page.getByRole('heading', { name: '登录管理中心', exact: true }).waitFor()
    const fragment = new URL(page.url()).hash
    assert.equal(new URLSearchParams(fragment.split('?')[1]).get('redirect'), destination)
    assert.equal(await page.getByLabel('账号', { exact: true }).inputValue(), 'smoke-admin')
    assert.ok(reads <= 3, `Expired automatic login should settle without repeating navigation, got ${reads} reads`)
    await page.context().clearCookies({ name: 'smoke-revoked-session' })
    await page.getByLabel('密码', { exact: true }).fill('local-smoke-password')
    await page.getByRole('button', { name: '登录管理中心', exact: true }).click()
    await page.getByLabel('动态码 / 恢复码').fill('123456')
    await page.getByRole('button', { name: '验证并登录', exact: true }).click()
    await page.getByRole('heading', { name: '账号与安全', exact: true }).waitFor()
    assert.equal(new URL(page.url()).hash, '#' + destination)
  } finally {
    await page.close()
  }
  console.log('OK revoked remembered session · login redirect and return to the original bookmark')
}

async function checkFirstDeployment(browser, origin, state) {
  const page = await browser.newPage()
  page.setDefaultTimeout(7500)
  state.firstDeployment = true
  try {
    await page.goto(`${origin}/admin/#/overview`)
    const username = page.getByLabel('账号', { exact: true })
    await username.waitFor()
    assert.equal(await username.inputValue(), 'admin')
    await page.getByLabel('密码', { exact: true }).fill('admin')
    await page.getByRole('button', { name: '登录管理中心', exact: true }).click()
    await page.getByRole('heading', { name: '曲库概览', exact: true }).waitFor()
    await page.getByLabel('账号菜单', { exact: true }).locator('[aria-label="安全提醒"]').waitFor()
    const changePassword = page.getByRole('link', { name: '修改密码', exact: true })
    await changePassword.click()
    await page.getByText('当前仍在使用默认密码，请及时修改并开启二次验证。', { exact: true }).waitFor()
    await page.getByText('待修改', { exact: true }).waitFor()
    await page.getByText('未生成', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: '重新生成恢复码' }).count(), 0)
    const enable = page.getByRole('button', { name: '开启二次验证', exact: true })
    await enable.click()
    const verify = page.getByRole('dialog', { name: '验证身份' })
    await verify.getByLabel('当前密码').fill('admin')
    assert.equal(await verify.getByLabel('动态码 / 恢复码').count(), 0)
    await verify.getByRole('button', { name: '确认', exact: true }).click()
    const pairing = page.getByRole('dialog', { name: '绑定认证器' })
    await pairing.getByRole('img', { name: '认证器绑定二维码' }).waitFor()
    await pairing.getByRole('button', { name: '取消绑定' }).click()
    await pairing.waitFor({ state: 'hidden' })
    await eventually('Canceling the initial enrollment should restore focus', () => enable.evaluate(button => button === document.activeElement))
    assert.equal(state.binding.code, '')
    assert.equal(state.canceledBinding, true)
  } finally {
    delete state.firstDeployment
    delete state.canceledBinding
    await page.close()
  }
  console.log('OK first deployment · initial account, default password warning, no MFA, enrollment and cancellation')
}

async function checkHls(page, origin, state) {
  state.video = true
  const target = `${origin}/admin/#/library/songs?lens=songs`
  if (page.url() === target) await page.reload()
  else await page.goto(target)
  await page.getByRole('button', { name: '封面浏览', exact: true }).click()
  await page.getByRole('article').filter({ hasText: 'HLS 双音轨验收' }).hover()
  await page.getByRole('button', { name: '播放 HLS 双音轨验收' }).click()
  const dialog = page.getByRole('dialog', { name: 'HLS 双音轨验收' })
  await dialog.getByRole('button', { name: '播放', exact: true }).click()
  const video = dialog.locator('video[data-media="main"]')
  await eventually('Chromium should decode the HLS stream', () => video.evaluate(node => !node.paused && node.currentTime > 1))
  const originalVideo = await video.elementHandle()
  const originalTime = await video.evaluate(node => node.currentTime)
  await dialog.getByRole('button', { name: '伴奏', exact: true }).click()
  await eventually('The HLS player should read the other audio rendition', () => state.hlsRequests?.includes('stream_audio1.m3u8'))
  await eventually('Playback should continue at its existing position', () => video.evaluate((node, at) => !node.paused && node.currentTime > at, originalTime))
  assert.equal(await video.evaluate((node, previous) => node === previous, originalVideo), true)
  assert.equal(state.hlsNegotiations, 1)
  await page.keyboard.press('Escape')
  await eventually('Closing HLS playback should release the session', () => state.hlsCanceled)
  assert.equal(await originalVideo.evaluate(node => node.paused), true)
  console.log('OK /admin/#/library/songs · real HLS/MSE decode from duration-only cache metadata, embedded audio switching and release')
}

async function checkAdminNavigation(page, origin) {
  await page.goto(`${origin}/admin/`)
  await page.getByRole('heading', { name: '曲库概览' }).waitFor()
  await page.getByText('37 首歌曲', { exact: true }).waitFor()
  assert.equal(new URL(page.url()).hash, '#/overview')
  await page.goto(`${origin}/admin/#/system?day=7#chart`)
  await eventually('The system bookmark should open the current overview route', () => new URL(page.url()).hash === '#/overview?day=7#chart')
  await page.getByRole('heading', { name: '曲库概览' }).waitFor()

  const settingsBookmark = '#/system/parameters?source=bookmark#security'
  await page.goto(`${origin}/admin/${settingsBookmark}`)
  await page.getByRole('heading', { name: '账号与安全' }).waitFor()
  const globalSearch = page.getByRole('searchbox', { name: '在曲库中搜索歌曲或歌手' })
  const primary = page.getByRole('navigation', { name: '主导航', exact: true })
  const tools = page.getByRole('navigation', { name: '主要功能', exact: true })
  const settingsTabs = page.getByRole('navigation', { name: '设置分区', exact: true })
  for (const width of [1101, 1100, 1279, 1280, 320, 375, 760, 761, 900, 901]) {
    await page.setViewportSize({ width, height: 900 })
    assert.equal(await globalSearch.isVisible(), width > 1100, `Global search at ${width}px`)
    assert.equal(await primary.isVisible(), width > 900, `Primary navigation at ${width}px`)
    for (const name of [/任务中心/, '管理助手', '设置']) {
      assert.equal(await tools.getByRole('link', { name }).isVisible(), true, `Utility links at ${width}px`)
    }
    const headerFits = await tools.evaluate(nav => {
      const header = nav.closest('header')
      return header.scrollWidth <= header.clientWidth
    })
    assert.ok(headerFits, `Admin header should fit at ${width}px`)
    assert.equal(await settingsTabs.evaluate(nav => nav.scrollWidth <= nav.clientWidth), true, `Settings links should fit at ${width}px`)
  }
  await page.setViewportSize({ width: 1180, height: 900 })
  const topHeader = tools.locator('xpath=ancestor::header')
  const topHeight = (await topHeader.boundingBox()).height
  assert.equal(topHeight, 64)
  assert.equal((await globalSearch.boundingBox()).height, 36)
  const toolHeights = await tools.getByRole('link').evaluateAll(links => links.map(link => link.getBoundingClientRect().height))
  assert.deepEqual(toolHeights, [36, 36, 36])
  const subnav = await settingsTabs.locator('[aria-current="page"]').evaluate(link => {
    const style = getComputedStyle(link)
    return { height: link.getBoundingClientRect().height, line: style.borderBottomWidth, color: style.borderBottomColor, text: style.color }
  })
  assert.equal(subnav.height, 44)
  assert.equal(subnav.line, '2px')
  assert.equal(subnav.color, subnav.text)
  await globalSearch.fill('横屏搜索')
  await globalSearch.press('Enter')
  await eventually('Submitting global search should open the song lens with the search term', () => {
    const [path, query] = new URL(page.url()).hash.slice(1).split('?')
    const params = new URLSearchParams(query)
    return path === '/library/songs' && params.get('lens') === 'songs' && params.get('search') === '横屏搜索'
  })
  await page.goBack()
  await page.getByRole('heading', { name: '账号与安全' }).waitFor()
  assert.equal(new URL(page.url()).hash, settingsBookmark)
  await eventually('The global search should clear when returning to settings', async () => await globalSearch.inputValue() === '')
  await page.goto(`${origin}/admin/#/overview`)
  await page.getByRole('heading', { name: '曲库概览' }).waitFor()
  assert.equal(await globalSearch.isVisible(), false)

  await page.setViewportSize({ width: 390, height: 844 })
  const nav = page.getByRole('button', { name: '打开导航菜单' })
  await nav.click()
  const all = page.getByRole('dialog', { name: '全部功能' })
  await all.waitFor()
  const focused = page.locator(':focus')
  await all.getByRole('link', { name: '首页', exact: true }).and(focused).waitFor()
  const themes = all.getByRole('group', { name: '选择外观主题' })
  await themes.getByRole('button', { name: '深色' }).click()
  assert.equal(await themes.getByRole('button', { name: '深色' }).getAttribute('aria-pressed'), 'true')
  assert.equal(await page.evaluate(() => localStorage.getItem('singverse.react.theme')), 'dark')
  await themes.getByRole('button', { name: '浅色' }).click()
  assert.equal(await themes.getByRole('button', { name: '浅色' }).getAttribute('aria-pressed'), 'true')
  const releaseSessionRead = Promise.withResolvers()
  await page.route('**/api/v1/auth/session', async route => {
    await releaseSessionRead.promise
    await route.continue()
  }, { times: 1 })
  try {
    await Promise.all([
      page.waitForRequest('**/api/v1/auth/session'),
      all.getByRole('link', { name: '账号与安全' }).click(),
    ])
    await all.waitFor({ state: 'hidden', timeout: 2000 })
    assert.equal(new URL(page.url()).hash, '#/overview')
    await nav.and(focused).waitFor({ timeout: 2000 })
  } finally {
    releaseSessionRead.resolve()
  }
  await page.getByRole('heading', { name: '账号与安全' }).waitFor()
  await nav.focus()
  await nav.press('Enter')
  await all.getByRole('link', { name: '账号与安全' }).and(focused).waitFor()
  await page.keyboard.press('Escape')
  await all.waitFor({ state: 'hidden' })
  await nav.and(focused).waitFor()
  await page.setViewportSize({ width: 667, height: 375 })
  await nav.click()
  await all.getByRole('link', { name: '账号与安全' }).and(focused).waitFor()
  const navigationLinks = all.getByRole('navigation', { name: '全部导航', exact: true })
  await navigationLinks.evaluate(element => { element.scrollTop = element.scrollHeight })
  const closeNavigation = all.getByRole('button', { name: '关闭', exact: true })
  assert.equal(await closeNavigation.evaluate(element => {
    const { top, bottom } = element.getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight
  }), true, 'The navigation drawer close button must stay visible after scrolling in landscape')
  await closeNavigation.click()
  await all.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '修改密码' }).click()
  const security = page.getByRole('dialog', { name: '修改密码' })
  await security.getByLabel('当前密码').fill('local-smoke-password')
  await security.getByLabel(/新密码（/).fill('test-password-again')
  await security.getByLabel('确认新密码').fill('different-test-password')
  await security.getByRole('button', { name: '确认', exact: true }).click()
  await security.getByText('两次输入的新密码不一致').waitFor()
  await page.keyboard.press('Escape')
  await security.waitFor({ state: 'hidden' })
  await page.goto(`${origin}/admin/#/library/filename-parser?mode=copy#draft`)
  await eventually('Legacy route must preserve the query and fragment', () => new URL(page.url()).hash === '#/library/media/recognition/rules?mode=copy#draft')
  await page.goto(`${origin}/admin/#/old/bookmark/missing?mode=copy#draft`)
  await page.getByRole('heading', { name: '页面不存在', exact: true }).waitFor()
  await eventually('The missing-page route must set the document title', async () => (await page.title()).startsWith('页面不存在 ·'))
  await page.getByRole('link', { name: '返回概览', exact: true }).click()
  await page.getByRole('heading', { name: '曲库概览', exact: true }).waitFor()
  assert.equal(new URL(page.url()).hash, '#/overview')
  const accountMenu = page.getByLabel('账号菜单', { exact: true })
  await accountMenu.focus()
  await accountMenu.press('ArrowDown')
  const accountSettings = page.getByRole('link', { name: '账号与安全', exact: true })
  const signOut = page.getByRole('button', { name: '退出登录', exact: true })
  await accountSettings.and(focused).waitFor()
  await page.keyboard.press('ArrowDown')
  await signOut.and(focused).waitFor()
  await page.keyboard.press('Home')
  await accountSettings.and(focused).waitFor()
  await page.keyboard.press('End')
  await signOut.and(focused).waitFor()
  await page.keyboard.press('Escape')
  await signOut.waitFor({ state: 'hidden' })
  await accountMenu.and(focused).waitFor()
  await accountMenu.press('ArrowDown')
  await accountSettings.and(focused).waitFor()
  await page.keyboard.press('Tab')
  await signOut.waitFor({ state: 'hidden', timeout: 2000 })
  await page.locator('#main-content :focus').waitFor()
  await accountMenu.press('ArrowDown')
  await accountSettings.and(focused).waitFor()
  await page.keyboard.press('Shift+Tab')
  await signOut.waitFor({ state: 'hidden', timeout: 2000 })
  await page.getByRole('button', { name: /切换(?:浅|深)色外观/ }).and(focused).waitFor()
  await accountMenu.press('Enter')
  await accountSettings.and(focused).waitFor()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: '登录管理中心', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('singverse-react:login-preferences:v1')).autoLogin), false)
  await page.setViewportSize({ width: 1440, height: 900 })
  console.log('OK admin navigation · auto-login, responsive search and utility links, history, mobile navigation, legacy redirects and logout')
}

async function checkAccountSecurity(page, origin, state) {
  const signIn = async () => {
    await page.goto(`${origin}/admin/#/system/parameters`)
    await page.getByLabel('账号', { exact: true }).fill('smoke-admin')
    await page.getByLabel('密码', { exact: true }).fill('local-smoke-password')
    await page.getByRole('button', { name: '登录管理中心', exact: true }).click()
    await page.getByLabel('动态码 / 恢复码').fill('123456')
    await page.getByRole('button', { name: '验证并登录' }).click()
    await page.getByRole('heading', { name: '账号与安全', exact: true }).waitFor()
  }
  await signIn()
  const bind = async () => {
    await page.getByRole('button', { name: '重新绑定认证器' }).click()
    const verification = page.getByRole('dialog', { name: '验证身份' })
    await verification.getByLabel('当前密码').fill('local-smoke-password')
    await verification.getByLabel('动态码 / 恢复码').fill('123456')
    await verification.getByRole('button', { name: '确认', exact: true }).click()
    await page.getByRole('dialog', { name: '绑定认证器' }).waitFor()
  }
  await bind()
  const setup = page.getByRole('dialog', { name: '绑定认证器' })
  await setup.getByRole('img', { name: '认证器绑定二维码' }).waitFor()
  await setup.getByRole('button', { name: '取消绑定' }).click()
  await setup.waitFor({ state: 'hidden' })
  assert.equal(state.canceledBinding, true)
  await bind()
  const bindingCode = setup.getByLabel('6 位动态码')
  const confirmBinding = setup.getByRole('button', { name: '确认开启' })
  await bindingCode.fill('ABC123')
  await confirmBinding.click()
  await setup.getByRole('alert').getByText('请输入 6 位数字动态码').waitFor()
  assert.equal(await bindingCode.getAttribute('aria-invalid'), 'true')
  assert.equal(await bindingCode.evaluate(element => element === document.activeElement), true)
  assert.equal(state.confirmedBinding, undefined)
  await bindingCode.fill('654321')
  await setup.getByRole('alert').waitFor({ state: 'hidden' })
  const bindingResponse = Promise.withResolvers()
  state.bindingResponse = bindingResponse
  async function expireInBackground() {
    await page.evaluate(() => window.dispatchEvent(new Event('singverse-react:session-expired')))
    await page.waitForTimeout(250)
  }
  try {
    await confirmBinding.click()
    await eventually('The binding request is waiting for its response', () => state.confirmedBinding?.code === '654321')
    await expireInBackground()
    assert.equal(await setup.isVisible(), true)
  } finally {
    bindingResponse.resolve()
    delete state.bindingResponse
  }
  const recovery = page.getByRole('dialog', { name: '保存恢复码' })
  await recovery.getByText(/fixture-code-one/).waitFor()
  await expireInBackground()
  assert.equal(await recovery.isVisible(), true)
  await page.evaluate(() => { location.hash = '#/overview' })
  await page.waitForTimeout(250)
  assert.equal(await recovery.isVisible(), true)
  await page.keyboard.press('Escape')
  assert.equal(await recovery.isVisible(), true)
  const [download] = await Promise.all([page.waitForEvent('download'), recovery.getByRole('button', { name: '下载恢复码' }).click()])
  assert.equal(download.suggestedFilename(), 'singverse-recovery-codes.txt')
  assert.match(readFileSync(await download.path(), 'utf8'), /fixture-code-two/)
  await recovery.getByRole('button', { name: '已保存', exact: true }).click()
  await recovery.getByRole('button', { name: '返回保存' }).click()
  await recovery.getByText(/fixture-code-one/).waitFor()
  await recovery.getByRole('button', { name: '已保存', exact: true }).click()
  await recovery.getByRole('button', { name: '已保存，重新登录' }).click()
  await page.getByRole('heading', { name: '登录管理中心', exact: true }).waitFor()
  assert.equal(state.binding.code, '123456')
  assert.deepEqual(state.confirmedBinding, { code: '654321' })
  await signIn()
  await bind()
  state.expiredBinding = true
  try {
    await setup.getByLabel('6 位动态码').fill('111111')
    await setup.getByRole('button', { name: '确认开启' }).click()
    await page.getByRole('heading', { name: '登录管理中心', exact: true }).waitFor()
    assert.equal(await recovery.count(), 0)
  } finally {
    delete state.expiredBinding
  }
  console.log('OK account security · canceled MFA setup, rebind, one-time recovery through session invalidation and re-authentication')
}

function chromeExecutable() {
  return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
    chromium.executablePath(),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].find(existsSync)
}

const hlsDirectory = process.env.SINGVERSE_SMOKE_HLS === '1' ? mkdtempSync(join(tmpdir(), 'singverse-hls-')) : undefined
let fixture
let vite
let browser
try {
  if (hlsDirectory) makeHls(hlsDirectory)
  fixture = await startFixture(hlsDirectory)
  process.env.SINGVERSE_DEV_BACKEND = fixture.url
  const options = { port: 0, allowedHosts: [testHost] }
  if (process.env.SINGVERSE_SMOKE_PREVIEW === '1') {
    assert.ok(existsSync(join(project, 'dist/.vite/manifest.json')), 'Run npm run build before the production preview smoke test')
    const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    vite = await previewVite({ root: project, preview: { ...options, headers: { 'Content-Security-Policy': csp } } })
  } else {
    vite = await createViteServer({ root: project, server: options })
    await vite.listen()
  }
  const { port } = vite.httpServer.address()
  const loopback = `http://127.0.0.1:${port}`
  const lanUrl = `http://${testHost}:${port}`
  for (const [pathname, mime] of [
    ['/party/assets/welcome.css', 'text/css'],
    ['/assets/brand/logo-mark.svg', 'image/svg+xml'],
    ['/assets/music-platforms/netease.png', 'image/png'],
  ]) {
    const response = await fetch(loopback + pathname, { method: 'HEAD' })
    assert.equal(response.status, 200, pathname)
    assert.ok(response.headers.get('content-type')?.startsWith(mime), pathname)
  }
  browser = await chromium.launch({
    executablePath: chromeExecutable(),
    args: [`--host-resolver-rules=MAP ${testHost} 127.0.0.1`, '--no-proxy-server'],
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await checkLegacyBrowserPreferences(browser, loopback)
  await checkDownloads(page, loopback, lanUrl, fixture.state)
  await checkDownloadsWithoutAbortSignalAny(browser, loopback)
  await checkDownloadsWithoutNativeTimeout(browser, loopback, fixture.state)
  await checkHomeAndRecovery(page, loopback, fixture.state)
  await checkPasswordSession(browser, loopback, fixture.state)
  await checkRevokedRememberedSession(browser, loopback)
  await checkFirstDeployment(browser, loopback, fixture.state)
  await checkPlayer(page, loopback, fixture.state)
  await checkReviewEdgeCases(page, fixture.state)
  await checkDetailSavedLyrics(page, loopback, fixture.state)
  await checkSongListPreservesSavedPage(page, loopback, fixture.state)
  if (hlsDirectory) await checkHls(page, loopback, fixture.state)
  await checkAdminNavigation(page, loopback)
  await checkAccountSecurity(page, loopback, fixture.state)
  assert.deepEqual(fixture.state.misses, [], 'Browser should only call known mock endpoints')
  assert.deepEqual(errors, [], 'Browser should have no uncaught runtime errors')
} catch (error) {
  if (fixture?.state.misses.length) console.error('Unmatched fixture calls:', fixture.state.misses.join(', '))
  throw error
} finally {
  await browser?.close()
  await vite?.close()
  if (fixture) {
    fixture.server.closeAllConnections()
    await new Promise(resolve => fixture.server.close(resolve))
  }
  if (hlsDirectory) rmSync(hlsDirectory, { recursive: true, force: true })
}
