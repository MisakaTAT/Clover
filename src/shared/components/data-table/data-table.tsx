import { features, type ColumnDef } from '@/shared/components/data-table/table-features'
import { Fragment, memo, useMemo, useState, type ReactNode } from 'react'
import { ColumnHeading } from '@/shared/components/data-table/column-header'
import { columnLayout } from '@/shared/components/data-table/column-sizing'
import type { TableView } from '@/shared/components/data-table/preferences'
import { TableRows } from '@/shared/components/data-table/table-rows'
import { useTableViewport } from '@/shared/components/data-table/use-table-viewport'
import {
  useTable,
  functionalUpdate,
  type RowData,
  type ColumnPinningState,
  type ColumnSizingState,
} from '@tanstack/react-table'
import { Table, TableHeader, TableRow } from '@/shared/components/table'
import { LoadingState } from '@/shared/components/loading-state'
import { EmptyState, type EmptyStateProps } from '@/shared/components/empty-state'
import { getErrorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'

interface ColumnResize {
  id: string
  width: number
  leading: ColumnSizingState
  viewport: number
}

interface DataTableProps<TData extends RowData> {
  label: string
  columns: ColumnDef<TData>[]
  data: TData[]
  getRowId: (row: TData) => string
  view?: TableView
  rowHeight?: number
  estimatedRowHeight?: number
  rowLimit?: number
  manualSorting?: boolean
  pinning?: Partial<ColumnPinningState>
  onVisibleRowsChange?: (ids: string[]) => void
  loading?: boolean
  error?: unknown
  empty?: EmptyStateProps
  className?: string
  tableClassName?: string
  onRowClick?: (row: TData) => void
}

const DEFAULT_COLUMN = {
  size: 0,
  minSize: 0,
  maxSize: 960,
  sortDescFirst: false,
  sortFn: 'alphanumeric',
} as const
const EMPTY_IDS: string[] = []
const EMPTY_VISIBILITY: Record<string, boolean> = {}

function DataTableInner<TData extends RowData>({
  label,
  columns,
  data,
  getRowId,
  view,
  rowHeight,
  estimatedRowHeight,
  rowLimit,
  manualSorting = false,
  pinning,
  onVisibleRowsChange,
  loading,
  error,
  empty,
  className,
  tableClassName,
  onRowClick,
}: DataTableProps<TData>) {
  const columnPinning = useMemo<ColumnPinningState>(
    () => ({ start: pinning?.start ?? EMPTY_IDS, end: pinning?.end ?? EMPTY_IDS }),
    [pinning?.start, pinning?.end]
  )
  const columnVisibility = view?.visibility ?? EMPTY_VISIBILITY
  const sorting = view?.sorting
  const columnOrder = view?.order ?? EMPTY_IDS
  const tableState = useMemo(
    () => ({
      columnPinning,
      columnVisibility,
      ...(view && { sorting, columnOrder }),
    }),
    [columnPinning, columnVisibility, view, sorting, columnOrder]
  )
  const table = useTable({
    features,
    data,
    columns,
    defaultColumn: DEFAULT_COLUMN,
    state: tableState,
    ...(view && { onSortingChange: (updater) => view.update({ sorting: functionalUpdate(updater, view.sorting) }) }),
    enableMultiSort: false,
    manualSorting,
    getRowId,
  })
  const sorted = table.getRowModel().rows
  const rows = useMemo(() => (rowLimit ? sorted.slice(0, rowLimit) : sorted), [sorted, rowLimit])
  const left = table.getStartVisibleLeafColumns()
  const center = table.getCenterVisibleLeafColumns()
  const right = table.getEndVisibleLeafColumns()
  const leaves = useMemo(() => [...left, ...center, ...right], [left, center, right])
  const lastStartId = left[left.length - 1]?.id
  const firstEndId = right[0]?.id
  const [preview, setPreview] = useState<ColumnResize | null>(null)
  const [anchor, setAnchor] = useState<ColumnResize | null>(null)
  const contentIds = leaves.filter((c) => c.columnDef.meta?.layout === 'content').map((c) => c.id)
  // Don't record the preview as a new minimum when the pointer moves back.
  const measuredIds = contentIds.filter((id) => id !== preview?.id).join(',')
  const viewport = useTableViewport(data, measuredIds, view?.widths, lastStartId, firstEndId)
  const autoLayout = contentIds.length > 0
  const overrides = useMemo(() => {
    const settled = anchor && anchor.viewport === viewport.width && view?.widths[anchor.id] === anchor.width
    const resize = preview ?? (settled ? anchor : null)
    return resize ? { ...resize.leading, ...view?.widths, [resize.id]: resize.width } : view?.widths
  }, [preview, anchor, viewport.width, view?.widths])
  const { widths, offsets, unused, tableStyle } = useMemo(() => {
    const result = columnLayout(leaves, viewport.width, overrides ?? {}, viewport.content ?? {})
    // Update dimensions once on the table without rebuilding visible cells on each move.
    const tableStyle: Record<string, string | number> = { minWidth: result.minimum }
    leaves.forEach(({ id }, index) => {
      if (autoLayout) tableStyle[`--col-width-${index}`] = `${result.widths[id]}px`
      const offset = result.offsets[id]
      if (offset) tableStyle[`--col-offset-${index}`] = `${offset.left ?? offset.right}px`
    })
    return { ...result, tableStyle }
  }, [leaves, viewport.width, viewport.content, overrides, autoLayout])
  const spacer = unused ? leaves.length - right.length : -1
  const layout = useMemo(() => {
    const cells = leaves.map((column, index) => {
      const pinned = column.getIsPinned()
      const kind = column.columnDef.meta?.layout
      return {
        pinned: pinned === 'end',
        style: {
          minWidth: autoLayout ? `var(--col-width-${index})` : undefined,
          ...(pinned && { [pinned === 'start' ? 'left' : 'right']: `var(--col-offset-${index})` }),
        },
        className: cn(
          'px-3 py-2.5 text-xs text-muted-foreground tabular-nums first:pl-4',
          (pinned === 'end' || kind === 'compact') && 'px-2',
          pinned !== 'end' && kind !== 'content' && 'truncate',
          autoLayout && kind !== 'content' && 'max-w-0',
          pinned && 'sticky z-1 bg-inherit'
        ),
      }
    })
    return { cells, spacer }
  }, [leaves, autoLayout, spacer])

  function resizeColumn(id: string, width: number): ColumnResize {
    // Let only columns to the right absorb the drag. Keep these anchors local
    // so changing the window size can redistribute flexible columns again.
    const leading: ColumnSizingState = {}
    for (const column of leaves) {
      if (column.id === id) break
      if (column.columnDef.meta?.layout === 'flex') leading[column.id] = widths[column.id]
    }
    return { id, width, leading, viewport: viewport.width }
  }

  if (!rows.length) {
    return (
      <div className={cn('flex-1 overflow-auto bg-card', className)}>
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
      <div
        ref={viewport.wrapRef}
        className={cn('relative isolate flex min-h-0 flex-1 flex-col overflow-hidden bg-card', className)}
      >
        <Table
          aria-label={label}
          containerRef={viewport.ref}
          aria-rowcount={rows.length + 1}
          containerClassName="@container min-h-0 flex-1 overflow-auto bg-card [overflow-anchor:none]"
          style={tableStyle}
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
          <TableHeader className="bg-surface-subtle">
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id} className="hover:bg-inherit">
                {withSpacer(
                  group.headers.map((header) => (
                    <ColumnHeading
                      key={header.id}
                      header={header}
                      offset={offsets[header.column.id]}
                      width={widths[header.column.id]}
                      onPreview={(width) => setPreview(width === null ? null : resizeColumn(header.column.id, width))}
                      onResize={
                        view &&
                        ((width) => {
                          const id = header.column.id
                          setAnchor(resizeColumn(id, width))
                          view.update({ widths: { ...view.widths, [id]: width } })
                        })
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
        {lastStartId && (
          <div
            aria-hidden
            data-table-edge="start"
            className="pointer-events-none absolute top-0 z-20 w-3 bg-gradient-to-r from-black/[0.06] to-transparent opacity-0 transition-opacity duration-150 dark:from-black/30 [[data-table-viewport][data-scroll-start]~&]:opacity-100"
            style={{ left: 'var(--table-start-edge)', height: 'var(--table-edge-height)' }}
          />
        )}
        {firstEndId && (
          <div
            aria-hidden
            data-table-edge="end"
            className="pointer-events-none absolute top-0 z-20 w-3 bg-gradient-to-l from-black/[0.06] to-transparent opacity-0 transition-opacity duration-150 dark:from-black/30 [[data-table-viewport][data-scroll-end]~&]:opacity-100"
            style={{ right: 'var(--table-end-edge)', height: 'var(--table-edge-height)' }}
          />
        )}
      </div>
    </>
  )
}

export const DataTable = memo(DataTableInner) as typeof DataTableInner
