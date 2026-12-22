import { Expandable } from '@/shared/components/expandable'
import { useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Activity } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatSpeed } from '@/features/port-forward/model/forward-state'
import { useTrafficHistory } from '@/features/port-forward/lib/use-traffic-history'
import { PortForwardTrafficChart } from '@/features/port-forward/ui/port-forward-traffic-chart'

export function Rates({ tx, rx }: { tx: number; rx: number }) {
  return (
    <span className="inline-flex items-center gap-3 font-mono text-xs whitespace-nowrap tabular-nums">
      <span className="inline-flex items-center gap-1">
        <ArrowUp className="size-3.5 text-emerald-600 dark:text-emerald-400" />
        {formatSpeed(tx)}
      </span>
      <span className="inline-flex items-center gap-1">
        <ArrowDown className="size-3.5 text-sky-600 dark:text-sky-400" />
        {formatSpeed(rx)}
      </span>
    </span>
  )
}

export function ForwardTraffic({ tx, rx, scope }: { tx: number; rx: number; scope: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const history = useTrafficHistory(tx, rx, scope)
  const max = Math.max(1, ...history.flatMap((p) => [p.tx, p.rx]))
  return (
    <section className="rounded-xl border bg-card">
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
        <Rates tx={tx} rx={rx} />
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
