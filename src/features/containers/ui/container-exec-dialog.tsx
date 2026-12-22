import { StandardFullScreenDialog } from '@/shared/components/standard-fullscreen-dialog'
import TerminalPanel from '@/features/terminal/ui/terminal-panel'

interface Props {
  open: boolean
  envId: string
  containerId: string
  containerName: string
  onClose: () => void
}

export default function ContainerExecDialog({ open, envId, containerId, containerName, onClose }: Props) {
  return (
    <StandardFullScreenDialog
      open={open}
      onOpenChange={(v) => (!v ? onClose() : null)}
      title="Terminal"
      subtitle={containerName}
      showHeader={false}
    >
      <div className="h-full w-full">
        <TerminalPanel
          envId={envId}
          containerId={containerId}
          title={`docker exec -it ${containerName} /bin/sh`}
          onRequestClose={onClose}
        />
      </div>
    </StandardFullScreenDialog>
  )
}
