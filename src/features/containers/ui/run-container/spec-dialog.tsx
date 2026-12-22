import { LoadingState } from '@/shared/components/loading-state'
import { qk } from '@/shared/api/query-keys'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { commands } from '@/types/app-bindings'
import { environmentPath } from '@/shared/lib/app-router'
import { getErrorMessage } from '@/shared/lib/errors'
import { StandardDialog } from '@/shared/components/standard-dialog'
import RunContainerDialog from '@/features/containers/ui/run-container/run-container-dialog'

export type SpecTarget = { containerId: string; mode: 'recreate' | 'duplicate' }

export function SpecDialog({ envId, target, onClose }: { envId: string; target: SpecTarget; onClose: () => void }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const { containerId, mode } = target
  const query = useQuery({
    queryKey: qk.recreateSpec(envId, containerId),
    queryFn: () => commands.getContainerRecreateSpec(envId, containerId),
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  if (!query.data)
    return (
      <StandardDialog
        open
        onOpenChange={onClose}
        title={mode === 'duplicate' ? t('ui.workbench.duplicate') : t('ui.workbench.recreate')}
      >
        {query.error ? getErrorMessage(query.error) : <LoadingState className="min-h-32" />}
      </StandardDialog>
    )
  return (
    <RunContainerDialog
      open
      envId={envId}
      mode={mode}
      containerId={containerId}
      initialSpec={query.data}
      onOpenChange={onClose}
      onSuccess={(id) => navigate(environmentPath(envId, 'containers', id), { replace: mode === 'recreate' })}
    />
  )
}
