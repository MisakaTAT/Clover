import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { ArrowLeftRight, Loader2, TriangleAlert } from 'lucide-react'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { matchesStatus } from '@/features/port-forward/model/forward-state'
import { usePortForwards } from '@/features/port-forward/api/use-port-forwards'
import { useProblemCount } from '@/layouts/topbar/use-problem-count'
import { EventStatusContext } from '@/pages/workspace/event-status-context'
import { APP_PATHS, environmentPath } from '@/shared/lib/app-router'
import { cn } from '@/shared/lib/utils'
import { toneDotColor } from '@/shared/styles/variants'

const streamLabels = {
  connecting: { label: 'ui.topbar.eventsReconnecting', tone: 'pending' },
  disconnected: { label: 'ui.topbar.eventsReconnecting', tone: 'pending' },
  stopped: { label: 'ui.topbar.eventsOffline', tone: 'danger' },
} as const

const statusButton =
  'inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs sm:gap-1.5 sm:px-2 font-medium tabular-nums transition-colors hover:bg-muted'

export function WorkspaceStatus({ id }: { id: string }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const status = useContext(EventStatusContext)
  const stream = status && status !== 'connected' && streamLabels[status]
  const count = useProblemCount(id)
  const problems = t('ui.topbar.problemContainers', { count })
  return (
    <>
      {stream && (
        <button
          type="button"
          className={cn(statusButton, 'text-muted-foreground')}
          title={t(stream.label)}
          aria-label={t(stream.label)}
          onClick={() => navigate(environmentPath(id, 'events'))}
        >
          <span className={cn('size-2 rounded-full', toneDotColor({ tone: stream.tone }))} />
          <span className="hidden md:inline">{t(stream.label)}</span>
        </button>
      )}
      {count > 0 && (
        <button
          type="button"
          className={cn(statusButton, 'text-amber-700 dark:text-amber-400')}
          title={problems}
          aria-label={problems}
          onClick={() => navigate(environmentPath(id, 'containers') + '?state=problem')}
        >
          <TriangleAlert className="size-3.5" />
          {count}
        </button>
      )}
    </>
  )
}

export function ForwardStatus() {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const { environments } = useEnvironmentContext()
  const enabled = environments.some((env) => env.capabilities.port_forward)
  const { data = [] } = usePortForwards(enabled)
  const count = data.filter((r) => matchesStatus(r, 'listening')).length
  const issues = data.filter((r) => matchesStatus(r, 'issues')).length
  const starting = data.filter((r) => r.status === 'starting').length
  if (!enabled || !(count || starting || issues)) return null
  const label = [
    t('ui.topbar.activeForwards', { count }),
    starting && t('ui.portForward.starting') + ' ' + starting,
    issues && t('ui.portForward.issues') + ' ' + issues,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <button
      type="button"
      className={cn(statusButton, 'text-sky-700 dark:text-sky-400')}
      title={label}
      aria-label={label}
      onClick={() => navigate(APP_PATHS.portForward)}
    >
      <ArrowLeftRight className="size-3.5" />
      {count > 0 && count}
      {starting > 0 && (
        <>
          <Loader2 className="size-3 animate-spin" />
          {starting}
        </>
      )}
      {issues > 0 && (
        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
          <TriangleAlert className="size-3.5" />
          {issues}
        </span>
      )}
    </button>
  )
}
