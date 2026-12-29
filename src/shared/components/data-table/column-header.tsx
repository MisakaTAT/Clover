import type { Features } from '@/shared/components/data-table/table-features'
import { useRef, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { flexRender, type RowData, type Header } from '@tanstack/react-table'
import { TableHead } from '@/shared/components/table'
import { cn } from '@/shared/lib/utils'
import { measureColumn } from '@/shared/components/data-table/column-sizing'

interface HeadingProps<T extends RowData> {
  header: Header<Features, T, unknown>
  offset?: CSSProperties
  width: number
  edgeClassName?: string
  onResize?: (width: number) => void
  onPreview: (width: number | null) => void
}

function ResizeHandle({
  label,
  width,
  min,
  max,
  onChange,
  onPreview,
}: {
  label: string
  width: number
  min: number
  max: number
  onChange: (value: number) => void
  onPreview: (width: number | null) => void
}) {
  const { t } = useTranslation()
  const drag = useRef<{ pointerId: number; x: number; initial: number } | null>(null)
  const clamp = (value: number) => Math.round(Math.min(max, Math.max(min, value)))
  const fit = (target: HTMLElement) => onChange(clamp(measureColumn(target.closest('th')!)))
  function draggedWidth(x: number) {
    const start = drag.current!
    return Math.abs(x - start.x) > 2 ? clamp(start.initial + x - start.x) : null
  }
  function finish(el: HTMLElement) {
    drag.current = null
    delete el.dataset.dragging
    onPreview(null)
  }
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={t('ui.table.resize', { column: label })}
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={max}
      title={t('ui.table.resizeHint')}
      tabIndex={0}
      className="absolute inset-y-0 right-0 flex w-2 cursor-col-resize touch-none items-center justify-center outline-none select-none after:h-4 after:w-px after:rounded-full group-hover/heading:after:bg-border hover:after:bg-primary! focus-visible:after:bg-primary! data-dragging:after:h-full data-dragging:after:bg-primary!"
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return
        const el = e.currentTarget
        el.focus({ preventScroll: true })
        drag.current = {
          pointerId: e.pointerId,
          x: e.clientX,
          initial: el.closest('th')!.getBoundingClientRect().width,
        }
        el.setPointerCapture(e.pointerId)
        el.dataset.dragging = ''
      }}
      onPointerMove={(e) => {
        if (drag.current?.pointerId !== e.pointerId) return
        onPreview(draggedWidth(e.clientX))
      }}
      onPointerUp={(e) => {
        if (drag.current?.pointerId !== e.pointerId) return
        const next = draggedWidth(e.clientX)
        finish(e.currentTarget)
        if (next != null) onChange(next)
      }}
      onPointerCancel={(e) => {
        if (drag.current?.pointerId === e.pointerId) finish(e.currentTarget)
      }}
      onLostPointerCapture={(e) => {
        if (drag.current?.pointerId === e.pointerId) finish(e.currentTarget)
      }}
      onDoubleClick={(e) => fit(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && drag.current) {
          e.currentTarget.releasePointerCapture(drag.current.pointerId)
          finish(e.currentTarget)
        } else if (drag.current) return
        else if (e.key === 'Enter') fit(e.currentTarget)
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const delta = (e.shiftKey ? 32 : 8) * (e.key === 'ArrowLeft' ? -1 : 1)
          onChange(clamp(e.currentTarget.closest('th')!.getBoundingClientRect().width + delta))
        } else return
        e.preventDefault()
        e.stopPropagation()
      }}
    />
  )
}

export function ColumnHeading<T extends RowData>({
  header,
  offset,
  width,
  edgeClassName,
  onResize,
  onPreview,
}: HeadingProps<T>) {
  const { column } = header
  const pinned = column.getIsPinned()
  const sorted = column.getIsSorted()
  const Icon = sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ArrowUpDown
  const content = flexRender(column.columnDef.header, header.getContext())
  const label = typeof column.columnDef.header === 'string' ? column.columnDef.header : column.id
  return (
    <TableHead
      data-column={column.id}
      pinned={pinned === 'end'}
      style={offset}
      aria-sort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined}
      className={cn(
        'group/heading sticky top-0 z-10 max-w-0 border-b bg-surface-subtle px-3 text-2xs font-medium tracking-wider uppercase first:pl-4 has-data-dragging:z-30',
        pinned && 'z-20 transition-shadow duration-150',
        edgeClassName,
        (pinned === 'end' || column.columnDef.meta?.layout === 'compact') && 'px-2'
      )}
    >
      {column.getCanSort() ? (
        <button
          type="button"
          onClick={column.getToggleSortingHandler()}
          title={label}
          className="group/sort flex h-full w-full cursor-pointer items-center gap-1 rounded-sm text-left tracking-wider uppercase focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate">{content}</span>
          <Icon
            aria-hidden
            className={cn(
              'size-3 shrink-0 transition-opacity',
              !sorted && 'opacity-0 group-hover/sort:opacity-100 group-focus-visible/sort:opacity-100'
            )}
          />
        </button>
      ) : typeof content === 'string' ? (
        <span title={label} className="block truncate">
          {content}
        </span>
      ) : (
        content
      )}
      {onResize && column.getCanResize() && (
        <ResizeHandle
          label={label}
          width={width}
          min={column.columnDef.minSize || 64}
          max={column.columnDef.maxSize ?? 960}
          onChange={onResize}
          onPreview={onPreview}
        />
      )}
    </TableHead>
  )
}
