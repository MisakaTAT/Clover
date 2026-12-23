import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { containerStatsOptions } from '@/shared/api/metrics'
import { MetricAreaChart } from '@/shared/components/metric-area-chart'
import { NetworkTraffic } from '@/shared/components/network-traffic'
import { getErrorMessage } from '@/shared/lib/errors'
import { formatMetric } from '@/shared/lib/format'

export default function ContainerStatsView({ envId, containerId }: { envId: string; containerId: string }) {
  const { t } = useTranslation()
  const query = useQuery(containerStatsOptions(envId, containerId))
  const data = query.data ?? []
  const latest = data[data.length - 1]
  if (!latest && query.error)
    return (
      <p role="alert" className="p-6 text-muted-foreground">
        {getErrorMessage(query.error)}
      </p>
    )
  const charts = [
    {
      title: t('ui.stats.cpuPercent'),
      series: [{ dataKey: 'cpu_percent', name: 'CPU', unit: '%', stroke: 'var(--chart-1)' }],
    },
    {
      title: t('ui.stats.memUsage'),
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
  ] as const
  return (
    <div aria-busy={query.isPending} className="@container space-y-3 bg-muted/20 p-4">
      {query.error && (
        <p role="alert" className="text-xs text-destructive">
          {getErrorMessage(query.error)}
        </p>
      )}
      <div className="grid gap-3 @min-[40rem]:grid-cols-2">
        {charts.map(({ title, series }) => (
          <section className="@container min-w-0 rounded-xl border border-border bg-card p-4" key={title}>
            <h3 className="font-semibold">{title}</h3>
            {series ? (
              <>
                <div className="mt-2 mb-4 flex h-6 items-center gap-2 @xs:gap-4">
                  {series.map(({ dataKey, name, unit, stroke }) => (
                    <span
                      className="flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground @xs:gap-1.5"
                      key={dataKey}
                    >
                      <span className="size-2 rounded-full" style={{ background: stroke }} />
                      {name}
                      <strong className="text-sm text-foreground tabular-nums @xs:text-base">
                        {formatMetric(latest?.[dataKey], unit)}
                      </strong>
                    </span>
                  ))}
                </div>
                <MetricAreaChart samples={data} series={series} unit={series[0].unit} showAxes />
              </>
            ) : (
              <NetworkTraffic samples={data} showAxes />
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
