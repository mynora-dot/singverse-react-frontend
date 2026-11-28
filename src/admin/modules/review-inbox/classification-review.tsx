import { useEffect, useRef, useState } from 'react'
import { ApiError } from '@/lib/auth'
import { requestId } from '@/lib/request-id'
import { classification } from '../classification/api'
import type { Dimension, Item, Tag } from '../classification/types'
import { ReviewDialog } from '../classification/views'
import type { ClassificationReview } from './data'

function dimensions(item: Item) {
  return Object.keys(item.suggestion?.dimensions ?? {}) as Dimension[]
}
function canApply(item: Item, dimension: Dimension) {
  return !!item.suggestion?.dimensions[dimension]?.length && !item.current.dimensions[dimension]?.locked
}

export function InboxClassificationReview({ review, tags, onClose, onChanged }: {
  review: ClassificationReview; tags: Tag[]; onClose: () => void; onChanged: () => void
}) {
  const [item, setItem] = useState(review.item)
  const [selected, setSelected] = useState(() => dimensions(item).filter(dimension => canApply(item, dimension)))
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [reloaded, setReloaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const write = useRef(false)
  const active = useRef(false)
  const reading = useRef<AbortController>(null)
  const attempts = useRef(new Map<string, string>())
  useEffect(() => {
    active.current = true
    return () => { active.current = false; reading.current?.abort() }
  }, [])

  async function reload() {
    if (write.current) return
    const request = new AbortController()
    reading.current = request
    const { signal } = request
    setBusy(true)
    try {
      for (let page = 0; !signal.aborted; page++) {
        const task = await classification.task(review.taskId, page, 'REVIEW', signal)
        if (signal.aborted) return
        const latest = task.items.find(candidate => candidate.id === item.id && candidate.status === 'REVIEW')
        if (latest) {
          setItem(latest)
          setSelected(previous => previous.filter(dimension => canApply(latest, dimension)))
          setStale(false)
          setReloaded(true)
          setError('')
          return
        }
        if (!task.items.length || (page + 1) * task.size >= task.totalElements) break
      }
      if (!signal.aborted) { onChanged(); onClose() }
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : '读取分类失败')
    } finally {
      if (reading.current === request) reading.current = null
      if (!signal.aborted) setBusy(false)
    }
  }

  async function save() {
    if (write.current || busy || stale || !selected.length) return
    const key = JSON.stringify([item.current.revision, selected])
    const token = attempts.current.get(key) ?? requestId()
    attempts.current.set(key, token)
    write.current = true
    setBusy(true)
    setError('')
    try {
      await classification.apply(review.taskId, item.id, token, item.current.revision, selected)
      if (active.current) { onChanged(); onClose() }
    } catch (reason) {
      if (!active.current) return
      if (reason instanceof ApiError && reason.status === 409) {
        attempts.current.delete(key)
        setStale(true)
        setReloaded(false)
      }
      setError(reason instanceof Error ? reason.message : '保存分类失败')
    } finally {
      write.current = false
      if (active.current) setBusy(false)
    }
  }

  return <ReviewDialog item={item} tags={tags} visible={dimensions(item)} selected={selected} busy={busy} error={error}
    reload={stale ? () => void reload() : undefined} reloaded={reloaded}
    onToggle={(dimension, checked) => setSelected(previous => checked ? [...new Set([...previous, dimension])] : previous.filter(value => value !== dimension))}
    onClose={() => { if (!busy) onClose() }} onSave={() => void save()} />
}
