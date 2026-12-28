import { useMemo } from 'react'
import { RowMenu } from '@/features/resources/ui/row-actions'
import { useTranslation } from 'react-i18next'
import type { Container } from '@/types/app-bindings'
import { DataTable } from '@/shared/components/data-table'
import {
  ContainerActionsContext,
  ContainerSelectionContext,
  ContainerStatsContext,
  type ContainerTableProps,
} from '@/features/containers/ui/use-container-table'
import { useInlineStats } from '@/features/containers/api/use-inline-stats'

export function ContainerTable(props: ContainerTableProps) {
  const { t } = useTranslation()
  const { data, controls, onDetails, stackIds, onStack, selected, setSelected, selectedCount } = props
  const { onVisibleRowsChange, stats } = useInlineStats(
    props.envId,
    data,
    controls.view.visibility.cpu || controls.view.visibility.ram
  )
  const actionsValue = useMemo(() => ({ onDetails, stackIds, onStack }), [onDetails, stackIds, onStack])
  const selectionValue = useMemo(
    () => ({ data, selected, setSelected, selectedCount }),
    [data, selected, setSelected, selectedCount]
  )
  return (
    <ContainerActionsContext value={actionsValue}>
      <ContainerSelectionContext value={selectionValue}>
        <ContainerStatsContext value={stats}>
          <RowMenu data={data} getRowId={(c: Container) => c.id} renderActions={props.renderActions}>
            <DataTable<Container>
              label={t('ui.workspace.tabContainers')}
              estimatedRowHeight={59}
              pinning={{ start: ['select', 'name'], end: ['actions'] }}
              onVisibleRowsChange={onVisibleRowsChange}
              {...controls}
              data={data}
              getRowId={(c) => c.id}
              loading={props.loading}
              error={props.error}
              empty={props.empty}
            />
          </RowMenu>
        </ContainerStatsContext>
      </ContainerSelectionContext>
    </ContainerActionsContext>
  )
}
