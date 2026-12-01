import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import './rule-fields.css'

export const filenameFields = { artist: '歌手', title: '歌名', language: '语种', version: '版本', quality: '清晰度', code: '编号', extra: '附加' }
type Field = keyof typeof filenameFields
const fields = Object.keys(filenameFields) as Field[]
const fieldPattern = /\{([a-z]+)\}/g
const isField = (value: string): value is Field => Object.hasOwn(filenameFields, value)

export function fieldNames(expression: string) {
  return expression.replace(fieldPattern, (token, name: string) => isField(name) ? filenameFields[name] : token).trim()
}

export function FieldBlocks({ expression, regex, onRemove }: { expression: string; regex?: boolean; onRemove?: (field: Field) => void }) {
  const parts = regex ? [...expression.matchAll(/\(\?P?<([a-z]+)>/g)].map(([, name]) => `{${name}}`)
    : expression.split(/(\{[a-z]+\})/g).filter(Boolean)
  return <span className="sv-filename-blocks">
    {regex && <span className="sv-filename-token">正则</span>}
    {parts.map((part, index) => {
      const field = part.startsWith('{') && part.endsWith('}') ? part.slice(1, -1) : ''
      if (!isField(field)) return <code key={index} className="sv-filename-separator">{part.trim() || '空格'}</code>
      const label = filenameFields[field]
      return onRemove ? <button type="button" key={index} className="sv-filename-token" data-field={field} aria-label={'移除 ' + label}
        onClick={() => onRemove(field)}>{label}<X aria-hidden="true" /></button>
        : <span key={index} className="sv-filename-token" data-field={field}>{label}</span>
    })}
  </span>
}

const separators = [{ value: ' - ', label: '短横线' }, { value: ' ', label: '空格' }, { value: '_', label: '下划线' }]

export function FormatBuilder({ expression, onChange }: { expression: string; onChange: (value: string) => void }) {
  const [separator, setSeparator] = useState(separators[0].value)

  function remove(field: Field) {
    const token = `{${field}}`
    const start = expression.indexOf(token)
    if (start < 0) return
    const before = expression.slice(0, start)
    const after = expression.slice(start + token.length)
    const previous = before.lastIndexOf('}')
    const next = after.indexOf('{')
    onChange(previous >= 0 ? before.slice(0, previous + 1) + after : before + (next >= 0 ? after.slice(next) : after))
  }

  return <div className="grid gap-3">
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-2 text-sm font-medium">
        <span>格式预览</span>
        <Button type="button" variant="ghost" size="sm" disabled={!expression} onClick={() => onChange('')}>清空</Button>
      </div>
      <div className="sv-filename-builder-preview" aria-label="格式预览">
        {expression ? <FieldBlocks expression={expression} onRemove={remove} /> : <span className="text-xs text-muted-foreground">暂无字段</span>}
      </div>
    </div>
    <div className="grid gap-1.5 text-sm font-medium" role="group" aria-label="字段积木">
      <span>字段</span>
      <div className="flex flex-wrap gap-1.5">
        {fields.map(field => {
          const token = `{${field}}`
          return <button type="button" key={field} className="sv-filename-token" data-field={field} aria-label={'添加 ' + filenameFields[field]}
            disabled={expression.includes(token)} onClick={() => onChange(expression ? expression + separator + token : token)}>
            <Plus aria-hidden="true" />{filenameFields[field]}
          </button>
        })}
      </div>
    </div>
    <div className="grid gap-1.5 text-sm font-medium" role="group" aria-label="分隔符">
      <span>分隔符</span>
      <div className="flex flex-wrap gap-1.5">
        {separators.map(({ value, label }) => <Button key={value} type="button" size="sm" variant={separator === value ? 'secondary' : 'outline'}
          aria-pressed={separator === value} onClick={() => {
            setSeparator(value)
            onChange(expression.replace(/\}[^{}]*(?=\{[a-z]+\})/g, '}' + value))
          }}>{label}</Button>)}
      </div>
    </div>
  </div>
}
