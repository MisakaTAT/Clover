import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { containerStatsOptions } from '@/shared/api/metrics'
import {
  currentReading,
  metricId,
  staleTimestamp,
  useReadingTime,
  useRecentContainers,
} from '@/shared/api/recent-metrics'
import { readingProps } from '@/shared/lib/reading-props'
import { MetricAreaChart } from '@/shared/components/metric-area-chart'
import { NetworkTraffic } from '@/shared/components/network-traffic'
import { getErrorMessage } from '@/shared/lib/errors'
import { formatBytes, formatMetric } from '@/shared/lib/format'
import { surfaceCard } from '@/shared/styles/variants'
import type { ContainerStatsPoint } from '@/types/app-bindings'

const EMPTY_SAMPLES: ContainerStatsPoint[] = []

export default function ContainerStatsView({
  envId,
  containerId,
  cpuLimit,
  memoryMb,
}: {
  envId: string
  containerId: string
  cpuLimit: number | null
  memoryMb: number
}) {
  const { t } = useTranslation()
  const query = useQuery(containerStatsOptions(envId, containerId))
  const saved = useRecentContainers(envId)?.[metricId(containerId)]
  const clock = useReadingTime([saved?.resources?.at, saved?.cpu?.at, saved?.network?.at])
  const { now } = clock
  const latest = currentReading(saved?.resources, clock)
  const cpu = currentReading(saved?.cpu, clock)
  const network = currentReading(saved?.network, clock)
  const data = latest ? (query.data ?? EMPTY_SAMPLES) : EMPTY_SAMPLES
  const charts = useMemo(
    () =>
      [
        {
          title: t('ui.stats.cpuPercent'),
          limit: cpuLimit ? cpuLimit + ' CPU' : null,
          series: [{ dataKey: 'cpu_percent', name: 'CPU', unit: '%', stroke: 'var(--chart-1)' }],
        },
        {
          title: t('ui.stats.memUsage'),
          limit: memoryMb ? formatBytes(memoryMb * 1024 * 1024) : null,
          series: [
            { dataKey: 'mem_used_bytes', name: t('ui.stats.memUsage'), unit: 'B', stroke: 'var(--chart-2)' },
            {
              dataKey: 'mem_percent',
              name: t('ui.stats.memPercent'),
              unit: '%',
              stroke: 'var(--chart-1)',
              yAxisId: 'percent',
            },
          ],
        },
        {
          title: t('ui.stats.traffic'),
          series: null,
        },
        {
          title: t('ui.stats.disk'),
          series: [
            { dataKey: 'blk_read_bytes', name: t('ui.workbench.read'), unit: 'B', stroke: 'var(--chart-4)' },
            { dataKey: 'blk_write_bytes', name: t('ui.workbench.write'), unit: 'B', stroke: 'var(--chart-2)' },
          ],
        },
      ] as const,
    [t, cpuLimit, memoryMb]
  )
  return (
    <div
      aria-busy={query.isPending}
      className="@container flex min-h-full flex-col gap-3 overflow-hidden bg-background p-4"
    >
      {!latest && query.error && (
        <p role="alert" className="text-xs text-destructive">
          {getErrorMessage(query.error)}
        </p>
      )}
      <div className="grid flex-1 auto-rows-[1fr] gap-3 @min-[40rem]:grid-cols-2 [&_.recharts-surface]:overflow-visible">
        {charts.map((chart) => {
          const { title, series } = chart
          return (
            <section
              className={`@container grid min-w-0 grid-rows-[auto_auto_minmax(7.5rem,1fr)] px-4 py-3 ${surfaceCard}`}
              key={title}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold">{title}</h3>
                {'limit' in chart && chart.limit && (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {t('ui.workbench.limit', { value: chart.limit })}
                  </span>
                )}
              </div>
              {series ? (
                <>
                  <div className="mt-2 mb-4 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1">
                    {series.map(({ dataKey, name, unit, stroke }) => (
                      <span
                        className="flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground @xs:gap-1.5"
                        key={dataKey}
                      >
                        <span className="size-2 rounded-full" style={{ background: stroke }} />
                        {name}
                        <strong
                          className="text-sm text-foreground tabular-nums @xs:text-base"
                          {...readingProps(staleTimestamp(dataKey === 'cpu_percent' ? cpu?.at : latest?.at, now))}
                        >
                          {formatMetric(dataKey === 'cpu_percent' ? cpu?.value : latest?.value[dataKey], unit)}
                        </strong>
                      </span>
                    ))}
                  </div>
                  <MetricAreaChart samples={data} series={series} unit={series[0].unit} showAxes />
                </>
              ) : (
                <NetworkTraffic
                  samples={data}
                  reading={network?.value ?? null}
                  staleAt={staleTimestamp(network?.at, now)}
                  showAxes
                />
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}
