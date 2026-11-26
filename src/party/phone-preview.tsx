import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

const presets = [
  { id: 'iqoo-z9-turbo-plus', label: 'iQOO Z9 Turbo+ · 20:9', height: 2800, width: 1260 },
  { id: '19.5-9', label: '19.5:9', height: 19.5, width: 9 },
  { id: '18-9', label: '18:9', height: 18, width: 9 },
  { id: '16-9', label: '16:9', height: 16, width: 9 },
  { id: '21-9', label: '21:9', height: 21, width: 9 },
]
const storageKey = 'singverse-party:phone-preview:v1'
type Ratio = { height: number; width: number }
type Preference = { preset: string; custom: Ratio }

function isPhoneRatio({ height, width }: Ratio) {
  const ratio = height / width
  return Number.isFinite(height) && Number.isFinite(width) && height > 0 && width > 0 && ratio >= 1 / 3 && ratio <= 3
}

function readPreference(): Preference {
  let saved: Partial<Preference> = {}
  try { saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {} }
  catch { /* Browser storage is optional. */ }
  return {
    preset: saved.preset === 'custom' || presets.some(option => option.id === saved.preset) ? saved.preset! : presets[0]!.id,
    custom: saved.custom && isPhoneRatio(saved.custom) ? saved.custom : { height: 20, width: 9 },
  }
}

export function PhonePreview({ enabled, dialogOpen, children }: { enabled: boolean; dialogOpen: boolean; children: ReactNode }) {
  const [preference, setPreference] = useState(readPreference)
  const { preset, custom } = preference
  const [customHeight, setCustomHeight] = useState(String(custom.height))
  const [customWidth, setCustomWidth] = useState(String(custom.width))
  const [ratioError, setRatioError] = useState(false)
  const [available, setAvailable] = useState({ width: 0, height: 0 })
  const stage = useRef<HTMLDivElement>(null)

  function savePreference(next: Preference) {
    setPreference(next)
    try { localStorage.setItem(storageKey, JSON.stringify(next)) }
    catch { /* Browser storage is optional. */ }
  }

  useLayoutEffect(() => {
    const host = stage.current
    if (!enabled || !host || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setAvailable({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [enabled])

  const aspect = preset === 'custom' ? custom : presets.find(option => option.id === preset) ?? presets[0]!
  const ratio = aspect.height / aspect.width
  const width = Math.max(400, 400 / ratio)
  const height = width * ratio
  const scale = Math.min(1, (available.width || window.innerWidth - 48) / width,
    (available.height || Math.max(1, window.innerHeight - 96)) / height)
  return <div className={enabled ? 'phone-preview' : undefined}>
    {enabled && <div className="phone-controls" inert={dialogOpen}>
      <label>手机比例
        <select value={preset} onChange={event => {
          setRatioError(false)
          savePreference({ preset: event.currentTarget.value, custom })
        }}>
          {presets.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
          <option value="custom">自定义</option>
        </select>
      </label>
      {preset === 'custom' && <form className="phone-ratio" noValidate onSubmit={event => {
        event.preventDefault()
        const next = { height: Number(customHeight), width: Number(customWidth) }
        setRatioError(!isPhoneRatio(next))
        if (isPhoneRatio(next)) savePreference({ preset, custom: next })
      }}>
        <label>高 <input value={customHeight} name="height" type="number" step="any" inputMode="decimal" aria-invalid={ratioError || undefined}
          onChange={event => { setRatioError(false); setCustomHeight(event.currentTarget.value) }} /></label>
        <label>宽 <input value={customWidth} name="width" type="number" step="any" inputMode="decimal" aria-invalid={ratioError || undefined}
          onChange={event => { setRatioError(false); setCustomWidth(event.currentTarget.value) }} /></label>
        <button type="submit" className="primary">应用</button>
      </form>}
      {ratioError && <p className="phone-ratio-error" role="alert">请输入正数，高宽比需在 1:3 到 3:1 之间。</p>}
    </div>}
    <div ref={stage} className={enabled ? 'phone-stage' : undefined}>
      <div className={enabled ? 'phone-device' : undefined} style={enabled ? { width: width * scale, height: height * scale } : undefined}>
        <div className={enabled ? 'phone-screen' : undefined} style={enabled ? { width, height, transform: `scale(${scale})` } : undefined}>
          {children}
        </div>
      </div>
    </div>
  </div>
}
