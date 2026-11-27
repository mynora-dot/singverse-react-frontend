import { Minus, Plus } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, type PointerEvent } from 'react'
import { Button } from '@/components/ui/button'
import { fieldClass, TextInput } from '@/components/workbench/fields'

export function SettingNumberInput({ label, min, max, value, disabled, onChange }: {
  label: string; min: number; max: number; value: number; disabled: boolean; onChange: (value: number) => void
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const repeat = useRef<number>(undefined)
  const change = useRef(onChange)

  const stopStepping = useCallback(() => {
    window.clearTimeout(repeat.current)
    repeat.current = undefined
  }, [])

  useEffect(() => { change.current = onChange }, [onChange])
  useEffect(() => {
    window.addEventListener('blur', stopStepping)
    return () => {
      window.removeEventListener('blur', stopStepping)
      stopStepping()
    }
  }, [stopStepping])
  useEffect(() => { if (disabled) stopStepping() }, [disabled, stopStepping])

  const clamp = (number: number) => Math.min(max, Math.max(min, number))

  function step(direction: -1 | 1) {
    if (!input.current || input.current.disabled) return false
    const current = input.current.valueAsNumber
    const next = clamp((Number.isNaN(current) ? 0 : current) + direction)
    if (next === current) return false
    change.current(next)
    return true
  }

  function startStepping(event: PointerEvent<HTMLButtonElement>, direction: -1 | 1) {
    if (!event.isPrimary || event.button !== 0) return
    stopStepping()
    if (!step(direction)) return

    function repeatStep() {
      repeat.current = step(direction) ? window.setTimeout(repeatStep, 100) : undefined
    }
    repeat.current = window.setTimeout(repeatStep, 700)
  }

  function stopOutside(event: PointerEvent<HTMLButtonElement>) {
    if (repeat.current === undefined) return
    const { left, top, right, bottom } = event.currentTarget.getBoundingClientRect()
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) stopStepping()
  }

  return <div className="grid gap-1.5 text-sm">
    <label htmlFor={id}>{label}</label>
    <div className="flex max-w-52 items-center gap-1.5">
      <Button type="button" size="icon" variant="outline" className="shrink-0 touch-manipulation" aria-label={`减少${label}`}
        disabled={disabled || value <= min} onPointerDown={event => startStepping(event, -1)}
        onPointerUp={stopStepping} onPointerCancel={stopStepping} onPointerLeave={stopStepping}
        onLostPointerCapture={stopStepping} onPointerMove={stopOutside} onBlur={stopStepping}
        onClick={event => { if (!event.detail) step(-1) }}><Minus aria-hidden="true" /></Button>
      <TextInput ref={input} id={id} type="number" min={min} max={max} value={Number.isNaN(value) ? '' : value}
        className={fieldClass + ' min-w-0 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none'}
        disabled={disabled} required onChange={event => onChange(event.currentTarget.valueAsNumber)} onBlur={event => {
          const current = event.currentTarget.valueAsNumber
          const bounded = clamp(current)
          if (Number.isFinite(bounded) && bounded !== current) onChange(bounded)
        }} />
      <Button type="button" size="icon" variant="outline" className="shrink-0 touch-manipulation" aria-label={`增加${label}`}
        disabled={disabled || value >= max} onPointerDown={event => startStepping(event, 1)}
        onPointerUp={stopStepping} onPointerCancel={stopStepping} onPointerLeave={stopStepping}
        onLostPointerCapture={stopStepping} onPointerMove={stopOutside} onBlur={stopStepping}
        onClick={event => { if (!event.detail) step(1) }}><Plus aria-hidden="true" /></Button>
    </div>
  </div>
}
