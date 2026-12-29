import { readingProps } from '@/shared/lib/reading-props'
import type { useDashboard } from '@/features/engine/api/use-dashboard'
import { HostNetwork } from '@/features/engine/ui/host-network'
import { useTranslation } from 'react-i18next'
import { formatBytes, formatMetric, MISSING_VALUE } from '@/shared/lib/format'
import type { HostMetrics, HostDiskUsage } from '@/types/app-bindings'

const capacity = (used: number, total: number) => formatBytes(used) + ' / ' + formatBytes(total)

interface HostResourcesProps {
  envId: string
  readingTimes: ReturnType<typeof useDashboard>['readingTimes']
  metrics?: HostMetrics | null
  disk?: HostDiskUsage | null
  ncpu?: string
}

export default function HostResources({ envId, metrics: m, disk, ncpu, readingTimes }: HostResourcesProps) {
  const { t } = useTranslation()
  const readouts = [
    {
      value: m?.cpu_percent,
      staleAt: readingTimes.cpu,
      name: 'CPU',
      stroke: 'var(--chart-1)',
      meta:
        ncpu && ncpu !== MISSING_VALUE
          ? t(ncpu === '1' ? 'ui.dashboard.cores_one' : 'ui.dashboard.cores_other', { count: Number(ncpu) })
          : MISSING_VALUE,
    },
    {
      value: m?.mem_percent,
      staleAt: readingTimes.host,
      name: t('ui.overview.memory'),
      stroke: 'var(--chart-2)',
      meta: m ? capacity(m.mem_used_bytes, m.mem_total_bytes) : MISSING_VALUE,
    },
    {
      value: disk?.percent,
      staleAt: readingTimes.disk,
      name: t('ui.dashboard.disk'),
      stroke: 'var(--chart-3)',
      meta: disk ? capacity(disk.used_bytes, disk.total_bytes) : MISSING_VALUE,
    },
  ] as const

  return (
    <>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3 sm:divide-x sm:divide-border">
        {readouts.map(({ name, stroke, meta, value, staleAt }) => (
          <div key={name} {...readingProps(staleAt)} className="flex min-w-0 flex-col tabular-nums sm:not-last:pr-4">
            <dt className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="size-2 rounded-full" style={{ backgroundColor: stroke }} />
              {name}
            </dt>
            <dd className="mt-1 text-xl font-semibold">{formatMetric(value, '%')}</dd>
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
      <HostNetwork
        envId={envId}
        networks={readingTimes.networks}
        clock={readingTimes.clock}
        interfaces={m?.interfaces}
      />
    </>
  )
}
