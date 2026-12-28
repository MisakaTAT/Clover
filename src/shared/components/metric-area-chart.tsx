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

export function MetricAreaChart<T extends { sampled_at: number }>({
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
        margin={{ top: showAxes ? 8 : 4, right: 0, bottom: 2, left: 0 }}
        className="text-2xs tabular-nums"
      >
        {showAxes && <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />}
        <YAxis
          {...axisStyle}
          hide={!showAxes}
          width={axisWidth[unit]}
          domain={showAxes ? [0, 'auto'] : [0, (max: number) => Math.max(1, max * 1.1)]}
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
            domain={[0, 100]}
            ticks={[0, 25, 50, 75, 100]}
            tickFormatter={(value) => value + '%'}
          />
        )}
        <Tooltip
          isAnimationActive={false}
          labelFormatter={(time) => formatNowTime(Number(time) * 1000)}
          formatter={(value, _, item) =>
            formatMetric(Number(value), percentage && item.dataKey === percentage.dataKey ? '%' : unit)
          }
          contentStyle={{
            background: 'var(--popover)',
            borderColor: 'var(--border)',
            borderRadius: 10,
            color: 'var(--popover-foreground)',
            boxShadow: 'var(--shadow-sm)',
            fontVariantNumeric: 'tabular-nums',
          }}
        />
        <RollingMetrics samples={samples} series={series} showAxes={showAxes} />
      </AreaChart>
    </ResponsiveContainer>
  )
}
