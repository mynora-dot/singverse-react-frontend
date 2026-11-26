import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { AudioRow, Backend, SeparationCapabilities } from './api'
import type { Readiness } from './presentation'
import { AudioRolesPanel } from './roles'

export function AudioRolesDialog({ song, opener, readiness, separation, backends, close, onChanged, onSetup }: {
  song: AudioRow; opener?: HTMLButtonElement; readiness: Readiness; separation?: SeparationCapabilities; backends: Backend[];
  close: () => void; onChanged: () => void; onSetup: () => void
}) {
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent className="sm:max-w-[1040px]" aria-describedby={undefined} onCloseAutoFocus={event => {
      if (opener?.isConnected && !opener.closest('[hidden]')) {
        event.preventDefault()
        opener.focus({ preventScroll: true })
      }
    }}>
      <DialogHeader><DialogTitle>原唱与伴奏</DialogTitle></DialogHeader>
      <AudioRolesPanel songId={song.id} song={song} canProcess={readiness.ready} separation={separation} backends={backends} workbench onChanged={onChanged} onSetup={onSetup} />
    </DialogContent>
  </Dialog>
}
