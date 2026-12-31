import { readingProps } from '@/shared/lib/reading-props'
import { copyText } from '@/shared/lib/clipboard'
import { Fragment, lazy, memo, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDashboard } from '@/features/engine/api/use-dashboard'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { HostOsIcon } from '@/features/environments/ui/host-os-icon'
import { ArrowUpRight, ChevronRight, Copy } from 'lucide-react'
import { ImageIcon, StackIcon, VolumeIcon } from '@/shared/lib/resource-icons'
import { useLocation } from 'wouter'
import type { DockerDiskUsage, DockerEngineInfo } from '@/types/app-bindings'
import { environmentPath } from '@/shared/lib/app-router'
import { formatBytes, formatValue, hasValue, MISSING_VALUE } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'
import { PageShell, RefreshButton, PageContent } from '@/shared/components'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { DashboardCard } from '@/features/engine/ui/dashboard-card'
import { EngineDetailsDialog } from '@/features/engine/ui/engine-details-dialog'
import { DiskUsage } from '@/features/engine/ui/disk-usage'

const HostResources = lazy(() => import('@/features/engine/ui/host-resources'))

interface EnvironmentOverviewProps {
  envId: string
  canMonitorHost: boolean
  canConfigureEngine?: boolean
}

export default function EnvironmentOverview({
  envId,
  canMonitorHost,
  canConfigureEngine = false,
}: EnvironmentOverviewProps) {
  const { t } = useTranslation()
  const {
    data,
    engine,
    metrics,
    hostDisk,
    readingTimes,
    usage,
    loadingSummary,
    loadingHost,
    loadingUsage,
    loadingEngine,
    hostError,
    summaryError,
    usageError,
    engineError,
    refresh,
    refreshing,
  } = useDashboard(envId, canMonitorHost)
  const info = data?.info ?? engine
  const { active } = useEnvironmentContext()
  const connection = active?.connection
  const savedHost =
    connection?.kind === 'ssh'
      ? connection.host
      : connection?.kind === 'tcp_tls' && URL.canParse(connection.endpoint)
        ? new URL(connection.endpoint).hostname
        : active?.name
  const hostOs = info?.host_os ?? active?.host_os
  const hostOsName = hasValue(hostOs?.name) ? hostOs.name : hasValue(info?.os) ? info.os : undefined
  const hostMeta = [
    hasValue(hostOsName) && { key: 'os', text: hostOsName, title: hostOsName },
    hasValue(info?.architecture) && { key: 'arch', text: info.architecture, title: info.architecture },
    hasValue(info?.kernel_version) && {
      key: 'kernel',
      text: info.kernel_version,
      title: info.kernel_version,
    },
  ].filter((item): item is { key: string; text: string; title: string } => Boolean(item))
  const uptime = metrics?.uptime_secs
  const hostCard = {
    label: t('ui.dashboard.host'),
    error: hostError,
    loadingLabel: t('ui.overview.loadingHost'),
    className: 'max-sm:min-h-124 xl:col-span-8',
  }
  return (
    <PageShell>
      <PageContent innerClassName="flex min-h-full flex-col gap-4 text-sm">
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span
              className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"
              title={hostOs?.name}
            >
              <HostOsIcon os={hostOs} connectionKind={connection?.kind ?? 'local'} className="size-5" />
            </span>
            <div className="min-h-9.5 min-w-0">
              <h1 className="truncate text-base leading-tight font-semibold tracking-tight text-foreground">
                {hasValue(info?.name) ? info.name : savedHost || t('ui.nav.dashboard')}
              </h1>
              {hostMeta.length > 0 && (
                <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs leading-tight text-muted-foreground tabular-nums">
                  {hostMeta.map((item, idx) => (
                    <Fragment key={item.key}>
                      {idx > 0 && (
                        <span aria-hidden className="shrink-0 text-muted-foreground/45">
                          ·
                        </span>
                      )}
                      <span className={item.key === 'arch' ? 'shrink-0' : 'truncate'} title={item.title}>
                        {item.text}
                      </span>
                    </Fragment>
                  ))}
                </p>
              )}
            </div>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-x-5 gap-y-2">
            {canMonitorHost && (
              <dl className="flex flex-wrap items-center gap-x-5 gap-y-1.5 tabular-nums">
                <div className="sm:min-w-30">
                  <dt className="text-2xs leading-tight text-muted-foreground">{t('ui.dashboard.uptime')}</dt>
                  <dd
                    {...readingProps(readingTimes.uptime)}
                    className="mt-0.5 text-xs leading-tight font-medium text-foreground"
                  >
                    {uptime == null
                      ? MISSING_VALUE
                      : t('ui.dashboard.duration', {
                          days: Math.floor(uptime / 86400),
                          hours: Math.floor(uptime / 3600) % 24,
                          minutes: Math.floor(uptime / 60) % 60,
                        })}
                  </dd>
                </div>
                <span aria-hidden className="hidden h-6 w-px bg-border sm:block" />
                <div className="sm:min-w-30" {...readingProps(readingTimes.load, t('ui.dashboard.minutes'))}>
                  <dt className="text-2xs leading-tight text-muted-foreground">{t('ui.dashboard.load')}</dt>
                  <dd className="mt-0.5 flex items-baseline gap-1 text-xs leading-tight">
                    {(metrics?.load_avg ?? [null, null, null]).map((n, idx) => (
                      <span key={idx} className="inline-flex items-baseline gap-1">
                        {idx > 0 && <span className="text-muted-foreground/45">/</span>}
                        <span className={idx === 0 ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                          {n?.toFixed(2) ?? MISSING_VALUE}
                        </span>
                      </span>
                    ))}
                  </dd>
                </div>
              </dl>
            )}
            <RefreshButton busy={refreshing} onClick={() => void refresh()} />
          </div>
        </header>
        <div className="grid grow grid-cols-1 gap-4 xl:auto-rows-[1fr] xl:grid-cols-12">
          {canMonitorHost && (
            <Suspense fallback={<DashboardCard {...hostCard} loading />}>
              <DashboardCard {...hostCard} loading={loadingHost}>
                <HostResources
                  readingTimes={readingTimes}
                  key={envId}
                  envId={envId}
                  metrics={metrics}
                  disk={hostDisk}
                  ncpu={info?.ncpu}
                />
              </DashboardCard>
            </Suspense>
          )}
          <OverviewPanels
            envId={envId}
            info={info}
            engine={engine ?? info}
            engineError={engineError}
            summaryError={summaryError}
            usage={usage}
            usageError={usageError}
            canMonitorHost={canMonitorHost}
            stackCount={data?.stack_count}
            loadingSummary={loadingSummary}
            loadingUsage={loadingUsage}
            loadingEngine={loadingEngine}
            canConfigureEngine={canConfigureEngine}
          />
        </div>
      </PageContent>
    </PageShell>
  )
}

interface WorkloadProps {
  envId: string
  info?: DockerEngineInfo
  summaryError: Error | null
  usage?: DockerDiskUsage
  canMonitorHost: boolean
  stackCount?: number
  loadingSummary: boolean
}

interface OverviewPanelsProps extends WorkloadProps {
  engine?: DockerEngineInfo
  engineError: Error | null
  usageError: Error | null
  loadingUsage: boolean
  loadingEngine: boolean
  canConfigureEngine: boolean
}

// Host samples arrive every two seconds. Keep the other cards independent of chart updates.
const OverviewPanels = memo(function OverviewPanels({
  canConfigureEngine,
  engine,
  engineError,
  usageError,
  loadingUsage,
  loadingEngine,
  ...workload
}: OverviewPanelsProps) {
  const { envId, usage, canMonitorHost } = workload
  const engineInfo = (
    <EngineInfo
      envId={envId}
      info={engine}
      error={engineError}
      loading={loadingEngine}
      canConfigureEngine={canConfigureEngine}
      showCapacity={!canMonitorHost}
    />
  )
  return (
    <>
      <WorkloadOverview {...workload} />
      {!canMonitorHost && engineInfo}
      <DiskUsage envId={envId} usage={usage} error={usageError} loading={loadingUsage} fullWidth={!canMonitorHost} />
      {canMonitorHost && engineInfo}
    </>
  )
})

function WorkloadOverview({
  envId,
  info,
  usage,
  stackCount,
  canMonitorHost,
  loadingSummary,
  summaryError,
}: WorkloadProps) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const statuses = [
    { label: t('ui.overview.running'), count: info?.containers_running, color: 'bg-emerald-500' },
    { label: t('ui.overview.paused'), count: info?.containers_paused, color: 'bg-amber-400' },
    { label: t('ui.overview.stopped'), count: info?.containers_stopped, color: 'bg-muted-foreground/30' },
  ]
  const rows = [
    {
      section: 'stacks',
      icon: StackIcon,
      label: t('ui.nav.stacks'),
      count: stackCount,
      size: undefined,
    },
    {
      section: 'images',
      icon: ImageIcon,
      label: t('ui.overview.images'),
      count: info?.images ?? MISSING_VALUE,
      size: usage?.images.size_bytes,
    },
    {
      section: 'volumes',
      icon: VolumeIcon,
      label: t('ui.workspace.tabVolumes'),
      count: usage?.volumes.count,
      size: usage?.volumes.size_bytes,
    },
  ] as const
  return (
    <DashboardCard
      label={t('ui.overview.containers')}
      error={summaryError}
      loading={loadingSummary && !info}
      className={canMonitorHost ? 'xl:col-span-4' : 'xl:col-span-6'}
    >
      <div className="-m-4 flex grow flex-col">
        <button
          type="button"
          className="group flex w-full grow cursor-pointer flex-col items-stretch justify-between gap-3 p-4 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => navigate(environmentPath(envId, 'containers'))}
        >
          <span className="flex items-center justify-between font-semibold">
            {t('ui.overview.containers')}
            <ChevronRight className="size-4 text-muted-foreground transition-[color,transform] group-hover:translate-x-0.5 group-hover:text-foreground group-focus-visible:translate-x-0.5 group-focus-visible:text-foreground" />
          </span>
          <span className="flex items-baseline gap-2">
            <span className="text-3xl font-semibold tracking-tight tabular-nums">
              {info?.containers_running ?? MISSING_VALUE}
            </span>
            <span className="text-xs text-muted-foreground">{t('ui.overview.running')}</span>
          </span>
          <span aria-hidden="true" className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted">
            {statuses.map(({ label, count, color }) => {
              const value = Number(count)
              return Number.isFinite(value) && value > 0 ? (
                <span key={label} className={color} style={{ flexGrow: value }} />
              ) : null
            })}
          </span>
          <span className="flex flex-wrap justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
            {statuses.map(({ count, label, color }) => (
              <span key={label} className="inline-flex items-center gap-1">
                <span aria-hidden className={cn('size-1.5 rounded-full', color)} />
                <span>{label}</span>
                <strong className="font-medium text-foreground">{count ?? MISSING_VALUE}</strong>
              </span>
            ))}
          </span>
        </button>
        <div className="grid grow auto-rows-fr divide-y divide-border/70 border-t border-border">
          {rows
            .filter((row) => canMonitorHost || row.section !== 'stacks')
            .map(({ section, icon: Icon, label, count, size }) => (
              <button
                type="button"
                key={section}
                className="group flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() => navigate(environmentPath(envId, section))}
              >
                <span className="flex items-center gap-2">
                  <Icon className="size-4 text-muted-foreground transition-colors group-hover:text-foreground group-focus-visible:text-foreground" />
                  {label}
                </span>
                <span className="flex items-center gap-2 tabular-nums">
                  {section !== 'stacks' && (
                    <span className="text-xs text-muted-foreground">
                      {size == null ? MISSING_VALUE : formatBytes(size)}
                    </span>
                  )}
                  <strong className="min-w-7 text-right font-medium">{count ?? MISSING_VALUE}</strong>
                  <ChevronRight className="size-4 text-muted-foreground transition-[color,transform] group-hover:translate-x-0.5 group-hover:text-foreground group-focus-visible:translate-x-0.5 group-focus-visible:text-foreground" />
                </span>
              </button>
            ))}
        </div>
      </div>
    </DashboardCard>
  )
}

