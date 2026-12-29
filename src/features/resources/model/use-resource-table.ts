import type { ColumnDef } from '@/shared/components/data-table/table-features'
import { useMemo } from 'react'
import { useAppSettings } from '@/app/settings-store'
import type { RowData, ColumnVisibilityState } from '@tanstack/react-table'
import { resolvePreferences, type TableControls } from '@/shared/components/data-table/preferences'

type ResourceTable = 'containers' | 'stacks' | 'images' | 'networks' | 'volumes' | 'events' | 'findings'

export function useResourceTable<T extends RowData>(
  key: ResourceTable,
  columns: ColumnDef<T>[],
  defaults?: ColumnVisibilityState
): TableControls<T> {
  const { settings, updateTableSettings } = useAppSettings()
  const saved = settings.tables[key]
  const state = useMemo(() => resolvePreferences(columns, saved, defaults), [columns, saved, defaults])
  return {
    columns,
    view: {
      ...state,
      update: (patch) => {
        const next = { ...state, ...patch }
        if (next.sorting.some(({ id }) => next.visibility[id] === false)) next.sorting = []
        updateTableSettings(key, next)
      },
      reset: () => updateTableSettings(key, undefined),
    },
  }
}
