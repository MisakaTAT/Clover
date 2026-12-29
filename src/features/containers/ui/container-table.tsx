import { useMemo, useState } from 'react'
import { RowMenu } from '@/features/resources/ui/row-actions'
import { useTranslation } from 'react-i18next'
import type { Container } from '@/types/app-bindings'
import { DataTable } from '@/shared/components/data-table'
import {
  ContainerActionsContext,
  ContainerRestartCountsContext,
  ContainerSelectionContext,
  ContainerStatsContext,
  type ContainerTableProps,
} from '@/features/containers/ui/use-container-table'
import { useInlineStats } from '@/features/containers/api/use-inline-stats'
import { useRestartCounts } from '@/features/containers/api/use-restart-counts'

export function ContainerTable(props: ContainerTableProps) {
  const { t } = useTranslation()
  const { data, controls, onDetails, stackIds, onStack, selected, setSelected, selectedCount } = props
  const [visibleIds, setVisibleIds] = useState<string[]>([])
  const { visibility } = controls.view
  const statsEnabled = Boolean(visibility.cpu || visibility.ram || visibility.netIo || visibility.diskIo)
  const restartsEnabled = visibility.restarts !== false
  const trackVisibility = statsEnabled || restartsEnabled
  const stats = useInlineStats(props.envId, data, visibleIds, statsEnabled)
  const restartCounts = useRestartCounts(props.envId, data, visibleIds, restartsEnabled)
  const actionsValue = useMemo(() => ({ onDetails, stackIds, onStack }), [onDetails, stackIds, onStack])
  const selectionValue = useMemo(
    () => ({ data, selected, setSelected, selectedCount }),
    [data, selected, setSelected, selectedCount]
  )
  return (
    <ContainerActionsContext value={actionsValue}>
      <ContainerSelectionContext value={selectionValue}>
        <ContainerStatsContext value={stats}>
          <ContainerRestartCountsContext value={restartCounts}>
            <RowMenu data={data} getRowId={(c: Container) => c.id} renderActions={props.renderActions}>
              <DataTable<Container>
                label={t('ui.workspace.tabContainers')}
                estimatedRowHeight={59}
                pinning={{ start: ['select', 'name'], end: ['actions'] }}
                onVisibleRowsChange={trackVisibility ? setVisibleIds : undefined}
                {...controls}
                data={data}
                getRowId={(c) => c.id}
                loading={props.loading}
                error={props.error}
                empty={props.empty}
              />
            </RowMenu>
          </ContainerRestartCountsContext>
        </ContainerStatsContext>
      </ContainerSelectionContext>
    </ContainerActionsContext>
  )
}
