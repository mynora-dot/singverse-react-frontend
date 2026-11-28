import { audioWorkbench } from '../audio-processing/workbench-api'
import type { AudioRow } from '../audio-processing/api'
import { backgroundTasks } from '../background-tasks/api'
import { classification } from '../classification/api'
import type { Item, Task } from '../classification/types'
import { formalLibrary, type DifferenceItem, type FormalDocument } from '../formal-library/api'
import { defaultFilters, metadataBatches, type MetadataItem } from '../metadata-batches/api'

export type MetadataReview = { kind: 'metadata'; batchId: string; threshold: number; item: MetadataItem }
export type ClassificationReview = { kind: 'classification'; taskId: string; model: string; item: Item }
export type AudioReview = { kind: 'audio'; song: AudioRow }
export type FormalReview = { kind: 'formal'; document: FormalDocument; differences: DifferenceItem[] }
export type Review = MetadataReview | ClassificationReview | AudioReview | FormalReview
export type ReviewGroup<T extends Review = Review> = { rows: T[]; total: number; more?: boolean }

async function metadataHistory(signal: AbortSignal) {
  const result = new Map<string, number>()
  for (let page = 0; !signal.aborted; page++) {
    const snapshot = await backgroundTasks.list({ view: 'ALL', page, size: 100, type: 'METADATA', status: '', q: '' }, signal)
    for (const task of snapshot.items) {
      const count = Math.max(Number(task.statistics.review ?? 0), task.childrenCounts.review ?? 0)
      if (task.businessId && count > 0) result.set(task.businessId, count)
    }
    if (!snapshot.items.length || (page + 1) * 100 >= snapshot.totalElements) break
  }
  return result
}

export async function readMetadataReview(limit: number, signal: AbortSignal): Promise<ReviewGroup<MetadataReview>> {
  const [latest, history] = await Promise.all([metadataBatches.latest(signal), metadataHistory(signal)])
  const batches = new Map<string, number>()
  if (latest?.id && latest.review > 0) batches.set(latest.id, latest.review)
  for (const [id, count] of history) if (id !== latest?.id) batches.set(id, count)
  const rows: MetadataReview[] = []
  for (const [id] of batches) {
    if (rows.length >= limit) break
    for (let page = 0; !signal.aborted && rows.length < limit; page++) {
      const batch = await metadataBatches.get(id, { ...defaultFilters, status: 'REVIEW', sort: 'SCORE_DESC', page }, signal)
      batches.set(id, batch.totalElements)
      rows.push(...batch.items.slice(0, limit - rows.length).map(item => ({ kind: 'metadata' as const, batchId: id, threshold: batch.threshold, item })))
      if (!batch.items.length || (page + 1) * batch.size >= batch.totalElements) break
    }
  }
  return { rows, total: [...batches.values()].reduce((sum, count) => sum + count, 0) }
}

export async function readClassificationReview(limit: number, signal: AbortSignal): Promise<ReviewGroup<ClassificationReview>> {
  const tasks = new Map<string, Task>()
  for (let page = 0; !signal.aborted; page++) {
    const slice = await classification.tasks(page, signal)
    for (const task of slice) if (task.counts.REVIEW > 0) tasks.set(task.id, task)
    if (slice.length < 20) break
  }
  const rows: ClassificationReview[] = []
  const counts = new Map([...tasks.values()].map(task => [task.id, task.counts.REVIEW]))
  for (const [id, task] of tasks) {
    if (rows.length >= limit) break
    for (let page = 0; !signal.aborted && rows.length < limit; page++) {
      const result = await classification.task(id, page, 'REVIEW', signal)
      counts.set(id, result.totalElements)
      rows.push(...result.items.slice(0, limit - rows.length).map(item => ({ kind: 'classification' as const, taskId: id, model: task.model, item })))
      if (!result.items.length || (page + 1) * result.size >= result.totalElements) break
    }
  }
  return { rows, total: [...counts.values()].reduce((sum, count) => sum + count, 0) }
}

export async function readAudioReview(limit: number, signal: AbortSignal): Promise<ReviewGroup<AudioReview>> {
  const filter = { title: '', artist: '', sourceId: '', streams: '', state: 'UNCONFIRMED', songId: '' }
  const size = Math.min(limit, 100)
  const rows: AudioReview[] = []
  let total = 0
  for (let page = 0; !signal.aborted && rows.length < limit; page++) {
    const result = await audioWorkbench.songs(filter, page, size, signal)
    total = result.totalElements
    rows.push(...result.items.slice(0, limit - rows.length).map(song => ({ kind: 'audio' as const, song })))
    if (!result.items.length || (page + 1) * size >= total) break
  }
  return { rows, total }
}

export async function readFormalReviewPage(page: number, signal: AbortSignal) {
  const catalog = await formalLibrary.list('', page, '', signal)
  const rows: FormalReview[] = []
  for (let index = 0; index < catalog.items.length && !signal.aborted; index += 5) {
    const results = await Promise.all(catalog.items.slice(index, index + 5).map(async document => {
      const { items } = await formalLibrary.differences(document.id, signal)
      return { kind: 'formal' as const, document, differences: items }
    }))
    rows.push(...results.filter(row => row.differences.length))
  }
  return { rows, nextPage: page + 1, scanned: Math.min(page * 20 + catalog.items.length, catalog.totalElements), catalogTotal: catalog.totalElements }
}
