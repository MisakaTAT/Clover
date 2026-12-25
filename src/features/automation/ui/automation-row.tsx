import { translateErrorCode } from '@/shared/lib/errors'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Bell,
  Eraser,
  CircleCheck,
  CircleX,
  GitBranch,
  History,
  PackageSearch,
  Repeat2,
  Server,
  Webhook,
  type LucideIcon,
} from 'lucide-react'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { intervals, labels, providers } from '@/features/automation/model/options'
import { OutputDetails } from '@/shared/components/output-details'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { cn } from '@/shared/lib/utils'
import type { NotificationChannelSummary, ScheduledJob } from '@/types/app-bindings'

const jobIcons: Record<string, LucideIcon> = {
  image_update_check: PackageSearch,
  docker_prune: Eraser,
  git_sync: GitBranch,
  activity_cleanup: History,
}

interface AutomationRowProps {
  row: ScheduledJob | NotificationChannelSummary
  children: ReactNode
}

export function AutomationRow({ row, children }: AutomationRowProps) {
  const { t } = useTranslation()
  const isJob = 'job_type' in row
  const Icon = isJob ? jobIcons[row.job_type] : row.provider === 'webhook' ? Webhook : Bell
  const type = isJob ? t(labels[row.job_type as keyof typeof labels]) : (providers[row.provider] ?? row.provider)

  return (
    <div className="px-4 py-3.5 transition-colors hover:bg-muted/25">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 @4xl:grid-cols-[minmax(0,1.4fr)_minmax(0,3fr)_auto] @4xl:gap-6">
        <div className={cn('flex min-w-0 items-center gap-3', !row.enabled && 'opacity-60')}>
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Icon className="size-4.5" aria-hidden />
          </span>
          <div className="min-w-0 space-y-1">
            <h2 className="truncate text-sm font-semibold text-foreground" title={row.name}>
              {row.name}
            </h2>
            <p className="truncate text-xs text-muted-foreground" title={type}>
              {type}
            </p>
          </div>
        </div>
        <div
          className={cn(
            'col-span-full row-start-2 min-w-0 text-xs @4xl:col-auto @4xl:row-auto',
            !row.enabled && 'opacity-60'
          )}
        >
          {isJob ? <JobSchedule job={row} /> : <ChannelEvents channel={row} />}
        </div>
        {children}
      </div>
      {isJob && <JobOutput job={row} />}
    </div>
  )
}

function JobSchedule({ job }: { job: ScheduledJob }) {
  const { t } = useTranslation()
  const { environments } = useEnvironmentContext()
  const env = environments.find((item) => item.id === job.environment_id)
  const target = env?.name ?? job.environment_id ?? t('ui.automation.all')
  const failed = job.last_status === 'error'
  const ResultIcon = failed ? CircleX : CircleCheck

  return (
    <div className="grid grid-cols-2 items-center gap-x-4 gap-y-3 tabular-nums @2xl:grid-cols-3">
      <div className="col-span-full flex min-w-0 items-center gap-x-4 gap-y-1.5 @2xl:col-span-1 @2xl:flex-col @2xl:items-start">
        <div className="flex max-w-full min-w-0 items-center gap-1.5" title={target}>
          <Server className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="sr-only">{t('ui.nav.environments')}</span>
          <span className="truncate">{target}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-muted-foreground" title={t('ui.automation.interval')}>
          <Repeat2 className="size-3.5" aria-hidden />
          <span className="sr-only">{t('ui.automation.interval')}</span>
          {intervals[job.interval_secs] ?? job.interval_secs + 's'}
        </div>
      </div>
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
          {t('ui.automation.last')}
          {job.last_run_at && (
            <span
              className={cn(
                'inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs leading-none font-medium',
                failed
                  ? 'bg-destructive/10 text-destructive'
                  : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
              )}
            >
              <ResultIcon className="size-3 shrink-0" aria-hidden />
              <span>{t(failed ? 'ui.automation.failed' : 'ui.automation.ok')}</span>
            </span>
          )}
        </div>
        {job.last_run_at ? (
          <time className="block" dateTime={job.last_run_at}>
            {formatDateTimeString(job.last_run_at)}
          </time>
        ) : (
          <p className="text-muted-foreground">{t('ui.automation.never')}</p>
        )}
      </div>
      <div className="space-y-1.5">
        <p className="text-muted-foreground">{t('ui.automation.next')}</p>
        {job.enabled && job.next_run_at ? (
          <time className="block" dateTime={job.next_run_at}>
            {formatDateTimeString(job.next_run_at)}
          </time>
        ) : (
          <p className="text-muted-foreground">{job.enabled ? '—' : t('ui.common.disabled')}</p>
        )}
      </div>
    </div>
  )
}

function JobOutput({ job }: { job: ScheduledJob }) {
  const { t } = useTranslation()
  if (!job.last_output) return null
  const failed = job.last_status === 'error'
  const output = failed ? translateErrorCode(job.last_output) : job.last_output

  return <OutputDetails label={t('ui.automation.output')} output={output} failed={failed} />
}

function ChannelEvents({ channel }: { channel: NotificationChannelSummary }) {
  const { t } = useTranslation()
  return (
    <ul aria-label={t('ui.automation.events')} className="flex flex-wrap gap-1.5 text-muted-foreground">
      {channel.events.map((key) => (
        <li key={key} className="rounded-md bg-muted/70 px-2 py-1">
          {t(labels[key as keyof typeof labels])}
        </li>
      ))}
      {channel.events.length === 0 && <li>{t('ui.common.none')}</li>}
    </ul>
  )
}
