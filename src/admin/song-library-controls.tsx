import { Columns3, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

export function SongLibraryToolbar({ lenses, shortcuts, children }: { lenses?: ReactNode; shortcuts?: ReactNode; children: ReactNode }) {
  return <section className="sv-song-toolbar" aria-label="歌曲工具栏">
    <div className="sv-song-toolbar-start">{lenses}{shortcuts}</div>
    <div className="sv-song-toolbar-controls">{children}</div>
  </section>
}

export function SongResultCount({ loading, count, error, unit = '首' }: { loading: boolean; count?: number; error?: string; unit?: '首' | '个文件' }) {
  return <p role="status" className="sv-song-toolbar-result">
    {loading ? <><LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />正在读取曲库…</>
      : error ? '读取失败' : <>共 <span className="tabular-nums">{(count ?? 0).toLocaleString('zh-CN')}</span> {unit}</>}
  </p>
}

interface ColumnMenuProps<Column extends string> {
  columns: readonly { id: Column; name: string }[]
  visible: Column[]
  defaults: Column[]
  onChange: (columns: Column[]) => void
  compact: boolean
  onCompactChange: (compact: boolean) => void
}

export function SongColumnsMenu<Column extends string>({ columns, visible, defaults, onChange, compact, onCompactChange }: ColumnMenuProps<Column>) {
  const menu = useRef<HTMLDetailsElement>(null)
  const trigger = useRef<HTMLElement>(null)
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      const current = menu.current
      if (current?.open && event.target instanceof Node && !current.contains(event.target)) current.open = false
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [])

  return <details ref={menu} className="sv-song-columns" onKeyDown={event => {
    if (event.key !== 'Escape' || !event.currentTarget.open) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.open = false
    trigger.current?.focus()
  }}>
    <summary ref={trigger} className="sv-song-tool-button sv-song-columns-trigger" aria-label="显示内容" title="显示内容">
      <Columns3 className="size-4 shrink-0" aria-hidden="true" /><span>显示内容</span>
    </summary>
    <div className="sv-song-columns-menu">
      <label className="flex min-h-11 cursor-pointer items-center gap-2 border-b border-border px-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={compact} onChange={event => onCompactChange(event.target.checked)} />紧凑显示
      </label>
      {columns.map(column => <label key={column.id} className="flex min-h-11 cursor-pointer items-center gap-2 px-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={visible.includes(column.id)}
          onChange={event => onChange(event.target.checked ? [...visible, column.id] : visible.filter(id => id !== column.id))} />{column.name}
      </label>)}
      <Button type="button" variant="ghost" size="sm" onClick={() => onChange(defaults)}>恢复默认选择</Button>
    </div>
  </details>
}
