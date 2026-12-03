import { Fragment } from 'react'

const labels: Record<string, string> = { id: '标识', name: '名称', title: '歌曲', artists: '歌手', artist: '歌手', language: '语言', album: '专辑', status: '状态', state: '状态', count: '歌曲数', total: '总计', totalElements: '总计', songCount: '歌曲数', sourceName: '媒体库', sourceId: '媒体库标识', quality: '音质', kind: '处理类型', backend: '处理引擎', selected: '收藏', description: '说明', summary: '结果', message: '说明', error: '错误', phase: '阶段', progress: '进度', completed: '已完成', failed: '失败', succeeded: '成功', merged: '合并已有任务', batchId: '批次标识', taskId: '任务标识', headline: '电视标题', subtitle: '电视说明', autoRotate: '自动轮播', rotationSeconds: '轮播间隔（秒）', handlingNote: '处理备注', resolvedSongId: '关联歌曲', enabled: '启用', model: '模型', version: '版本', dimension: '分类维度', active: '启用', type: '类型', unavailable: '不可用', missingCount: '已移除歌曲', path: '保存位置', trackIds: '歌曲标识', songIds: '歌曲标识', targets: '目标', changes: '改动', outputFormat: '输出格式', source: '来源', provider: '服务商', protocol: '协议', timeoutSeconds: '超时（秒）', maxResults: '最多结果', toolCount: '可用工具', ready: '就绪', pending: '待处理', activeTasks: '进行中任务', reviewItems: '待审核项目', durationMs: '时长（毫秒）', notes: '说明', impact: '影响' }
const states: Record<string, string> = { RUNNING: '执行中', WAITING: '等待确认', PENDING: '待处理', QUEUED: '排队中', COMPLETED: '已完成', SUCCEEDED: '已完成', FAILED: '失败', STOPPED: '已停止', CANCELLED: '已取消', INTERRUPTED: '已中断', PARTIAL: '部分完成', APPROVED: '已确认', REJECTED: '已拒绝', STALE: '内容已变化', UNCERTAIN: '需要核对', EXECUTING: '执行中', PREPARING: '准备中', LANGUAGE: '语言', DECADE: '年代', GENRE: '曲风', MOOD: '情绪', SCENE: '场景', CUSTOM: '自定义' }

function record(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function display(value: unknown): string {
  if (value == null || value === '') return '—'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (Array.isArray(value)) return value.map(display).join('、')
  return states[String(value)] ?? String(value)
}

function name(value: unknown, index: number) {
  const item = record(value)
  return item ? display(item.title || item.name || item.songTitle || item.id || `项目 ${index + 1}`) : display(value)
}

function itemDetails(value: unknown) {
  const item = record(value)
  return item ? [item.artists || item.artist, item.language, item.status || item.state, item.sourceName].filter(Boolean).map(display).join(' · ') : ''
}

export function safeBusinessPage(value: unknown) {
  return typeof value === 'string' && value !== '/system/assistant' && /^\/(library|system)(\/|$)/.test(value) && !value.includes('\\') ? value : ''
}

export function isEmptyResult(value: unknown): boolean {
  const object = record(value)
  const collection = Array.isArray(value) ? value as unknown[] : ['items', 'songs', 'tracks', 'results', 'targets']
    .map(key => object?.[key]).find((item): item is unknown[] => Array.isArray(item))
  return !!collection && collection.length === 0
}

export function ResultContent({ value }: { value: unknown }) {
  const object = record(value)
  const collection = Array.isArray(value) ? value as unknown[] : ['items', 'songs', 'tracks', 'results', 'targets']
    .map(key => object?.[key]).find((item): item is unknown[] => Array.isArray(item))
  const fields = Object.entries(object ?? {}).filter(([key, item]) => labels[key] && item != null && (typeof item !== 'object' || Array.isArray(item) && item.every(part => typeof part !== 'object')))
  const nested = Object.entries(object ?? {}).filter(([key, item]) => ['batch', 'result', 'counts', 'settings', 'evidence', 'playlist', 'favorites', 'usage', 'models', 'searches', 'features', 'progress', 'statistics', 'recipe'].includes(key) && item != null && typeof item === 'object')
  return (
    <div className="grid min-w-0 gap-2 text-xs leading-relaxed">
      {collection && <ul className="divide-y divide-(--border-subtle)">
        {collection.slice(0, 100).map((item, index) => <li className="flex items-start gap-2.5 rounded-lg px-1.5 py-2 transition-colors hover:bg-muted/40" key={index}>
          <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-md bg-muted/70 text-[11px] font-medium tabular-nums text-muted-foreground">{index + 1}</span>
          <div className="min-w-0 flex-1"><strong className="block truncate text-[13px] font-medium">{name(item, index)}</strong>{itemDetails(item) && <small className="block truncate text-xs text-muted-foreground">{itemDetails(item)}</small>}</div>
        </li>)}
        {!collection.length && <li className="py-1.5 text-muted-foreground">0 条匹配结果</li>}
        {collection.length > 100 && <li className="py-1.5 text-muted-foreground">其余 {collection.length - 100} 项可在业务页面查看</li>}
      </ul>}
      {collection?.some(item => record(item)?.id) && <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer py-1 hover:text-foreground">对象标识（{collection.length}）</summary>
        {collection.map((item, index) => record(item)?.id ? <div key={index} className="grid gap-0.5 py-1"><strong className="text-foreground">{name(item, index)}</strong><code className="font-mono text-[11px] wrap-anywhere">{String(record(item)!.id)}</code></div> : null)}
      </details>}
      {!!fields.length && <dl className="grid grid-cols-[minmax(4rem,auto)_minmax(0,1fr)] gap-x-3 gap-y-1">
        {fields.map(([key, item]) => <Fragment key={key}><dt className="text-muted-foreground">{labels[key]}</dt><dd className="tabular-nums wrap-anywhere">{display(item)}</dd></Fragment>)}
      </dl>}
      {nested.map(([key, item]) => <ResultContent key={key} value={item} />)}
      {['string', 'number', 'boolean'].includes(typeof value) && <p className="whitespace-pre-wrap wrap-anywhere">{display(value)}</p>}
      {object && !fields.length && !collection && !nested.length && <p className="text-muted-foreground">详细结果请打开业务页面查看。</p>}
    </div>
  )
}
