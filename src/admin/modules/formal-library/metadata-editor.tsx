import { ImagePlus, PictureInPicture } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { requestId } from '@/lib/request-id'
import { cn } from '@/lib/utils'
import { formalArtists, formalLibrary, formalStateLabel, formalTitle, isFormalRevisionConflict, type FieldOperation, type FormalDocument } from './api'
import { assetId, assetUrl, ErrorAlert, field, FormalDialog, problem } from './shared'

const labels = {
  title: '名称', artists: '演唱署名', aliases: '别名', album: '发行名称', releaseDate: '发行日期',
  referenceDurationMs: '曲目参考时长（毫秒）', kind: '版本类型', languages: '语言',
  timelineDurationMs: '版本时间轴（毫秒）', lyrics: '歌词资料', cover: '封面',
}
type MetadataField = keyof typeof labels
type Group = { title: string; fields: MetadataField[] }
type Choice = 'KEEP' | FieldOperation['op']
const coverGroup: Group = { title: '封面', fields: ['cover'] }
const songGroups: Group[] = [
  { title: '歌曲识别', fields: ['title', 'artists', 'aliases'] },
  { title: '发行与时长', fields: ['album', 'releaseDate', 'referenceDurationMs'] },
  coverGroup,
]
const versionGroups: Group[] = [
  { title: '版本识别', fields: ['title', 'artists', 'kind', 'languages'] },
  { title: '时间轴与歌词', fields: ['timelineDurationMs', 'lyrics'] },
  coverGroup,
]

function initialValue(document: FormalDocument, name: MetadataField) {
  const value = document.fields[name]
  if (name === 'cover') return assetId(value)
  if (Array.isArray(value)) return value.join('、')
  if (value == null) return ''
  return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value)
}

function toOperation(name: MetadataField, choice: Choice, current: string): FieldOperation[] {
  if (choice === 'KEEP') return []
  if (choice !== 'SET') return [{ field: name, op: choice }]
  let value: unknown = current
  if (['artists', 'aliases', 'languages'].includes(name)) value = current.split('、').map(item => item.trim()).filter(Boolean)
  else if (name.endsWith('Ms')) {
    if (!/^\d+$/.test(current) || !Number.isSafeInteger(Number(current))) throw new Error('时长请输入整数毫秒')
    value = Number(current)
  } else if (name === 'cover') {
    if (!current) throw new Error('请先选择封面')
    value = { assetId: current }
  } else if (name === 'lyrics') {
    try { value = JSON.parse(current) }
    catch { throw new Error('歌词资料请输入有效的 JSON') }
  } else if (!current.trim()) throw new Error('确认值不能为空。需要移除内容时请选择“明确清空”。')
  return [{ field: name, op: choice, value }]
}

