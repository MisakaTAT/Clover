import type { ForwardReading } from '@/features/port-forward/api/use-port-forwards'
import { ForwardSpeedsContext } from '@/features/port-forward/model/forward-traffic-context'
import { readingProps } from '@/shared/lib/reading-props'
import { memo, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Activity } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatBytes, formatMetric, MISSING_VALUE } from '@/shared/lib/format'
import { prefersReducedMotion } from '@/shared/lib/motion'
import { surfaceCard } from '@/shared/styles/variants'
import { cn } from '@/shared/lib/utils'
import { METRIC_WINDOW_SECS } from '@/types/app-bindings'
import {
  TRAFFIC_CAPACITY,
  useTrafficHistory,
  type TrafficSample,
} from '@/features/port-forward/lib/use-traffic-history'
import { PortForwardTrafficChart } from '@/features/port-forward/ui/port-forward-traffic-chart'

function StableSlot({
  align = 'start',
  className,
  title,
  children,
}: {
  align?: 'start' | 'end'
  className?: string
  title?: string
  children: ReactNode
}) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex shrink-0 items-center whitespace-nowrap tabular-nums',
        align === 'end' && 'justify-end',
        className
      )}
    >
      <span className="inline-flex items-center gap-1 whitespace-nowrap">{children}</span>
    </span>
  )
}

export const Rates = memo(function Rates({ reading }: { reading?: Pick<ForwardReading, 'tx' | 'rx' | 'staleAt'> }) {
  const { t } = useTranslation()
  const txText = formatMetric(reading?.tx, 'B/s')
  const rxText = formatMetric(reading?.rx, 'B/s')
  return (
    <span
      {...readingProps(reading?.staleAt)}
      className="inline-flex shrink-0 items-center gap-3 text-xs whitespace-nowrap tabular-nums"
    >
      <StableSlot align="end" className="min-w-[5.25rem]" title={t('ui.portForward.kpiTx')}>
        <ArrowUp className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
        <span>{txText}</span>
      </StableSlot>
      <StableSlot align="end" className="min-w-[5.25rem]" title={t('ui.portForward.kpiRx')}>
        <ArrowDown className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden />
        <span>{rxText}</span>
      </StableSlot>
    </span>
  )
})

export const RuleRates = memo(function RuleRates({ ruleId }: { ruleId: string }) {
  const speeds = useContext(ForwardSpeedsContext)
  return <Rates reading={speeds.get(ruleId)} />
})

export const TrafficCounters = memo(function TrafficCounters({
  connections,
  txTotal,
  rxTotal,
  staleAt,
  className,
  valueClassName,
  ...props
}: {
  connections: number | null | undefined
  txTotal: number | null | undefined
  rxTotal: number | null | undefined
  staleAt?: number
  className?: string
  valueClassName?: string
  'data-slot'?: string
  'aria-hidden'?: boolean
}) {
  const { t } = useTranslation()
  const connText = connections ?? MISSING_VALUE
  const txText = txTotal != null ? formatBytes(txTotal) : MISSING_VALUE
  const rxText = rxTotal != null ? formatBytes(rxTotal) : MISSING_VALUE
  return (
    <div
      {...readingProps(staleAt)}
      {...props}
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums',
        className
      )}
    >
      <span className="shrink-0 whitespace-nowrap">
        {t('ui.portForward.activeConnections')}{' '}
        <StableSlot className={cn('min-w-[1.5rem]', valueClassName)}>{connText}</StableSlot>
      </span>
      <span className="shrink-0 whitespace-nowrap">
        {t('ui.portForward.txTotal')}{' '}
        <StableSlot className={cn('min-w-[3.75rem]', valueClassName)}>{txText}</StableSlot>
      </span>
      <span className="shrink-0 whitespace-nowrap">
        {t('ui.portForward.rxTotal')}{' '}
        <StableSlot className={cn('min-w-[3.75rem]', valueClassName)}>{rxText}</StableSlot>
      </span>
    </div>
  )
})

export const RuleTrafficCounters = memo(function RuleTrafficCounters({ ruleId }: { ruleId: string }) {
  const speed = useContext(ForwardSpeedsContext).get(ruleId)
  return (
    <TrafficCounters
      connections={speed?.active_connections}
      txTotal={speed?.tx_total_bytes}
      rxTotal={speed?.rx_total_bytes}
      staleAt={speed?.staleAt}
    />
  )
})

interface TrafficProps {
  active: { id: string }[]
}

