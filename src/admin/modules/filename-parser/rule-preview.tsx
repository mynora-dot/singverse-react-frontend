import { CircleCheck, Clock, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import type { RulePreview } from './types'

const statuses = { DISABLED: '已停用', NO_MATCH: '未匹配', PARTIAL: '部分捕获', AMBIGUOUS: '存在歧义', MATCHED: '完整匹配' }

export function PreviewSummary({ value, stale, children }: { value?: RulePreview; stale: boolean; children?: ReactNode }) {
  const selected = value?.selectedRule
  const index = value?.attempts.findIndex(attempt => attempt.id === selected?.id) ?? -1
  const StatusIcon = stale ? Clock : selected ? CircleCheck : TriangleAlert
  return <div className="grid min-w-0 grid-cols-2 items-center gap-3 rounded-lg bg-muted p-4 md:grid-cols-3" aria-live="polite">
    <div className="col-span-2 grid gap-2 md:col-span-1">
      <p className="flex items-center gap-2 text-sm font-medium">{value && <StatusIcon className="size-4 shrink-0" aria-hidden="true" />}
        {!value ? '尚未试解析' : stale ? '结果已过期，请重新试解析' : selected ? '已提取歌名和歌手' : '未提取到完整的歌名和歌手'}</p>
      {selected && <p className="text-xs text-muted-foreground wrap-anywhere">{stale ? '上次命中' : '命中'}{index >= 0 ? `第 ${index + 1} 项` : '格式'}：{selected.name}</p>}
      {stale && value && <p className="text-xs text-muted-foreground wrap-anywhere">上次文件名：{value.result.originalFilename}</p>}
    </div>
    <div className="grid gap-1"><span className="text-xs text-muted-foreground">{stale ? '上次歌名' : '歌名'}</span>
      <strong data-testid="parsed-title" className="text-lg wrap-anywhere">{value?.result.title || (value ? '未确定' : '—')}</strong></div>
    <div className="grid gap-1"><span className="text-xs text-muted-foreground">{stale ? '上次歌手' : '歌手'}</span>
      <strong data-testid="parsed-artists" className="text-lg wrap-anywhere">{value?.result.artists.join('、') || (value ? '未确定' : '—')}</strong></div>
    {children && <div className="col-span-full flex flex-wrap gap-2">{children}</div>}
  </div>
}

export function PreviewDiagnostics({ value, stale, profileName }: { value?: RulePreview; stale: boolean; profileName: string }) {
  if (!value) return <p className="text-sm text-muted-foreground">尚无匹配记录</p>
  const raw = (entry: unknown) => <pre className="rounded-md bg-muted p-3 text-xs whitespace-pre-wrap wrap-anywhere">{JSON.stringify(entry, null, 2)}</pre>
  return <div className="grid gap-4 text-sm">
    {stale && <p className="rounded-md bg-muted p-3">这是上次试解析的记录，当前输入或格式已变化，请重新试解析。</p>}
    <p className="wrap-anywhere text-muted-foreground">{profileName && `试解析方案：${profileName}；`}文件名：{value.result.originalFilename}</p>
    <dl className="grid grid-cols-[auto_1fr] gap-2">
      <dt>标准化名称</dt><dd className="wrap-anywhere">{value.result.normalizedFilename || '—'}</dd>
      <dt>实际匹配文本</dt><dd className="wrap-anywhere">{value.matchTarget || '—'}</dd>
      <dt>结构置信度（非正确率）</dt><dd>{Math.round(value.result.confidence * 100)}%</dd>
      <dt>未识别片段</dt><dd className="wrap-anywhere">{value.result.unparsedTokens.join('；') || '无'}</dd>
    </dl>
    <ol className="grid gap-3">{value.attempts.map(attempt => <li key={attempt.id} className="grid gap-2 border-t border-border pt-3">
      <div className="flex flex-wrap justify-between gap-2"><strong>{attempt.name}</strong><span>{attempt.id === value.selectedRule?.id ? '本次采用' : statuses[attempt.status]}</span></div>
      <p className="text-muted-foreground">{attempt.detail}</p>
      {!!Object.keys(attempt.captures).length && raw(attempt.captures)}
      {!!attempt.candidates.length && raw(attempt.candidates)}
    </li>)}</ol>
    {!value.attempts.length && <p className="text-muted-foreground">方案中没有可尝试的格式。</p>}
    <details><summary className="min-h-10">查看完整解析数据</summary>{raw(value)}</details>
  </div>
}
