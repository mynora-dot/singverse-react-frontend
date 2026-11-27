import { BadgeCheck } from 'lucide-react'
import { useState } from 'react'
import { WorkbenchTable } from '@/components/admin/workbench-table'
import { singleReview } from './api'
import { lyricsLabel } from './lyrics'
import { display, fieldPresent, savedCoverUrl } from './review-values'
import type { ReviewField, ReviewResult, Values } from './single-types'
import { fieldNames } from './types'

function SummaryValue({ field, values, label }: { field: ReviewField; values: Values; label: string }) {
  if (field !== 'lyrics' || !fieldPresent(values, 'lyrics')) return <span className="wrap-anywhere">{display(values, field)}</span>
  const format = lyricsLabel(values.lyrics)
  return <details data-review-disclosure="">
    <summary className="min-h-8 py-1" aria-label={`${label}，${format}`}>{format}</summary>
    <div className="max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere" role="region" aria-label={label} tabIndex={0}>{display(values, field)}</div>
  </details>
}

export function ReviewSummary({ result, songId }: { result: ReviewResult; songId: string }) {
  const [coverFailed, setCoverFailed] = useState(false)
  const cover = result.after.cover
  let asset: string | undefined
  if (typeof cover === 'string' && cover) {
    asset = cover.startsWith('asset:') ? singleReview.assetUrl(cover.slice(6)) : savedCoverUrl(songId, cover, result.metadata)
  }
  return (
    <section className="grid gap-4" role="status">
      <h2 className="flex items-center gap-2 text-xl font-semibold"><BadgeCheck className="size-6 text-primary" aria-hidden="true" />歌曲资料已应用成功</h2>
      <p>本次更新 {result.updated.length} 项，跳过 {result.skipped.length} 项，保留 {result.retained.length} 项。</p>
      <WorkbenchTable compact label="歌曲资料更新结果" scrollLabel="应用前后对照" minWidth={464} tableLayout="fixed" className="sv-table--comparison"
        locale={{ emptyText: '本次没有更新字段' }} dataSource={result.updated.map(field => ({ field }))} rowKey="field" columns={[
          { key: 'field', title: '字段', width: '20%', rowScope: 'row', render: (_, row) => fieldNames[row.field] },
          { key: 'before', title: '应用前', render: (_, { field }) => field === 'cover' ? display(result.before, field)
            : <SummaryValue field={field} values={result.before} label="应用前的歌词" /> },
          { key: 'after', title: '应用后', render: (_, { field }) => field === 'cover' && asset ? <>
            {!coverFailed && <img src={asset} alt="已实际应用的歌曲封面" className="mb-1 size-16 rounded-md object-cover" onError={() => setCoverFailed(true)} />}
            <span>{coverFailed ? '封面已应用，图片暂不可预览' : '封面已应用'}</span>
          </> : <SummaryValue field={field} values={result.after} label="已应用的歌词" /> },
        ]} />
      {!!result.skipped.length && <p className="text-sm">跳过（无变化或无值）{result.skipped.map(field => fieldNames[field]).join('、')}</p>}
      <p className="text-sm">保留 {result.retained.map(field => fieldNames[field]).join('、') || '无'}。媒体文件未修改。</p>
    </section>
  )
}