function aggregateTraffic({
  active,
  speeds,
}: {
  active: { id: string }[]
  speeds: ReadonlyMap<string, ForwardReading>
}) {
  let tx = 0
  let rx = 0
  let hasRates = active.length > 0
  let oldest = Infinity
  let newest = 0
  let staleAt: number | undefined

  let connections = 0
  let txTotal = 0
  let rxTotal = 0
  let hasCounters = active.length > 0

  for (const rule of active) {
    const sample = speeds.get(rule.id)
    if (!sample) {
      hasRates = false
      hasCounters = false
      continue
    }
    if (sample.staleAt != null) staleAt = Math.min(staleAt ?? Infinity, sample.staleAt)
    connections += sample.active_connections
    txTotal += sample.tx_total_bytes
    rxTotal += sample.rx_total_bytes
    if (sample.tx == null || sample.rx == null) {
      hasRates = false
    } else {
      oldest = Math.min(oldest, sample.at)
      newest = Math.max(newest, sample.at)
      tx += sample.tx
      rx += sample.rx
    }
  }

  return {
    rate: hasRates ? { tx, rx, at: oldest, staleAt, sameSnapshot: oldest === newest } : undefined,
    totals: {
      connections: hasCounters ? connections : null,
      txTotal: hasCounters ? txTotal : null,
      rxTotal: hasCounters ? rxTotal : null,
      staleAt,
    },
  }
}

const SPARK_WIDTH = METRIC_WINDOW_SECS
const SPARK_TOP = 3
const SPARK_BOTTOM = 21

function buildSmoothPaths(points: { x: number; y: number }[]) {
  if (points.length < 2) return null
  let line = `M ${points[0].x} ${points[0].y}`
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1]
    const curr = points[i]
    const midX = (prev.x + curr.x) / 2
    line += ` C ${midX} ${prev.y} ${midX} ${curr.y} ${curr.x} ${curr.y}`
  }
  const first = points[0]
  const last = points[points.length - 1]
  const area = `${line} L ${last.x} ${SPARK_BOTTOM} L ${first.x} ${SPARK_BOTTOM} Z`
  return { line, area }
}

function TrafficSparkline({ history, hidden }: { history: TrafficSample[]; hidden: boolean }) {
  const gradientId = useId().replace(/:/g, '')
  const svgRef = useRef<SVGSVGElement>(null)
  const prevEndRef = useRef<number | undefined>(undefined)

  const { txPaths, rxPaths, endAt } = useMemo(() => {
    const visible = history.slice(-TRAFFIC_CAPACITY)
    const end = visible[visible.length - 1]?.at
    if (end == null) return { txPaths: null, rxPaths: null, endAt: undefined }
    const max = Math.max(1, ...visible.flatMap((p) => [p.tx, p.rx]))
    const toX = (at: number) => SPARK_WIDTH - (end - at) / 1000
    const toY = (v: number) => SPARK_BOTTOM - ((SPARK_BOTTOM - SPARK_TOP) * v) / max
    return {
      endAt: end,
      txPaths: buildSmoothPaths(visible.map((p) => ({ x: toX(p.at), y: toY(p.tx) }))),
      rxPaths: buildSmoothPaths(visible.map((p) => ({ x: toX(p.at), y: toY(p.rx) }))),
    }
  }, [history])

  useLayoutEffect(() => {
    const prevEnd = prevEndRef.current
    prevEndRef.current = endAt
    if (hidden || endAt == null || prevEnd == null || endAt <= prevEnd) return
    const shiftSecs = (endAt - prevEnd) / 1000
    if (shiftSecs <= 0 || shiftSecs >= METRIC_WINDOW_SECS || !svgRef.current?.animate || prefersReducedMotion()) return
    const animation = svgRef.current.animate(
      [{ transform: `translateX(${(shiftSecs / METRIC_WINDOW_SECS) * 100}%)` }, { transform: 'translateX(0%)' }],
      { duration: 560, easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)' }
    )
    return () => animation.cancel()
  }, [endAt, hidden])

  return (
    <div
      aria-hidden
      data-slot="traffic-sparkline"
      className={cn(
        'absolute inset-0 flex items-center motion-safe:transition-[opacity,transform] motion-safe:duration-200 motion-safe:ease-[var(--ease-panel)]',
        hidden ? 'pointer-events-none translate-y-2.5 scale-y-75 opacity-0' : 'translate-y-0 scale-y-100 opacity-100'
      )}
    >
      <div className="relative h-6 w-full overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 bottom-[3px] h-px bg-border/65" />
        <svg
          ref={svgRef}
          className="h-6 w-full overflow-visible"
          viewBox={`0 0 ${SPARK_WIDTH} 24`}
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient
              id={`${gradientId}-tx`}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
              className="text-emerald-600 dark:text-emerald-400"
            >
              <stop offset="0%" stopColor="currentColor" stopOpacity={0.24} />
              <stop offset="100%" stopColor="currentColor" stopOpacity={0.01} />
            </linearGradient>
            <linearGradient
              id={`${gradientId}-rx`}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
              className="text-sky-600 dark:text-sky-400"
            >
              <stop offset="0%" stopColor="currentColor" stopOpacity={0.18} />
              <stop offset="100%" stopColor="currentColor" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          {rxPaths && (
            <g className="text-sky-600 dark:text-sky-400">
              <path d={rxPaths.area} fill={`url(#${gradientId}-rx)`} />
              <path
                d={rxPaths.line}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )}
          {txPaths && (
            <g className="text-emerald-600 dark:text-emerald-400">
              <path d={txPaths.area} fill={`url(#${gradientId}-tx)`} />
              <path
                d={txPaths.line}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )}
        </svg>
      </div>
    </div>
  )
}

