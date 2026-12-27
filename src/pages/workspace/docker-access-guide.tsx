import { RefreshCw, ServerCrash, ShieldAlert, Terminal, Settings2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/shared/ui/button'
import { getErrorMessage } from '@/shared/lib/errors'
import type { Environment } from '@/features/environments/model/environment-schema'

interface DockerAccessGuideProps {
  status: 'ssh_error' | 'no_permission' | 'no_docker' | 'error'
  connection: Environment['connection']
  error: unknown
  retryNote?: string
  onRetry: () => void
  onManage: () => void
  onOpenTerminal?: () => void
}

export function DockerAccessGuide({
  status,
  connection,
  error,
  retryNote,
  onRetry,
  onManage,
  onOpenTerminal,
}: DockerAccessGuideProps) {
  const { t } = useTranslation()
  const title = {
    ssh_error: t('ui.accessGuide.sshTitle'),
    no_permission: t('ui.accessGuide.permTitle'),
    no_docker: t('ui.accessGuide.notReadyTitle'),
    error: t('ui.accessGuide.failedTitle'),
  }
  const sshHint = {
    ssh_error: t('ui.accessGuide.sshBody'),
    no_permission: t('ui.accessGuide.permBody', { username: connection.kind === 'ssh' ? connection.username : '' }),
    no_docker: t('ui.accessGuide.notReadyBody'),
    error: t('ui.accessGuide.failedBody'),
  }
  return (
    <div className="flex flex-1 items-center justify-center overflow-auto p-6">
      <div className="flex w-full max-w-lg flex-col items-center gap-4 text-center text-sm">
        {status === 'no_permission' ? (
          <ShieldAlert className="size-9 text-amber-500" />
        ) : (
          <ServerCrash className="size-9 text-destructive" />
        )}
        <h2 className="text-lg font-semibold">{title[status]}</h2>
        <p className="text-muted-foreground">
          {connection.kind === 'local'
            ? t('ui.env.localHint')
            : connection.kind === 'tcp_tls'
              ? t('ui.env.tlsHint')
              : sshHint[status]}
        </p>
        {status === 'no_permission' && connection.kind === 'ssh' && connection.elevation?.mode !== 'sudo' && (
          <p className="text-muted-foreground">{t('ui.accessGuide.sudoHint')}</p>
        )}
        <p className="w-full rounded-lg bg-muted p-3 text-xs break-words select-text" role="alert">
          {getErrorMessage(error)}
        </p>
        {retryNote && <p className="text-xs text-muted-foreground tabular-nums">{retryNote}</p>}
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="outline" onClick={onManage}>
            <Settings2 />
            {t('ui.env.manage')}
          </Button>
          {onOpenTerminal && (
            <Button variant="outline" onClick={onOpenTerminal}>
              <Terminal />
              {t('ui.workspace.openTerminal')}
            </Button>
          )}
          <Button onClick={onRetry}>
            <RefreshCw />
            {t('ui.workspace.recheck')}
          </Button>
        </div>
      </div>
    </div>
  )
}
