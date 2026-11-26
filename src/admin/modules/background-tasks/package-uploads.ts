import { shareImports, type ImportApplyMode, type ShareImportJob } from './share-imports'

export interface UploadSource { id: string; name: string; location: string }
export interface PackageUpload {
  source: UploadSource
  file: File
  mode: ImportApplyMode
  controller?: AbortController
  error: string
}
interface UploadSnapshot {
  items: readonly PackageUpload[]
  receipt?: { sourceId: string; job: ShareImportJob }
}

const uploads = new Map<string, PackageUpload>()
const listeners = new Set<() => void>()
let snapshot: UploadSnapshot = { items: [] }

export const getPackageUploads = () => snapshot
export function subscribePackageUploads(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
function protectUpload(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = ''
}
function publish(receipt = snapshot.receipt) {
  snapshot = { items: [...uploads.values()], receipt }
  if (snapshot.items.some(upload => upload.controller)) window.addEventListener('beforeunload', protectUpload)
  else window.removeEventListener('beforeunload', protectUpload)
  for (const listener of listeners) listener()
}
export async function uploadPackage(source: UploadSource, file: File, mode: ImportApplyMode) {
  if (uploads.get(source.id)?.controller) return
  const controller = new AbortController()
  const upload = { source: { id: source.id, name: source.name, location: source.location }, file, mode }
  uploads.set(source.id, { ...upload, controller, error: '' })
  publish()
  try {
    const job = await shareImports.upload(source.id, file, controller.signal, mode)
    if (uploads.get(source.id)?.controller !== controller) return
    uploads.delete(source.id)
    publish({ sourceId: source.id, job })
  } catch (error) {
    if (uploads.get(source.id)?.controller !== controller) return
    const message = controller.signal.aborted ? '上传已取消' : error instanceof Error ? error.message : '上传失败'
    uploads.set(source.id, { ...upload, error: message })
    publish()
  }
}
export function removeUpload(id: string) {
  if (uploads.get(id)?.controller || !uploads.delete(id)) return
  publish()
}
export function clearPackageUploads() {
  for (const upload of uploads.values()) upload.controller?.abort()
  uploads.clear()
  snapshot = { items: [] }
  publish()
}
