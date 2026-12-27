import { shortDigest } from '@/shared/lib/docker-image-ref'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { SearchInput } from '@/shared/components'
import { DataTable, TableText, flex, fixed, type ColumnDef } from '@/shared/components/data-table'
import { Checkbox } from '@/shared/ui/checkbox'
import { environmentPath } from '@/shared/lib/app-router'
import { formatBytes, MISSING_VALUE } from '@/shared/lib/format'
import { linkedDetailPath, resourcePath } from '@/shared/lib/workspace-nav'
import type { DiskUsageItem } from '@/types/app-bindings'
import type { DiskCategory } from '@/features/engine/model/disk-cleanup'

const statusLabels = {
  reclaimable: 'ui.dashboard.eligible',
  retained: 'ui.dashboard.retained',
  in_use: 'ui.dashboard.inUse',
  unknown: 'ui.stacks.unknown',
} as const

export function DiskItems({
  envId,
  category,
  items,
}: {
  envId: string
  category: DiskCategory
  items: DiskUsageItem[]
}) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const [search, setSearch] = useState('')
  const [eligibleOnly, setEligibleOnly] = useState(false)
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return items.filter(
      (item) =>
        (!eligibleOnly || item.status === 'reclaimable') &&
        (!q || item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q))
    )
  }, [items, search, eligibleOnly])
  const columns = useMemo<ColumnDef<DiskUsageItem>[]>(
    () => [
      {
        accessorKey: 'name',
        header: t('ui.common.name'),
        ...flex(140),
        cell: ({ row: { original: item } }) => {
          const short = shortDigest(item.id)
          if (category === 'build_cache')
            return (
              <span className="flex items-baseline justify-between gap-2">
                {item.name !== item.id && <TableText value={item.name} />}
                <code className="shrink-0 text-xs text-muted-foreground" title={item.id}>
                  {short}
                </code>
              </span>
            )
          const path =
            category === 'images'
              ? resourcePath(envId, 'images', short)
              : linkedDetailPath(
                  envId,
                  category,
                  item.id,
                  environmentPath(envId, 'dashboard'),
                  new URLSearchParams({ disk: category })
                )
          return (
            <button
              title={item.name === item.id ? item.id : item.name + ' · ' + item.id}
              className={
                category === 'images' || item.name === item.id
                  ? 'block max-w-full truncate text-left font-mono text-xs hover:underline'
                  : 'block max-w-full truncate text-left hover:underline'
              }
              onClick={() => navigate(path)}
            >
              {item.name}
            </button>
          )
        },
      },
      {
        accessorKey: 'status',
        header: t('ui.containers.colState'),
        ...fixed(120),
        cell: ({ row }) => (
          <span className={row.original.status === 'reclaimable' ? 'text-chart-3' : 'text-muted-foreground'}>
            {t(statusLabels[row.original.status])}
          </span>
        ),
      },
      {
        accessorKey: 'size_bytes',
        header: t('ui.images.colSize'),
        ...fixed(112),
        sortFn: 'basic',
        cell: ({ row }) => (
          <span className="tabular-nums">
            {row.original.size_bytes == null ? MISSING_VALUE : formatBytes(row.original.size_bytes)}
          </span>
        ),
      },
    ],
    [category, envId, navigate, t]
  )
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SearchInput
          value={search}
          onChange={setSearch}
          className="max-w-72 min-w-32 flex-1"
          placeholder={t('ui.dashboard.searchDisk')}
        />
        <label className="flex items-center gap-2 text-xs">
          <Checkbox checked={eligibleOnly} onCheckedChange={setEligibleOnly} />
          {t('ui.dashboard.onlyEligible')}
        </label>
      </div>
      <div className="flex h-[min(34vh,300px)] min-h-40 flex-col overflow-hidden rounded-lg border">
        <DataTable
          label={t('ui.dashboard.usage')}
          data={rows}
          columns={columns}
          getRowId={(r) => r.id}
          rowHeight={40}
          tableClassName="text-xs"
          empty={{ compact: true, illustration: 'search', title: t('ui.common.noMatch') }}
        />
      </div>
    </>
  )
}
