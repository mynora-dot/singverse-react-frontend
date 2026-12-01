import { Search, X } from 'lucide-react'
import { useRef, type FormEventHandler, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { TextInput } from '@/components/workbench/fields'
import { cn } from '@/lib/utils'

type SearchToolbarProps = {
  label: string
  searchLabel?: string
  placeholder?: string
  value: string
  onChange: (value: string) => void
  onSubmit: FormEventHandler<HTMLFormElement>
  submitLabel?: string | null
  clearLabel?: string
  clearVisible?: boolean
  onClear?: () => void
  disabled?: boolean
  submitDisabled?: boolean
  inputType?: 'search' | 'text'
  inputControls?: string
  maxLength?: number
  compact?: boolean
  inline?: boolean
  scope?: ReactNode
  filters?: ReactNode
  chips?: ReactNode
  className?: string
}

export function SearchToolbar({
  label, searchLabel = '页面搜索', placeholder, value, onChange, onSubmit, submitLabel = '搜索', clearLabel = '清除关键词', clearVisible = Boolean(value),
  onClear, disabled, submitDisabled, inputType = 'search', inputControls, maxLength, compact = false, inline = false, scope, filters, chips, className,
}: SearchToolbarProps) {
  const input = useRef<HTMLInputElement>(null)
  return <div data-slot="search-toolbar" className={cn('grid min-w-0 gap-2', inline && 'sv-inline-search-toolbar', className)}>
    <div data-slot="search-toolbar-row" className="relative flex min-w-0 items-center gap-2 sm:gap-3">
      <form role="search" aria-label={searchLabel} className={cn('sv-search-capsule flex min-w-0 items-center', inline ? 'sv-inline-search' : 'flex-1 p-1', compact && !inline && 'px-1 py-0.5')} onSubmit={onSubmit}>
        {scope}
        {inline && submitLabel && <Button type="submit" size="icon" variant="ghost" aria-label={submitLabel} title={submitLabel}
          disabled={disabled || submitDisabled}><Search aria-hidden="true" /></Button>}
        <label className={cn('flex min-w-0 flex-1 items-center gap-2 px-2 sm:px-3', scope && 'border-l border-border')}>
          {(!inline || !submitLabel) && <Search className="hidden size-4 shrink-0 text-muted-foreground min-[400px]:block" aria-hidden="true" />}
          <TextInput ref={input} type={inputType} variant="borderless" aria-label={label} aria-controls={inputControls} placeholder={placeholder} value={value} disabled={disabled} maxLength={maxLength}
            className={cn('w-full min-w-0 rounded-sm px-0 py-0 text-base !outline-none focus-visible:outline-none placeholder:text-xs sm:text-sm sm:placeholder:text-sm [&::-webkit-search-cancel-button]:hidden', compact || inline ? 'min-h-8' : 'min-h-9')}
            onChange={event => onChange(event.target.value)} />
        </label>
        {clearVisible && <Button type="button" variant="ghost" size="icon" className={cn('shrink-0 text-muted-foreground', compact && 'size-8 [@media(pointer:coarse)]:size-11')} disabled={disabled}
          aria-label={clearLabel} title={clearLabel} onClick={() => {
            input.current?.focus({ preventScroll: true })
            if (onClear) onClear()
            else onChange('')
          }}><X aria-hidden="true" /></Button>}
        {!inline && submitLabel && <Button type="submit" variant="ghost" size={compact ? 'sm' : 'default'} className={cn('px-2 text-muted-foreground hover:text-primary sm:px-4', compact && 'h-8 [@media(pointer:coarse)]:h-11')} disabled={disabled || submitDisabled}>{submitLabel}</Button>}
      </form>
      {filters}
    </div>
    {chips && <div role="group" aria-label="当前筛选条件" className="flex min-w-0 flex-wrap items-center gap-1.5">{chips}</div>}
  </div>
}

export function FilterChip({ children, dimension, onRemove, label }: { children: ReactNode; dimension?: string; onRemove: () => void; label: string }) {
  return <Button type="button" variant="ghost" size="sm" aria-label={`移除筛选 ${label}`} title={label} onClick={onRemove}
    data-dimension={dimension} className={cn('h-auto min-h-7 max-w-full gap-1.5 rounded-full border px-2.5 py-0.5 text-xs',
      dimension ? 'sv-song-tag' : 'border-[var(--border-subtle)] bg-secondary/70 text-foreground hover:bg-secondary')}>
    <span className="min-w-0 truncate">{children}</span><X className="size-3 opacity-75" aria-hidden="true" />
  </Button>
}
