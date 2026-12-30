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

  const observerRef = useRef<IntersectionObserver | null>(null)
  const observedRef = useRef<Set<HTMLTableRowElement>>(new Set())
  const visibleRef = useRef<Set<string>>(new Set())
  const emitRef = useRef<(() => void) | null>(null)
  const visibleCallbackRef = useRef(onVisibleRowsChange)
  const trackVisibility = Boolean(onVisibleRowsChange)

  useEffect(() => {
    visibleCallbackRef.current = onVisibleRowsChange
  }, [onVisibleRowsChange])

  // Keep a persistent IntersectionObserver across virtual window shifts so scrolling
  // does not disconnect and re-observe unchanged visible rows.
  useEffect(() => {
    if (!trackVisibility || !body.current || typeof IntersectionObserver === 'undefined') return
    const visible = visibleRef.current
    const observed = observedRef.current
    visible.clear()
    observed.clear()
    let timer: ReturnType<typeof setTimeout> | undefined
    let emittedFirstViewport = false
    const emit = () => visibleCallbackRef.current?.([...visible])
    const scheduleEmit = () => {
      clearTimeout(timer)
      if (!emittedFirstViewport && visible.size > 0) {
        emittedFirstViewport = true
        emit()
        return
      }
      timer = setTimeout(emit, 250)
    }
    emitRef.current = scheduleEmit
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLTableRowElement).dataset.rowId
          if (!id) continue
          if (entry.isIntersecting) visible.add(id)
          else visible.delete(id)
        }
        scheduleEmit()
      },
      { root: body.current.closest('[data-table-viewport]'), rootMargin: '-36px 0px 0px' }
    )
    observerRef.current = observer
    return () => {
      observer.disconnect()
      observerRef.current = null
      emitRef.current = null
      observed.clear()
      visible.clear()
      clearTimeout(timer)
    }
  }, [trackVisibility])

  // Diff mounted data rows against the persistent observer.
  useEffect(() => {
    const observer = observerRef.current
    const tbody = body.current
    if (!observer || !tbody) return
    const observed = observedRef.current
    const visible = visibleRef.current
    const currentRows = new Set<HTMLTableRowElement>()
    for (const row of tbody.rows) {
      if (row.dataset.rowId) currentRows.add(row)
    }
    let removedVisible = false
    for (const row of observed) {
      if (!currentRows.has(row)) {
        observer.unobserve(row)
        observed.delete(row)
        const id = row.dataset.rowId
        if (id && visible.delete(id)) removedVisible = true
      }
    }
    for (const row of currentRows) {
      if (!observed.has(row)) {
        observed.add(row)
        observer.observe(row)
      }
    }
    if (removedVisible) emitRef.current?.()
  }, [rows, start, end, trackVisibility])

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
