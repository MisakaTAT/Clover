import type { Features } from '@/shared/components/data-table/table-features'
import type { RowData, Column, ColumnSizingState } from '@tanstack/react-table'

interface Track {
  id: string
  width: number
  grow: number
  max: number
}

export function distributeWidths(tracks: Track[], available: number) {
  const widths: ColumnSizingState = {}
  for (const track of tracks) widths[track.id] = track.width
  const minimum = tracks.reduce((sum, track) => sum + track.width, 0)
  let space = Math.max(0, available - minimum)
  let flexible = tracks.filter((track) => track.grow > 0 && track.width < track.max)
  // Reallocate any unused share after a flexible column reaches its cap.
  while (space > 0 && flexible.length) {
    const total = flexible.reduce((sum, track) => sum + track.grow, 0)
    const unit = space / total
    for (const { id, grow, max } of flexible) {
      const extra = Math.min(max - widths[id], unit * grow)
      widths[id] += extra
      space -= extra
    }
    const next = flexible.filter((track) => widths[track.id] < track.max)
    if (next.length === flexible.length) break
    flexible = next
  }
  return { widths, unused: Math.max(0, Math.round(space)) }
}

export function columnLayout<T extends RowData>(
  columns: Column<Features, T>[],
  available: number,
  overrides: ColumnSizingState,
  contentWidths: ColumnSizingState
) {
  const tracks = columns.map((column) => ({
    id: column.id,
    width: Math.max(
      overrides[column.id] ?? column.getSize(),
      column.columnDef.meta?.layout === 'content' ? (contentWidths[column.id] ?? 0) : 0
    ),
    grow: overrides[column.id] ? 0 : (column.columnDef.meta?.grow ?? 0),
    max: column.columnDef.maxSize ?? 960,
  }))
  const layout = distributeWidths(tracks, available)
  const offsets: Record<string, { left?: number; right?: number }> = {}
  let left = 0
  let right = 0
  for (const col of columns) {
    if (col.getIsPinned() !== 'start') continue
    offsets[col.id] = { left }
    left += layout.widths[col.id]
  }
  for (let i = columns.length - 1; i >= 0; i--) {
    const col = columns[i]
    if (col.getIsPinned() !== 'end') continue
    offsets[col.id] = { right }
    right += layout.widths[col.id]
  }
  // Intrinsic content can shrink again after filtering. A measured width
  // participates in allocation but must never become a new CSS minimum.
  const minimum = columns.reduce((sum, c) => sum + (overrides[c.id] ?? c.getSize()), 0)
  return { ...layout, minimum, offsets }
}

// Only measure on explicit auto-fit. Use the rendered font, icons and padding,
// without changing the live table or triggering a layout for every row.
export function measureColumn(head: HTMLTableCellElement) {
  const table = head.closest('table')!
  const sample = table.cloneNode(false) as HTMLTableElement
  sample.style.cssText =
    'position:fixed;left:-10000px;top:0;visibility:hidden;width:max-content;table-layout:auto;min-width:0'
  sample.setAttribute('aria-hidden', 'true')
  const body = sample.createTBody()
  for (const row of table.rows) {
    if (row.getAttribute('aria-hidden')) continue
    const cell = row.cells[head.cellIndex]
    if (!cell) continue
    const copy = cell.cloneNode(true) as HTMLTableCellElement
    copy.style.cssText = 'min-width:0;max-width:none;position:static;width:max-content;white-space:nowrap'
    copy.querySelector('[role=separator]')?.remove()
    body.insertRow().appendChild(copy)
  }
  table.after(sample)
  const width = Math.ceil(sample.getBoundingClientRect().width)
  sample.remove()
  return width
}
