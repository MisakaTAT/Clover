import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { MetricAreaChart } from '@/shared/components/metric-area-chart'
import type { MetricSeriesConfig } from '@/shared/components/rolling-metrics'
import type { TrafficSample } from '@/features/port-forward/lib/use-traffic-history'

interface TrafficPoint {
  sampled_at: number
  tx: number
  rx: number
}

interface PortForwardTrafficChartProps {
  samples: TrafficSample[]
}

export function PortForwardTrafficChart({ samples }: PortForwardTrafficChartProps) {
  const { t } = useTranslation()

  const points = useMemo<TrafficPoint[]>(
    () => samples.map(({ at, tx, rx }) => ({ sampled_at: at / 1000, tx, rx })),
    [samples]
  )
  const peak = useMemo(() => samples.reduce((max, sample) => Math.max(max, sample.tx, sample.rx), 0), [samples])
  const series = useMemo<readonly MetricSeriesConfig<TrafficPoint>[]>(
    () => [
      { dataKey: 'rx', name: t('ui.portForward.kpiRx'), stroke: 'var(--traffic-rx)' },
      { dataKey: 'tx', name: t('ui.portForward.kpiTx'), stroke: 'var(--traffic-tx)' },
    ],
    [t]
  )

  return (
    <div className="border-t border-border/70 bg-surface-subtle/20 px-4 pt-2.5 pb-2">
      <div
        data-slot="chart"
        className="relative h-32 w-full [--traffic-rx:var(--color-sky-600)] [--traffic-tx:var(--color-emerald-600)] dark:[--traffic-rx:var(--color-sky-400)] dark:[--traffic-tx:var(--color-emerald-400)]"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute top-0 right-1 z-10 flex items-center gap-3 text-2xs text-muted-foreground"
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
            {t('ui.portForward.kpiTx')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-sky-600 dark:bg-sky-400" />
            {t('ui.portForward.kpiRx')}
          </span>
        </div>

        <MetricAreaChart samples={points} series={series} unit="B/s" showAxes />

        {peak === 0 && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-muted-foreground/65">
            {t('ui.portForward.trafficIdle')}
          </span>
        )}
      </div>
    </div>
  )
}
