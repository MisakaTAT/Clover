import type { ColumnDef } from '@/shared/components/data-table/table-features'
import { useMemo } from 'react'
import { useTableSettings } from '@/app/settings-store'
import type { RowData, ColumnVisibilityState } from '@tanstack/react-table'
import { resolvePreferences, type TableControls } from '@/shared/components/data-table/preferences'

type ResourceTable =
  'containers' | 'stacks' | 'stack-services' | 'images' | 'networks' | 'volumes' | 'events' | 'security' | 'findings'

const pinning: Partial<Record<ResourceTable, { start: string[]; end: string[] }>> = {
  containers: { start: ['select', 'name'], end: ['actions'] },
  security: { start: ['image_ref'], end: ['actions'] },
  images: { start: ['repository'], end: ['actions'] },
  stacks: { start: ['name'], end: ['actions'] },
  'stack-services': { start: ['name'], end: ['actions'] },
  networks: { start: ['name'], end: ['actions'] },
  volumes: { start: ['name'], end: ['actions'] },
}

export function useResourceTable<T extends RowData>(
  key: ResourceTable,
  columns: ColumnDef<T>[],
  defaults?: ColumnVisibilityState
): TableControls<T> {
  const { tables, updateTableSettings } = useTableSettings()
  const saved = tables[key]
  const state = useMemo(() => resolvePreferences(columns, saved, defaults), [columns, saved, defaults])
  const view = useMemo(
    () => ({
      ...state,
      update: (patch: Partial<typeof state>) => {
        const next = { ...state, ...patch }
        if (next.sorting.some(({ id }) => next.visibility[id] === false)) next.sorting = []
        updateTableSettings(key, next)
      },
      reset: () => updateTableSettings(key, undefined),
    }),
    [key, state, updateTableSettings]
  )
  return useMemo(() => ({ columns, pinning: pinning[key], view }), [columns, key, view])
}
