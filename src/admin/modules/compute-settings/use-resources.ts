import { useEffect, useRef, useState } from 'react'
import { authRequest } from '@/lib/auth'
import { useVisiblePolling } from '../../use-visible-polling'
import { base, type Node } from '../audio-processing/api'
import { failure, nodeWorking } from '../audio-processing/presentation'
import type { HardwareSettingsValue } from './hardware'

const hardwareEndpoint = '/api/v1/transcoding/hardware-settings'

export function useComputeResources(videoEnabled: boolean, audioEnabled: boolean) {
  const [node, setNode] = useState<Node>()
  const [hardware, setHardware] = useState<HardwareSettingsValue>()
  const [nodeError, setNodeError] = useState('')
  const [hardwareError, setHardwareError] = useState('')
  const [actionError, setActionError] = useState('')
  const [nodeLoading, setNodeLoading] = useState(audioEnabled)
  const [hardwareLoading, setHardwareLoading] = useState(videoEnabled || audioEnabled)
  const [busy, setBusy] = useState(false)
  const active = useRef(true)
  const pending = useRef(false)
  const nodeRequest = useRef<Promise<void>>(undefined)
  const turns = useRef({ node: 0, hardware: 0 })

  async function reloadNode(refresh = false, afterCurrent = false, pollSignal?: AbortSignal): Promise<void> {
    // A queued poll must still belong to the visible page when the current read finishes.
    if (!audioEnabled || !active.current || (pollSignal && (pollSignal.aborted || document.hidden || pending.current))) return
    if (nodeRequest.current) {
      await nodeRequest.current
      if (refresh || afterCurrent) await reloadNode(refresh, afterCurrent, pollSignal)
      return
    }
    const turn = ++turns.current.node
    setNodeLoading(true)
    const request = (async () => {
      try {
        const value = await authRequest<Node>(`${base}/node${refresh ? '?refresh=true' : ''}`, 'GET', undefined, 60000)
        if (active.current && turn === turns.current.node) { setNode(value); setNodeError('') }
      } catch (cause) {
        if (active.current && turn === turns.current.node) setNodeError(failure(cause, '读取伴奏准备情况失败，请重试。'))
      } finally { if (active.current && turn === turns.current.node) setNodeLoading(false) }
    })()
    nodeRequest.current = request
    await request
    if (nodeRequest.current === request) nodeRequest.current = undefined
    if (active.current) scheduleNodePoll()
  }

  async function reloadHardware() {
    if (!videoEnabled && !audioEnabled) return
    const turn = ++turns.current.hardware
    setHardwareLoading(true)
    try {
      const value = await authRequest<HardwareSettingsValue>(hardwareEndpoint)
      if (active.current && turn === turns.current.hardware) { setHardware(value); setHardwareError('') }
    } catch (cause) {
      if (active.current && turn === turns.current.hardware) setHardwareError(failure(cause, '读取视频和共享策略失败，请重试。'))
    } finally { if (active.current && turn === turns.current.hardware) setHardwareLoading(false) }
  }
  function acceptHardware(value: HardwareSettingsValue) {
    turns.current.hardware++
    setHardware(value)
    setHardwareError('')
    setHardwareLoading(false)
  }
  useEffect(() => {
    active.current = true
    let mounted = true
    queueMicrotask(() => { if (mounted) void reloadHardware() })
    return () => { mounted = false; active.current = false; turns.current.hardware++; turns.current.node++ }
  }, [])
  const scheduleNodePoll = useVisiblePolling(async (signal, reason) => {
    await Promise.resolve()
    if (signal.aborted || pending.current || (reason === 'initial' && (node || nodeError))) return
    await reloadNode(false, reason === 'resume', signal)
  }, nodeWorking(node) ? 4000 : nodeError ? 10000 : 30000, audioEnabled ? 'compute-node' : undefined)

  async function run(task: () => Promise<unknown>, refresh = false, errorMessage?: string) {
    if (pending.current || !active.current) return
    pending.current = true
    setBusy(true)
    setActionError('')
    try {
      await task()
      if (active.current) await reloadNode(refresh, true)
    } catch (cause) { if (active.current) setActionError(errorMessage || failure(cause)) }
    finally {
      pending.current = false
      if (active.current) { setBusy(false); scheduleNodePoll() }
    }
  }

  async function saveFallback(enabled: boolean) {
    if (!hardware || pending.current || !active.current) return false
    pending.current = true
    setBusy(true)
    setActionError('')
    try {
      const value = await authRequest<HardwareSettingsValue>(hardwareEndpoint, 'POST', { backend: hardware.backend, revision: hardware.revision, cpuFallback: enabled }, 45000)
      if (!active.current) return false
      acceptHardware(value)
      await reloadNode(false, true)
      return true
    } catch (cause) {
      if (active.current) setActionError(failure(cause, '保存共享策略失败，请重新读取后重试。'))
      return false
    } finally {
      pending.current = false
      if (active.current) { setBusy(false); scheduleNodePoll() }
    }
  }
  return { node, hardware, nodeError, hardwareError, actionError, nodeLoading, hardwareLoading, busy, reloadNode, reloadHardware, acceptHardware, run, saveFallback, clearActionError: () => setActionError('') }
}
