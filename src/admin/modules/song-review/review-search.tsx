import { Search } from 'lucide-react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { TextInput, WorkbenchForm } from '@/components/workbench/fields'
import { providerIcons } from '../music-platforms/icons'
import { providerNames, type MusicProvider } from './types'

const allProviders = Object.keys(providerNames) as MusicProvider[]

export function ReviewSearch({ keyword, platforms, available, pending, progress, blocked, settingsError,
  onKeyword, onPlatforms, onSearch, onSettings }: {
  keyword: string
  platforms: MusicProvider[]
  available: MusicProvider[]
  pending: MusicProvider[]
  progress: { done: number; total: number }
  blocked: boolean
  settingsError: boolean
  onKeyword: (value: string) => void
  onPlatforms: (value: MusicProvider[]) => void
  onSearch: (event: FormEvent<HTMLFormElement>) => void
  onSettings: () => void
}) {
  return <div className="grid min-w-0 gap-2">
    <div className="sv-review-search-compact flex min-w-0 flex-wrap items-center gap-2">
      <WorkbenchForm onSubmit={onSearch} className="sv-review-search-form flex min-w-[200px] flex-1 items-center gap-1.5">
        <TextInput type="search" aria-label="单曲搜索关键词" placeholder="歌名 歌手" maxLength={200} value={keyword}
          prefix={<Search className="me-1 size-4 text-muted-foreground" aria-hidden="true" />}
          disabled={blocked} onChange={event => onKeyword(event.target.value)} className="min-w-0 flex-1 text-base sm:text-sm" />
        <Button type="submit" size="sm" variant="outline" className="shrink-0 px-3" disabled={blocked || !!pending.length || !keyword.trim() || !platforms.length}>
          重新匹配
        </Button>
      </WorkbenchForm>
      <div role="group" aria-label="数据来源" className="flex min-w-0 items-center gap-1.5 overflow-x-auto overscroll-x-contain py-0.5 [scrollbar-width:thin]">
        {allProviders.map(provider => {
          const enabled = available.includes(provider)
          const pressed = platforms.includes(provider)
          return <button key={provider} type="button" aria-pressed={pressed} disabled={blocked || !enabled}
            title={enabled ? providerNames[provider] : `${providerNames[provider]}（未在设置中启用）`}
            className="sv-review-platform-pill inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs leading-4 font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [@media(pointer:coarse)]:min-h-9"
            onClick={() => onPlatforms(pressed ? platforms.filter(item => item !== provider) : [...platforms, provider])}>
            <img src={providerIcons[provider]} width={13} height={13} alt="" />
            <span className="hidden xl:inline">{providerNames[provider]}</span>
          </button>
        })}
      </div>
    </div>
    {!!pending.length && <p role="status" className="text-xs text-muted-foreground">
      已完成 {progress.done}/{progress.total} 个平台 · 正在查询 {pending.map(item => providerNames[item]).join('、')}
    </p>}
    {!available.length && <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span>{settingsError ? '暂无法读取平台设置' : '尚未启用数据来源'}</span>
      <Button type="button" variant="ghost" size="sm" disabled={blocked} onClick={onSettings}>打开音乐平台设置</Button>
    </div>}
  </div>
}
