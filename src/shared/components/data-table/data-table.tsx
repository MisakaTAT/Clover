import { Fragment, useEffect, useRef, type ReactNode } from 'react'
import { ColumnHeading } from '@/shared/components/data-table/column-header'
import { columnLayout } from '@/shared/components/data-table/column-sizing'
import type { TableView } from '@/shared/components/data-table/preferences'
import { useContentWidths, useTableViewport } from '@/shared/components/data-table/use-table-viewport'
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  functionalUpdate,
  type ColumnDef,
  type Column,
  type ColumnPinningState,
  type Row,
} from '@tanstack/react-table'
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@/shared/components/table'
import { LoadingState } from '@/shared/components/loading-state'
import { EmptyState, type EmptyStateProps } from '@/shared/components/empty-state'
import { getErrorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'

interface DataTableProps<TData> {
  label: string
  columns: ColumnDef<TData>[]
  data: TData[]
  getRowId: (row: TData) => string
  view?: TableView
  rowHeight?: number
  rowLimit?: number
  pinning?: ColumnPinningState
  onVisibleRowsChange?: (ids: string[]) => void
  loading?: boolean
  error?: unknown
  empty?: EmptyStateProps
  className?: string
  tableClassName?: string
  onRowClick?: (row: TData) => void
}

function useVisibleRows<TData>(rows: Row<TData>[], onChange?: (ids: string[]) => void) {
  const body = useRef<HTMLTableSectionElement>(null)
  useEffect(() => {
    if (!onChange || !body.current) return
    const visible = new Set<string>()
    let timer: ReturnType<typeof setTimeout>
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLTableRowElement).dataset.rowId!
        if (entry.isIntersecting) visible.add(id)
        else visible.delete(id)
      }
      clearTimeout(timer)
      timer = setTimeout(() => onChange([...visible]), 100)
    })
    for (const row of body.current.rows) observer.observe(row)
    return () => {
      observer.disconnect()
      clearTimeout(timer)
    }
  }, [rows, onChange])
  return body
}

