import { HostNetwork } from '@/features/engine/ui/host-network'
import { useTranslation } from 'react-i18next'
import { LoadingState } from '@/shared/components/loading-state'
import { formatBytes, formatMetric } from '@/shared/lib/format'
import type { HostMetrics, HostDiskUsage } from '@/types/app-bindings'

const capacity = (used: number, total: number) => formatBytes(used) + ' / ' + formatBytes(total)

interface HostResourcesProps {
  envId: string
  metrics: HostMetrics
  disk?: HostDiskUsage | null
  ncpu?: string
  loadingDisk: boolean
  loadingCores: boolean
  awaitingDelta: boolean
}

export default function HostResources({
  envId,
  metrics: m,
  disk,
  ncpu,
  loadingDisk,
  loadingCores,
  awaitingDelta,
}: HostResourcesProps) {
  const { t } = useTranslation()
  const readouts = [
    {
      value: m.cpu_percent,
      loading: awaitingDelta && m.cpu_percent == null,
      name: 'CPU',
      stroke: 'var(--chart-1)',
      meta: loadingCores ? (
        <LoadingState compact className="h-4" />
      ) : ncpu ? (
        t(ncpu === '1' ? 'ui.dashboard.cores_one' : 'ui.dashboard.cores_other', { count: Number(ncpu) })
      ) : (
        '—'
      ),
    },
    {
      value: m.mem_percent,
      loading: false,
      name: t('ui.overview.memory'),
      stroke: 'var(--chart-2)',
      meta: capacity(m.mem_used_bytes, m.mem_total_bytes),
    },
    {
      value: disk?.percent,
      loading: loadingDisk,
      name: t('ui.dashboard.disk'),
      stroke: 'var(--chart-3)',
      meta: loadingDisk ? null : disk ? capacity(disk.used_bytes, disk.total_bytes) : '—',
    },
  ] as const

  return (
    <section className="motion-enter flex min-w-0 flex-col justify-center rounded-xl border border-border bg-card p-5 xl:col-span-8">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3 sm:divide-x sm:divide-border">
        {readouts.map(({ name, stroke, meta, value, loading }) => (
          <div key={name} className="flex min-w-0 flex-col tabular-nums sm:not-last:pr-4">
            <dt className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="size-2 rounded-full" style={{ backgroundColor: stroke }} />
              {name}
            </dt>
            <dd className="mt-1 text-xl font-semibold">
              {loading ? <LoadingState compact className="h-7" label={name} /> : formatMetric(value, '%')}
            </dd>
            <dd className="mb-3 min-h-4 text-xs text-muted-foreground">{meta}</dd>
            <dd className="mt-auto h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div
                className="h-full rounded-full motion-safe:transition-[width] motion-safe:duration-300"
                style={{ backgroundColor: stroke, width: Math.min(100, Math.max(0, value ?? 0)) + '%' }}
              />
            </dd>
          </div>
        ))}
      </dl>
      <HostNetwork envId={envId} interfaces={m.interfaces} awaitingDelta={awaitingDelta} />
    </section>
  )
}
