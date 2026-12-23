import { RowMenuTrigger } from '@/features/resources/ui/row-actions'
import { fixed, content, actions, compact, flex, TableText, type TableControls } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { createdColumn } from '@/features/resources/ui/resource-columns'
import { createContext, useContext, useMemo, type ReactNode, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { ToneBadge, type ColumnDef } from '@/shared/components'
import type { EmptyStateProps } from '@/shared/components/empty-state'
import { HeartCrack, HeartPulse } from 'lucide-react'
import type { Container } from '@/types/app-bindings'
import { formatMetric } from '@/shared/lib/format'
import { environmentPath } from '@/shared/lib/app-router'
import { Checkbox } from '@/shared/ui/checkbox'
import type { useInlineStats } from '@/features/containers/api/use-inline-stats'
import { ContainerStateBadge } from '@/features/containers/ui/container-state-badge'
import { ContainerPortsCell } from '@/features/containers/ui/container-ports-cell'
import { hasUpdate, useImageUpdates } from '@/features/images/api/use-image-updates'

export interface ContainerTableProps {
  controls: TableControls<Container>
  envId: string
  data: Container[]
  loading: boolean
  error: unknown
  empty: EmptyStateProps
  renderActions: (row: Container) => ReactNode
  selected: Set<string>
  setSelected: Dispatch<SetStateAction<Set<string>>>
  selectedCount: number
}

export const TableState = createContext<
  | (ContainerTableProps & {
      stats: ReturnType<typeof useInlineStats>['stats']
      updates: ReturnType<typeof useImageUpdates>
    })
  | null
>(null)

function getContainerHealth(status: string): 'healthy' | 'unhealthy' | 'unknown' {
  const s = status.toLowerCase()
  if (s.includes('(healthy)')) return 'healthy'
  if (s.includes('(unhealthy)')) return 'unhealthy'
  return 'unknown'
}

const defaultVisibility = { cpu: false, ram: false, created: false }
export function useContainerTable(envId: string) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const columns: ColumnDef<Container>[] = useMemo(
    () => [
      {
        id: 'select',
        ...fixed(44),
        header: function SelectAll() {
          const { data: filtered, selectedCount, setSelected } = useContext(TableState)!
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
          const { selected, setSelected } = useContext(TableState)!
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
        ...flex(168, 3, 360),
        enableHiding: false,
        header: t('ui.common.name'),
        cell: function Name({ row }) {
          const { updates } = useContext(TableState)!
          const c = row.original
          return (
            <>
              <button
                type="button"
                className="block w-full cursor-pointer truncate text-left text-primary"
                title={c.name}
                onClick={() => navigate(environmentPath(envId, 'containers', c.id))}
              >
                {c.name}
              </button>
              <div className="mt-0.5 flex items-center gap-1 font-mono text-xs" title={c.id}>
                <span className="min-w-0 truncate">{c.id.slice(0, 12)}</span>
                {hasUpdate(updates, c.image) && (
                  <ToneBadge className="max-w-full" tone="warning">
                    {t('ui.images.hasUpdate')}
                  </ToneBadge>
                )}
              </div>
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
          return <ContainerStateBadge state={c.state} />
        },
      },
      {
        id: 'health',
        ...flex(108, 2, 220),
        header: t('ui.workbench.health'),
        cell: ({ row }) => {
          const c = row.original
          const health = getContainerHealth(c.status)
          return (
            <div className="flex items-center gap-1.5 text-xs" title={c.status}>
              {health === 'healthy' && <HeartPulse className="size-4 shrink-0 text-chart-3" />}
              {health === 'unhealthy' && <HeartCrack className="size-4 shrink-0 text-destructive" />}
              <span className="truncate">{c.status || '—'}</span>
            </div>
          )
        },
      },
      {
        id: 'cpu',
        ...compact('cpu'),
        header: 'CPU',
        cell: function Cpu({ row }) {
          const { stats } = useContext(TableState)!
          const value = stats?.get(row.original.id)?.cpu_percent
          return <span>{formatMetric(value, '%')}</span>
        },
      },
      {
        id: 'ram',
        ...compact('memory'),
        header: 'RAM',
        cell: function Memory({ row }) {
          const { stats } = useContext(TableState)!
          const s = stats?.get(row.original.id)
          return s ? (
            <div title={s.mem_usage + ' / ' + s.mem_limit}>
              <span className="text-xs">
                {s.mem_usage} · {s.mem_percent ?? 0}%
              </span>
              <progress className="block h-1 w-full accent-primary" max={100} value={s.mem_percent ?? 0} />
            </div>
          ) : (
            '—'
          )
        },
      },
      {
        accessorKey: 'image',
        ...flex(164, 4),
        enableHiding: false,
        header: t('ui.containers.colImage'),
        cell: ({ row }) => <TableText value={row.original.image} />,
      },
      {
        accessorKey: 'stack',
        ...flex(96, 1, 260),
        header: t('ui.table.stack'),
        cell: ({ row }) => <TableText value={row.original.stack || '-'} />,
      },
      {
        id: 'ip',
        ...content(104),
        header: 'IP',
        cell: ({ row }) => <span className="font-mono text-[11px]">{row.original.ip || '-'}</span>,
      },
      {
        id: 'ports',
        ...content(224),
        enableHiding: false,
        header: t('ui.containers.colPorts'),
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
    [t, envId, navigate]
  )

  return useResourceTable('containers', columns, defaultVisibility)
}
