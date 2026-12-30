import { ArrowDown, ArrowUp } from 'lucide-react'
import { memo, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { MetricAreaChart } from '@/shared/components/metric-area-chart'
import { formatMetric } from '@/shared/lib/format'
import { readingProps } from '@/shared/lib/reading-props'
import type { NetworkSample } from '@/types/app-bindings'

interface NetworkTrafficProps {
  samples: NetworkSample[]
  reading?: NetworkSample | null
  staleAt?: number
  interfaceName?: string
  children?: ReactNode
  showAxes?: boolean
}

export const NetworkTraffic = memo(function NetworkTraffic({
  samples,
  interfaceName,
  children,
  showAxes,
  reading,
  staleAt,
}: NetworkTrafficProps) {
  const { t } = useTranslation()
  const latest = reading === undefined ? samples[samples.length - 1] : reading
  const series = useMemo(
    () =>
      [
        {
          dataKey: 'rx_per_sec',
          name: t('ui.stats.receive'),
          stroke: 'var(--chart-1)',
          icon: ArrowDown,
        },
        {
          dataKey: 'tx_per_sec',
          name: t('ui.stats.send'),
          stroke: 'var(--chart-3)',
          icon: ArrowUp,
        },
      ] as const,
    [t]
  )
  return (
    <>
      <div className={children ? 'mb-2 flex flex-wrap items-center justify-between gap-2' : 'mt-2 mb-4'}>
        {children}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
          {series.map(({ dataKey, name, stroke, icon: Icon }) => (
            <span
              key={dataKey}
              {...readingProps(staleAt, name)}
              className="inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Icon aria-hidden className="size-4" style={{ color: stroke }} />
              <span className="sr-only">{name}</span>
              <strong className={children ? 'text-xs font-medium' : 'text-sm leading-6 @xs:text-base'}>
                {formatMetric(latest?.[dataKey], 'B/s')}
              </strong>
            </span>
          ))}
        </div>
      </div>
      <MetricAreaChart key={interfaceName} samples={samples} series={series} unit="B/s" showAxes={showAxes} />
    </>
  )
})