function EngineInfo({
  envId,
  info,
  error,
  loading,
  canConfigureEngine,
  showCapacity,
}: {
  envId: string
  info?: DockerEngineInfo
  error: Error | null
  loading: boolean
  canConfigureEngine: boolean
  showCapacity: boolean
}) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const [detailsOpen, setDetailsOpen] = useState(false)
  if (error && detailsOpen) setDetailsOpen(false)
  return (
    <DashboardCard
      label={t('ui.overview.engine')}
      error={error}
      loading={loading && !info}
      className={showCapacity ? 'xl:col-span-6' : 'xl:col-span-5'}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{t('ui.overview.engine')}</h2>
        <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
          {info && (
            <button
              type="button"
              className="cursor-pointer rounded-sm transition-colors outline-none hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setDetailsOpen(true)}
            >
              {t('ui.engineDetails.details')}
            </button>
          )}
          {canConfigureEngine && (
            <button
              type="button"
              className="group flex cursor-pointer items-center gap-1 rounded-sm transition-colors outline-none hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => navigate(environmentPath(envId, 'engine'))}
            >
              {t('ui.nav.engine')}
              <ArrowUpRight className="size-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-focus-visible:translate-x-0.5 group-focus-visible:-translate-y-0.5" />
            </button>
          )}
        </div>
      </div>
      {!error && (
        <DialogPresence>
          {detailsOpen && info && <EngineDetailsDialog key={envId} info={info} onClose={() => setDetailsOpen(false)} />}
        </DialogPresence>
      )}
      <EngineSpecs info={info} showCapacity={showCapacity} />
    </DashboardCard>
  )
}

