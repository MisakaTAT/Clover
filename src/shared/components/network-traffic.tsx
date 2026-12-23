import { ArrowDown, ArrowUp } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LoadingState } from '@/shared/components/loading-state'
import { MetricAreaChart } from '@/shared/components/metric-area-chart'
import { formatMetric } from '@/shared/lib/format'
import type { NetworkSample } from '@/types/app-bindings'

interface NetworkTrafficProps {
  samples: NetworkSample[]
  interfaceName?: string
  children?: ReactNode
  showAxes?: boolean
  awaitingDelta?: boolean
}

export function NetworkTraffic({ samples, interfaceName, children, showAxes, awaitingDelta }: NetworkTrafficProps) {
  const { t } = useTranslation()
  const latest = samples[samples.length - 1]
  const series = [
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
  ] as const
  return (
    <>
      <div className={children ? 'mb-2 flex flex-wrap items-center justify-between gap-2' : 'mt-2 mb-4'}>
        {children}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
          {series.map(({ dataKey, name, stroke, icon: Icon }) => (
            <span key={dataKey} title={name} className="inline-flex items-center gap-1 whitespace-nowrap">
              <Icon aria-hidden className="size-4" style={{ color: stroke }} />
              <span className="sr-only">{name}</span>
              <strong className={children ? 'text-xs font-medium' : 'text-sm leading-6 @xs:text-base'}>
                {awaitingDelta && latest?.[dataKey] == null ? (
                  <LoadingState compact className="size-4" label={name} />
                ) : (
                  formatMetric(latest?.[dataKey], 'B/s')
                )}
              </strong>
            </span>
          ))}
        </div>
      </div>
      <MetricAreaChart key={interfaceName} samples={samples} series={series} unit="B/s" showAxes={showAxes} />
    </>
  )
}
