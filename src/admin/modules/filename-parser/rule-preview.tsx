import { ArrowLeftRight, CircleCheck, Info } from 'lucide-react'
import { Children, type ReactNode } from 'react'
import { songLanguageNames, songVersionNames } from '@/admin/songs-api'
import { Button } from '@/components/ui/button'
import type { RulePreview } from './types'

const statuses = { DISABLED: '已停用', NO_MATCH: '未匹配', PARTIAL: '部分捕获', AMBIGUOUS: '存在歧义', MATCHED: '完整匹配' }
const versionLabels: Record<string, string> = { ...songVersionNames, INSTRUMENTAL: '纯音乐', DUET: '对唱', KARAOKE: '卡拉 OK' }

export function PreviewSummary({ value, emptyFormats, children, exchange }: {
  value?: RulePreview; emptyFormats?: string; children?: ReactNode; exchange?: { swapped: boolean; disabled: boolean; toggle: () => void };
}) {
  const result = value?.result
  const actions = Children.toArray(children)
  if (exchange) {
    const artist = result?.artists.join('、') || '—'
    const title = result?.title || '—'
    const shownArtist = exchange.swapped ? title : artist
    const shownTitle = exchange.swapped ? artist : title
    const tags = result ? [
      { field: 'language', label: '语种', value: result.language !== 'UNKNOWN' && songLanguageNames[result.language] },
      { field: 'version', label: '版本', value: result.versionType !== 'UNKNOWN' && versionLabels[result.versionType] },
      ...result.qualityTags.map(value => ({ field: 'quality', label: '清晰度', value })),
      { field: 'code', label: '编号', value: result.songCode },
      { field: 'extension', label: '后缀', value: result.extension && '.' + result.extension.replace(/^\./, '') },
    ].filter(tag => tag.value) : []
    return <div className="sv-profile-readout">
      <div className="sv-profile-identities">
        <dl role="status" className="sv-profile-identity-grid">
          <div data-field="artist"><dt>歌手</dt><dd data-testid="parsed-artists" title={shownArtist}>{shownArtist}</dd></div>
          <div data-field="title"><dt>歌名</dt><dd data-testid="parsed-title" title={shownTitle}>{shownTitle}</dd></div>
        </dl>
        <Button type="button" variant="outline" size="icon" className="sv-profile-swap" aria-label="交换字段" title="交换字段"
          aria-pressed={exchange.swapped} disabled={exchange.disabled || !value?.selectedRule} onClick={exchange.toggle}><ArrowLeftRight aria-hidden="true" /></Button>
      </div>
      {!!tags.length && <div className="sv-profile-tags" role="group" aria-label="附加信息">
        {tags.map(tag => <span className="sv-filename-token" key={tag.field + String(tag.value)} data-field={tag.field} title={tag.label}>
          <span className="sr-only">{tag.label} </span>{tag.value}
        </span>)}
      </div>}
      {emptyFormats && <p className="text-xs text-muted-foreground">{emptyFormats}</p>}
      {!!actions.length && <div className="sv-profile-preview-actions">{actions}</div>}
    </div>
  }
  const message = emptyFormats || (value && !value.selectedRule ? '当前格式未能完整提取歌名和歌手' : '')
  const tags = result ? [
    result.language !== 'UNKNOWN' && songLanguageNames[result.language],
    result.versionType !== 'UNKNOWN' && versionLabels[result.versionType],
    result.songCode,
    ...result.qualityTags,
  ].filter(Boolean) : []
  return <div className="sv-profile-preview" data-matched={(!message && !!value?.selectedRule) || undefined} data-empty={!!emptyFormats || undefined}>
    <div className="sv-profile-result" role="status">
      {message ? <>
        <span className="sv-profile-result-icon"><Info className="size-5" aria-hidden="true" /></span>
        <p className="text-sm">{message}</p>
      </> : value?.selectedRule && result ? <>
        <span className="sv-profile-result-icon" title="识别成功">
          <CircleCheck className="size-5" aria-hidden="true" /><span className="sr-only">识别成功</span>
        </span>
        <dl className="sv-profile-output">
          <div><dt>歌手</dt><dd data-testid="parsed-artists">{result.artists.join('、')}</dd></div>
          <div><dt>歌名</dt><dd data-testid="parsed-title">{result.title}</dd></div>
          {!!tags.length && <div><dt>附加信息</dt><dd>{tags.join(' · ')}</dd></div>}
        </dl>
      </> : <p className="sv-profile-preview-wait">正在识别文件名…</p>}
    </div>
    {!!actions.length && <div className="sv-profile-preview-actions">{actions}</div>}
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