function EngineSpecs({ info, showCapacity }: { info?: DockerEngineInfo; showCapacity: boolean }) {
  const { t } = useTranslation()
  const cgroup = [info?.cgroup_driver, info?.cgroup_version && 'v' + info.cgroup_version].filter(Boolean).join(' ')
  const directory = hasValue(info?.docker_root_dir) ? info.docker_root_dir : undefined
  const liveRestore = info?.live_restore_enabled
  const specs: Array<[string, string | undefined, boolean?]> = [
    [t('ui.dashboard.version'), info?.server_version, true],
    [t('ui.dashboard.apiVersion'), info?.api_version, true],
    [t('ui.overview.kernel'), info?.kernel_version, true],
    [t('ui.overview.defaultRuntime'), info?.default_runtime, true],
    [t('ui.overview.storageDriver'), info?.storage_driver, true],
    [t('ui.run.logDriver'), info?.logging_driver, true],
    [t('ui.overview.cgroupDriver'), cgroup, true],
  ]
  if (showCapacity) specs.push(['CPU', info?.ncpu], [t('ui.overview.memory'), info?.mem_total])
  return (
    <dl className="mt-2 grid grow auto-rows-fr divide-y divide-border/70 text-xs tabular-nums *:flex *:min-w-0 *:items-center *:justify-between *:gap-4 *:py-0.5">
      {specs.map(([label, value, mono]) => (
        <div key={label}>
          <dt className="shrink-0 text-muted-foreground">{label}</dt>
          <dd className={cn('min-w-0 truncate text-right select-text', mono && value && 'font-mono')} title={value}>
            {formatValue(value)}
          </dd>
        </div>
      ))}
      <div>
        <dt className="shrink-0 text-muted-foreground">{t('ui.overview.dataDirectory')}</dt>
        <dd className="min-w-0">
          {directory ? (
            <button
              type="button"
              className="group flex max-w-full cursor-pointer items-center gap-1.5 rounded-sm transition-colors outline-none hover:text-primary focus-visible:text-primary focus-visible:ring-2 focus-visible:ring-ring"
              title={directory}
              aria-label={t('ui.overview.copyDirectory')}
              onClick={() => void copyText(directory, t('ui.overview.directoryCopied'))}
            >
              <Copy
                aria-hidden
                className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
              />
              <span className="truncate font-mono">{directory}</span>
            </button>
          ) : (
            MISSING_VALUE
          )}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Live Restore</dt>
        <dd className={liveRestore ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'}>
          {liveRestore == null ? MISSING_VALUE : t(liveRestore ? 'ui.common.enabled' : 'ui.common.notEnabled')}
        </dd>
      </div>
    </dl>
  )
}
