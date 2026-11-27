import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { PageActions } from '@/components/ui/page-header'
import './song-page-header.css'

export function SongPageHeader({ context, children }: { context?: ReactNode; children: ReactNode }) {
  return <PageActions title="歌曲与版本" context={context} className="sv-song-page-actions">
    {children}
    <Button asChild className="sv-song-header-primary"><Link to="/library/media" aria-label="添加或导入歌曲" title="添加或导入歌曲">
      <Plus aria-hidden="true" />
      <span className="hidden sm:inline">添加或导入歌曲</span><span className="sm:hidden">添加歌曲</span>
    </Link></Button>
  </PageActions>
}
