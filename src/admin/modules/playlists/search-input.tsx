import { useRef, type RefObject } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { fieldClass } from './presentation'
import { TextInput } from '@/components/workbench/fields'

export function CollectionSearchInput({ label, placeholder, value, onChange, onClear, className, inputRef }: {
  label: string; placeholder: string; value: string; onChange: (value: string) => void; onClear: () => void
  className?: string; inputRef?: RefObject<HTMLInputElement | null>
}) {
  const ownInput = useRef<HTMLInputElement>(null)
  const input = inputRef ?? ownInput
  return <div className={cn('relative min-w-0', className)}>
    <TextInput ref={input} type="search" maxLength={200} aria-label={label} placeholder={placeholder} value={value}
      className={cn(fieldClass, 'w-full pr-11 [&::-webkit-search-cancel-button]:hidden')} onChange={event => onChange(event.target.value)} />
    {value && <Button type="button" variant="ghost" size="icon" className="absolute right-0 top-0 size-11" aria-label="清除搜索"
      onClick={() => { onClear(); input.current?.focus() }}><X aria-hidden="true" /></Button>}
  </div>
}
