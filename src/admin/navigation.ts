import { Disc3, Download, FileStack, FolderOpen, Headphones, Heart, House, KeyRound, ListChecks, MessageSquare, Mic, Monitor, Network, PlusCircle, Settings, Sparkles, Tags, WandSparkles } from 'lucide-react'

export const overviewEntry = { path: '/overview', label: '首页', icon: House }
export const reviewInboxPath = '/library/songs/metadata?tab=inbox'
export const taskEntry = { path: '/system/tasks', label: '全局任务中心', icon: ListChecks }
export const settingsPath = '/system/music-platforms'

export const navigationGroups = [
  { id: 'library', label: '曲库与欣赏', children: [
    overviewEntry,
    { path: '/library/songs', label: '全部歌曲', icon: Disc3 },
    { path: '/library/artists', label: '歌手', icon: Mic },
    { path: '/library/playlists', label: '歌单与收藏', icon: Heart },
  ] },
  { id: 'organize', label: '扩充与整理', children: [
    { path: '/library/downloads', label: '加歌与片源', icon: PlusCircle },
    { path: reviewInboxPath, label: '智能整理', icon: WandSparkles },
  ] },
  { id: 'living', label: '大屏与智能', children: [
    { path: '/library/playback-history', label: '客厅 K 歌', icon: Monitor },
    { path: '/system/assistant', label: 'AI 助手台', icon: Sparkles },
  ] },
]

export const mobileEntries = [
  overviewEntry,
  { path: '/library/songs', label: '曲库', icon: Disc3 },
  { path: '/library/downloads', label: '加歌', icon: PlusCircle },
  { path: reviewInboxPath, label: '整理', icon: WandSparkles },
  { path: '/library/playback-history', label: '客厅', icon: Monitor },
]

export const collectionsTabs = [
  { path: '/library/playlists', label: '总览' },
  { path: '/library/playlists?tab=playlists', label: '主题歌单' },
  { path: '/library/favorites', label: '家庭红心收藏' },
]

export const acquireTabs = [
  { path: '/library/downloads', label: '在线搜歌与歌单导入', icon: Download },
  { path: '/library/missing-feedback', label: '亲友缺歌心愿', icon: MessageSquare },
  { path: '/library/media', label: '媒体来源与资料包', icon: FolderOpen },
  { path: '/library/media/recognition', label: '文件名识别方案与规则库', icon: FileStack },
]

export const studioTabs = [
  { path: reviewInboxPath, label: '待核对收件箱', icon: ListChecks },
  { path: '/library/songs/metadata', label: '资料刮削批次', icon: WandSparkles },
  { path: '/library/classification', label: 'AI 分类与词表', icon: Tags },
  { path: '/library/audio-processing', label: '原唱与伴奏工作台', icon: Headphones },
  taskEntry,
]

export const livingTabs = [
  { path: '/library/playback-history', label: '点唱统计与热歌榜', icon: Monitor },
  { path: '/system/client-downloads', label: '电视与手机安装包', icon: Download },
]

export const settingsTabs = [
  { path: settingsPath, label: '音乐平台刮削源', icon: Headphones },
  { path: '/system/compute', label: '算力与硬件加速', icon: Network },
  { path: '/library/cache', label: '高速缓存池', icon: FileStack },
  { path: '/system/ai', label: 'AI 模型与精灵', icon: Settings },
  { path: '/system/parameters', label: '账号与双因素安全', icon: KeyRound },
]

export function pathMatches(path: string, base: string) {
  return path === base || path.startsWith(base + '/')
}

export function navigationContext(path: string) {
  const inTabs = (tabs: readonly { path: string }[]) => tabs.some(tab => pathMatches(path, tab.path.split('?')[0]))
  if (inTabs(settingsTabs)) return { path: settingsPath, label: '系统设置' }
  if (inTabs(acquireTabs)) return { path: '/library/downloads', label: '加歌与片源' }
  if (inTabs(studioTabs)) return { path: reviewInboxPath, label: '智能整理' }
  if (inTabs(livingTabs)) return { path: '/library/playback-history', label: '客厅 K 歌' }
  if (inTabs(collectionsTabs)) return { path: '/library/playlists', label: '歌单与收藏' }
  return navigationGroups.flatMap(group => group.children).find(entry => entry.path === path) ?? { path, label: 'SingVerse' }
}
