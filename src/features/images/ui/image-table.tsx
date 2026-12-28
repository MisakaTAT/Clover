import { RowMenu } from '@/features/resources/ui/row-actions'
import { useTranslation } from 'react-i18next'
import type { Image } from '@/types/app-bindings'
import { DataTable } from '@/shared/components/data-table'
import { TableState, type ImageTableProps } from '@/features/images/ui/use-image-table'
import { imageRefLabel } from '@/shared/lib/docker-image-ref'

export function ImageTable(props: ImageTableProps) {
  const { t } = useTranslation()
  const { data, controls } = props
  return (
    <TableState value={props}>
      <RowMenu data={data} getRowId={imageRefLabel} renderActions={props.renderActions}>
        <DataTable<Image>
          label={t('ui.workspace.tabImages')}
          pinning={{ start: ['repository'], end: ['actions'] }}
          {...controls}
          data={data}
          getRowId={imageRefLabel}
          loading={props.loading}
          error={props.error}
          empty={props.empty}
        />
      </RowMenu>
    </TableState>
  )
}
