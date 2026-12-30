import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useInlineStats, type InlineReading } from '@/features/containers/api/use-inline-stats'
import { StackStatsContext, StackTableContext, type StackInlineStats } from '@/features/stacks/ui/use-stack-table'
import { DataTable, type TableControls } from '@/shared/components/data-table'
import type { EmptyStateProps } from '@/shared/components/empty-state'
import { formatBytes } from '@/shared/lib/format'
import type { Container, GitStackBinding, StackSummary } from '@/types/app-bindings'

function aggregateStackStats(
  stacks: StackSummary[],
  byStack: ReadonlyMap<string, Container[]>,
  stats: ReadonlyMap<string, InlineReading> | undefined
): ReadonlyMap<string, StackInlineStats> | undefined {
  if (!stats?.size) return undefined
  const aggregated = new Map<string, StackInlineStats>()
  for (const stack of stacks) {
    const containers = byStack.get(stack.name)
    if (!containers?.length) continue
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
    let running = 0
    let count = 0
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
    if (!count || count !== running) continue
    const memLimit = memUsed > maxLimit ? sumLimits : maxLimit
    const memPercent = memLimit > 0 ? Math.round((memUsed / memLimit) * 1000) / 10 : 0
    aggregated.set(stack.id, {
      staleAt,
      cpuStaleAt,
      cpu_percent: cpuCount === running ? cpuSum : null,
      mem_used_bytes: memUsed,
      mem_limit_bytes: memLimit,
      mem_percent: memPercent,
      mem_usage: formatBytes(memUsed),
      mem_limit: formatBytes(memLimit),
      net_rx_bytes: netRx,
      net_tx_bytes: netTx,
      blk_read_bytes: blkRead,
      blk_write_bytes: blkWrite,
    })
  }
  return aggregated.size ? aggregated : undefined
}

export interface StackTableProps {
  envId: string
  controls: TableControls<StackSummary>
  data: StackSummary[]
  containers: Container[]
  byStack: ReadonlyMap<string, Container[]>
  bindings: ReadonlyMap<string, GitStackBinding>
  loading: boolean
  error: unknown
  empty: EmptyStateProps
  onOpen: (id: string, tab?: 'git' | 'logs') => void
  renderActions: (stack: StackSummary) => ReactNode
}

const getStackId = (s: StackSummary) => s.id

export function StackTable({
  envId,
  controls,
  data,
  containers,
  byStack,
  bindings,
  loading,
  error,
  empty,
  onOpen,
  renderActions,
}: StackTableProps) {
  const { t } = useTranslation()
  const [visibleStackIds, setVisibleStackIds] = useState<string[]>([])
  const { visibility } = controls.view
  const statsEnabled = Boolean(visibility.cpu || visibility.ram || visibility.netIo || visibility.diskIo)

  // Map only currently visible stacks in the virtual scroll viewport to their container IDs,
  // so all visible stack metrics are fetched in one merged stats request.
  const visibleContainerIds = useMemo(() => {
    if (!statsEnabled || !visibleStackIds.length) return []
    const visibleSet = new Set(visibleStackIds)
    const ids: string[] = []
    for (const stack of data) {
      if (!visibleSet.has(stack.id)) continue
      for (const c of byStack.get(stack.name) ?? []) {
        ids.push(c.id)
      }
    }
    return ids
  }, [statsEnabled, visibleStackIds, data, byStack])

  const containerStats = useInlineStats(envId, containers, visibleContainerIds, statsEnabled)
  const stackStats = useMemo(
    () => (statsEnabled ? aggregateStackStats(data, byStack, containerStats) : undefined),
    [statsEnabled, data, byStack, containerStats]
  )

  const tableContext = useMemo(() => ({ bindings, onOpen, renderActions }), [bindings, onOpen, renderActions])

  return (
    <StackTableContext value={tableContext}>
      <StackStatsContext value={stackStats}>
        <DataTable<StackSummary>
          label={t('ui.nav.stacks')}
          rowHeight={56}
          onVisibleRowsChange={statsEnabled ? setVisibleStackIds : undefined}
          {...controls}
          data={data}
          getRowId={getStackId}
          loading={loading}
          error={error}
          empty={empty}
        />
      </StackStatsContext>
    </StackTableContext>
  )
}
