import { LoadingState } from '@/shared/components/loading-state'
import { qk } from '@/shared/api/query-keys'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { commands } from '@/types/app-bindings'
import { getErrorMessage } from '@/shared/lib/errors'
import { formatNowTime } from '@/shared/lib/datetime'
import prettyBytes from 'pretty-bytes'

const colors = {
  cpu_percent: 'var(--chart-1)',
  mb: 'var(--chart-2)',
  mem_percent: 'var(--chart-1)',
  net_rx_bytes: 'var(--chart-3)',
  net_tx_bytes: 'var(--chart-1)',
  blk_read_bytes: 'var(--chart-4)',
  blk_write_bytes: 'var(--chart-2)',
}
const time = (s: number) => formatNowTime(s * 1000)

export default function ContainerStatsView({ envId, containerId }: { envId: string; containerId: string }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: qk.statsHistory(envId, containerId),
    queryFn: () => commands.sampleContainerStatsHistory(envId, containerId, 150),
    refetchInterval: 2000,
    retry: false,
  })
  const data = (query.data ?? []).map((p) => ({ ...p, mb: p.mem_used_bytes / 1e6 }))
  const latest = data[data.length - 1]
  if (!latest)
    return query.error ? (
      <p role="alert" className="p-6 text-muted-foreground">
        {getErrorMessage(query.error)}
      </p>
    ) : (
      <LoadingState label={t('ui.stats.loading')} />
    )
  const charts = [
    { title: t('ui.stats.cpuPercent'), series: [['cpu_percent', 'CPU', '%']] },
    {
      title: t('ui.stats.memUsage'),
      series: [
        ['mb', t('ui.stats.memUsage'), 'MB'],
        ['mem_percent', t('ui.stats.memPercent'), '%'],
      ],
    },
    {
      title: t('ui.stats.network'),
      series: [
        ['net_rx_bytes', 'RX', 'B'],
        ['net_tx_bytes', 'TX', 'B'],
      ],
    },
    {
      title: t('ui.stats.disk'),
      series: [
        ['blk_read_bytes', t('ui.workbench.read'), 'B'],
        ['blk_write_bytes', t('ui.workbench.write'), 'B'],
      ],
    },
  ] as const
  return (
    <div className="space-y-3 bg-muted/20 p-4">
      {query.error && (
        <p role="alert" className="text-xs text-destructive">
          {getErrorMessage(query.error)}
        </p>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {charts.map(({ title, series }) => {
          const format = (value: number, unit: string) => (unit === 'B' ? prettyBytes(value) : value.toFixed(1) + unit)
          return (
            <section className="min-w-0 rounded-xl border border-border bg-card p-4" key={title}>
              <h3 className="font-semibold">{title}</h3>
              <div className="mt-2 mb-4 flex flex-wrap gap-x-4 gap-y-1">
                {series.map(([key, label, unit]) => (
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground" key={key}>
                    <span className="size-2 rounded-full" style={{ background: colors[key] }} />
                    {label}
                    <strong className="text-base text-foreground tabular-nums">{format(latest[key] ?? 0, unit)}</strong>
                  </span>
                ))}
              </div>
              <ResponsiveContainer width="100%" height={175}>
                <LineChart data={data} margin={{ right: 12, top: 4 }} className="text-[11px]">
                  <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
                  <XAxis
                    dataKey="sampled_at"
                    type="number"
                    domain={['dataMin', 'dataMax']}
                    tickFormatter={time}
                    minTickGap={35}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis width={65} tickLine={false} axisLine={false} tickFormatter={(v) => format(v, series[0][2])} />
                  {series[0][0] === 'mb' && (
                    <YAxis
                      yAxisId="percent"
                      width={40}
                      orientation="right"
                      domain={[0, 100]}
                      unit="%"
                      tickLine={false}
                      axisLine={false}
                    />
                  )}
                  <Tooltip
                    labelFormatter={(v) => time(Number(v))}
                    contentStyle={{ background: 'var(--popover)', borderColor: 'var(--border)', borderRadius: 8 }}
                    formatter={(v, name) => format(Number(v), series.find(([, label]) => label === name)?.[2] ?? '')}
                  />
                  {series.map(([key, label]) => (
                    <Line
                      key={key}
                      dataKey={key}
                      name={label}
                      yAxisId={key === 'mem_percent' ? 'percent' : 0}
                      stroke={colors[key]}
                      fill={colors[key]}
                      strokeWidth={2}
                      dot={data.length === 1}
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </section>
          )
        })}
      </div>
    </div>
  )
}
