import { ApiError, authRequest } from '@/lib/auth'

import { backgroundTasks } from '../background-tasks/api'
import { metadataBatches } from '../metadata-batches/api'
import type { MetadataSettings } from '../song-review/types'
export type { MetadataSettings, MusicProvider } from '../song-review/types'
export { metadataDefaults, providerNames } from '../song-review/types'

const base = '/api/v1/metadata'
export const musicPlatformSettings = {
  get: (signal?: AbortSignal) => authRequest<MetadataSettings>(base + '/settings', 'GET', undefined, 10000, signal),
  save: (input: MetadataSettings, signal?: AbortSignal) => authRequest<MetadataSettings>(base + '/settings', 'PUT', input, 10000, signal),
  async hasRunningBatch(signal?: AbortSignal) {
    try {
      const page = await backgroundTasks.list({ view: 'ACTIVE', type: 'METADATA', status: 'RUNNING', q: '', page: 0, size: 1 }, signal)
      return page.totalElements > 0
    } catch (error) {
      if (signal?.aborted || (error instanceof ApiError && error.status < 500)) throw error
      const latest = await metadataBatches.latest(signal)
      if (latest?.status === 'RUNNING') return true
      // The latest batch may be completed while an older batch is running again.
      throw error
    }
  },
}