export const ForwardTraffic = memo(function ForwardTraffic({ active }: TrafficProps) {
  const { t } = useTranslation()
  const speeds = useContext(ForwardSpeedsContext)
  const panel = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed')
  const open = phase === 'open'
  const { rate, totals } = aggregateTraffic({ active, speeds })
  const history = useTrafficHistory(rate?.sameSnapshot ? rate : undefined)
  const flowing = Boolean(rate && (rate.tx > 0 || rate.rx > 0))

  useLayoutEffect(() => {
    if (phase !== 'closing') return
    // Only wait for the panel itself. Reduced motion leaves no transitions to await.
    const transitions = panel.current?.getAnimations?.() ?? []
    let cancelled = false
    void Promise.allSettled(transitions.map((transition) => transition.finished)).then(() => {
      if (!cancelled) setPhase('closed')
    })
    return () => {
      cancelled = true
    }
  }, [phase])

  return (
    <section className={cn('overflow-hidden', surfaceCard)}>
      <button
        type="button"
        className="flex h-11 w-full cursor-pointer items-center gap-3 px-4 text-left text-xs font-medium hover:bg-muted/25 motion-safe:transition-colors"
        aria-expanded={open}
        onClick={() => setPhase(open ? 'closing' : 'open')}
      >
        <span className="inline-flex shrink-0 items-center gap-2">
          <Activity
            className={cn(
              'size-4 shrink-0 motion-safe:transition-colors',
              flowing ? 'text-primary' : 'text-muted-foreground'
            )}
            aria-hidden
          />
          <span className="sr-only @sm:not-sr-only @sm:shrink-0">{t('ui.portForward.traffic')}</span>
        </span>

        <div className="relative h-7 min-w-0 flex-1 overflow-hidden">
          <TrafficSparkline history={history} hidden={open} />
          <TrafficCounters
            data-slot="traffic-summary"
            aria-hidden={!open}
            connections={totals.connections}
            txTotal={totals.txTotal}
            rxTotal={totals.rxTotal}
            staleAt={totals.staleAt}
            valueClassName="font-medium text-foreground/85"
            className={cn(
              'absolute inset-0 hidden flex-nowrap font-normal motion-safe:transition-[opacity,transform] motion-safe:duration-200 motion-safe:ease-[var(--ease-panel)] @lg:flex',
              open ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-2 opacity-0'
            )}
          />
        </div>

        <Rates reading={rate} />
        <ChevronDown
          className={cn(
            'size-4 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-[var(--ease-panel)]',
            open && 'rotate-180'
          )}
          aria-hidden
        />
      </button>
      <div
        ref={panel}
        data-slot="traffic-panel"
        inert={!open}
        aria-hidden={!open}
        className={cn(
          'grid overflow-clip motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-220 motion-safe:ease-[var(--ease-panel)]',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        )}
      >
        <div className="min-h-0 min-w-0">
          {phase !== 'closed' && <PortForwardTrafficChart samples={history} />}
          <TrafficCounters
            connections={totals.connections}
            txTotal={totals.txTotal}
            rxTotal={totals.rxTotal}
            staleAt={totals.staleAt}
            valueClassName="text-foreground/80"
            className="border-t border-border/50 bg-surface-subtle/20 px-4 py-2 @lg:hidden"
          />
        </div>
      </div>
    </section>
  )
})
