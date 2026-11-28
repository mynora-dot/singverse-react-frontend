import * as Primitive from '@radix-ui/react-slider'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import './media-controls.css'

type SliderProps = Omit<ComponentProps<typeof Primitive.Root>, 'children' | 'value' | 'defaultValue' | 'onChange' | 'onValueChange' | 'onValueCommit'> & {
  label: string
  valueText?: string
  value: number
  onChange?: (value: number) => void
  onCommit?: (value: number) => void
}

export function Slider({ label, valueText, className, value, onChange, onCommit, ...props }: SliderProps) {
  return <Primitive.Root {...props} data-slot="slider" className={cn('sv-slider', className)} value={[value]}
    onValueChange={([next]) => onChange?.(next)} onValueCommit={([next]) => onCommit?.(next)}>
    <Primitive.Track className="sv-slider-track"><Primitive.Range className="sv-slider-range" /></Primitive.Track>
    <Primitive.Thumb className="sv-slider-thumb" aria-label={label} aria-valuetext={valueText} />
  </Primitive.Root>
}
