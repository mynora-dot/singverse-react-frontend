import { authRequest } from '@/lib/auth'
import type { AiService, Feature, ModelDiscoveryInput, ModelDiscoveryResult, Provider, ServiceInput, ServiceKind, TestResult } from './types'
const root = '/api/v1/ai'
const collection = (kind: ServiceKind) => `${root}/${kind === 'MODEL' ? 'models' : 'search-services'}`
export const ai = {
  providers: (signal?: AbortSignal) => authRequest<Provider[]>(`${root}/providers`, 'GET', undefined, 10000, signal),
  services: (kind: ServiceKind, signal?: AbortSignal) => authRequest<AiService[]>(collection(kind), 'GET', undefined, 10000, signal),
  discoverModels: (input: ModelDiscoveryInput, signal?: AbortSignal) => authRequest<ModelDiscoveryResult>(`${root}/models/discover`, 'POST', input, 190000, signal),
  save: (kind: ServiceKind, input: ServiceInput, id?: string) => authRequest<AiService>(`${collection(kind)}${id ? '/' + encodeURIComponent(id) : ''}`, id ? 'PUT' : 'POST', input),
  remove: (kind: ServiceKind, id: string) => authRequest(`${collection(kind)}/${encodeURIComponent(id)}`, 'DELETE'),
  features: (signal?: AbortSignal) => authRequest<Feature[]>(`${root}/features`, 'GET', undefined, 10000, signal),
  bind: (feature: Feature) => authRequest<Feature>(`${root}/features/${encodeURIComponent(feature.id)}`, 'PUT', feature),
  test: (service: AiService, mode: string, query: string, signal?: AbortSignal) => authRequest<TestResult>(`${collection(service.kind)}/${encodeURIComponent(service.id)}/test`, 'POST', { mode, query }, 190000, signal),
}
