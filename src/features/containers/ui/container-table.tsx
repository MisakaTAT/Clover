import { RowMenu } from '@/features/resources/ui/row-actions'
import { useTranslation } from 'react-i18next'
import type { Container } from '@/types/app-bindings'
import { DataTable } from '@/shared/components/data-table'
import { TableState, type ContainerTableProps } from '@/features/containers/ui/use-container-table'
import { useImageUpdates } from '@/features/images/api/use-image-updates'
import { useInlineStats } from '@/features/containers/api/use-inline-stats'

export function ContainerTable(props: ContainerTableProps) {
  const { t } = useTranslation()
  const { data, controls } = props
  const updates = useImageUpdates(props.envId)
  const { onVisibleRowsChange, stats } = useInlineStats(
    props.envId,
    data,
    controls.view.visibility.cpu || controls.view.visibility.ram
  )
  return (
    <TableState value={{ ...props, stats, updates }}>
      <RowMenu data={data} getRowId={(c: Container) => c.id} renderActions={props.renderActions}>
        <DataTable<Container>
          label={t('ui.workspace.tabContainers')}
          estimatedRowHeight={68}
          pinning={{ left: ['select', 'name'], right: ['actions'] }}
          onVisibleRowsChange={onVisibleRowsChange}
          {...controls}
          data={data}
          getRowId={(c) => c.id}
          loading={props.loading}
          error={props.error}
          empty={props.empty}
        />
      </RowMenu>
    </TableState>
  )
}
