export { useConfirmation as useWorkbenchConfirmation, type Confirm as WorkbenchConfirm } from '@/components/use-confirmation'
import { useAdminNavigationBlocker } from '../../navigation-blocker'

export interface WorkbenchHandle { canLeave: () => Promise<boolean> }

export const inputClass = 'min-h-11 w-full min-w-0 rounded-md border border-border bg-background px-3 text-sm disabled:opacity-55'

export function WorkbenchNavigationGuard({ callback }: { callback?: Parameters<typeof useAdminNavigationBlocker>[0] }) {
  useAdminNavigationBlocker(callback)
  return null
}
