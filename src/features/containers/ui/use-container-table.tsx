import { RowMenuTrigger } from '@/features/resources/ui/row-actions'
import { fixed, content, actions, compact, flex, TableText, type TableControls } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { createdColumn } from '@/features/resources/ui/resource-columns'
import { createContext, useContext, useMemo, type ReactNode, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@/shared/components'
import type { EmptyStateProps } from '@/shared/components/empty-state'
import { HeartCrack, HeartPulse } from 'lucide-react'
import type { Container } from '@/types/app-bindings'
import { formatMetric, MISSING_VALUE } from '@/shared/lib/format'
import { ProgressBar } from '@/shared/components/progress-bar'
import { Checkbox } from '@/shared/ui/checkbox'
import type { useInlineStats } from '@/features/containers/api/use-inline-stats'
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

export const ContainerStatsContext = createContext<ReturnType<typeof useInlineStats>['stats']>(undefined)

function getContainerHealth(status: string): 'healthy' | 'unhealthy' | 'unknown' {
  const s = status.toLowerCase()
  if (s.includes('(healthy)')) return 'healthy'
  if (s.includes('(unhealthy)')) return 'unhealthy'
  return 'unknown'
}

const defaultVisibility = { cpu: false, ram: false }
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
                className="block w-full cursor-pointer truncate text-left text-primary hover:underline"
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
        id: 'cpu',
        ...compact('cpu'),
        header: 'CPU',
        cell: function Cpu({ row }) {
          const stats = useContext(ContainerStatsContext)
          const value = stats?.get(row.original.id)?.cpu_percent
          return <span className="tabular-nums">{formatMetric(value, '%')}</span>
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
          const managed = stackIds.has(name)
          const label = t(managed ? 'ui.containers.viewStack' : 'ui.containers.adoptStack', { name })
          return (
            <button
              type="button"
              className={
                'block max-w-full cursor-pointer truncate text-left transition-colors hover:text-primary hover:underline ' +
                (managed ? 'font-medium' : 'text-muted-foreground')
              }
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

  return useResourceTable('containers', columns, defaultVisibility)
}
