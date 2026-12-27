import { MISSING_VALUE } from '@/shared/lib/format'
import { compact } from '@/shared/components/data-table'
import type { TFunction } from 'i18next'
import type { ColumnDef } from '@/shared/components/data-table'

export function createdColumn<T extends { created_at: string; created_ago: string }>(t: TFunction): ColumnDef<T> {
  return {
    id: 'created',
    ...compact('created'),
    header: t('ui.common.created'),
    cell: ({ row }) => (
      <span className="tabular-nums" title={row.original.created_at || undefined}>
        {row.original.created_ago || MISSING_VALUE}
      </span>
    ),
  }
}

export function driverColumns<T extends { driver: string; scope: string }>(t: TFunction): ColumnDef<T>[] {
  return [
    {
      accessorKey: 'driver',
      ...compact('driver'),
      header: t('ui.table.driver'),
      cell: ({ row }) => <span title={row.original.driver}>{row.original.driver || MISSING_VALUE}</span>,
    },
    {
      accessorKey: 'scope',
      ...compact('scope'),
      header: t('ui.table.scope'),
      cell: ({ row }) => <span title={row.original.scope}>{row.original.scope || MISSING_VALUE}</span>,
    },
  ]
}
