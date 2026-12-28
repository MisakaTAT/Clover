import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { ArrowLeftRight, Info, Loader2, TriangleAlert } from 'lucide-react'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { matchesStatus } from '@/features/port-forward/model/forward-state'
import { usePortForwards } from '@/features/port-forward/api/use-port-forwards'
import { useWorkspaceStatus } from '@/layouts/topbar/use-workspace-status'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'
import { Tooltip } from '@/shared/components/tooltip'
import { EventStatusContext } from '@/pages/workspace/event-status-context'
import { APP_PATHS, environmentPath } from '@/shared/lib/app-router'
import { cn } from '@/shared/lib/utils'
import { statusButton } from '@/layouts/topbar/status-button'
import { toneDotColor } from '@/shared/styles/variants'

const streamLabels = {
  connecting: { label: 'ui.topbar.eventsReconnecting', tone: 'pending' },
  disconnected: { label: 'ui.topbar.eventsReconnecting', tone: 'pending' },
  stopped: { label: 'ui.topbar.eventsOffline', tone: 'danger' },
} as const

export function WorkspaceStatus({ id }: { id: string }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const status = useContext(EventStatusContext)
  const stream = status && status !== 'connected' && streamLabels[status]
  const { count, warnings } = useWorkspaceStatus(id)
  const problems = t('ui.topbar.problemContainers', { count })
  return (
    <>
      {stream && (
        <Tooltip content={t(stream.label)} side="bottom">
          <button
            type="button"
            className={statusButton()}
            aria-label={t(stream.label)}
            onClick={() => navigate(environmentPath(id, 'events'))}
          >
            <span className={cn('size-2 rounded-full', toneDotColor({ tone: stream.tone }))} />
            <span className="hidden md:inline">{t(stream.label)}</span>
          </button>
        </Tooltip>
      )}
      {warnings.length > 0 && <EngineWarnings key={id} warnings={warnings} />}
      {count > 0 && (
        <Tooltip content={problems} side="bottom">
          <button
            type="button"
            className={statusButton({ tone: 'warning' })}
            aria-label={problems}
            onClick={() => navigate(environmentPath(id, 'containers') + '?state=problem')}
          >
            <TriangleAlert aria-hidden />
            {count}
          </button>
        </Tooltip>
      )}
    </>
  )
}

function EngineWarnings({ warnings }: { warnings: string[] }) {
  const { t } = useTranslation()
  const label = t('ui.topbar.engineWarnings', { count: warnings.length })
  return (
    <Popover>
      <Tooltip content={label} side="bottom">
        <PopoverTrigger aria-label={label} className={statusButton()}>
          <Info aria-hidden />
          {warnings.length}
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" sideOffset={8} className="w-[26rem] max-w-(--available-width) gap-0 p-0">
        <PopoverTitle className="border-b px-4 py-3">{label}</PopoverTitle>
        <ul className="max-h-[min(50vh,24rem)] divide-y overflow-y-auto overscroll-contain px-4 text-xs leading-5 select-text">
          {warnings.map((warning, index) => (
            <li key={index} className="py-3 wrap-anywhere whitespace-pre-line">
              {warning}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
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
    <Tooltip content={label} side="bottom">
      <button
        type="button"
        className={statusButton({ tone: issues && !count && !starting ? 'warning' : 'link' })}
        aria-label={label}
        onClick={() => navigate(APP_PATHS.portForward)}
      >
        {count > 0 && (
          <>
            <ArrowLeftRight aria-hidden />
            {count}
          </>
        )}
        {starting > 0 && (
          <>
            <Loader2 aria-hidden className="motion-safe:animate-spin" />
            {starting}
          </>
        )}
        {issues > 0 && (
          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
            <TriangleAlert aria-hidden />
            {issues}
          </span>
        )}
      </button>
    </Tooltip>
  )
}
