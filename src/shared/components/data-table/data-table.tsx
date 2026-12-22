import { Fragment, useMemo, type ReactNode } from 'react'
import { ColumnHeading } from '@/shared/components/data-table/column-header'
import { columnLayout } from '@/shared/components/data-table/column-sizing'
import type { TableView } from '@/shared/components/data-table/preferences'
import { TableRows } from '@/shared/components/data-table/table-rows'
import { useTableViewport } from '@/shared/components/data-table/use-table-viewport'
import {
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  functionalUpdate,
  type ColumnDef,
  type ColumnPinningState,
} from '@tanstack/react-table'
import { Table, TableHeader, TableRow } from '@/shared/components/table'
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
  estimatedRowHeight?: number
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

export function DataTable<TData>({
  label,
  columns,
  data,
  getRowId,
  view,
  rowHeight,
  estimatedRowHeight,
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
  const rows = useMemo(() => (rowLimit ? sorted.slice(0, rowLimit) : sorted), [sorted, rowLimit])
  const left = table.getLeftVisibleLeafColumns()
  const center = table.getCenterVisibleLeafColumns()
  const right = table.getRightVisibleLeafColumns()
  const leaves = useMemo(() => [...left, ...center, ...right], [left, center, right])
  const contentIds = leaves
    .filter((c) => c.columnDef.meta?.layout === 'content')
    .map((c) => c.id)
    .join(',')
  const viewport = useTableViewport(data, contentIds, view?.widths)
  const autoLayout = !!contentIds
  const overrides = view?.widths
  const { widths, minimum, offsets, unused, layout } = useMemo(() => {
    const result = columnLayout(leaves, viewport.width, overrides ?? {}, viewport.content ?? {})
    const cells = leaves.map((column) => {
      const pinned = column.getIsPinned()
      const kind = column.columnDef.meta?.layout
      const offset = result.offsets[column.id]
      return {
        pinned: pinned === 'right',
        style: autoLayout ? { minWidth: result.widths[column.id], ...offset } : offset,
        className: cn(
          'px-3 py-2.5 text-muted-foreground tabular-nums first:pl-4',
          (pinned === 'right' || kind === 'compact') && 'px-2',
          pinned !== 'right' && kind !== 'content' && 'truncate',
          autoLayout && kind !== 'content' && 'max-w-0',
          pinned === 'left' && 'sticky z-1 bg-inherit'
        ),
      }
    })
    return { ...result, layout: { cells, spacer: result.unused ? leaves.length - right.length : -1 } }
  }, [leaves, viewport.width, viewport.content, overrides, autoLayout, right.length])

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

  // When all flexible tracks have been manually sized or reached their cap,
  // leave the surplus before the pinned actions instead of stretching the data.
  const fill = <th aria-hidden style={{ minWidth: unused }} className="sticky top-0 z-10 border-b bg-surface-subtle" />
  function withSpacer(nodes: ReactNode[], extra: ReactNode) {
    if (unused) nodes.splice(layout.spacer, 0, <Fragment key="layout-spacer">{extra}</Fragment>)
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
        containerClassName={cn('@container min-h-0 flex-1 overflow-auto bg-card [overflow-anchor:none]', className)}
        style={{ minWidth: minimum }}
        className={cn(
          'border-separate border-spacing-0',
          autoLayout ? 'w-min' : 'table-fixed',
          '[&_tbody_tr_td]:border-b [&_tbody_tr_td]:border-border [&_tbody_tr:last-child_td]:border-b-0',
          tableClassName
        )}
      >
        <colgroup>
          {withSpacer(
            leaves.map((column) => <col key={column.id} style={{ width: widths[column.id] || undefined }} />),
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
        <TableRows
          rows={rows}
          layout={layout}
          rowHeight={rowHeight}
          estimatedRowHeight={estimatedRowHeight}
          onVisibleRowsChange={onVisibleRowsChange}
          onRowClick={onRowClick}
        />
      </Table>
    </>
  )
}
