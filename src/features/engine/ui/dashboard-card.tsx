import { useState, type ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { LoadingState } from '@/shared/components/loading-state'
import { endpoint } from '@/shared/lib/endpoint'
import { getErrorDescription, resolveAppError } from '@/shared/lib/errors'
import { prefersReducedMotion } from '@/shared/lib/motion'
import { cn } from '@/shared/lib/utils'
import { surfaceCard } from '@/shared/styles/variants'

interface DashboardCardProps {
  label: string
  className: string
  error?: Error | null
  loading?: boolean
  loadingLabel?: string
  children?: ReactNode
}

export function DashboardCard({ label, className, error, loading, loadingLabel, children }: DashboardCardProps) {
  const blocked = !!error
  // Fade the message out with the glass, but release input as soon as the query recovers.
  const [lastError, setLastError] = useState(error)
  if (error && lastError !== error) setLastError(error)
  return (
    <section
      aria-label={label}
      className={cn(surfaceCard, 'relative isolate flex min-h-76 min-w-0 flex-col overflow-hidden p-5', className)}
    >
      <fieldset className="isolate flex min-w-0 grow flex-col justify-center" disabled={blocked} inert={blocked}>
        {children}
      </fieldset>
      {loading && !blocked && (
        <LoadingState
          className="pointer-events-none absolute inset-0 z-1 bg-card/60 [&_svg]:motion-reduce:animate-none"
          label={loadingLabel}
        />
      )}
      <div
        data-slot="dashboard-error"
        role={blocked ? 'status' : undefined}
        aria-hidden={!blocked}
        onTransitionEnd={() => {
          if (!blocked) setLastError(null)
        }}
        className={cn(
          'absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-[rgba(255,255,255,0.62)] px-5 text-center backdrop-blur-[6px] transition-[opacity,visibility] duration-[240ms] ease-[ease] dark:bg-[rgba(17,24,39,0.65)]',
          blocked ? 'pointer-events-auto visible opacity-100' : 'pointer-events-none invisible opacity-0'
        )}
      >
        {lastError && (blocked || !prefersReducedMotion()) && <ErrorMessage error={lastError} />}
      </div>
    </section>
  )
}

function ErrorMessage({ error }: { error: Error }) {
  const { t } = useTranslation()
  const { active } = useEnvironmentContext()
  const { code, detail, message, params } = resolveAppError(error, t('ui.dashboard.loadFailed'))
  const connection = active?.connection
  const title = code === 'ssh.connect_timeout' && message !== code ? t('ui.dashboard.connectionTimeout') : message
  let technical = getErrorDescription(error, t('ui.dashboard.loadFailed'))
  let hasTechnicalDetail = !!detail?.trim() && technical === detail.trim()
  if (code === 'ssh.connect_timeout' || (code === 'environment.metrics_timeout' && !detail)) {
    const ssh = params.host && params.port ? params : connection?.kind === 'ssh' ? connection : null
    if (ssh) {
      technical = t('ui.dashboard.sshTimeout', { endpoint: endpoint(ssh.host, ssh.port) })
      hasTechnicalDetail = true
    }
  }
  if (technical === title) technical = undefined
  return (
    <>
      <CircleAlert aria-hidden className="mb-1 size-5 text-muted-foreground" />
      <p className="line-clamp-2 text-sm font-medium wrap-anywhere text-foreground" title={title}>
        {title}
      </p>
      {technical && (
        <p
          className={cn('max-w-full truncate text-xs text-muted-foreground', hasTechnicalDetail && 'font-mono')}
          title={technical}
        >
          {technical}
        </p>
      )}
    </>
  )
}
