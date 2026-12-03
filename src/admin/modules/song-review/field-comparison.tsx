import { ChevronDown, TriangleAlert, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { CoverComparison, CoverDetails, CoverPickerButton, LyricsComparison, ReviewValuePair } from './comparison-values'
import { CoverImage, type CoverReviewPreview } from './cover-picker'
import { isCoverUpgrade, type ImageSize } from './cover-quality'
import { InlineMetadataField, type InlineEdit } from './metadata-editor'
import { display, fieldChanged, fieldPresent } from './review-values'
import { editableReviewFields, reviewChangeOrder, type CoverSelection, type EditableReviewField, type LyricsState, type ReviewField, type Values } from './single-types'
import { fieldNames } from './types'
import type { Draft } from './use-song-review'

export function reviewFieldName(field: ReviewField, values: Values) {
  if (field === 'cover') return '专辑封面'
  if (field === 'lyrics' && fieldPresent(values, 'lyrics') && values.lyrics?.timing !== 'none') return '同步歌词'
  return fieldNames[field]
}

export function FieldComparison({ idPrefix, before, draft, currentCover, draftCover, coverOpen, coverPicker, zoom, lyricsState, lyricsError, versionWarning,
  busy, edit, onEdit, onEditInput, onCommit, onChecked, onCoverToggle, onZoom, onCloseZoom, onRetryLyrics, onClearCandidate }: {
  idPrefix: string
  before: Values
  draft: Draft
  currentCover: CoverSelection | null
  draftCover: CoverSelection | null
  coverOpen: boolean
  coverPicker: ReactNode
  zoom: CoverReviewPreview | null
  lyricsState: LyricsState
  lyricsError: string
  versionWarning: string
  busy: boolean
  edit: InlineEdit | null
  onEdit: (field: EditableReviewField) => void
  onEditInput: (text: string) => void
  onCommit: (returnFocus: boolean) => void
  onChecked: (field: ReviewField, checked: boolean) => void
  onCoverToggle: () => void
  onZoom: (cover: CoverReviewPreview) => void
  onCloseZoom: () => void
  onRetryLyrics: () => void
  onClearCandidate: () => void
}) {
  const [onlyChanges, setOnlyChanges] = useState(false)
  const [showUnchanged, setShowUnchanged] = useState(false)
  const [sizes, setSizes] = useState<Record<string, ImageSize>>({})
  const scroll = useRef<HTMLDivElement>(null)
  const changed = reviewChangeOrder.filter(field => fieldChanged(before, draft.values, field))
  const ordinary = editableReviewFields.filter(field => !changed.includes(field) && (!onlyChanges || edit?.field === field))
  const coverChanged = changed.includes('cover')
  const coverInOtherFields = !coverChanged && !onlyChanges
  const showCoverDetails = coverOpen || !!zoom
  const primaryFields: ReviewField[] = [...changed]
  if (!changed.includes('lyrics') && (lyricsState === 'LOADING' || lyricsState === 'ERROR')) primaryFields.push('lyrics')
  const unchangedLyrics = !onlyChanges && !primaryFields.includes('lyrics')
  const unchangedCount = ordinary.length + (coverInOtherFields ? 1 : 0) + (unchangedLyrics ? 1 : 0)
  const forceUnchangedOpen = (!!edit && ordinary.includes(edit.field)) || (coverInOtherFields && showCoverDetails)
  const unchangedExpanded = showUnchanged || forceUnchangedOpen || !primaryFields.length

  const currentSize = currentCover ? sizes[currentCover.url] ?? draft.currentCoverSize : undefined
  const draftSize = draftCover ? sizes[draftCover.url] ?? (draftCover.width && draftCover.height ? { width: draftCover.width, height: draftCover.height } : undefined) : undefined
  const upgrade = isCoverUpgrade(currentSize, draftSize)
  const currentLyrics = fieldPresent(before, 'lyrics') ? before.lyrics ?? null : null
  const draftLyrics = fieldPresent(draft.values, 'lyrics') ? draft.values.lyrics ?? null : null

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [draft.selected?.id])

  function rememberSize(url: string, size: ImageSize) {
    setSizes(current => current[url]?.width === size.width && current[url]?.height === size.height ? current : { ...current, [url]: size })
  }

  function editor(field: EditableReviewField) {
    return <InlineMetadataField field={field} values={draft.values} id={idPrefix + '-' + field + '-edit'}
      edit={edit} disabled={busy} onEdit={onEdit} onInput={onEditInput} onCommit={onCommit} />
  }

  function renderFieldRow(field: ReviewField) {
    const isChanged = changed.includes(field)
    const changeLabel = !fieldPresent(before, field) ? '新增' : field === 'cover' && upgrade || field === 'lyrics' &&
      currentLyrics?.timing === 'none' && draftLyrics && draftLyrics.timing !== 'none' ? '升级' : '修改'
    const rowId = idPrefix + '-' + field
    return <article key={field} data-field={field} data-changed={isChanged} aria-labelledby={rowId + '-label'}
      className="sv-review-field-card min-w-0 p-3.5 text-sm">
      <div className="sv-review-card-heading flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        <label className="flex min-h-7 items-center gap-1.5 font-semibold">
          <input type="checkbox" aria-label={'更新' + fieldNames[field]} className="size-3.5 shrink-0 accent-primary"
            checked={isChanged && draft.checked.includes(field)} disabled={!isChanged || busy} onChange={event => onChecked(field, event.target.checked)} />
          <span id={rowId + '-label'} className="whitespace-nowrap">{reviewFieldName(field, draft.values)}</span>
        </label>
        {isChanged && <Badge variant="outline" data-added={changeLabel === '新增'}
          className="sv-review-status-badge rounded-full px-1.5 py-0 whitespace-nowrap">{changeLabel}</Badge>}
      </div>
      {field === 'cover' ? <CoverComparison id={idPrefix} current={currentCover} draft={draftCover}
        currentSize={currentSize} draftSize={draftSize} upgrade={upgrade} changed={isChanged}
        pickerOpen={coverOpen} preview={zoom} busy={busy} onSize={rememberSize}
        onTogglePicker={onCoverToggle} onPreview={onZoom} onClosePreview={onCloseZoom} />
        : field === 'lyrics' ? <LyricsComparison id={rowId} candidateId={draft.selected?.id} current={currentLyrics} draft={draftLyrics}
          status={lyricsState} error={lyricsError} changed={isChanged} busy={busy} onRetry={onRetryLyrics} />
        : <ReviewValuePair wideDraft changed current={<span className="text-muted-foreground">{display(before, field)}</span>} draft={editor(field)} />}
    </article>
  }

  return <>
    <div className="sv-review-pane-heading h-11 min-w-0 shrink-0 items-center justify-between gap-2 px-[var(--review-gutter)]">
      <div className="flex min-w-0 items-center gap-1.5">
        <h3 className="min-w-0 text-sm font-semibold">核对歌曲信息</h3>
        {versionWarning && <span className="shrink-0 text-warning" role="img" aria-label={versionWarning} title={versionWarning}>
          <TriangleAlert className="size-3.5" aria-hidden="true" />
        </span>}
      </div>
      <div className="flex shrink-0 items-center gap-1 sm:gap-3">
        {draft.selected && <Button type="button" size="sm" variant="ghost" className="h-8 px-1.5 text-xs text-muted-foreground hover:text-foreground"
          aria-label="取消选用" title="取消选用" disabled={busy} onClick={onClearCandidate}>
          <X className="size-3.5 sm:hidden" aria-hidden="true" /><span className="hidden sm:inline">取消选用</span>
        </Button>}
        <label className="inline-flex min-h-8 shrink-0 items-center gap-1.5 text-xs font-medium">
          <input id={idPrefix + '-changes'} type="checkbox" role="switch" className="peer sr-only" checked={onlyChanges}
            onChange={event => { setOnlyChanges(event.target.checked); if (scroll.current) scroll.current.scrollTop = 0 }} />
          <span aria-hidden="true" className="relative h-4 w-7 rounded-full bg-border after:absolute after:start-0.5 after:top-0.5 after:size-3 after:rounded-full after:bg-card peer-checked:bg-primary peer-checked:after:translate-x-3 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring" />
          只看有变化的信息
        </label>
      </div>
    </div>
    <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      role="region" aria-label="歌曲信息对比" tabIndex={0}>
      <div className="grid min-w-0 gap-3 px-[var(--review-gutter)] pt-1 pb-4">
        {!!primaryFields.length && (
          <div className="sv-review-changes-group divide-y divide-(--border-subtle) overflow-hidden rounded-2xl border border-(--border-subtle) bg-card/90 shadow-(--shadow-xs)">
            {primaryFields.map(field => (
              <div key={field} className="min-w-0">
                {renderFieldRow(field)}
                {field === 'cover' && coverChanged && showCoverDetails && (
                  <div className="border-t border-(--border-subtle) p-3.5">
                    <CoverDetails id={idPrefix} current={currentCover} draft={draftCover}
                      preview={zoom} picker={coverOpen ? coverPicker : null} onClose={onCloseZoom} />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {!onlyChanges && unchangedCount > 0 && (
          <section className="sv-review-unchanged-section overflow-hidden rounded-2xl border border-(--border-subtle)">
            {primaryFields.length > 0 && (
              <button type="button" aria-expanded={unchangedExpanded}
                className="flex min-h-10 w-full items-center justify-between gap-2 px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                onClick={() => setShowUnchanged(value => !value)}>
                <span>其余 {unchangedCount} 项信息</span>
                <ChevronDown className={cn('size-3.5 transition-transform', unchangedExpanded && 'rotate-180')} aria-hidden="true" />
              </button>
            )}
            {unchangedExpanded && (
              <div className={cn('grid min-w-0', primaryFields.length > 0 && 'border-t border-(--border-subtle)')}>
                {(ordinary.length > 0 || coverInOtherFields) && (
                  <table role="table" aria-label="其他歌曲信息" className="sv-review-ordinary-fields w-full min-w-0 text-sm">
                    <thead role="rowgroup" className="text-xs text-muted-foreground">
                      <tr role="row" className="sv-review-ordinary-row min-h-9">
                        <th role="columnheader" scope="col" className="text-start font-medium">项目</th>
                        <th role="columnheader" scope="col" className="text-start font-medium">当前信息</th>
                        <th role="columnheader" scope="col" className="text-start font-medium">修改后</th>
                      </tr>
                    </thead>
                    <tbody role="rowgroup">
                      {ordinary.map(field => <tr key={field} role="row" data-field={field} data-changed={false}
                        className="sv-review-ordinary-row min-h-10 text-muted-foreground">
                        <th role="rowheader" scope="row" className="text-start font-medium">{fieldNames[field]}</th>
                        <td role="cell" className="min-w-0 wrap-anywhere">{display(before, field)}</td>
                        <td role="cell" className="min-w-0">{editor(field)}</td>
                      </tr>)}
                      {coverInOtherFields && <tr role="row" data-field="cover" data-changed={false}
                        className="sv-review-ordinary-row min-h-10 py-1 text-muted-foreground">
                        <th role="rowheader" scope="row" className="text-start font-medium">专辑封面</th>
                        <td role="cell" className="flex min-w-0 flex-wrap items-center gap-1.5">
                          {currentCover ? <>
                            <CoverImage src={currentCover.url} label="当前有效封面" empty="暂无封面" retryable className="size-8 rounded-md [&_small]:hidden"
                              onSize={size => rememberSize(currentCover.url, size)}
                              preview={{ id: idPrefix + '-cover-preview', expanded: !!zoom && 'src' in zoom, onOpen: onZoom }} />
                            {currentSize && <span className="text-xs tabular-nums">{currentSize.width} × {currentSize.height}</span>}
                          </> : <span>—</span>}
                        </td>
                        <td role="cell" className="flex min-w-0 justify-end">
                          <CoverPickerButton id={idPrefix} open={coverOpen} disabled={busy} onToggle={onCoverToggle} />
                        </td>
                      </tr>}
                    </tbody>
                  </table>
                )}
                {coverInOtherFields && showCoverDetails && (
                  <div className="border-t border-(--border-subtle) p-3.5">
                    <CoverDetails id={idPrefix} current={currentCover} draft={draftCover}
                      preview={zoom} picker={coverOpen ? coverPicker : null} onClose={onCloseZoom} />
                  </div>
                )}
                {unchangedLyrics && (
                  <div className="border-t border-(--border-subtle)">{renderFieldRow('lyrics')}</div>
                )}
              </div>
            )}
          </section>
        )}
        {!primaryFields.length && (onlyChanges || !unchangedCount) && <p className="py-6 text-center text-sm text-muted-foreground">暂无变更</p>}
      </div>
    </div>
  </>
}
