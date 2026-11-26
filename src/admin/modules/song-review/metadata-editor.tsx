import { useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useConfirmation } from '@/components/use-confirmation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { fieldClass } from '../../password-recovery'
import { display } from './review-values'
import { editableReviewFields, type Values } from './single-types'
import { fieldNames } from './types'

type Field = (typeof editableReviewFields)[number]
const panels = [{ id: 'fields', name: '字段对比与编辑' }, { id: 'cover', name: '封面' }] as const
type Panel = (typeof panels)[number]['id']

function initialInputs(draft: Values) {
  return Object.fromEntries(editableReviewFields.map(field => {
    const value = draft[field]
    const text = Array.isArray(value) ? value.join('、') : field === 'durationMs' && value ? String(Number(value) / 1000) : String(value ?? '')
    return [field, text]
  })) as Record<Field, string>
}

export function MetadataEditor({ draft, before, candidate, onClose, onSave, onCover }: {
  draft: Values; before: Values; candidate?: Values; onClose: () => void; onSave: (values: Values) => void; onCover: () => void
}) {
  const [baseline] = useState(() => initialInputs(draft))
  const [inputs, setInputs] = useState(baseline)
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [panel, setPanel] = useState<Panel>('fields')
  const tabId = useId()
  const { confirm, dialog } = useConfirmation()

  function switchPanel(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 'fields' : event.key === 'End' ? 'cover' : panel === 'fields' ? 'cover' : 'fields'
    setPanel(next)
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-edit-tab="${next}"]`)?.focus()
  }

  async function close() {
    if (editableReviewFields.some(field => inputs[field] !== baseline[field]) && !await confirm({
      title: '有未保存的编辑',
      text: '关闭将放弃尚未保存到审核草稿的编辑。',
      accept: '放弃编辑',
      cancel: '继续编辑',
    })) return
    onClose()
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = { ...draft }
    const invalid: typeof errors = {}
    for (const field of editableReviewFields) {
      const value = inputs[field].trim()
      if (/[\x00-\x1f\x7f]/.test(value)) invalid[field] = '不能包含控制字符'
      if (field === 'artists' || field === 'aliases') {
        const list = [...new Set(value.split('、').map(item => item.trim()).filter(Boolean))]
        if (list.length > 20 || list.some(item => item.length > 200)) invalid[field] = '最多 20 项，每项不超过 200 字符'
        values[field] = list
      } else if (field === 'durationMs') {
        if (value && (!/^\d+(\.\d{1,3})?$/.test(value) || Number(value) <= 0 || Number(value) > 86400)) invalid[field] = '输入大于 0、最多 86400 秒，可保留三位小数'
        values[field] = value ? Math.round(Number(value) * 1000) : null
      } else {
        if (value.length > (field === 'releaseDate' ? 10 : 500)) invalid[field] = '文本长度超出限制'
        if (field === 'releaseDate' && value) {
          if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(value)) invalid[field] = '格式为 YYYY、YYYY-MM 或 YYYY-MM-DD'
          else {
            const date = value.length === 4 ? `${value}-01-01` : value.length === 7 ? `${value}-01` : value
            const parsed = new Date(`${date}T00:00:00Z`)
            if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) invalid[field] = '日期不存在'
          }
        }
        values[field] = value || null
      }
    }
    setErrors(invalid)
    if (Object.keys(invalid).length) setPanel('fields')
    else onSave(values)
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) void close() }}>
      <DialogContent className="max-w-3xl grid-rows-[auto_minmax(0,1fr)]" onPointerDownOutside={event => event.preventDefault()}>
        <DialogHeader><DialogTitle>预览与编辑歌曲资料</DialogTitle><DialogDescription>保存后更新审核草稿，确认应用后才更新曲库。</DialogDescription></DialogHeader>
        <form className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-3" onSubmit={save}>
          <div className="flex flex-wrap gap-2 border-b border-border pb-2" role="tablist" aria-label="编辑歌曲资料" onKeyDown={switchPanel}>
            {panels.map(({ id, name }) => (
              <Button key={id} type="button" role="tab" variant={panel === id ? 'secondary' : 'ghost'}
                id={`${tabId}-${id}-tab`} data-edit-tab={id} aria-controls={`${tabId}-${id}`} aria-selected={panel === id}
                tabIndex={panel === id ? 0 : -1} onClick={() => setPanel(id)}>{name}</Button>
            ))}
          </div>
          <div className="grid min-h-0">
            <section className="min-h-0 overflow-y-auto overscroll-contain" hidden={panel !== 'fields'} role="tabpanel" id={`${tabId}-fields`} aria-labelledby={`${tabId}-fields-tab`}>
              <div className="grid gap-3 p-1">
                {editableReviewFields.map(field => (
                  <div key={field} className="grid items-start gap-2 border-b border-border pb-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)]">
                    <div><label className="font-medium" htmlFor={`edit-review-${field}`}>{fieldNames[field]}</label><p className="text-xs text-muted-foreground wrap-anywhere">当前 {display(before, field)}</p></div>
                    <p className="text-xs text-muted-foreground wrap-anywhere">{candidate ? `平台 ${display(candidate, field)}` : '无平台候选'}</p>
                    <div>
                      <input className={fieldClass} id={`edit-review-${field}`} aria-label={`编辑${fieldNames[field]}`} aria-invalid={!!errors[field]} value={inputs[field]}
                        placeholder={field === 'durationMs' ? '秒，支持三位小数' : field === 'artists' || field === 'aliases' ? '多项用顿号分隔' : field === 'releaseDate' ? 'YYYY-MM-DD，可只填年或月份' : '留空保留当前值'}
                        maxLength={field === 'artists' || field === 'aliases' ? 4100 : 500}
                        onChange={event => setInputs({ ...inputs, [field]: event.target.value })} />
                      {errors[field] && <p className="pt-1 text-xs text-destructive" role="alert">{errors[field]}</p>}
                    </div>
                  </div>
                ))}
              </div>
            </section>
            <section className="min-h-0 overflow-y-auto p-1" hidden={panel !== 'cover'} role="tabpanel" id={`${tabId}-cover`} aria-labelledby={`${tabId}-cover-tab`}>
              <Button type="button" variant="outline" onClick={onCover}>选择或上传封面</Button>
            </section>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => close()}>取消编辑</Button><Button type="submit">保存编辑到草稿</Button>
          </div>
        </form>
        {dialog}
      </DialogContent>
    </Dialog>
  )
}
