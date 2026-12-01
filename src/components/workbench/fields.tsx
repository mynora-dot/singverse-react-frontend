import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export const fieldClass = 'sv-field w-full min-w-0'

type TextInputProps = Omit<ComponentProps<'input'>, 'size' | 'prefix'> & {
  size?: 'small' | 'middle' | 'large' | number
  variant?: 'borderless'
  prefix?: ReactNode
  status?: 'error' | 'warning'
}

export function TextInput({ className, size, variant, prefix, status, ...props }: TextInputProps) {
  const scale = typeof size === 'string' ? size : undefined
  const input = <input aria-invalid={status === 'error' || undefined} {...props} size={typeof size === 'number' ? size : undefined}
    className={cn('sv-text-input', prefix == null && className)} data-size={scale}
    data-variant={prefix == null ? variant : 'borderless'} data-status={status} />
  if (prefix == null) return input
  return <span className={cn('sv-input-affix sv-field', className)} data-size={scale} data-status={status}>{prefix}{input}</span>
}

export function TextArea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea {...props} className={cn('sv-text-area', className)} />
}

export function WorkbenchForm({ className, ...props }: ComponentProps<'form'>) {
  return <form {...props} className={cn('sv-workbench-form', className)} />
}

export function FormField({ className, htmlFor, error, label, extra, children, ...props }: ComponentProps<'div'> & {
  htmlFor?: string
  label?: ReactNode
  error?: string
  extra?: ReactNode
}) {
  return <div {...props} className={cn('sv-form-field', className)}>
    {label && <label htmlFor={htmlFor}>{label}</label>}
    {children}
    {error && <p role="alert" id={htmlFor && `${htmlFor}-error`} className="text-xs font-medium text-destructive">{error}</p>}
    {extra && <div className="text-[11px] leading-relaxed text-muted-foreground/75">{extra}</div>}
  </div>
}
