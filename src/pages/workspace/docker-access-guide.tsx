import { RefreshCw, ServerCrash, ShieldAlert, Terminal, Settings2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/shared/ui/button'
import { ErrorDetails } from '@/shared/components/error-details'
import { resolveAppError } from '@/shared/lib/errors'
import type { Environment } from '@/features/environments/model/environment-schema'

interface DockerAccessGuideProps {
  status: 'ssh_error' | 'no_permission' | 'no_docker' | 'error'
  connection: Environment['connection']
  error: unknown
  retryAt?: number
  retrying: boolean
  timeoutSeconds: number
  manualRetry: number
  onRestartRetry: () => void
  onRetry: () => void
  onManage: () => void
  onOpenTerminal?: () => void
}

function RetryCountdown({
  retryAt,
  retrying,
  timeoutSeconds,
}: {
  retryAt?: number
  retrying: boolean
  timeoutSeconds: number
}) {
  const { t } = useTranslation()
  const [now, setNow] = useState(Date.now)
  const [checkStartedAt, setCheckStartedAt] = useState<number | undefined>()
  useEffect(() => {
    if (retrying) {
      const startedAt = Date.now()
      setNow(startedAt)
      setCheckStartedAt(startedAt)
    } else {
      setCheckStartedAt(undefined)
    }
  }, [retrying])
  useEffect(() => {
    if (!retryAt && !retrying) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [retryAt, retrying])
  const deadline = retrying ? (checkStartedAt ?? now) + timeoutSeconds * 1000 : retryAt
  const seconds = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : undefined
  if (seconds == null) return null
  return retrying ? t('ui.accessGuide.checkingTimeout', { seconds }) : t('ui.accessGuide.retryIn', { seconds })
}

export function DockerAccessGuide({
  status,
  connection,
  error,
  retryAt,
  retrying,
  timeoutSeconds,
  manualRetry,
  onRestartRetry,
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
  const resolvedError = resolveAppError(error, title[status])
  const connectionHint =
    connection.kind === 'local'
      ? t('ui.env.localHint')
      : connection.kind === 'tcp_tls'
        ? t('ui.env.tlsHint')
        : sshHint[status]
  const description = resolvedError.action?.trim() || connectionHint
  const { detail } = resolvedError
  return (
    <div className="flex flex-1 overflow-auto p-6">
      <div className="m-auto flex w-full max-w-lg flex-col items-center gap-4 text-center text-sm">
        <div role="alert" className="flex flex-col items-center gap-3 text-center">
          {status === 'no_permission' ? (
            <ShieldAlert className="size-9 text-amber-500" />
          ) : (
            <ServerCrash className="size-9 text-destructive" />
          )}
          <h2 className="text-lg font-semibold">{resolvedError.message}</h2>
          <p className="text-muted-foreground">{description}</p>
        </div>
        {status === 'no_permission' && connection.kind === 'ssh' && connection.elevation?.mode !== 'sudo' && (
          <p className="text-muted-foreground">{t('ui.accessGuide.sudoHint')}</p>
        )}
        {detail && detail !== resolvedError.message && detail !== description && (
          <ErrorDetails key={detail} detail={detail} />
        )}
        {(retryAt != null || retrying) && (
          <p role="timer" className="text-xs text-muted-foreground tabular-nums">
            <RetryCountdown
              key={manualRetry + ':' + (retrying ? 'checking' : retryAt)}
              retryAt={retryAt}
              retrying={retrying}
              timeoutSeconds={timeoutSeconds}
            />
          </p>
        )}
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
          <Button
            onClick={() => {
              onRestartRetry()
              onRetry()
            }}
          >
            <RefreshCw />
            {t('ui.workspace.recheck')}
          </Button>
        </div>
      </div>
    </div>
  )
}
