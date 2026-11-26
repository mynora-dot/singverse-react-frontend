import { authRequest } from '@/lib/auth'
import type { ParserWorkspace, RuleInput, ProfileInput, ProfileEntry, ProfilePreview } from './types'

const base = '/api/v1/filename-parser'
export const ruleLibrary = {
  load: (signal?: AbortSignal) => authRequest<ParserWorkspace>(`${base}/rule-definitions`, 'GET', undefined, 10000, signal),
  create: (revision: number, definition: RuleInput) => authRequest<ParserWorkspace>(`${base}/rule-definitions`, 'POST', { revision, definition }),
  update: (id: string, revision: number, definition: RuleInput) => authRequest<ParserWorkspace>(`${base}/rule-definitions/${encodeURIComponent(id)}`, 'PUT', { revision, definition }),
  remove: (id: string, revision: number) => authRequest<ParserWorkspace>(`${base}/rule-definitions/${encodeURIComponent(id)}?revision=${revision}`, 'DELETE'),
}
export const parserProfiles = {
  load: (signal?: AbortSignal) => authRequest<ParserWorkspace>(`${base}/profiles`, 'GET', undefined, 10000, signal),
  create: (revision: number, profile: ProfileInput) => authRequest<ParserWorkspace>(`${base}/profiles`, 'POST', { revision, profile }),
  update: (id: string, revision: number, profile: ProfileInput) => authRequest<ParserWorkspace>(`${base}/profiles/${encodeURIComponent(id)}`, 'PUT', { revision, profile }),
  remove: (id: string, revision: number) => authRequest<ParserWorkspace>(`${base}/profiles/${encodeURIComponent(id)}?revision=${revision}`, 'DELETE'),
  preview: (filename: string, revision: number, entries: ProfileEntry[], signal?: AbortSignal) => authRequest<ProfilePreview>(`${base}/profiles/preview`, 'POST', { filename, revision, entries }, 10000, signal),
}
