import type { ForwardReading } from '@/features/port-forward/api/use-port-forwards'
import { readingProps } from '@/shared/lib/reading-props'
import { Expandable } from '@/shared/components/expandable'
import { useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Activity } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatMetric } from '@/shared/lib/format'
import { surfaceCard } from '@/shared/styles/variants'
import { useTrafficHistory } from '@/features/port-forward/lib/use-traffic-history'
import { PortForwardTrafficChart } from '@/features/port-forward/ui/port-forward-traffic-chart'

export function Rates({ reading }: { reading?: Pick<ForwardReading, 'tx' | 'rx' | 'staleAt'> }) {
  return (
    <span
      {...readingProps(reading?.staleAt)}
      className="inline-flex items-center gap-3 text-xs whitespace-nowrap tabular-nums"
    >
      <span className="inline-flex items-center gap-1">
        <ArrowUp className="size-3.5 text-emerald-600 dark:text-emerald-400" />
        {formatMetric(reading?.tx, 'B/s')}
      </span>
      <span className="inline-flex items-center gap-1">
        <ArrowDown className="size-3.5 text-sky-600 dark:text-sky-400" />
        {formatMetric(reading?.rx, 'B/s')}
      </span>
    </span>
  )
}

interface TrafficProps {
  active: { id: string }[]
  speeds: Map<string, ForwardReading>
}

function totalTraffic({ active, speeds }: TrafficProps) {
  let tx = 0
  let rx = 0
  let oldest = Infinity
  let newest = 0
  let staleAt: number | undefined
  for (const rule of active) {
    const sample = speeds.get(rule.id)
    if (sample?.tx == null || sample.rx == null) return
    oldest = Math.min(oldest, sample.at)
    newest = Math.max(newest, sample.at)
    if (sample.staleAt != null) staleAt = Math.min(staleAt ?? Infinity, sample.staleAt)
    tx += sample.tx
    rx += sample.rx
  }
  return { tx, rx, at: oldest, staleAt, sameSnapshot: oldest === newest }
}

export function ForwardTraffic(props: TrafficProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const total = totalTraffic(props)
  const history = useTrafficHistory(total?.sameSnapshot ? total : undefined)
  const max = Math.max(1, ...history.flatMap((p) => [p.tx, p.rx]))
  return (
    <section className={surfaceCard}>
      <button
        type="button"
        className="flex h-11 w-full items-center gap-3 px-3 text-xs font-medium"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Activity className="size-4 shrink-0 text-muted-foreground" />
        <span className="sr-only @sm:not-sr-only @sm:shrink-0">{t('ui.portForward.traffic')}</span>
        <svg className="h-6 min-w-0 flex-1" viewBox="0 0 60 24" preserveAspectRatio="none" aria-hidden>
          {(['tx', 'rx'] as const).map((key) => (
            <polyline
              key={key}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
              className={key === 'tx' ? 'text-emerald-600 dark:text-emerald-400' : 'text-sky-600 dark:text-sky-400'}
              points={history.map((p, i) => 60 - history.length + i + ',' + (22 - (20 * p[key]) / max)).join(' ')}
            />
          ))}
        </svg>
        <Rates reading={total} />
        <ChevronDown
          className={'size-4 shrink-0 text-muted-foreground transition-transform ' + (open ? 'rotate-180' : '')}
        />
      </button>
      <Expandable open={open}>
        <PortForwardTrafficChart samples={history} />
      </Expandable>
    </section>
  )
}
