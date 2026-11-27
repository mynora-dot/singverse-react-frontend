import { ArrowLeft, ArrowRight, FolderOpen, RefreshCw, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { media } from './api'
import type { DirectoryLocation, DirectoryPage, MediaSource } from './types'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'

const field = 'min-h-11 min-w-0 rounded-md border border-border bg-background px-3 text-sm'
const clearButton = 'absolute top-0 right-0 size-11'

function breadcrumbs(path: string) {
  if (!path) return []
  const windows = /^[A-Za-z]:[\\/]/.test(path)
  const separator = windows ? '\\' : '/'
  const parts = path.split(windows ? /[\\/]/ : '/').filter(Boolean)
  const root = windows ? `${parts.shift()}\\` : '/'
  return [{ name: windows ? root : '根目录', path: root },
    ...parts.map((name, index) => ({ name, path: root + parts.slice(0, index + 1).join(separator) }))]
}

export function LocalFolderPicker({ initialPath, sources, download, onSelect, onClose, onCloseAutoFocus }: {
  initialPath: string
  sources: MediaSource[]
  download: boolean
  onSelect: (path: string) => void
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const [directory, setDirectory] = useState<DirectoryPage>()
  const [locations, setLocations] = useState<DirectoryLocation[]>([])
  const [containerized, setContainerized] = useState(false)
  const [pathInput, setPathInput] = useState('')
  const [selected, setSelected] = useState('')
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const request = useRef<AbortController>(null)
  const pathEdited = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = useRef({ path: '', page: 0, query: '' })
  const rows = useRef<HTMLDivElement>(null)
  const pathField = useRef<HTMLInputElement>(null)
  const filterField = useRef<HTMLInputElement>(null)

  async function browse(path = '', number = 0, query = '', { focus = false, preserveDraft = false } = {}) {
    clearTimeout(timer.current)
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    latest.current = { path, page: number, query }
    setLoading(true)
    setError('')
    setSelected('')
    if (!preserveDraft || !pathEdited.current) {
      pathEdited.current = false
      setPathInput(path)
    }
    try {
      const result = await media.directories(path, number, query, controller.signal)
      controller.signal.throwIfAborted()
      setDirectory(result)
      if (!pathEdited.current) {
        setPathInput(result.path)
        setSelected(result.path)
      }
      setFilter(query)
      setPage(number)
      if (result.containerized !== undefined) setContainerized(result.containerized)
      if (!result.path && result.locations) setLocations(result.locations)
      if (focus) requestAnimationFrame(() => {
        if (!controller.signal.aborted && !pathEdited.current) rows.current?.focus({ preventScroll: true })
      })
      return result
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '读取文件夹失败，请重试')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    queueMicrotask(async () => {
      if (!active) return
      const roots = browse()
      const rootRequest = request.current
      const result = await roots
      if (!active || rootRequest?.signal.aborted || pathEdited.current) return
      const preferred = result?.locations?.find(location => location.path === (download ? '/downloads' : '/media') && location.readable)
      const path = initialPath.trim() || preferred?.path
      if (path) await browse(path)
    })
    return () => {
      active = false
      request.current?.abort()
      clearTimeout(timer.current)
    }
  }, [initialPath, download])

  function editPath(value: string) {
    pathEdited.current = true
    setPathInput(value)
    setSelected('')
  }

  function changeFilter(value: string) {
    setFilter(value)
    const path = directory?.path
    if (!path) return
    request.current?.abort()
    setLoading(true)
    setError('')
    setSelected('')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void browse(path, 0, value, { preserveDraft: true }) }, 250)
  }

  const saved = sources.filter(source => source.type === 'LOCAL' && !locations.some(location => location.path === source.location))
  const places = [...locations, ...saved.map(source => ({ name: source.name, path: source.location, mounted: false, readable: true, writable: true }))]
  const currentPlace = locations.find(location => location.path === selected)
  const current = directory?.path ?? ''
  const retry = () => { void browse(latest.current.path, latest.current.page, latest.current.query, { preserveDraft: true }) }
  let listingStatus = ''
  if (loading) listingStatus = '正在读取文件夹…'
  else if (!error && directory?.items.length === 0) {
    listingStatus = filter.trim() ? '没有匹配的子文件夹' : '此目录没有子文件夹'
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="sm:max-w-3xl" aria-describedby={undefined} onPointerDownOutside={event => event.preventDefault()}
      onOpenAutoFocus={event => { event.preventDefault(); pathField.current?.focus() }} onCloseAutoFocus={onCloseAutoFocus}
      header={<DialogHeader><DialogTitle>选择歌曲文件夹</DialogTitle></DialogHeader>}>
      <div className="grid gap-4 sm:grid-cols-[10.75rem_minmax(0,1fr)]">
        <section aria-label="常用位置" className="grid min-w-0 content-start gap-2">
          {places.length > 0 && <>
            <span className="text-sm text-muted-foreground">{containerized ? '挂载与常用位置' : '常用位置'}</span>
            <select className={field + ' sm:hidden'} aria-label="快速前往" value={places.some(place => place.path === current) ? current : ''}
              onChange={event => { void browse(event.currentTarget.value) }}>
              <option value="">选择一个位置…</option>
              {places.map((place, index) => <option key={`${place.path}-${index}`} value={place.path} disabled={!place.readable}>
                {place.name} · {place.path}{!place.readable ? '（无读取权限）' : !place.writable ? '（只读）' : ''}
              </option>)}
            </select>
            <div className="hidden max-h-[50dvh] overflow-y-auto sm:grid sm:gap-2">
              {places.map((place, index) => <button key={`${place.path}-${index}`} type="button" disabled={!place.readable}
                className={`flex min-w-0 items-start gap-2 rounded-md border border-border p-2 text-left text-sm hover:bg-accent disabled:opacity-55 ${current === place.path ? 'bg-accent' : ''}`}
                aria-label={`前往${place.name} ${place.path}`} onClick={() => { void browse(place.path) }}>
                <FolderOpen className="mt-1 size-4 shrink-0" aria-hidden="true" />
                <span className="grid min-w-0 gap-1"><strong>{place.name}</strong><code className="wrap-anywhere text-xs text-muted-foreground">{place.path}</code>
                  {(!place.readable || !place.writable || place.mounted) && <Badge variant="outline">{!place.readable ? '无读取权限' : !place.writable ? '只读' : '已挂载'}</Badge>}
                </span>
              </button>)}
            </div>
          </>}
        </section>
        <div className="grid min-w-0 gap-3">
          <WorkbenchForm className="grid gap-2" aria-label="跳转文件夹" onSubmit={event => {
            event.preventDefault()
            if (!pathInput.trim()) setError('请输入后端可访问的绝对路径，例如 /media/歌曲')
            else void browse(pathInput.trim())
          }}>
            <label className="text-sm" htmlFor="local-folder-path">目录路径</label>
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <TextInput ref={pathField} id="local-folder-path" className={field + ' w-full pr-11'} value={pathInput} maxLength={2048}
                  placeholder="输入完整路径，例如 /media/歌曲" onChange={event => editPath(event.currentTarget.value)} />
                {pathInput && <Button type="button" variant="ghost" size="icon" aria-label="清除目录路径" className={clearButton}
                  onClick={() => { editPath(''); pathField.current?.focus() }}><X aria-hidden="true" /></Button>}
              </div>
              <Button variant="outline" type="submit">前往</Button>
            </div>
          </WorkbenchForm>
          <div className="flex items-center justify-between gap-2">
            <Button variant="outline" size="icon" aria-label="返回上一级" disabled={!directory || directory.parent === null || loading}
              onClick={() => { void browse(directory?.parent ?? '') }}><ArrowLeft aria-hidden="true" /></Button>
            <nav aria-label="目录位置" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-sm">
              <button type="button" className="min-h-8 px-1 text-primary" onClick={() => { void browse() }}>常用位置</button>
              {breadcrumbs(current).map(crumb => <span key={crumb.path} className="min-w-0">
                <span aria-hidden="true">/ </span><button type="button" className="min-h-8 px-1 wrap-anywhere text-primary"
                  aria-current={crumb.path === current ? 'location' : undefined} onClick={() => { void browse(crumb.path) }}>{crumb.name}</button>
              </span>)}
            </nav>
            <Button variant="outline" size="icon" aria-label="刷新目录" disabled={loading} onClick={retry}><RefreshCw aria-hidden="true" /></Button>
          </div>
          {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle><AlertDescription className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={retry}>重试</Button><Button size="sm" variant="ghost" onClick={() => { void browse() }}>返回常用位置</Button>
          </AlertDescription></Alert>}
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{current ? '子文件夹' : '文件系统'}</span>
            {current && <div className="relative min-w-0">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <TextInput ref={filterField} className={field + ' w-full pr-11 pl-9'} value={filter} maxLength={100} aria-label="筛选文件夹" placeholder="按文件夹名称筛选"
                onChange={event => changeFilter(event.currentTarget.value)} />
              {filter && <Button type="button" variant="ghost" size="icon" aria-label="清除文件夹筛选" className={clearButton}
                onClick={() => { changeFilter(''); filterField.current?.focus() }}><X aria-hidden="true" /></Button>}
            </div>}
          </div>
          <div ref={rows} tabIndex={-1} role="group" aria-label="文件夹列表" className="max-h-64 min-h-24 overflow-y-auto rounded-lg border border-border" aria-busy={loading}>
            <p role="status" className={listingStatus ? 'p-3 text-sm text-muted-foreground' : 'sr-only'}>{listingStatus}</p>
            {!loading && directory?.items.map(entry => <button key={entry.path} type="button" className="flex min-h-11 w-full items-center gap-3 border-b border-border px-3 text-left last:border-0 hover:bg-accent"
              aria-label={`进入 ${entry.name}`} onClick={() => { void browse(entry.path, 0, '', { focus: true }) }}>
              <FolderOpen className="size-4 shrink-0" aria-hidden="true" /><span className="min-w-0 flex-1 wrap-anywhere">{entry.name}</span><ArrowRight className="size-4 shrink-0" aria-hidden="true" />
            </button>)}
          </div>
          {directory && (page > 0 || directory.hasMore) && <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>第 {page + 1} 页，每页最多 100 个文件夹</span>
            <Button size="sm" variant="outline" disabled={!page || loading} onClick={() => { void browse(current, page - 1, filter, { preserveDraft: true }) }}>上一页</Button>
            <Button size="sm" variant="outline" disabled={!directory.hasMore || loading} onClick={() => { void browse(current, page + 1, filter, { preserveDraft: true }) }}>下一页</Button>
          </div>}
          <details className="text-sm text-muted-foreground"><summary>找不到文件夹？</summary>
            <p className="py-2">{containerized ? '这里只显示后端容器内的路径。例如宿主机 /volume1/music 挂载到 /media 后，请选择 /media。目录为空或无法读取时，请检查后端的挂载和读取权限。'
              : '这里只显示后端服务可读取的目录。可以输入完整路径直接前往；外接存储或网络文件夹需先在服务器挂载，并允许后端读取。'}</p>
          </details>
        </div>
      </div>
      <footer className="flex flex-wrap items-end justify-between gap-3 border-t border-border pt-3">
        <div className="min-w-0" role="status"><div className="text-sm text-muted-foreground">当前文件夹 {currentPlace && !currentPlace.writable && <Badge variant="outline">只读</Badge>}</div><strong className="wrap-anywhere">{selected || '请进入要使用的文件夹'}</strong></div>
        <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={onClose}>取消</Button>
          <Button type="button" disabled={loading || !!error || !selected} onClick={() => onSelect(selected)}>使用当前文件夹</Button></div>
      </footer>
    </DialogContent>
  </Dialog>
}
