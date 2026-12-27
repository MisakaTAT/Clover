import { useTranslation } from 'react-i18next'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'

export function ForceRecreateDialog({
  envId,
  stack,
  branch,
  onClose,
  onConfirm,
}: {
  envId: string
  stack: string
  branch?: string
  onClose: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation()
  const { environments } = useEnvironmentContext()
  const env = environments.find((item) => item.id === envId)?.name ?? envId
  const title = t(branch ? 'ui.gitops.force' : 'ui.stacks.forceUp')
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      destructive
      title={title}
      description={
        branch ? t('ui.gitops.confirmForce', { env, stack, branch }) : t('ui.stacks.confirmForceUp', { env, stack })
      }
      confirmText={title}
      onConfirm={onConfirm}
    />
  )
}
