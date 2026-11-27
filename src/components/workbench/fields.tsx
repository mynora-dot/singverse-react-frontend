import { Form, Input } from 'antd'
import { useCallback, type ComponentProps, type ComponentRef, type Ref } from 'react'
import { cn } from '@/lib/utils'

export const fieldClass = 'min-h-11 w-full rounded-md border border-border bg-card px-3 text-base'

type NativeControlProps<Control, Element> = Omit<Control, 'ref'> & { ref?: Ref<Element> }
type TextInputProps = NativeControlProps<ComponentProps<typeof Input>, HTMLInputElement>
type TextAreaProps = NativeControlProps<ComponentProps<typeof Input.TextArea>, HTMLTextAreaElement>

export function TextInput({ ref, className, ...props }: TextInputProps) {
  const setRef = useCallback((control: ComponentRef<typeof Input> | null) => {
    const input = control?.input ?? null
    if (typeof ref === 'function') return ref(input)
    if (ref) ref.current = input
  }, [ref])

  return <Input ref={ref ? setRef : undefined} className={cn('sv-text-input', className)} {...props} />
}

export function TextArea({ ref, className, ...props }: TextAreaProps) {
  const setRef = useCallback((control: ComponentRef<typeof Input.TextArea> | null) => {
    const textarea = control?.resizableTextArea?.textArea ?? null
    if (typeof ref === 'function') return ref(textarea)
    if (ref) ref.current = textarea
  }, [ref])

  return <Input.TextArea ref={ref ? setRef : undefined} className={cn('sv-text-area', className)} {...props} />
}

// The native form keeps browser validation, implicit submission and buttons using the form attribute.
export function WorkbenchForm({ children, className, ...props }: ComponentProps<'form'>) {
  return <form className={cn('sv-workbench-form', className)} {...props}>
    <Form component={false} layout="vertical" requiredMark={false}>{children}</Form>
  </form>
}

export function FormField({ className, htmlFor, error, ...props }: ComponentProps<typeof Form.Item> & { error?: string }) {
  return <Form.Item layout="vertical" htmlFor={htmlFor} className={cn('sv-form-field', className)}
    validateStatus={error ? 'error' : undefined} help={error ? <span id={htmlFor && `${htmlFor}-error`}>{error}</span> : undefined} {...props} />
}
