import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { TextInput } from '@/components/workbench/fields'
import { display } from './review-values'
import type { EditableReviewField, Value, Values } from './single-types'
import { fieldNames } from './types'

export type InlineEdit = { field: EditableReviewField; text: string; error?: string }

export function fieldInputValue(values: Values, field: EditableReviewField) {
  const value = values[field]
  if (Array.isArray(value)) return value.join('、')
  if (field === 'durationMs' && typeof value === 'number') return String(value / 1000)
  return String(value ?? '')
}

export function parseFieldInput(field: EditableReviewField, text: string): { value: Value } | { error: string } {
  const value = text.trim()
  if (/\p{Cc}/u.test(value)) return { error: '不能包含控制字符' }
  if (field === 'artists' || field === 'aliases') {
    const items = [...new Set(value.split('、').map(item => item.trim()).filter(Boolean))]
    if (items.length > 20 || items.some(item => Array.from(item).length > 200)) return { error: '最多 20 项，每项不超过 200 字符' }
    return { value: items }
  }
  if (field === 'durationMs') {
    if (!value) return { value: null }
    const seconds = Number(value)
    if (!/^\d+(\.\d{1,3})?$/.test(value) || seconds <= 0 || seconds > 86400) return { error: '输入大于 0、最多 86400 秒，可保留三位小数' }
    return { value: Math.round(seconds * 1000) }
  }
  if (field === 'releaseDate' && value) {
    if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(value)) return { error: '格式为 YYYY、YYYY-MM 或 YYYY-MM-DD' }
    const day = value.length === 4 ? value + '-01-01' : value.length === 7 ? value + '-01' : value
    const parsed = new Date(day + 'T00:00:00Z')
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) return { error: '日期不存在' }
  } else if (Array.from(value).length > 500) return { error: '文本长度超出限制' }
  return { value: value || null }
}

export function InlineMetadataField({ field, values, edit, id, disabled, onEdit, onInput, onCommit }: {
  field: EditableReviewField
  values: Values
  edit: InlineEdit | null
  id: string
  disabled: boolean
  onEdit: (field: EditableReviewField) => void
  onInput: (text: string) => void
  onCommit: (returnFocus: boolean) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const editing = edit?.field === field
  const label = `编辑${fieldNames[field]}`
  useEffect(() => {
    if (!editing) return
    input.current?.focus()
    input.current?.select()
  }, [editing])

  if (editing) return <div className="grid min-w-0 gap-1">
    <TextInput ref={input} id={id + '-input'} aria-label={label} aria-invalid={!!edit.error}
      aria-describedby={edit.error ? id + '-error' : undefined} status={edit.error ? 'error' : undefined}
      inputMode={field === 'durationMs' ? 'decimal' : undefined} value={edit.text} disabled={disabled}
      placeholder={field === 'artists' || field === 'aliases' ? '多项用顿号分隔' : field === 'durationMs' ? '秒' : undefined}
      className="min-h-9 w-full px-2.5 text-base sm:text-sm"
      onChange={event => onInput(event.target.value)} onBlur={() => onCommit(false)}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
        event.preventDefault()
        onCommit(true)
      }} />
    {edit.error && <p role="alert" id={id + '-error'} className="text-xs text-destructive wrap-anywhere">{edit.error}</p>}
  </div>

  return <Button id={id} type="button" variant="ghost" disabled={disabled} aria-label={label} aria-describedby={id + '-value'}
    className="h-auto min-h-9 w-full justify-between gap-1 px-0 py-1.5 text-start font-normal whitespace-normal [@media(pointer:coarse)]:min-h-11"
    onClick={() => onEdit(field)}>
    <span id={id + '-value'} className="min-w-0 wrap-anywhere">{display(values, field)}</span>
    <span className="sv-review-edit-label shrink-0 text-xs font-medium text-muted-foreground" aria-hidden="true">编辑</span>
  </Button>
}
