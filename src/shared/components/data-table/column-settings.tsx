import { Columns3, RotateCcw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { columnId, type TableControls } from '@/shared/components/data-table/preferences'

export function ColumnSettings<T>({ columns, view }: TableControls<T>) {
  const { t } = useTranslation()
  const label = t('ui.table.columns')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-slot="button"
        render={<Button variant="outline" size="icon" title={label} aria-label={label} />}
      >
        <Columns3 />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{label}</DropdownMenuLabel>
          {columns.map((column) => {
            if (typeof column.header !== 'string' || column.meta?.layout === 'fixed') return null
            const id = columnId(column)
            return (
              <DropdownMenuCheckboxItem
                key={id}
                checked={view.visibility[id]}
                disabled={column.enableHiding === false}
                closeOnClick={false}
                onCheckedChange={(checked) => view.update({ visibility: { ...view.visibility, [id]: checked } })}
              >
                {column.header}
              </DropdownMenuCheckboxItem>
            )
          })}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={view.reset}>
          <RotateCcw />
          {t('ui.table.reset')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
