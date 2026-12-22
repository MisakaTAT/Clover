import { LoadingState } from '@/shared/components/loading-state'
import type { CSSProperties } from 'react'
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type RowData } from '@tanstack/react-table'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table'
import { EmptyState, type EmptyStateProps } from '@/shared/components/empty-state'
import { getErrorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'

declare module '@tanstack/react-table' {
  // eslint-disable-next-line unused-imports/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    width?: string
    className?: string
    headerClassName?: string
  }
}

interface DataTableProps<TData, TValue = unknown> {
  columns: ColumnDef<TData, TValue>[]
  data: TData[]
  getRowId?: (row: TData, index: number) => string
  loading?: boolean
  error?: unknown
  empty?: EmptyStateProps
  className?: string
  tableClassName?: string
  onRowClick?: (row: TData) => void
}

export function DataTable<TData, TValue = unknown>({
  columns,
  data,
  getRowId,
  loading,
  error,
  empty,
  className,
  tableClassName,
  onRowClick,
}: DataTableProps<TData, TValue>) {
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId,
  })

  const rows = table.getRowModel().rows

  return (
    <div className={cn('flex-1 overflow-auto', rows.length > 0 && 'bg-card', className)}>
      {loading && data.length === 0 ? (
        <LoadingState />
      ) : error && !data.length ? (
        <p role="alert" className="p-6 text-sm text-destructive">
          {getErrorMessage(error)}
        </p>
      ) : rows.length === 0 ? (
        empty && <EmptyState {...empty} />
      ) : (
        <table
          className={cn(
            'motion-enter',
            'w-full table-fixed caption-bottom border-separate border-spacing-0 text-sm',
            '[&_tbody_tr_td]:border-b [&_tbody_tr_td]:border-border [&_tbody_tr:last-child_td]:border-b-0',
            tableClassName
          )}
        >
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const meta = header.column.columnDef.meta
                  const style: CSSProperties | undefined = meta?.width
                    ? { width: meta.width, maxWidth: meta.width }
                    : undefined
                  return (
                    <TableHead
                      key={header.id}
                      className={cn(
                        'sticky top-0 z-10 h-9 truncate border-b border-border bg-surface-subtle/90 px-3 backdrop-blur-xs first:pl-4 last:pr-4',
                        'text-[11px] font-medium tracking-wider text-muted-foreground uppercase',
                        meta?.headerClassName,
                        meta?.className
                      )}
                      style={style}
                    >
                      {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                    </TableHead>
                  )
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow
                key={row.id}
                onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                className={cn('transition-colors hover:bg-muted/40', onRowClick && 'cursor-pointer')}
              >
                {row.getVisibleCells().map((cell) => {
                  const meta = cell.column.columnDef.meta
                  const style: CSSProperties | undefined = meta?.width
                    ? { width: meta.width, maxWidth: meta.width }
                    : undefined
                  return (
                    <TableCell
                      key={cell.id}
                      className={cn(
                        'truncate px-3 py-2.5 text-muted-foreground tabular-nums *:max-w-full *:truncate first:pl-4 last:pr-4',
                        meta?.className
                      )}
                      style={style}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
          </TableBody>
        </table>
      )}
    </div>
  )
}

export type { ColumnDef } from '@tanstack/react-table'
