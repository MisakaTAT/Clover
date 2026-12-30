import { memo } from 'react'
import { AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, YAxis } from 'recharts'
import { RollingMetrics, type MetricSeriesConfig } from '@/shared/components/rolling-metrics'
import { formatMetric, type MetricUnit } from '@/shared/lib/format'
import { formatNowTime } from '@/shared/lib/datetime'

interface MetricAreaChartProps<T> {
  samples: T[]
  series: readonly MetricSeriesConfig<T>[]
  unit: MetricUnit
  showAxes?: boolean
}

// Reserve space by unit so live tick changes don't shift the plot.
const axisWidth = { '%': 44, B: 52, 'B/s': 62 }
const percentTicks = [0, 25, 50, 75, 100]
const percentDomain: [number, number] = [0, 100]
const axesDomain: [number, 'auto'] = [0, 'auto']
const compactDomain: [number, (max: number) => number] = [0, (max: number) => Math.max(1, max * 1.1)]
const axesMargin = { top: 8, right: 0, bottom: 2, left: 0 }
const compactMargin = { top: 4, right: 0, bottom: 2, left: 0 }
const tooltipContentStyle = {
  background: 'var(--popover)',
  borderColor: 'var(--border)',
  borderRadius: 10,
  color: 'var(--popover-foreground)',
  boxShadow: 'var(--shadow-sm)',
  fontVariantNumeric: 'tabular-nums',
}

function formatAxisTick(value: number, unit: MetricUnit) {
  if (unit === '%') return value + '%'
  // Keep the value and unit in one SVG text span, even when font metrics vary.
  return formatMetric(value, unit).replace(' ', '\u202f')
}

const axisStyle = {
  axisLine: false,
  tickLine: false,
  tick: { fill: 'var(--muted-foreground)', style: { fontSize: 11 } },
  tickMargin: 6,
  tickSize: 0,
}

function MetricAreaChartInner<T extends { sampled_at: number }>({
  samples,
  series,
  unit,
  showAxes = false,
}: MetricAreaChartProps<T>) {
  const percentage = series.find((item) => item.yAxisId === 'percent')
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart
        data={samples}
        margin={showAxes ? axesMargin : compactMargin}
        className="text-2xs tabular-nums"
      >
        {showAxes && <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />}
        <YAxis
          {...axisStyle}
          hide={!showAxes}
          width={axisWidth[unit]}
          domain={showAxes ? axesDomain : compactDomain}
          allowDecimals={unit === '%'}
          tickFormatter={(value) => formatAxisTick(value, unit)}
        />
        {percentage && (
          <YAxis
            {...axisStyle}
            hide={!showAxes}
            yAxisId="percent"
            orientation="right"
            width={38}
            domain={percentDomain}
            ticks={percentTicks}
            tickFormatter={(value) => value + '%'}
          />
        )}
        <Tooltip
          isAnimationActive={false}
          labelFormatter={(time) => formatNowTime(Number(time) * 1000)}
          formatter={(value, _, item) =>
            formatMetric(Number(value), percentage && item.dataKey === percentage.dataKey ? '%' : unit)
          }
          contentStyle={tooltipContentStyle}
        />
        <RollingMetrics samples={samples} series={series} showAxes={showAxes} />
      </AreaChart>
    </ResponsiveContainer>
  )
}

export const MetricAreaChart = memo(MetricAreaChartInner) as typeof MetricAreaChartInner
