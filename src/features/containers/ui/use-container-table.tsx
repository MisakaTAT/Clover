import { RowMenuTrigger } from '@/features/resources/ui/row-actions'
import { fixed, content, actions, compact, flex, TableText, type TableControls } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { createdColumn } from '@/features/resources/ui/resource-columns'
import { createContext, useContext, useMemo, type ReactNode, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@/shared/components'
import type { EmptyStateProps } from '@/shared/components/empty-state'
import { ArrowDown, ArrowUp, HeartCrack, HeartPulse } from 'lucide-react'
import type { Container } from '@/types/app-bindings'
import { formatBytes, formatMetric, MISSING_VALUE } from '@/shared/lib/format'
import { ProgressBar } from '@/shared/components/progress-bar'
import { Checkbox } from '@/shared/ui/checkbox'
import type { useInlineStats } from '@/features/containers/api/use-inline-stats'
import type { useRestartCounts } from '@/features/containers/api/use-restart-counts'
import { ContainerStateBadge } from '@/features/containers/ui/container-state-badge'
import { ContainerPortsCell } from '@/features/containers/ui/container-ports-cell'

export interface ContainerTableProps {
  controls: TableControls<Container>
  envId: string
  data: Container[]
  loading: boolean
  error: unknown
  empty: EmptyStateProps
  onDetails: (id: string) => void
  renderActions: (row: Container) => ReactNode
  selected: Set<string>
  setSelected: Dispatch<SetStateAction<Set<string>>>
  selectedCount: number
  stackIds: ReadonlyMap<string, string> | undefined
  onStack: (name: string) => void
}

export const ContainerActionsContext = createContext<Pick<
  ContainerTableProps,
  'onDetails' | 'stackIds' | 'onStack'
> | null>(null)

export const ContainerSelectionContext = createContext<Pick<
  ContainerTableProps,
  'data' | 'selected' | 'setSelected' | 'selectedCount'
> | null>(null)

export const ContainerStatsContext = createContext<ReturnType<typeof useInlineStats>>(undefined)

export const ContainerRestartCountsContext = createContext<ReturnType<typeof useRestartCounts>>(undefined)

function getContainerHealth(status: string): 'healthy' | 'unhealthy' | 'unknown' {
  const s = status.toLowerCase()
  if (s.includes('(healthy)')) return 'healthy'
  if (s.includes('(unhealthy)')) return 'unhealthy'
  return 'unknown'
}

export function useContainerTable() {
  const { t } = useTranslation()
  const columns: ColumnDef<Container>[] = useMemo(
    () => [
      {
        id: 'select',
        ...fixed(44),
        header: function SelectAll() {
          const { data: filtered, selectedCount, setSelected } = useContext(ContainerSelectionContext)!
          return (
            <Checkbox
              aria-label={t('ui.workbench.selectAll')}
              checked={selectedCount === filtered.length && selectedCount > 0}
              indeterminate={selectedCount > 0 && selectedCount < filtered.length}
              onCheckedChange={(checked) => setSelected(new Set(checked ? filtered.map((c) => c.id) : []))}
            />
          )
        },
        cell: function SelectRow({ row }) {
          const { selected, setSelected } = useContext(ContainerSelectionContext)!
          return (
            <Checkbox
              aria-label={row.original.name}
              checked={selected.has(row.original.id)}
              onCheckedChange={(checked) =>
                setSelected((prev) => {
                  const next = new Set(prev)
                  if (checked) next.add(row.original.id)
                  else next.delete(row.original.id)
                  return next
                })
              }
            />
          )
        },
      },
      {
        accessorKey: 'name',
        ...flex(144, 3, 360),
        enableHiding: false,
        header: t('ui.common.name'),
        cell: function Name({ row }) {
          const { onDetails } = useContext(ContainerActionsContext)!
          const c = row.original
          return (
            <>
              <button
                type="button"
                className="block w-full cursor-pointer truncate text-left font-medium text-primary hover:underline"
                title={c.name}
                onClick={() => onDetails(c.id)}
              >
                {c.name}
              </button>
              <TableText value={c.id.slice(0, 12)} title={c.id} className="mt-0.5 font-mono text-xs" />
            </>
          )
        },
      },
      {
        accessorKey: 'state',
        ...compact('status'),
        enableHiding: false,
        header: t('ui.containers.colState'),
        cell: ({ row }) => {
          const c = row.original
          return <ContainerStateBadge state={c.state} status={c.status} />
        },
      },
      {
        id: 'health',
        ...flex(100, 2, 220),
        header: t('ui.workbench.health'),
        cell: ({ row }) => {
          const c = row.original
          const health = getContainerHealth(c.status)
          return (
            <div className="flex items-center gap-1.5 text-xs" title={c.status}>
              {health === 'healthy' && <HeartPulse className="size-4 shrink-0 text-chart-3" />}
              {health === 'unhealthy' && <HeartCrack className="size-4 shrink-0 text-destructive" />}
              <span className="truncate">{c.status || MISSING_VALUE}</span>
            </div>
          )
        },
      },
      {
        id: 'restarts',
        ...compact('restarts'),
        header: t('ui.workbench.restarts'),
        cell: function Restarts({ row }) {
          const counts = useContext(ContainerRestartCountsContext)
          const value = counts?.get(row.original.id)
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
        id: 'cpu',
        ...compact('cpu'),
        header: 'CPU',
        cell: function Cpu({ row }) {
          const stats = useContext(ContainerStatsContext)
          const value = stats?.get(row.original.id)?.cpu_percent
          return <span className="text-xs tabular-nums">{formatMetric(value, '%')}</span>
        },
      },
      {
        id: 'ram',
        ...compact('memory'),
        header: 'RAM',
        cell: function Memory({ row }) {
          const stats = useContext(ContainerStatsContext)
          const s = stats?.get(row.original.id)
          return s ? (
            <div title={s.mem_usage + ' / ' + s.mem_limit}>
              <span className="flex items-baseline justify-between gap-1 text-xs tabular-nums">
                <span>{s.mem_usage}</span>
                <span className="text-muted-foreground">{s.mem_percent ?? 0}%</span>
              </span>
              <ProgressBar className="mt-1 h-1" value={Math.min(100, Math.max(0, s.mem_percent ?? 0))} />
            </div>
          ) : (
            MISSING_VALUE
          )
        },
      },
      {
        id: 'netIo',
        ...compact('io'),
        header: t('ui.containers.colNetIo'),
        cell: function NetIo({ row }) {
          const stats = useContext(ContainerStatsContext)
          const s = stats?.get(row.original.id)
          if (!s) return MISSING_VALUE
          const rx = formatBytes(s.net_rx_bytes)
          const tx = formatBytes(s.net_tx_bytes)
          return (
            <div
              className="space-y-0.5 text-xs tabular-nums"
              title={`${t('ui.stats.receive')} ${rx} / ${t('ui.stats.send')} ${tx}`}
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
        header: t('ui.containers.colDiskIo'),
        cell: function DiskIo({ row }) {
          const stats = useContext(ContainerStatsContext)
          const s = stats?.get(row.original.id)
          if (!s) return MISSING_VALUE
          const read = formatBytes(s.blk_read_bytes)
          const write = formatBytes(s.blk_write_bytes)
          return (
            <div
              className="space-y-0.5 text-xs tabular-nums"
              title={`${t('ui.workbench.read')} ${read} / ${t('ui.workbench.write')} ${write}`}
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
        accessorKey: 'image',
        ...flex(144, 4),
        enableHiding: false,
        header: t('ui.containers.colImage'),
        cell: ({ row }) => <TableText value={row.original.image} className="font-mono text-xs" />,
      },
      {
        accessorKey: 'stack',
        ...flex(84, 1, 260),
        header: t('ui.table.stack'),
        cell: function Stack({ row }) {
          const { stackIds, onStack } = useContext(ContainerActionsContext)!
          const name = row.original.stack
          if (!name) return MISSING_VALUE
          if (!stackIds) return <TableText value={name} />
          const label = t('ui.containers.viewStack', { name })
          return (
            <button
              type="button"
              className="block max-w-full cursor-pointer truncate text-left font-medium transition-colors hover:text-primary hover:underline"
              title={label}
              aria-label={label}
              onClick={() => onStack(name)}
            >
              {name}
            </button>
          )
        },
      },
      {
        id: 'ip',
        ...content(104),
        header: 'IP',
        cell: ({ row }) =>
          row.original.ip ? (
            <span className="block truncate font-mono text-xs" title={row.original.ip}>
              {row.original.ip}
            </span>
          ) : (
            MISSING_VALUE
          ),
      },
      {
        id: 'ports',
        ...content(132),
        header: t('ui.run.hostPortLabel'),
        cell: ({ row }) => <ContainerPortsCell ports={row.original.ports} />,
      },
      {
        id: 'volumes',
        accessorFn: (c) => c.volumes.length,
        ...compact('resourceCount'),
        header: t('ui.workspace.tabVolumes'),
        cell: ({ row }) => {
          const items = row.original.volumes
          return (
            <span className="text-xs tabular-nums" title={items.length > 0 ? items.join('\n') : undefined}>
              {items.length}
            </span>
          )
        },
      },
      {
        id: 'networks',
        accessorFn: (c) => (c.networks ?? []).length,
        ...compact('resourceCount'),
        header: t('ui.workspace.tabNetworks'),
        cell: ({ row }) => {
          const items = row.original.networks ?? []
          return (
            <span className="text-xs tabular-nums" title={items.length > 0 ? items.join('\n') : undefined}>
              {items.length}
            </span>
          )
        },
      },
      createdColumn<Container>(t),
      {
        id: 'actions',
        ...actions(1),
        header: t('ui.common.actions'),
        cell: ({ row }) => <RowMenuTrigger id={row.id} />,
      },
    ],
    [t]
  )

  return useResourceTable('containers', columns)
}
