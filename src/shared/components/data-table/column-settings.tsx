import type { RowData } from '@tanstack/react-table'
import { Columns3, GripVertical, Pin, Undo2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'
import { columnId, type TableControls } from '@/shared/components/data-table/preferences'
import { useColumnMove } from '@/shared/components/data-table/use-column-move'

export function ColumnSettings<T extends RowData>({
  columns,
  view,
  pinning,
  size = 'icon',
}: TableControls<T> & { size?: 'icon' | 'icon-sm' }) {
  const { t } = useTranslation()
  const label = t('ui.table.columns')
  const order = view.order ?? columns.map(columnId)
  const byId = new Map(columns.map((column) => [columnId(column), column]))
  const move = useColumnMove(order, (next) => view.update({ order: next }))
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size={size} title={label} aria-label={label} />}>
        <Columns3 />
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-(--available-height) w-60 gap-1 p-1">
        <PopoverTitle className="px-2 py-1 text-xs text-muted-foreground">{label}</PopoverTitle>
        <div className="min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain">
          {order.map((id) => {
            const column = byId.get(id)
            if (typeof column?.header !== 'string' || column.meta?.layout === 'fixed') return null
            const pinned = pinning?.start?.includes(id) || pinning?.end?.includes(id)
            const hint = t('ui.table.moveHint', { column: column.header })
            return (
              <div
                key={id}
                data-movable={pinned ? undefined : id}
                className="flex items-center rounded-md pr-3 select-none hover:bg-accent data-moving:bg-accent data-moving:text-primary data-[drop=above]:shadow-[inset_0_2px_var(--primary)] data-[drop=below]:shadow-[inset_0_-2px_var(--primary)]"
              >
                {pinned ? (
                  <Pin className="mx-2 size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />
                ) : (
                  <button
                    type="button"
                    aria-label={hint}
                    title={hint}
                    className="flex h-8 w-7.5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
                    {...move}
                  >
                    <GripVertical className="size-4" />
                  </button>
                )}
                <label className="flex min-h-8 min-w-0 flex-1 items-center justify-between gap-3 has-disabled:opacity-60">
                  <span className="truncate" title={column.header}>
                    {column.header}
                  </span>
                  <Checkbox
                    checked={view.visibility[id]}
                    disabled={column.enableHiding === false}
                    onCheckedChange={(checked) => view.update({ visibility: { ...view.visibility, [id]: checked } })}
                  />
                </label>
              </div>
            )
          })}
        </div>
        <div className="border-t pt-1">
          <Button type="button" variant="ghost" size="sm" className="w-full justify-start" onClick={view.reset}>
            <Undo2 />
            {t('ui.table.reset')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
