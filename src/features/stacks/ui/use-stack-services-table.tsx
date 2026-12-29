import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, ChevronRight } from 'lucide-react'
import type { InlineReading } from '@/features/containers/api/use-inline-stats'
import { ContainerPortsCell } from '@/features/containers/ui/container-ports-cell'
import { ContainerHealthBadge, ContainerStateBadge } from '@/features/containers/ui/container-state-badge'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { deploymentBadges } from '@/features/images/lib/image-updates'
import { ToneBadge, type ColumnDef } from '@/shared/components'
import { actions, compact, content, flex, TableText } from '@/shared/components/data-table'
import { ProgressBar } from '@/shared/components/progress-bar'
import { formatBytes, formatMetric, MISSING_VALUE } from '@/shared/lib/format'
import { readingProps } from '@/shared/lib/reading-props'
import { cn } from '@/shared/lib/utils'
import type { Container, StackDetail } from '@/types/app-bindings'

export type StackServiceRow =
  | {
      kind: 'group'
      id: string
      name: string
      all: Container[]
      open: boolean
      image: string
      ports: string
      ips: string[]
      volumes: string[]
      networks: string[]
      worstHealth?: Container
      localOnly: boolean
    }
  | {
      kind: 'empty'
      id: string
      name: string
    }
  | {
      kind: 'container'
      id: string
      container: Container
      indent: boolean
      isChild: boolean
      localOnly: boolean
    }

interface AggregatedStats {
  staleAt?: number
  cpuStaleAt?: number
  cpu_percent: number | null
  mem_percent: number
  mem_usage: string
  mem_limit: string
  net_rx_bytes: number
  net_tx_bytes: number
  blk_read_bytes: number
  blk_write_bytes: number
}

export interface StackServicesContextValue {
  status: StackDetail['summary']['status']
  emptyLabel: 'ui.stacks.unknown' | 'ui.stacks.noContainer'
  hasGroups: boolean
  toggleGroup: (name: string) => void
  openContainer: (containerId: string, tab?: 'logs' | 'terminal') => void
  renderRowActions: (row: StackServiceRow) => ReactNode
}

export const StackServicesContext = createContext<StackServicesContextValue | null>(null)
export const StackServicesStatsContext = createContext<ReadonlyMap<string, InlineReading> | undefined>(undefined)
export const StackServicesRestartsContext = createContext<ReadonlyMap<string, number> | undefined>(undefined)

function aggregateReplicaStats(
  containers: Container[],
  stats: ReadonlyMap<string, InlineReading> | undefined
): AggregatedStats | undefined {
  if (!stats?.size) return undefined
  let running = 0
  let count = 0
  let cpuSum = 0
  let cpuCount = 0
  let staleAt: number | undefined
  let cpuStaleAt: number | undefined
  let memUsed = 0
  let maxLimit = 0
  let sumLimits = 0
  let netRx = 0
  let netTx = 0
  let blkRead = 0
  let blkWrite = 0
  for (const c of containers) {
    if (c.state !== 'running') continue
    running += 1
    const reading = stats.get(c.id)
    const s = reading?.sample
    if (!s) continue
    if (reading.staleAt != null) staleAt = Math.min(staleAt ?? Infinity, reading.staleAt)
    if (reading.cpuStaleAt != null) cpuStaleAt = Math.min(cpuStaleAt ?? Infinity, reading.cpuStaleAt)
    count += 1
    if (reading.cpu_percent != null) {
      cpuSum += reading.cpu_percent
      cpuCount += 1
    }
    memUsed += s.mem_used_bytes
    if (s.mem_limit_bytes > maxLimit) maxLimit = s.mem_limit_bytes
    sumLimits += s.mem_limit_bytes
    netRx += s.net_rx_bytes
    netTx += s.net_tx_bytes
    blkRead += s.blk_read_bytes
    blkWrite += s.blk_write_bytes
  }
  if (!count || count !== running) return undefined
  const memLimit = memUsed > maxLimit ? sumLimits : maxLimit
  const memPercent = memLimit > 0 ? Math.round((memUsed / memLimit) * 1000) / 10 : 0
  return {
    staleAt,
    cpuStaleAt,
    cpu_percent: cpuCount === running ? cpuSum : null,
    mem_percent: memPercent,
    mem_usage: formatBytes(memUsed),
    mem_limit: formatBytes(memLimit),
    net_rx_bytes: netRx,
    net_tx_bytes: netTx,
    blk_read_bytes: blkRead,
    blk_write_bytes: blkWrite,
  }
}

