import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CartesianGrid, Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatBytes } from '@/shared/lib/format'
import { formatNowTime } from '@/shared/lib/datetime'
import type { HostMetrics, HostMetricSample } from '@/types/app-bindings'

const time = (v: number) => formatNowTime(v * 1000)
const pct = (v: number | null) => (v == null ? '—' : v.toFixed(1) + '%')
const capacity = (used: number, total: number) => formatBytes(used) + ' / ' + formatBytes(total)

interface HostResourcesProps {
  metrics: HostMetrics
  history: HostMetricSample[]
  ncpu?: string
}

export default function HostResources({ metrics: m, history, ncpu }: HostResourcesProps) {
  const { t } = useTranslation()
  const gradient = useId()
  const series = [
    {
      key: 'cpu_percent',
      label: 'CPU',
      color: 'var(--chart-1)',
      fill: 'bg-chart-1',
      meta: ncpu ? t('ui.dashboard.cores') + ' · ' + ncpu : '—',
    },
    {
      key: 'mem_percent',
      label: t('ui.overview.memory'),
      color: 'var(--chart-2)',
      fill: 'bg-chart-2',
      meta: capacity(m.mem_used_bytes, m.mem_total_bytes),
    },
  ] as const
  const readouts = [
    ...series,
    {
      key: 'disk_percent',
      label: t('ui.dashboard.disk'),
      fill: 'bg-chart-3',
      meta: m.disk_total_bytes ? capacity(m.disk_used_bytes, m.disk_total_bytes) : '—',
    },
  ] as const

  return (
    <section className="motion-enter flex min-w-0 flex-col rounded-xl border border-border bg-card p-5 xl:col-span-8">
      <dl className="grid grid-cols-1 gap-4 pb-5 sm:grid-cols-3 sm:divide-x sm:divide-border">
        {readouts.map(({ key, label, fill, meta }) => {
          const value = key === 'disk_percent' && !m.disk_total_bytes ? null : m[key]
          return (
            <div key={key} className="flex min-w-0 flex-col tabular-nums sm:not-last:pr-4">
              <dt className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className={'size-2 rounded-full ' + fill} />
                {label}
              </dt>
              <dd className="mt-1 text-xl font-semibold">{pct(value)}</dd>
              <dd className="mb-3 text-xs text-muted-foreground">{meta}</dd>
              <dd className="mt-auto h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div
                  className={'h-full rounded-full motion-safe:transition-[width] motion-safe:duration-300 ' + fill}
                  style={{ width: Math.min(100, Math.max(0, value ?? 0)) + '%' }}
                />
              </dd>
            </div>
          )
        })}
      </dl>
      <div className="min-h-[210px] flex-1">
        <ResponsiveContainer width="100%" height={210}>
          <AreaChart data={history} margin={{ top: 5, right: 20 }} className="text-[11px]">
            <defs>
              {series.map(({ key, color }) => (
                <linearGradient key={key} id={gradient + key} x1="0" y1="0" x2="0" y2="100%">
                  <stop offset="0%" stopColor={color} stopOpacity={0.2} />
                  <stop offset="100%" stopColor={color} stopOpacity={0.01} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
            <XAxis
              dataKey="sampled_at"
              type="number"
              domain={['dataMin', 'dataMax']}
              tickFormatter={time}
              minTickGap={42}
              tick={{ fill: 'var(--muted-foreground)' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: 'var(--muted-foreground)' }}
              domain={[0, 100]}
              width={42}
              unit="%"
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              labelFormatter={(s) => time(Number(s))}
              formatter={(v) => pct(Number(v))}
              contentStyle={{
                background: 'var(--popover)',
                borderColor: 'var(--border)',
                borderRadius: 10,
                color: 'var(--popover-foreground)',
                boxShadow: 'var(--shadow-sm)',
                fontVariantNumeric: 'tabular-nums',
              }}
            />
            {series.map(({ key, color, label }) => (
              <Area
                key={key}
                dataKey={key}
                name={label}
                stroke={color}
                strokeWidth={2}
                fill={`url(#${gradient}${key})`}
                fillOpacity={1}
                dot={history.length === 1}
                isAnimationActive={false}
                type="monotone"
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}
