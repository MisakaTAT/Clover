import { useRef, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { flexRender, type Header } from '@tanstack/react-table'
import { TableHead } from '@/shared/components/table'
import { cn } from '@/shared/lib/utils'
import { measureColumn } from '@/shared/components/data-table/column-sizing'

interface HeadingProps<T> {
  header: Header<T, unknown>
  offset?: CSSProperties
  width: number
  onResize?: (width: number) => void
}

function ResizeHandle({
  label,
  width,
  min,
  max,
  onChange,
}: {
  label: string
  width: number
  min: number
  max: number
  onChange: (value: number) => void
}) {
  const { t } = useTranslation()
  const drag = useRef<{ pointerId: number; x: number; initial: number } | null>(null)
  const clamp = (value: number) => Math.round(Math.min(max, Math.max(min, value)))
  const fit = (target: HTMLElement) => onChange(clamp(measureColumn(target.closest('th')!)))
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
        const { x, initial } = drag.current
        e.currentTarget.style.transform = `translateX(${clamp(initial + e.clientX - x) - initial}px)`
      }}
      onPointerUp={(e) => {
        if (drag.current?.pointerId === e.pointerId && Math.abs(e.clientX - drag.current.x) > 2) {
          onChange(clamp(drag.current.initial + e.clientX - drag.current.x))
        }
      }}
      onLostPointerCapture={(e) => {
        drag.current = null
        delete e.currentTarget.dataset.dragging
        e.currentTarget.style.transform = ''
      }}
      onDoubleClick={(e) => fit(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && drag.current) {
          e.currentTarget.releasePointerCapture(drag.current.pointerId)
          drag.current = null
        } else if (e.key === 'Enter') fit(e.currentTarget)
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

export function ColumnHeading<T>({ header, offset, width, onResize }: HeadingProps<T>) {
  const { column } = header
  const pinned = column.getIsPinned()
  const sorted = column.getIsSorted()
  const Icon = sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ArrowUpDown
  const content = flexRender(column.columnDef.header, header.getContext())
  const label = typeof column.columnDef.header === 'string' ? column.columnDef.header : column.id
  return (
    <TableHead
      data-column={column.id}
      pinned={pinned === 'right'}
      style={offset}
      aria-sort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined}
      className={cn(
        'group/heading sticky top-0 z-10 max-w-0 border-b bg-surface-subtle px-3 text-[11px] font-medium tracking-wider uppercase first:pl-4 has-data-dragging:z-30',
        pinned && 'z-20',
        (pinned === 'right' || column.columnDef.meta?.layout === 'compact') && 'px-2'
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
        />
      )}
    </TableHead>
  )
}
