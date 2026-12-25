import { QueryErrorAlert } from '@/shared/components/query-error-alert'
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
import { formatBytes } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'
import { LoadingState, PageShell, RefreshButton, PageContent } from '@/shared/components'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { EngineDetailsDialog } from '@/features/engine/ui/engine-details-dialog'
import { DiskUsage } from '@/features/engine/ui/disk-usage'

const HostResources = lazy(() => import('@/features/engine/ui/host-resources'))

interface EnvironmentOverviewProps {
  envId: string
  canMonitorHost: boolean
  engine?: DockerEngineInfo
  canConfigureEngine?: boolean
}

export default function EnvironmentOverview({
  envId,
  engine,
  canMonitorHost,
  canConfigureEngine = false,
}: EnvironmentOverviewProps) {
  const { t } = useTranslation()
  const {
    data,
    metrics,
    hostDisk,
    usage,
    loadingSummary,
    loadingHost,
    awaitingDelta,
    loadingHostDisk,
    loadingUsage,
    errors,
    usageError,
    retryUsage,
    refresh,
    refreshing,
  } = useDashboard(envId, canMonitorHost)
  const info = data?.info ?? engine
  const { active } = useEnvironmentContext()
  const hostOs = info?.host_os ?? active?.host_os
  const hostOsName = hostOs?.name || info?.os
  const hostMeta = [
    hostOsName && { key: 'os', text: hostOsName, title: hostOsName },
    info?.architecture && { key: 'arch', text: info.architecture, title: info.architecture },
    info?.kernel_version && {
      key: 'kernel',
      text: info.kernel_version,
      title: info.kernel_version,
    },
  ].filter((item): item is { key: string; text: string; title: string } => Boolean(item))
  const uptime = metrics?.uptime_secs
  const hostLoader = (
    <section className="flex min-h-72 min-w-0 flex-col rounded-xl border border-border bg-card p-5 xl:col-span-8">
      <LoadingState label={t('ui.overview.loadingHost')} />
    </section>
  )
  return (
    <PageShell>
      <PageContent innerClassName="flex min-h-full flex-col gap-4 text-sm">
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span
              className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"
              title={hostOs?.name}
            >
              <HostOsIcon os={hostOs} connectionKind={active?.connection.kind ?? 'local'} className="size-5" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-base leading-tight font-semibold tracking-tight text-foreground">
                {info?.name || t('ui.nav.dashboard')}
              </h1>
              {!info && loadingSummary && <LoadingState compact className="mt-0.5 h-[1.25em] text-xs" />}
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
            {(loadingHost || metrics) && (
              <dl className="flex flex-wrap items-center gap-x-5 gap-y-1.5 tabular-nums">
                <div className="min-w-0">
                  <dt className="text-[11px] leading-tight text-muted-foreground">{t('ui.dashboard.uptime')}</dt>
                  <dd className="mt-0.5 text-xs leading-tight font-medium text-foreground">
                    {loadingHost ? (
                      <LoadingState compact className="h-4" label={t('ui.overview.loadingHost')} />
                    ) : uptime == null ? (
                      '—'
                    ) : (
                      t('ui.dashboard.duration', {
                        days: Math.floor(uptime / 86400),
                        hours: Math.floor(uptime / 3600) % 24,
                        minutes: Math.floor(uptime / 60) % 60,
                      })
                    )}
                  </dd>
                </div>
                <span aria-hidden className="hidden h-6 w-px bg-border sm:block" />
                <div className="min-w-0" title={t('ui.dashboard.minutes')}>
                  <dt className="text-[11px] leading-tight text-muted-foreground">{t('ui.dashboard.load')}</dt>
                  <dd className="mt-0.5 flex items-baseline gap-1 text-xs leading-tight">
                    {loadingHost ? (
                      <LoadingState compact className="h-4" label={t('ui.overview.loadingHost')} />
                    ) : metrics?.load_avg ? (
                      metrics.load_avg.map((n, idx) => (
                        <span key={idx} className="inline-flex items-baseline gap-1">
                          {idx > 0 && <span className="text-muted-foreground/45">/</span>}
                          <span className={idx === 0 ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                            {n?.toFixed(2) ?? '—'}
                          </span>
                        </span>
                      ))
                    ) : (
                      <span className="font-medium text-foreground">—</span>
                    )}
                  </dd>
                </div>
              </dl>
            )}
            <RefreshButton busy={refreshing} onClick={() => void refresh()} />
          </div>
        </header>
        {errors.map(({ label, query }) => (
          <QueryErrorAlert
            compact
            key={label}
            label={t(label)}
            busy={query.isFetching}
            className="justify-between rounded-lg border border-destructive/30 px-4 py-2"
            error={query.error}
            onRetry={() => query.refetch({ cancelRefetch: false })}
          />
        ))}
        <div className="grid grow grid-cols-1 gap-4 xl:auto-rows-[1fr] xl:grid-cols-12">
          {loadingHost && hostLoader}
          {metrics && (
            <Suspense fallback={hostLoader}>
              <HostResources
                key={envId}
                envId={envId}
                metrics={metrics}
                awaitingDelta={awaitingDelta}
                disk={hostDisk}
                loadingDisk={loadingHostDisk}
                ncpu={info?.ncpu}
                loadingCores={!info && loadingSummary}
              />
            </Suspense>
          )}
          <OverviewPanels
            envId={envId}
            info={info}
            usage={usage}
            usageError={usageError}
            retryUsage={retryUsage}
            canOpenStacks={canMonitorHost}
            stackCount={data?.stack_count}
            loadingSummary={loadingSummary}
            loadingUsage={loadingUsage}
            canConfigureEngine={canConfigureEngine}
            showHost={loadingHost || !!metrics}
          />
        </div>
      </PageContent>
    </PageShell>
  )
}

interface OverviewPanelsProps {
  envId: string
  info?: DockerEngineInfo
  usage?: DockerDiskUsage
  usageError: Error | null
  retryUsage: () => void
  canOpenStacks: boolean
  stackCount?: number
  loadingSummary: boolean
  loadingUsage: boolean
  canConfigureEngine: boolean
  showHost: boolean
}

// Host samples arrive every two seconds. Keep the other cards independent of chart updates.
const OverviewPanels = memo(function OverviewPanels({ canConfigureEngine, ...workload }: OverviewPanelsProps) {
  const { envId, info, usage, showHost, loadingSummary, usageError, retryUsage } = workload
  const engineInfo = (info || loadingSummary) && (
    <EngineInfo envId={envId} info={info} canConfigureEngine={canConfigureEngine} showCapacity={!showHost} />
  )
  return (
    <>
      <WorkloadOverview {...workload} />
      {!showHost && engineInfo}
      <DiskUsage envId={envId} usage={usage} error={usageError} retry={retryUsage} fullWidth={!showHost} />
      {showHost && engineInfo}
    </>
  )
})

function WorkloadOverview({
  envId,
  info,
  usage,
  stackCount,
  canOpenStacks,
  loadingSummary,
  loadingUsage,
  showHost,
}: Omit<OverviewPanelsProps, 'canConfigureEngine'>) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const statuses = [
    { label: t('ui.overview.running'), count: Number(info?.containers_running), color: 'bg-emerald-500' },
    { label: t('ui.overview.paused'), count: Number(info?.containers_paused), color: 'bg-amber-400' },
    { label: t('ui.overview.stopped'), count: Number(info?.containers_stopped), color: 'bg-muted-foreground/30' },
  ]
  const rows = [
    {
      section: 'stacks',
      icon: StackIcon,
      label: t('ui.nav.stacks'),
      count: stackCount,
      size: undefined,
      loading: loadingSummary,
    },
    {
      section: 'images',
      icon: ImageIcon,
      label: t('ui.overview.images'),
      count: info?.images,
      size: usage?.images.size_bytes,
      loading: (!info && loadingSummary) || loadingUsage,
    },
    {
      section: 'volumes',
      icon: VolumeIcon,
      label: t('ui.workspace.tabVolumes'),
      count: usage?.volumes.count,
      size: usage?.volumes.size_bytes,
      loading: loadingUsage,
    },
  ] as const
  return (
    <section
      className={cn(
        'flex min-w-0 flex-col rounded-xl border border-border bg-card p-5',
        showHost ? 'xl:col-span-4' : info || loadingSummary ? 'xl:col-span-6' : 'xl:col-span-12'
      )}
    >
      <button
        type="button"
        className="flex w-full grow flex-col items-stretch justify-between gap-3 text-left transition-colors hover:text-primary"
        onClick={() => navigate(environmentPath(envId, 'containers'))}
      >
        <span className="flex items-center justify-between font-semibold">
          {t('ui.overview.containers')}
          <ChevronRight className="size-4 text-muted-foreground" />
        </span>
        {!info && loadingSummary ? (
          <LoadingState className="min-h-21" />
        ) : (
          <>
            <span className="flex items-baseline gap-2">
              <span className="text-3xl font-semibold tracking-tight tabular-nums">
                {info?.containers_running ?? '—'}
              </span>
              <span className="text-xs text-muted-foreground">{t('ui.overview.running')}</span>
            </span>
            <span aria-hidden="true" className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted">
              {statuses.map(({ label, count, color }) =>
                Number.isFinite(count) && count > 0 ? (
                  <span key={label} className={color} style={{ flexGrow: count }} />
                ) : null
              )}
            </span>
            <span className="flex flex-wrap justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
              {statuses.map(({ count, label, color }) => (
                <span key={label} className="inline-flex items-center gap-1">
                  <span aria-hidden className={cn('size-1.5 rounded-full', color)} />
                  <span>{label}</span>
                  <strong className="font-medium text-foreground">{Number.isFinite(count) ? count : '—'}</strong>
                </span>
              ))}
            </span>
          </>
        )}
      </button>
      <div className="mt-4 grid grow auto-rows-fr divide-y divide-border border-t border-border">
        {rows
          .filter((row) => canOpenStacks || row.section !== 'stacks')
          .map(({ section, icon: Icon, label, count, size, loading }) => (
            <button
              type="button"
              key={section}
              className="flex w-full items-center justify-between gap-3 py-2.5 text-left transition-colors hover:text-primary"
              onClick={() => navigate(environmentPath(envId, section))}
            >
              <span className="flex items-center gap-2">
                <Icon className="size-4 text-muted-foreground" />
                {label}
              </span>
              <span className="flex items-center gap-2 tabular-nums">
                {size != null && <span className="text-xs text-muted-foreground">{formatBytes(size)}</span>}
                {loading && <LoadingState compact className="size-4" label={label} />}
                {(count != null || !loading) && (
                  <strong className="min-w-7 text-right font-medium">{count ?? '—'}</strong>
                )}
                <ChevronRight className="size-4 text-muted-foreground" />
              </span>
            </button>
          ))}
      </div>
    </section>
  )
}

