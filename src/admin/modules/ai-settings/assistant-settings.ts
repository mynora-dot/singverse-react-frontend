import { useSyncExternalStore } from 'react'
import { ai } from './api'
import type { Feature } from './types'

let value: Feature | null = null
let generation = 0
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useAssistantSettings() {
  return useSyncExternalStore(subscribe, () => value)
}

export function updateAssistantSettings(next: Feature | null) {
  generation++
  value = next
  for (const listener of listeners) listener()
}

export async function loadAssistantSettings(signal?: AbortSignal) {
  const token = ++generation
  try {
    const features = await ai.features(signal)
    if (token === generation && !signal?.aborted) updateAssistantSettings(features.find(feature => feature.id === 'assistant') ?? null)
  } catch {
    if (token === generation && !signal?.aborted) updateAssistantSettings(null)
  }
}