export function DataTable<TData>({
  label,
  columns,
  data,
  getRowId,
  view,
  rowHeight,
  rowLimit,
  pinning,
  onVisibleRowsChange,
  loading,
  error,
  empty,
  className,
  tableClassName,
  onRowClick,
}: DataTableProps<TData>) {
  const table = useReactTable({
    data,
    columns,
    defaultColumn: { size: 0, minSize: 0, maxSize: 960, sortDescFirst: false, sortingFn: 'alphanumeric' },
    state: {
      columnPinning: pinning ?? {},
      columnVisibility: view?.visibility ?? {},
      ...(view && { sorting: view.sorting }),
    },
    ...(view && { onSortingChange: (updater) => view.update({ sorting: functionalUpdate(updater, view.sorting) }) }),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    enableMultiSort: false,
    getRowId,
  })
  const sorted = table.getRowModel().rows
  const rows = rowLimit ? sorted.slice(0, rowLimit) : sorted
  const body = useVisibleRows(rows, onVisibleRowsChange)
  const viewport = useTableViewport(rows.length, rowHeight)
  const leaves = [
    ...table.getLeftVisibleLeafColumns(),
    ...table.getCenterVisibleLeafColumns(),
    ...table.getRightVisibleLeafColumns(),
  ]
  const contentWidths = useContentWidths(viewport.ref, leaves, rows.length > 0)

  if (!rows.length) {
    return (
      <div className={cn('flex-1 overflow-auto', className)}>
        {loading ? (
          <LoadingState />
        ) : error ? (
          <p role="alert" className="p-6 text-sm text-destructive">
            {getErrorMessage(error)}
          </p>
        ) : (
          empty && <EmptyState {...empty} />
        )}
      </div>
    )
  }

  const autoLayout = leaves.some(({ columnDef }) => columnDef.meta?.layout === 'content')
  const { widths, minimum, offsets, unused } = columnLayout(leaves, viewport.width, view?.widths ?? {}, contentWidths)
  // Let content columns shrink back to their declared minimum after filtering.
  const baseWidth = (column: Column<TData>) =>
    column.columnDef.meta?.layout === 'content' ? (view?.widths[column.id] ?? column.getSize()) : widths[column.id]
  // When all flexible tracks have been manually sized or reached their cap,
  // leave the surplus before the pinned actions instead of stretching the data.
  const spacer = leaves.length - table.getRightVisibleLeafColumns().length
  const span = leaves.length + Number(!!unused)
  const fill = <th aria-hidden style={{ minWidth: unused }} className="sticky top-0 z-10 border-b bg-surface-subtle" />
  function withSpacer(nodes: ReactNode[], extra: ReactNode) {
    if (unused) nodes.splice(spacer, 0, <Fragment key="layout-spacer">{extra}</Fragment>)
    return nodes
  }

  return (
    <>
      {error != null && (
        <p role="alert" className="border-b px-4 py-2 text-xs text-destructive">
          {getErrorMessage(error)}
        </p>
      )}
      <Table
        aria-label={label}
        containerRef={viewport.ref}
        aria-rowcount={rows.length + 1}
        containerClassName={cn('@container min-h-0 flex-1 overflow-auto bg-card', className)}
        style={{ minWidth: minimum }}
        className={cn(
          'motion-enter border-separate border-spacing-0',
          autoLayout ? 'w-min' : 'table-fixed',
          '[&_tbody_tr_td]:border-b [&_tbody_tr_td]:border-border [&_tbody_tr:last-child_td]:border-b-0',
          tableClassName
        )}
      >
        <colgroup>
          {withSpacer(
            leaves.map((column) => <col key={column.id} style={{ width: baseWidth(column) || undefined }} />),
            <col style={{ width: unused }} />
          )}
        </colgroup>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {withSpacer(
                group.headers.map((header) => (
                  <ColumnHeading
                    key={header.id}
                    header={header}
                    offset={offsets[header.column.id]}
                    width={widths[header.column.id]}
                    onResize={
                      view && ((width) => view.update({ widths: { ...view.widths, [header.column.id]: width } }))
                    }
                  />
                )),
                fill
              )}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody ref={body}>
          {viewport.before > 0 && (
            <tr aria-hidden>
              <td colSpan={span} style={{ height: viewport.before }} />
            </tr>
          )}
          {rows.slice(viewport.start, viewport.end).map((row, rowIndex) => (
            <TableRow
              key={row.id}
              data-row-id={row.id}
              aria-rowindex={viewport.start + rowIndex + 2}
              style={rowHeight ? { height: rowHeight } : undefined}
              onClick={
                onRowClick
                  ? (event) => {
                      if (!(event.target as Element).closest('button,a,input,[role=checkbox]')) onRowClick(row.original)
                    }
                  : undefined
              }
              className={cn(onRowClick && 'cursor-pointer')}
            >
              {withSpacer(
                row.getVisibleCells().map((cell) => {
                  const pinned = cell.column.getIsPinned()
                  const fitContent = cell.column.columnDef.meta?.layout === 'content'
                  const offset = offsets[cell.column.id]
                  return (
                    <TableCell
                      key={cell.id}
                      pinned={pinned === 'right'}
                      style={autoLayout ? { minWidth: baseWidth(cell.column), ...offset } : offset}
                      className={cn(
                        'px-3 py-2.5 text-muted-foreground tabular-nums first:pl-4',
                        (pinned === 'right' || cell.column.columnDef.meta?.layout === 'compact') && 'px-2',
                        pinned !== 'right' && !fitContent && 'truncate',
                        autoLayout && !fitContent && 'max-w-0',
                        pinned === 'left' && 'sticky z-1 bg-inherit'
                      )}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  )
                }),
                <td aria-hidden />
              )}
            </TableRow>
          ))}
          {viewport.after > 0 && (
            <tr aria-hidden>
              <td colSpan={span} style={{ height: viewport.after }} />
            </tr>
          )}
        </TableBody>
      </Table>
    </>
  )
}
