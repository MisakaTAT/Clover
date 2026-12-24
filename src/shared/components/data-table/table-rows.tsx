import type { Features } from '@/shared/components/data-table/table-features'
import { memo, useCallback, useEffect, useMemo, useRef, type CSSProperties } from 'react'
import { flexRender, type RowData, type Cell, type Row } from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { TableBody, TableCell, TableRow } from '@/shared/components/table'
import { cn } from '@/shared/lib/utils'

export interface RowLayout {
  cells: { pinned: boolean; style?: CSSProperties; className: string }[]
  spacer: number
}

interface RowsProps<T extends RowData> {
  rows: Row<Features, T>[]
  layout: RowLayout
  rowHeight?: number
  estimatedRowHeight?: number
  onRowClick?: (row: T) => void
  onVisibleRowsChange?: (ids: string[]) => void
}

interface RowProps<T extends RowData> {
  cells: Cell<Features, T, unknown>[]
  layout: RowLayout
  index: number
  row: Row<Features, T>
  height?: number
  measure?: (el: HTMLTableRowElement | null) => void
  onClick?: (row: T) => void
}

function DataRow<T extends RowData>({ row, cells, layout, index, height, measure, onClick }: RowProps<T>) {
  // Column sizing only changes the wrappers. Keep menus and other cell components intact.
  const content = useMemo(() => cells.map((cell) => flexRender(cell.column.columnDef.cell, cell.getContext())), [cells])
  const nodes = cells.map((cell, i) => (
    <TableCell key={cell.id} {...layout.cells[i]}>
      {content[i]}
    </TableCell>
  ))
  if (layout.spacer >= 0) nodes.splice(layout.spacer, 0, <td key="layout-spacer" aria-hidden />)
  return (
    <TableRow
      ref={measure}
      data-index={index}
      data-row-id={row.id}
      aria-rowindex={index + 2}
      style={height ? { height } : undefined}
      onClick={
        onClick
          ? (event) => {
              if (!(event.target as Element).closest('button,a,input,[role=checkbox]')) onClick(row.original)
            }
          : undefined
      }
      className={cn(onClick && 'cursor-pointer')}
    >
      {nodes}
    </TableRow>
  )
}
const MemoRow = memo(DataRow) as typeof DataRow

export function TableRows<T extends RowData>({
  rows,
  layout,
  rowHeight,
  estimatedRowHeight = 49,
  onRowClick,
  onVisibleRowsChange,
}: RowsProps<T>) {
  const body = useRef<HTMLTableSectionElement>(null)
  const enabled = rows.length > 20
  const getItemKey = useCallback((index: number) => rows[index].id, [rows])
  const virtual = useVirtualizer<HTMLDivElement, HTMLTableRowElement>({
    enabled,
    count: rows.length,
    // The tbody ref is attached before the ancestor's ref on the initial commit.
    getScrollElement: () => body.current?.closest<HTMLDivElement>('[data-table-viewport]') ?? null,
    getItemKey,
    estimateSize: () => rowHeight ?? estimatedRowHeight,
    initialRect: { width: 0, height: 680 },
    overscan: 4,
  })
  const items = virtual.getVirtualItems()
  const first = items[0]
  const last = items[items.length - 1]
  const start = first?.index ?? 0
  const end = last ? last.index + 1 : enabled ? 0 : rows.length
  const before = first?.start ?? 0
  const after = last ? virtual.getTotalSize() - last.end : 0
  const span = layout.cells.length + Number(layout.spacer >= 0)

  // Observe mounted data rows only. Overscan and spacer rows must not request stats.
  useEffect(() => {
    if (!onVisibleRowsChange || !body.current) return
    const visible = new Set<string>()
    let timer: ReturnType<typeof setTimeout>
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLTableRowElement).dataset.rowId!
          if (entry.isIntersecting) visible.add(id)
          else visible.delete(id)
        }
        clearTimeout(timer)
        timer = setTimeout(() => onVisibleRowsChange([...visible]), 100)
      },
      { root: body.current.closest('[data-table-viewport]'), rootMargin: '-36px 0px 0px' }
    )
    for (const row of body.current.rows) if (row.dataset.rowId) observer.observe(row)
    return () => {
      observer.disconnect()
      clearTimeout(timer)
    }
  }, [rows, start, end, onVisibleRowsChange])

  return (
    <TableBody ref={body}>
      {before > 0 && (
        <tr aria-hidden>
          <td colSpan={span} style={{ height: before, padding: 0, border: 0 }} />
        </tr>
      )}
      {rows.slice(start, end).map((row, i) => (
        <MemoRow
          key={row.id}
          row={row}
          cells={row.getVisibleCells()}
          index={start + i}
          layout={layout}
          height={rowHeight}
          measure={enabled && !rowHeight ? virtual.measureElement : undefined}
          onClick={onRowClick}
        />
      ))}
      {after > 0 && (
        <tr aria-hidden>
          <td colSpan={span} style={{ height: after, padding: 0, border: 0 }} />
        </tr>
      )}
    </TableBody>
  )
}
