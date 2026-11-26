import { Clock3, Download, FileStack, FolderOpen, Headphones, House, KeyRound, LibraryBig, MessageSquare, Mic, Monitor, Network, Settings, Tags, WandSparkles } from 'lucide-react'

export const overviewEntry = { path: '/overview', label: '首页', icon: House }
export const taskEntry = { path: '/system/tasks', label: '任务中心', icon: Clock3 }

export const navigationGroups = [
  { id: 'library', label: '曲库', path: '/library/songs', children: [
    { path: '/library/songs', label: '歌曲', icon: Headphones },
    { path: '/library/artists', label: '歌手', icon: Mic },
    { path: '/library/playlists', label: '歌单', icon: LibraryBig },
    { path: '/library/favorites', label: '收藏', icon: LibraryBig },
  ] },
  { id: 'add', label: '加歌', path: '/library/media', children: [
    { path: '/library/media', label: '歌曲来源', icon: FolderOpen },
    { path: '/library/downloads', label: '下载歌曲', icon: Download },
    { path: '/library/missing-feedback', label: '缺歌心愿', icon: MessageSquare },
  ] },
  { id: 'tidy', label: '整理', path: '/library/songs/metadata', children: [
    { path: '/library/songs/metadata', label: '歌曲信息', icon: WandSparkles },
    { path: '/library/classification', label: '歌曲分类', icon: Tags },
    { path: '/library/audio-processing', label: '原唱与伴奏', icon: Headphones },
  ] },
  { id: 'living', label: '客厅', path: '/library/playback-history', children: [
    { path: '/library/playback-history', label: '播放与热门', icon: Monitor },
    { path: '/system/client-downloads', label: '客户端下载', icon: Download },
  ] },
  { id: 'settings', label: '设置', path: '/system/music-platforms', children: [
    { path: '/system/music-platforms', label: '音乐平台', icon: Headphones },
    { path: '/library/cache', label: '存储与缓存', icon: FileStack },
    { path: '/system/compute', label: '计算服务', icon: Network },
    { path: '/system/ai', label: 'AI 与助手', icon: Settings },
    { path: '/system/parameters', label: '账号与安全', icon: KeyRound },
  ] },
]

export function navigationContext(path: string) {
  if (path.startsWith('/library/media/')) path = '/library/media'
  if (path.startsWith('/system/tasks/')) path = taskEntry.path
  if (path.startsWith('/system/ai/')) path = '/system/ai'
  const group = navigationGroups.find(item => item.children.some(entry => entry.path === path))
  return { group, activePath: path }
}
