import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Compass, Folder, GitBranch } from 'lucide-react'
import type { ColumnDef } from '@/shared/components'
import { compact, content, flex } from '@/shared/components/data-table'
import { readingProps } from '@/shared/lib/reading-props'
import { ProgressBar } from '@/shared/components/progress-bar'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { ContainerPortsCell } from '@/features/containers/ui/container-ports-cell'
import { TemplateIcon } from '@/shared/lib/resource-icons'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { formatBytes, formatMetric, MISSING_VALUE } from '@/shared/lib/format'
import { statusLabels } from '@/features/gitops/model/sync-status'
import { sourceLabels } from '@/features/stacks/model/env-vars'
import { StackStatus } from '@/features/stacks/ui/stack-actions'
import type { GitStackBinding, StackSummary } from '@/types/app-bindings'

export interface StackInlineStats {
  staleAt?: number
  cpuStaleAt?: number
  cpu_percent: number | null
  mem_used_bytes: number
  mem_limit_bytes: number
  mem_percent: number
  mem_usage: string
  mem_limit: string
  net_rx_bytes: number
  net_tx_bytes: number
  blk_read_bytes: number
  blk_write_bytes: number
}

export interface StackTableContextValue {
  bindings: ReadonlyMap<string, GitStackBinding>
  onOpen: (id: string, tab?: 'git' | 'logs') => void
  renderActions: (stack: StackSummary) => ReactNode
}

export const StackTableContext = createContext<StackTableContextValue | null>(null)
export const StackStatsContext = createContext<ReadonlyMap<string, StackInlineStats> | undefined>(undefined)

export function useStackTable() {
  const { t } = useTranslation()
  const columns: ColumnDef<StackSummary>[] = useMemo(
    () => [
      {
        accessorKey: 'name',
        ...flex(184, 3, 360),
        enableHiding: false,
        header: t('ui.common.name'),
        cell: function Name({ row }) {
          const { onOpen } = useContext(StackTableContext)!
          const stack = row.original
          return (
            <button
              type="button"
              className="block w-full cursor-pointer truncate text-left font-medium text-primary hover:underline"
              title={stack.name}
              onClick={() => onOpen(stack.id)}
            >
              {stack.name}
            </button>
          )
        },
      },
      {
        accessorKey: 'status',
        ...compact('status'),
        enableHiding: false,
        header: t('ui.containers.colState'),
        cell: ({ row }) => <StackStatus stack={row.original} showSource={false} />,
      },
      {
        accessorKey: 'source_type',
        ...compact('source'),
        header: t('ui.stacks.colSource'),
        cell: function Source({ row }) {
          const { bindings, onOpen } = useContext(StackTableContext)!
          const stack = row.original
          const binding = bindings.get(stack.id)
          const Icon =
            stack.source_type === 'git'
              ? GitBranch
              : stack.source_type === 'appstore'
                ? TemplateIcon
                : stack.source_type === 'discovered'
                  ? Compass
                  : Folder
          if (stack.source_type === 'git' && binding) {
            const syncLabel = binding.last_sync_status ? statusLabels.get(binding.last_sync_status) : undefined
            const syncText = syncLabel ? t(syncLabel) : binding.last_sync_status
            return (
              <button
                type="button"
                className="inline-flex max-w-full cursor-pointer items-center gap-1.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
                title={[binding.repository_name, binding.branch, syncText, binding.last_commit_sha?.slice(0, 8)]
                  .filter(Boolean)
                  .join('\n')}
                onClick={() => onOpen(stack.id, 'git')}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{t(sourceLabels.git)}</span>
              </button>
            )
          }
          return (
            <span className="inline-flex max-w-full items-center gap-1.5 text-xs text-muted-foreground">
              <Icon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{t(sourceLabels[stack.source_type])}</span>
            </span>
          )
        },
      },
      {
        accessorKey: 'running_containers',
        ...compact('services'),
        header: t('ui.stacks.colContainers'),
        cell: ({ row }) => {
          const stack = row.original
          if (!stack.total_containers && !stack.service_count) return MISSING_VALUE
          const tone =
            stack.status === 'running'
              ? 'text-success-foreground'
              : stack.status === 'partial' || stack.status === 'unknown'
                ? 'text-warning-foreground'
                : 'text-muted-foreground'
          return (
            <span
              className={`text-xs tabular-nums ${tone}`}
              title={t('ui.containers.runningStats', {
                running: stack.running_containers,
                total: stack.total_containers,
              })}
            >
              {stack.running_containers}/{stack.total_containers}
            </span>
          )
        },
      },
      {
        id: 'ports',
        ...content(108),
        header: t('ui.run.hostPortLabel'),
        cell: ({ row }) => <ContainerPortsCell ports={row.original.ports.join(', ')} />,
      },
      {
        id: 'cpu',
        ...compact('cpu'),
        header: 'CPU',
        cell: function Cpu({ row }) {
          const stats = useContext(StackStatsContext)
          const sample = stats?.get(row.original.id)
          return (
            <span className="text-xs tabular-nums" {...readingProps(sample?.cpuStaleAt)}>
              {formatMetric(sample?.cpu_percent, '%')}
            </span>
          )
        },
      },
      {
        id: 'ram',
        ...compact('memory'),
        header: 'RAM',
        cell: function Memory({ row }) {
          const stats = useContext(StackStatsContext)
          const s = stats?.get(row.original.id)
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
        header: t('ui.containers.colNetIo'),
        cell: function NetIo({ row }) {
          const stats = useContext(StackStatsContext)
          const s = stats?.get(row.original.id)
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
        header: t('ui.containers.colDiskIo'),
        cell: function DiskIo({ row }) {
          const stats = useContext(StackStatsContext)
          const s = stats?.get(row.original.id)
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
        id: 'volumes',
        accessorFn: (s) => (s.volumes ?? []).length,
        ...compact('resourceCount'),
        header: t('ui.workspace.tabVolumes'),
        cell: ({ row }) => {
          const items = row.original.volumes ?? []
          return (
            <span className="text-xs tabular-nums" title={items.length > 0 ? items.join('\n') : undefined}>
              {items.length}
            </span>
          )
        },
      },
      {
        id: 'networks',
        accessorFn: (s) => (s.networks ?? []).length,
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
      {
        accessorKey: 'updated_at',
        ...compact('datetime'),
        header: t('ui.stacks.colUpdated'),
        cell: ({ row }) => {
          const raw = row.original.updated_at
          if (!raw) return MISSING_VALUE
          const formatted = formatDateTimeString(raw)
          return (
            <span className="block truncate text-xs tabular-nums" title={formatted}>
              {formatted}
            </span>
          )
        },
      },
      {
        id: 'actions',
        ...content(148),
        enableResizing: false,
        enableHiding: false,
        header: t('ui.common.actions'),
        cell: function Actions({ row }) {
          const { renderActions } = useContext(StackTableContext)!
          return renderActions(row.original)
        },
      },
    ],
    [t]
  )

  return useResourceTable('stacks', columns)
}
