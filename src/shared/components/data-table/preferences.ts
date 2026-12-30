import type { ColumnDef } from '@/shared/components/data-table/table-features'
import type {
  RowData,
  ColumnPinningState,
  SortingState,
  ColumnVisibilityState,
  ColumnSizingState,
} from '@tanstack/react-table'

export interface TablePreferences {
  order?: string[]
  visibility: Record<string, boolean>
  widths: Record<string, number>
  sorting: { id: string; desc: boolean }[]
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseTablePreference(value: unknown): TablePreferences | undefined {
  if (!isPlainRecord(value)) return
  const order =
    Array.isArray(value.order) && value.order.every((item): item is string => typeof item === 'string')
      ? value.order
      : undefined
  const visibility: Record<string, boolean> = {}
  if (
    isPlainRecord(value.visibility) &&
    Object.values(value.visibility).every((item) => typeof item === 'boolean')
  ) {
    for (const [k, v] of Object.entries(value.visibility)) visibility[k] = v as boolean
  }
  const widths: Record<string, number> = {}
  if (
    isPlainRecord(value.widths) &&
    Object.values(value.widths).every(
      (item) => typeof item === 'number' && Number.isInteger(item) && item > 0 && item <= 4096
    )
  ) {
    for (const [k, v] of Object.entries(value.widths)) widths[k] = v as number
  }
  const sorting: { id: string; desc: boolean }[] = []
  if (
    Array.isArray(value.sorting) &&
    value.sorting.length <= 1 &&
    value.sorting.every(
      (item) => isPlainRecord(item) && typeof item.id === 'string' && typeof item.desc === 'boolean'
    )
  ) {
    for (const item of value.sorting) {
      sorting.push({ id: item.id as string, desc: item.desc as boolean })
    }
  }
  return { order, visibility, widths, sorting }
}

export const tablePreferences = {
  parse(value: unknown): Record<string, TablePreferences> {
    if (!isPlainRecord(value)) return {}
    const out: Record<string, TablePreferences> = {}
    for (const [key, entry] of Object.entries(value)) {
      const parsed = parseTablePreference(entry)
      if (!parsed) return {}
      out[key] = parsed
    }
    return out
  },
}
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
