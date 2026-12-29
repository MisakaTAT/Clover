import type { ColumnDef } from '@/shared/components/data-table/table-features'
import { z } from 'zod'
import type {
  RowData,
  ColumnPinningState,
  SortingState,
  ColumnVisibilityState,
  ColumnSizingState,
} from '@tanstack/react-table'

const preferenceSchema = z.object({
  order: z.array(z.string()).optional().catch(undefined),
  visibility: z.record(z.string(), z.boolean()).catch({}),
  widths: z.record(z.string(), z.number().int().positive().max(4096)).catch({}),
  sorting: z
    .array(z.object({ id: z.string(), desc: z.boolean() }))
    .max(1)
    .catch([]),
})

export const tablePreferences = z.record(z.string(), preferenceSchema).catch({})
export type TablePreferences = z.infer<typeof preferenceSchema>
export interface TableView {
  order?: string[]
  visibility: ColumnVisibilityState
  widths: ColumnSizingState
  sorting: SortingState
  update: (patch: Partial<TablePreferences>) => void
  reset: () => void
}

export interface TableControls<T extends RowData> {
  columns: ColumnDef<T>[]
  pinning?: Partial<ColumnPinningState>
  view: TableView
}

export function columnId<T extends RowData>(column: ColumnDef<T>) {
  if (column.id) return column.id
  if ('accessorKey' in column) return String(column.accessorKey)
  throw new Error('Configurable columns require an id or accessorKey')
}

export function resolvePreferences<T extends RowData>(
  columns: ColumnDef<T>[],
  saved?: TablePreferences,
  defaults: ColumnVisibilityState = {}
): TablePreferences {
  const visibility: ColumnVisibilityState = {}
  const widths: ColumnSizingState = {}
  const sorting: SortingState = []
  for (const column of columns) {
    const id = columnId(column)
    const visible = column.enableHiding === false || (saved?.visibility[id] ?? defaults[id] ?? true)
    visibility[id] = visible
    const width = saved?.widths[id]
    if (width && column.enableResizing !== false) {
      widths[id] = Math.max(column.minSize ?? 64, Math.min(column.maxSize ?? 960, width))
    }
    if (
      visible &&
      saved?.sorting[0]?.id === id &&
      column.enableSorting !== false &&
      ('accessorKey' in column || 'accessorFn' in column)
    )
      sorting.push(saved.sorting[0])
  }
  const result: TablePreferences = { visibility, widths, sorting }
  if (saved?.order?.length) {
    const ids = columns.map(columnId)
    const known = new Set(ids)
    result.order = [...new Set([...saved.order.filter((id) => known.has(id)), ...ids])]
  }
  return result
}
