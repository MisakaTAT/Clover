import { useTranslation } from 'react-i18next'
import { StandardFullScreenDialog } from '@/shared/components/standard-fullscreen-dialog'
import { ContainerLogsView } from '@/features/containers/ui/container-logs-view'

interface Props {
  envId: string
  containerId: string
  containerName: string
  onClose: () => void
}

export default function LogDialog({ onClose, ...props }: Props) {
  const { t } = useTranslation()
  return (
    <StandardFullScreenDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={props.containerName}
      subtitle={t('ui.logs.subtitle')}
    >
      <div className="min-h-0 flex-1">
        <ContainerLogsView {...props} />
      </div>
    </StandardFullScreenDialog>
  )
}
