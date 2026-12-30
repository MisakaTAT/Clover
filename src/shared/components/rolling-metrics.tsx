import { memo, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Area, type DataKey, usePlotArea, useXAxisScale, useYAxisScale, XAxis } from 'recharts'
import { METRIC_WINDOW_SECS } from '@/types/app-bindings'
import { formatNowTime } from '@/shared/lib/datetime'
import { prefersReducedMotion } from '@/shared/lib/motion'

interface RollingMetricsProps<T> {
  samples: T[]
  series: readonly MetricSeriesConfig<T>[]
  showAxes?: boolean
}

interface MetricWindow<T> {
  samples: T[]
  data: T[]
}

function planWindow<T extends { sampled_at: number }>(previous: MetricWindow<T>, samples: T[]) {
  const first = samples[0]?.sampled_at
  const end = samples[samples.length - 1]?.sampled_at
  const previousEnd = previous.samples[previous.samples.length - 1]?.sampled_at
  const continuous = previousEnd != null && samples.some((point) => point.sampled_at === previousEnd)
  const outgoing = continuous ? previous.data.filter((point) => point.sampled_at < first) : []
  const data = outgoing.length ? [...outgoing, ...samples] : samples
  const start = (end ?? 0) - METRIC_WINDOW_SECS
  const shift = continuous ? end - previousEnd : 0
  const origin = Math.min(data[0]?.sampled_at ?? start, start - shift)

  // Uneven sampling can put the left edge between points. Keep the segment crossing it.
  const before = outgoing[outgoing.length - 1]
  const settled = { samples, data: before && first > start ? [before, ...samples] : samples }
  return { data, origin, start, settled, shift }
}

export interface MetricSeriesConfig<T> {
  dataKey: keyof T & string & DataKey<T>
  name: string
  stroke: string
  yAxisId?: 0 | 'percent'
}

function MetricSeries<T extends { sampled_at: number }>({
  data,
  left,
  dataKey,
  name,
  stroke,
  areaFill,
  yAxisId = 0,
}: MetricSeriesConfig<T> & { data: T[]; left: number; areaFill: string }) {
  const plot = usePlotArea()
  const x = useXAxisScale()
  const y = useYAxisScale(yAxisId)
  const first = data.find((point) => point[dataKey] != null)
  const bottom = plot && plot.y + plot.height
  const right = first ? x?.(first.sampled_at) : plot && plot.x + plot.width
  const top = first ? y?.(first[dataKey]) : bottom
  const props = {
    data,
    dataKey,
    name,
    stroke,
    yAxisId,
    strokeWidth: 2,
    zIndex: 0,
    isAnimationActive: false,
    // Recharts renders a dot for a single point even with dot={false}.
    dot: data.length === 1 ? () => <></> : false,
  }

  // Keep the leading edge out of the samples used for tooltips.
  let extension
  if (bottom != null && right != null && top != null && right > left) {
    const end = bottom === top ? right : Math.max(left, right - 12)
    const mid = (end + right) / 2
    const rise = `M${end},${bottom} C${mid},${bottom} ${mid},${top} ${right},${top}`
    extension = (
      <g pointerEvents="none" aria-hidden="true">
        {end < right && (
          <>
            <path d={`${rise} V${bottom} Z`} fill={areaFill} />
            <path d={rise} stroke={stroke} strokeWidth={2} fill="none" />
          </>
        )}
        <line x1={left} x2={end} y1={bottom} y2={bottom} stroke={stroke} strokeWidth={2} />
      </g>
    )
  }
  return (
    <>
      {extension}
      <Area {...props} fill={areaFill} fillOpacity={1} type="monotone" />
    </>
  )
}

function RollingMetricsInner<T extends { sampled_at: number }>({
  samples,
  series,
  showAxes = false,
}: RollingMetricsProps<T>) {
  const plot = usePlotArea()
  const clip = useId()
  const layer = useRef<SVGGElement>(null)
  const [previous, setPrevious] = useState({ samples, data: samples })
  const frame = useMemo(() => planWindow(previous, samples), [previous, samples])
  const pixelsPerSecond = (plot?.width ?? 0) / METRIC_WINDOW_SECS

  useLayoutEffect(() => {
    if (previous.samples === samples) return
    const finish = () => setPrevious(frame.settled)
    if (!frame.shift || !pixelsPerSecond || !layer.current?.animate || prefersReducedMotion()) {
      finish()
      return
    }
    const animation = layer.current.animate(
      [{ transform: `translateX(${frame.shift * pixelsPerSecond}px)` }, { transform: 'translateX(0px)' }],
      { duration: 560, easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)' }
    )
    animation.onfinish = finish
    return () => {
      animation.onfinish = null
      animation.cancel()
    }
  }, [previous, samples, frame, pixelsPerSecond])

  const intervals = Math.max(1, Math.min(4, Math.floor((plot?.width ?? 0) / 76)))
  const padding = (frame.origin - frame.start) * pixelsPerSecond
  return (
    <>
      {/* Extend the scale offscreen. allowDataOverflow would clip each series inside the moving layer. */}
      <XAxis
        hide={!showAxes}
        axisLine={false}
        tickLine={false}
        tick={samples.length > 0 && { fill: 'var(--muted-foreground)' }}
        tickMargin={8}
        height={24}
        ticks={
          showAxes
            ? Array.from({ length: intervals + 1 }, (_, i) => frame.start + (i * METRIC_WINDOW_SECS) / intervals)
            : undefined
        }
        tickFormatter={(time) => formatNowTime(time * 1000)}
        interval="preserveStartEnd"
        dataKey="sampled_at"
        type="number"
        domain={[frame.origin, frame.start + METRIC_WINDOW_SECS]}
        padding={{ left: padding }}
      />
      {plot && (
        <defs>
          {series.map(({ dataKey, stroke }) => (
            <linearGradient
              key={dataKey}
              id={clip + dataKey}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1="0"
              x2="0"
              y2="100%"
            >
              <stop offset="0%" stopColor={stroke} stopOpacity={0.2} />
              <stop offset="100%" stopColor={stroke} stopOpacity={0.01} />
            </linearGradient>
          ))}
          <clipPath id={clip}>
            <rect x={plot.x} y={plot.y - 4} width={plot.width} height={plot.height + 8} />
          </clipPath>
        </defs>
      )}
      <g clipPath={plot ? `url(#${clip})` : undefined}>
        <g ref={layer}>
          {series.map((item) => (
            <MetricSeries
              key={item.dataKey}
              {...item}
              areaFill={`url(#${clip}${item.dataKey})`}
              data={frame.data}
              left={(plot?.x ?? 0) + padding}
            />
          ))}
        </g>
      </g>
    </>
  )
}

export const RollingMetrics = memo(RollingMetricsInner) as typeof RollingMetricsInner