function EngineInfo({
  envId,
  info,
  canConfigureEngine,
  showCapacity,
}: {
  envId: string
  info?: DockerEngineInfo
  canConfigureEngine: boolean
  showCapacity: boolean
}) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const [detailsOpen, setDetailsOpen] = useState(false)
  return (
    <section
      className={cn(
        'flex min-w-0 flex-col rounded-xl border border-border bg-card p-5',
        showCapacity ? 'xl:col-span-6' : 'xl:col-span-5'
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{t('ui.overview.engine')}</h2>
        <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
          {info && (
            <button type="button" className="transition-colors hover:text-primary" onClick={() => setDetailsOpen(true)}>
              {t('ui.engineDetails.details')}
            </button>
          )}
          {canConfigureEngine && (
            <button
              type="button"
              className="flex items-center gap-1 transition-colors hover:text-primary"
              onClick={() => navigate(environmentPath(envId, 'engine'))}
            >
              {t('ui.nav.engine')}
              <ArrowUpRight className="size-3.5" />
            </button>
          )}
        </div>
      </div>
      <DialogPresence>
        {detailsOpen && info && <EngineDetailsDialog key={envId} info={info} onClose={() => setDetailsOpen(false)} />}
      </DialogPresence>
      {info ? <EngineSpecs info={info} showCapacity={showCapacity} /> : <LoadingState className="min-h-56" />}
    </section>
  )
}

function EngineSpecs({ info, showCapacity }: { info: DockerEngineInfo; showCapacity: boolean }) {
  const { t } = useTranslation()
  const cgroup = [info.cgroup_driver, info.cgroup_version && 'v' + info.cgroup_version].filter(Boolean).join(' ')
  const specs: Array<[string, string | undefined, boolean?]> = [
    [t('ui.dashboard.version'), info.server_version, true],
    [t('ui.dashboard.apiVersion'), info.api_version, true],
    [t('ui.overview.kernel'), info.kernel_version, true],
    [t('ui.overview.defaultRuntime'), info.default_runtime, true],
    [t('ui.overview.storageDriver'), info.storage_driver, true],
    [t('ui.run.logDriver'), info.logging_driver, true],
    [t('ui.overview.cgroupDriver'), cgroup, true],
  ]
  if (showCapacity) specs.push(['CPU', info.ncpu], [t('ui.overview.memory'), info.mem_total])
  return (
    <dl className="mt-2 grid grow auto-rows-fr divide-y divide-border text-xs tabular-nums *:flex *:min-w-0 *:items-center *:justify-between *:gap-4 *:py-0.5">
      {specs.map(([label, value, mono]) => (
        <div key={label}>
          <dt className="shrink-0 text-muted-foreground">{label}</dt>
          <dd className={cn('min-w-0 truncate text-right select-text', mono && value && 'font-mono')} title={value}>
            {value || '—'}
          </dd>
        </div>
      ))}
      <div>
        <dt className="shrink-0 text-muted-foreground">{t('ui.overview.dataDirectory')}</dt>
        <dd className="min-w-0">
          {info.docker_root_dir ? (
            <button
              type="button"
              className="group flex max-w-full items-center gap-1.5 hover:text-primary"
              title={info.docker_root_dir}
              aria-label={t('ui.overview.copyDirectory')}
              onClick={() => void copyText(info.docker_root_dir, t('ui.overview.directoryCopied'))}
            >
              <Copy
                aria-hidden
                className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
              />
              <span className="truncate font-mono">{info.docker_root_dir}</span>
            </button>
          ) : (
            '—'
          )}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Live Restore</dt>
        <dd className={info.live_restore_enabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'}>
          {t(info.live_restore_enabled ? 'ui.common.enabled' : 'ui.common.notEnabled')}
        </dd>
      </div>
    </dl>
  )
}