function rowMetrics(
  row: StackServiceRow,
  stats: ReadonlyMap<string, InlineReading> | undefined
): AggregatedStats | undefined {
  if (row.kind === 'empty') return undefined
  if (row.kind === 'group') return aggregateReplicaStats(row.all, stats)
  const reading = stats?.get(row.container.id)
  const s = reading?.sample
  if (!s) return undefined
  return {
    staleAt: reading.staleAt,
    cpuStaleAt: reading.cpuStaleAt,
    cpu_percent: reading.cpu_percent,
    mem_percent: s.mem_percent ?? 0,
    mem_usage: s.mem_usage,
    mem_limit: s.mem_limit,
    net_rx_bytes: s.net_rx_bytes,
    net_tx_bytes: s.net_tx_bytes,
    blk_read_bytes: s.blk_read_bytes,
    blk_write_bytes: s.blk_write_bytes,
  }
}

export function useStackServicesTable() {
  const { t } = useTranslation()
  const columns: ColumnDef<StackServiceRow>[] = useMemo(
    () => [
      {
        id: 'name',
        ...flex(184, 3, 360),
        enableHiding: false,
        enableSorting: false,
        header: t('ui.common.name'),
        cell: function Name({ row }) {
          const ctx = useContext(StackServicesContext)!
          const item = row.original
          if (item.kind === 'group') {
            return (
              <button
                type="button"
                className="flex w-full cursor-pointer items-center gap-2 text-left"
                aria-expanded={item.open}
                onClick={() => ctx.toggleGroup(item.name)}
              >
                <ChevronRight
                  className={cn('size-4 shrink-0 text-muted-foreground transition-transform', item.open && 'rotate-90')}
                />
                <span className="truncate font-medium text-foreground" title={item.name}>
                  {item.name}
                </span>
              </button>
            )
          }
          if (item.kind === 'empty') {
            return (
              <div className="flex min-w-0 items-center gap-2">
                {ctx.hasGroups && <span className="size-4 shrink-0" aria-hidden />}
                <span className="truncate font-medium text-foreground" title={item.name}>
                  {item.name}
                </span>
              </div>
            )
          }
          const c = item.container
          return (
            <div className="flex min-w-0 items-center gap-2">
              {item.indent && <span className="size-4 shrink-0" aria-hidden />}
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  className="block w-full cursor-pointer truncate text-left font-medium text-primary hover:underline"
                  title={c.name}
                  onClick={() => ctx.openContainer(c.id)}
                >
                  {c.name}
                </button>
                <TableText value={c.id.slice(0, 12)} title={c.id} className="mt-0.5 font-mono text-xs" />
              </div>
            </div>
          )
        },
      },
      {
        id: 'state',
        ...compact('status'),
        enableHiding: false,
        enableSorting: false,
        header: t('ui.containers.colState'),
        cell: function State({ row }) {
          const { status, emptyLabel } = useContext(StackServicesContext)!
          const item = row.original
          const unknown = (
            <ToneBadge tone="warning" dot>
              {t('ui.stacks.unknown')}
            </ToneBadge>
          )
          if (item.kind === 'empty') {
            return (
              <ToneBadge tone={status === 'unknown' ? 'warning' : 'muted'} dot>
                {t(emptyLabel)}
              </ToneBadge>
            )
          }
          const unavailable = (c: Container) => status === 'unknown' || !c.state || c.state === 'unknown'
          if (item.kind === 'group') {
            if (item.all.some(unavailable)) return unknown
            const total = item.all.length
            const running = item.all.filter((c) => c.state === 'running').length
            return (
              <ToneBadge tone={running === total ? 'success' : running ? 'warning' : 'muted'} dot>
                {t(running === total ? 'ui.stacks.running' : running ? 'ui.stacks.partial' : 'ui.stacks.stopped')}
              </ToneBadge>
            )
          }
          const c = item.container
          return unavailable(c) ? unknown : <ContainerStateBadge state={c.state} status={c.status} />
        },
      },
      {
        id: 'replicas',
        ...compact('services'),
        enableSorting: false,
        header: t('ui.stacks.colReplicas'),
        cell: function Replicas({ row }) {
          const { status } = useContext(StackServicesContext)!
          const item = row.original
          const unavailable = (c: Container) => status === 'unknown' || !c.state || c.state === 'unknown'
          if (item.kind === 'empty') {
            if (status === 'unknown') return MISSING_VALUE
            return (
              <span
                className="text-xs text-muted-foreground tabular-nums"
                title={t('ui.stacks.runningReplicas', { running: 0, total: 0 })}
              >
                0/0
              </span>
            )
          }
          if (item.kind === 'group') {
            if (item.all.some(unavailable)) return MISSING_VALUE
            const total = item.all.length
            const running = item.all.filter((c) => c.state === 'running').length
            const tone =
              running === total
                ? 'text-success-foreground'
                : running > 0
                  ? 'text-warning-foreground'
                  : 'text-muted-foreground'
            return (
              <span
                className={`text-xs tabular-nums ${tone}`}
                title={t('ui.stacks.runningReplicas', { running, total })}
              >
                {running}/{total}
              </span>
            )
          }
          if (item.isChild) return MISSING_VALUE
          if (unavailable(item.container)) return MISSING_VALUE
          const running = item.container.state === 'running' ? 1 : 0
          const tone = running === 1 ? 'text-success-foreground' : 'text-muted-foreground'
          return (
            <span
              className={`text-xs tabular-nums ${tone}`}
              title={t('ui.stacks.runningReplicas', { running, total: 1 })}
            >
              {running}/1
            </span>
          )
        },
      },
      {
        id: 'image',
        ...flex(204, 4),
        enableHiding: false,
        enableSorting: false,
        header: t('ui.containers.colImage'),
        cell: function Image({ row }) {
          const item = row.original
          if (item.kind === 'empty') return MISSING_VALUE
          const value = item.kind === 'group' ? item.image : item.container.image
          const pending = item.localOnly && (
            <ToneBadge tone={deploymentBadges.pending.tone} className={deploymentBadges.pending.badgeClass}>
              {t(deploymentBadges.pending.label)}
            </ToneBadge>
          )
          if (!value && !pending) return MISSING_VALUE
          return (
            <div className="flex min-w-0 items-center gap-2">
              {value ? <TableText value={value} className="font-mono text-xs" /> : MISSING_VALUE}
              {pending}
            </div>
          )
        },
      },
      {
        id: 'ports',
        ...content(108),
        enableSorting: false,
        header: t('ui.run.hostPortLabel'),
        cell: ({ row }) => {
          const item = row.original
          if (item.kind === 'empty') return MISSING_VALUE
          return <ContainerPortsCell ports={item.kind === 'group' ? item.ports : item.container.ports} />
        },
      },
      {
        id: 'cpu',
        ...compact('cpu'),
        enableSorting: false,
        header: 'CPU',
        cell: function Cpu({ row }) {
          const stats = useContext(StackServicesStatsContext)
          const item = row.original
          if (item.kind === 'empty') return MISSING_VALUE
          if (item.kind === 'container') {
            const reading = stats?.get(item.container.id)
            return (
              <span className="text-xs tabular-nums" {...readingProps(reading?.cpuStaleAt)}>
                {formatMetric(reading?.cpu_percent, '%')}
              </span>
            )
          }
          const agg = aggregateReplicaStats(item.all, stats)
          return (
            <span className="text-xs tabular-nums" {...readingProps(agg?.cpuStaleAt)}>
              {formatMetric(agg?.cpu_percent, '%')}
            </span>
          )
        },
      },
      {
        id: 'ram',
        ...compact('memory'),
        enableSorting: false,
        header: 'RAM',
        cell: function Memory({ row }) {
          const stats = useContext(StackServicesStatsContext)
          const s = rowMetrics(row.original, stats)
          return s ? (
            <div {...readingProps(s.staleAt, s.mem_usage + ' / ' + s.mem_limit)}>
              <span className="flex items-baseline justify-between gap-1 text-xs tabular-nums">
                <span>{s.mem_usage}</span>
                <span className="text-muted-foreground">{s.mem_percent}%</span>
              </span>
              <ProgressBar className="mt-1 h-1" value={Math.min(100, Math.max(0, s.mem_percent))} />
            </div>
          ) : (
            MISSING_VALUE
          )
        },
      },
      {
        id: 'netIo',
        ...compact('io'),
        enableSorting: false,
        header: t('ui.containers.colNetIo'),
        cell: function NetIo({ row }) {
          const stats = useContext(StackServicesStatsContext)
          const s = rowMetrics(row.original, stats)
          if (!s) return MISSING_VALUE
          const rx = formatBytes(s.net_rx_bytes)
          const tx = formatBytes(s.net_tx_bytes)
          return (
            <div
              className="space-y-0.5 text-xs tabular-nums"
              {...readingProps(s.staleAt, `${t('ui.stats.receive')} ${rx} / ${t('ui.stats.send')} ${tx}`)}
            >
              <div className="flex items-center gap-1">
                <ArrowDown className="size-3 shrink-0 text-chart-1" aria-hidden />
                <span className="sr-only">{t('ui.stats.receive')}</span>
                <span className="truncate">{rx}</span>
              </div>
              <div className="flex items-center gap-1">
                <ArrowUp className="size-3 shrink-0 text-chart-3" aria-hidden />
                <span className="sr-only">{t('ui.stats.send')}</span>
                <span className="truncate">{tx}</span>
              </div>
            </div>
          )
        },
      },
      {
        id: 'diskIo',
        ...compact('io'),
        enableSorting: false,
        header: t('ui.containers.colDiskIo'),
        cell: function DiskIo({ row }) {
          const stats = useContext(StackServicesStatsContext)
          const s = rowMetrics(row.original, stats)
          if (!s) return MISSING_VALUE
          const read = formatBytes(s.blk_read_bytes)
          const write = formatBytes(s.blk_write_bytes)
          return (
            <div
              className="space-y-0.5 text-xs tabular-nums"
              {...readingProps(s.staleAt, `${t('ui.workbench.read')} ${read} / ${t('ui.workbench.write')} ${write}`)}
            >
              <div className="flex items-center gap-1">
                <span className="w-3 shrink-0 text-center font-mono text-2xs font-medium text-chart-4" aria-hidden>
                  R
                </span>
                <span className="sr-only">{t('ui.workbench.read')}</span>
                <span className="truncate">{read}</span>
              </div>
              <div className="flex items-center gap-1">
                <span className="w-3 shrink-0 text-center font-mono text-2xs font-medium text-chart-2" aria-hidden>
                  W
                </span>
                <span className="sr-only">{t('ui.workbench.write')}</span>
                <span className="truncate">{write}</span>
              </div>
            </div>
          )
        },
      },
      {
        id: 'restarts',
        ...compact('restarts'),
        enableSorting: false,
        header: t('ui.workbench.restarts'),
        cell: function Restarts({ row }) {
          const counts = useContext(StackServicesRestartsContext)
          const item = row.original
          if (item.kind === 'empty') return MISSING_VALUE
          const value =
            item.kind === 'container'
              ? counts?.get(item.container.id)
              : counts && item.all.every((c) => counts.has(c.id))
                ? item.all.reduce((sum, c) => sum + (counts.get(c.id) ?? 0), 0)
                : undefined
          if (value == null) return MISSING_VALUE
          return (
            <span
              className={
                value > 0 ? 'text-xs font-medium text-warning-foreground tabular-nums' : 'text-xs tabular-nums'
              }
            >
              {value}
            </span>
          )
        },
      },
      {
        id: 'health',
        ...compact('status'),
        enableSorting: false,
        header: t('ui.workbench.health'),
        cell: ({ row }) => {
          const item = row.original
          if (item.kind === 'empty') return MISSING_VALUE
          const target = item.kind === 'group' ? item.worstHealth : item.container
          return target ? <ContainerHealthBadge value={target.status} title={target.status} /> : MISSING_VALUE
        },
      },
      {
        id: 'ip',
        ...content(104),
        enableSorting: false,
        header: 'IP',
        cell: ({ row }) => {
          const item = row.original
          if (item.kind === 'empty') return MISSING_VALUE
          if (item.kind === 'container') {
            return item.container.ip ? (
              <span className="block truncate font-mono text-xs" title={item.container.ip}>
                {item.container.ip}
              </span>
            ) : (
              MISSING_VALUE
            )
          }
          if (!item.ips.length) return MISSING_VALUE
          return item.ips.length === 1 ? (
            <span className="block truncate font-mono text-xs" title={item.ips[0]}>
              {item.ips[0]}
            </span>
          ) : (
            <span className="font-mono text-xs text-muted-foreground tabular-nums" title={item.ips.join('\n')}>
              {item.ips[0]} +{item.ips.length - 1}
            </span>
          )
        },
      },
      {
        id: 'volumes',
        ...compact('resourceCount'),
        enableSorting: false,
        header: t('ui.workspace.tabVolumes'),
        cell: ({ row }) => {
          const item = row.original
          if (item.kind === 'empty') return MISSING_VALUE
          const list = item.kind === 'group' ? item.volumes : item.container.volumes
          return (
            <span className="text-xs tabular-nums" title={list.length > 0 ? list.join('\n') : undefined}>
              {list.length}
            </span>
          )
        },
      },
      {
        id: 'networks',
        ...compact('resourceCount'),
        enableSorting: false,
        header: t('ui.workspace.tabNetworks'),
        cell: ({ row }) => {
          const item = row.original
          if (item.kind === 'empty') return MISSING_VALUE
          const list = item.kind === 'group' ? item.networks : (item.container.networks ?? [])
          return (
            <span className="text-xs tabular-nums" title={list.length > 0 ? list.join('\n') : undefined}>
              {list.length}
            </span>
          )
        },
      },
      {
        id: 'created',
        ...compact('created'),
        enableSorting: false,
        header: t('ui.common.created'),
        cell: ({ row }) => {
          const item = row.original
          if (item.kind !== 'container') return MISSING_VALUE
          return (
            <span className="tabular-nums" title={item.container.created_at || undefined}>
              {item.container.created_ago || MISSING_VALUE}
            </span>
          )
        },
      },
      {
        id: 'actions',
        ...actions(3),
        enableSorting: false,
        header: t('ui.common.actions'),
        cell: function Actions({ row }) {
          return useContext(StackServicesContext)!.renderRowActions(row.original)
        },
      },
    ],
    [t]
  )

  return useResourceTable('stack-services', columns)
}