export function FormalMetadataEditor({ document, onClose, onReloaded, onSaved }: {
  document: FormalDocument
  onClose: () => void
  onReloaded: (next: FormalDocument) => void
  onSaved: (next: FormalDocument) => void
}) {
  const version = document.type === 'VARIANT'
  const groups = version ? versionGroups : songGroups
  const names = groups.flatMap(group => group.fields)
  const [values, setValues] = useState<Partial<Record<MetadataField, string>>>(() => Object.fromEntries(names.map(name => [name, initialValue(document, name)])))
  const [choices, setChoices] = useState<Partial<Record<MetadataField, Choice>>>({})
  const [activity, setActivity] = useState<'save' | 'cover' | 'reload' | null>(null)
  const [conflict, setConflict] = useState(false)
  const [reloaded, setReloaded] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const controller = useRef<AbortController | null>(null)
  const attempt = useRef<{ body: string; id: string } | null>(null)
  const coverInput = useRef<HTMLInputElement>(null)
  const busy = activity !== null
  const changed = names.filter(name => choices[name] && choices[name] !== 'KEEP')

  useEffect(() => () => controller.current?.abort(), [])

  function type(name: MetadataField, value: string) {
    setValues(current => ({ ...current, [name]: value }))
    setChoices(current => ({ ...current, [name]: 'SET' }))
  }
  async function save() {
    if (controller.current || conflict || !changed.length) return
    const current = new AbortController()
    controller.current = current
    setActivity('save')
    setError('')
    try {
      const operations = changed.flatMap(name => toOperation(name, choices[name] ?? 'KEEP', values[name] ?? ''))
      const body = JSON.stringify({ revision: document.revision, operations })
      if (attempt.current?.body !== body) attempt.current = { body, id: requestId() }
      const result = await formalLibrary.update(document, operations, undefined, attempt.current.id)
      if (!current.signal.aborted) onSaved(result)
    } catch (reason) {
      if (current.signal.aborted) return
      setError(problem(reason, '保存失败'))
      if (isFormalRevisionConflict(reason)) {
        setConflict(true)
        setReloaded(false)
      }
    }
    finally { controller.current = null; if (!current.signal.aborted) setActivity(null) }
  }
  async function reload() {
    if (controller.current || !conflict) return
    const current = new AbortController()
    controller.current = current
    setActivity('reload')
    setError('')
    try {
      const { document: latest } = await formalLibrary.detail(document.id, 0, current.signal)
      if (current.signal.aborted) return
      setValues(values => Object.fromEntries(names.map(name => [name, changed.includes(name) ? values[name] : initialValue(latest, name)])))
      onReloaded(latest)
      setConflict(false)
      setReloaded(true)
    } catch (reason) { if (!current.signal.aborted) setError(problem(reason, '最新资料读取失败')) }
    finally { controller.current = null; if (!current.signal.aborted) setActivity(null) }
  }
  async function upload(file?: File) {
    if (!file || controller.current) return
    setNotice('')
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 32 * 1024 * 1024) {
      setError('请选择 32 MiB 以内的 JPEG / PNG')
      return
    }
    const current = new AbortController()
    controller.current = current
    setActivity('cover')
    setError('')
    try {
      const result = await formalLibrary.uploadAsset(file, current.signal)
      if (!current.signal.aborted) {
        type('cover', result.id)
        setNotice('原图已保存，确认资料后采用')
      }
    } catch (reason) { if (!current.signal.aborted) setError(problem(reason, '附件保存失败')) }
    finally { controller.current = null; if (!current.signal.aborted) setActivity(null) }
  }

  return <FormalDialog title={version ? '订正版本资料' : '订正正式资料'} description={formalTitle(document) + (version ? '' : ' / ' + formalArtists(document))}
    visibleDescription className="sm:max-w-[794px]" busy={busy} onClose={onClose}>
    <div className="grid gap-4">
      {groups.map(group => (
        <section key={group.title} className="grid gap-3 rounded-lg border border-border p-3" aria-label={group.title}>
          <h3 className="font-semibold">{group.title}</h3>
          {group.fields.map(name => {
            const choice = choices[name] ?? 'KEEP'
            const disabled = busy || choice === 'CLEAR' || choice === 'RESET'
            const label = labels[name]
            const savedValue = reloaded && choice !== 'KEEP' ? initialValue(document, name) : ''
            return <div key={name} className="grid min-w-0 items-start gap-2 border-t border-border pt-3 sm:grid-cols-[minmax(9rem,0.75fr)_minmax(0,1.4fr)_minmax(9rem,0.75fr)]">
              <div className="grid gap-0.5 text-sm">
                {name !== 'cover' ? <label htmlFor={`formal-${name}`}>{label}</label> : <span>{version ? '版本封面' : '歌曲封面'}</span>}
                <small id={`formal-source-${name}`} className="text-muted-foreground">{formalStateLabel(document.states[name])}</small>
              </div>
              {name === 'cover' ? <div className="flex flex-wrap items-center gap-2">
                {values.cover && choice !== 'CLEAR' ? <img className="size-16 rounded-md object-cover" alt="封面预览" src={assetUrl(values.cover)} />
                  : <span role="img" aria-label="暂无封面" className="grid size-16 place-items-center rounded-md bg-muted text-muted-foreground"><PictureInPicture aria-hidden="true" /></span>}
                <div className="grid gap-1">
                  <input ref={coverInput} type="file" accept="image/jpeg,image/png" aria-label="上传正式封面原图" hidden disabled={busy}
                    onChange={event => { void upload(event.currentTarget.files?.[0]); event.currentTarget.value = '' }} />
                  <Button variant="outline" size="sm" aria-describedby="formal-cover-help" disabled={busy} onClick={() => coverInput.current?.click()}>
                    <ImagePlus aria-hidden="true" />{activity === 'cover' ? '正在上传…' : '选择封面'}
                  </Button>
                  <small id="formal-cover-help" className="text-muted-foreground">JPEG / PNG，最大 32 MiB</small>
                </div>
              </div>
                : name === 'lyrics' ? <textarea className={cn(field, 'w-full py-2 font-mono')} id={`formal-${name}`} aria-describedby={`formal-source-${name}`} disabled={disabled} rows={5}
                  value={values[name] ?? ''} onChange={event => type(name, event.target.value)} />
                  : <input className={cn(field, 'w-full')} id={`formal-${name}`} aria-describedby={`formal-source-${name}`} disabled={disabled}
                    inputMode={name.endsWith('Ms') ? 'numeric' : undefined} value={values[name] ?? ''} onChange={event => type(name, event.target.value)} />}
              <select className={cn(field, 'w-full', choice !== 'KEEP' && 'border-primary')} aria-label={label + '保存方式'} disabled={busy}
                value={choice} onChange={event => setChoices(current => ({ ...current, [name]: event.target.value as Choice }))}>
                <option value="KEEP">本次不修改</option>
                <option value="SET" disabled={name === 'cover' && !values.cover}>确认此值并保护</option>
                <option value="CLEAR">明确清空并保护</option>
                <option value="RESET">恢复自动采用</option>
              </select>
              {reloaded && choice !== 'KEEP' && <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground sm:col-span-3">
                <span className="shrink-0">当前保存值</span>
                {name === 'cover' && savedValue ? <img className="size-10 rounded-md object-cover" alt="当前保存的封面" src={assetUrl(savedValue)} />
                  : <span className="whitespace-pre-wrap wrap-anywhere">{savedValue || '空'}</span>}
              </p>}
            </div>
          })}
        </section>
      ))}
    </div>
    <ErrorAlert message={error} />
    {notice && <p role="status" className="text-sm text-primary">{notice}</p>}
    {reloaded && <p role="status" className="text-sm text-primary">已读取最新资料并保留草稿，请核对后保存。</p>}
    <footer className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-card py-2">
      <span className="mr-auto text-sm text-muted-foreground" aria-live="polite">本次待保存 {changed.length} 项</span>
      {conflict && <Button variant="outline" disabled={busy} onClick={() => void reload()}>{activity === 'reload' ? '正在读取最新资料…' : '读取最新资料'}</Button>}
      <Button variant="outline" disabled={busy} onClick={onClose}>取消</Button>
      <Button disabled={busy || conflict || !changed.length} onClick={() => void save()}>{activity === 'save' ? '正在保存…' : version ? '保存版本资料' : '保存正式资料'}</Button>
    </footer>
  </FormalDialog>
}
