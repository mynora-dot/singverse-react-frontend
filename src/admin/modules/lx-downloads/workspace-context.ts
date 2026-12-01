import { createContext, useContext, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import type { Status } from './api'

export type AcquirePopup = 'directory' | 'platform' | 'suggestions' | 'profile'

export const AcquireWorkspaceContext = createContext<{
  account: string
  status?: Status
  refreshStatus: (force?: boolean) => Promise<void>
  headerActions: HTMLDivElement | null
  popup: AcquirePopup | null
  setPopup: Dispatch<SetStateAction<AcquirePopup | null>>
} | null>(null)

export function useAcquireWorkspace() {
  const workspace = useContext(AcquireWorkspaceContext)
  if (!workspace) throw new Error('加歌与片源工作区未挂载')
  return workspace
}

export function AcquireHeaderActions({ children }: { children: ReactNode }) {
  const { headerActions } = useAcquireWorkspace()
  return headerActions ? createPortal(children, headerActions) : null
}
