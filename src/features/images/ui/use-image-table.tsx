import { MISSING_VALUE } from '@/shared/lib/format'
import { translateErrorCode } from '@/shared/lib/errors'
import type { ImageTask } from '@/features/images/model/image-tasks'
import { ImageTaskStatus } from '@/features/images/ui/image-task-status'
import { RowMenuTrigger } from '@/features/resources/ui/row-actions'
import { actions, compact, flex, TableText, type TableControls } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { createdColumn } from '@/features/resources/ui/resource-columns'
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { ToneBadge, type ColumnDef } from '@/shared/components'
import type { EmptyStateProps } from '@/shared/components/empty-state'
import type { Image, VulnerabilityScanSummary } from '@/types/app-bindings'
import { shortDigest, imageRefLabel } from '@/shared/lib/docker-image-ref'
import type { useImageUpdates } from '@/features/images/api/use-image-updates'
import { imageUpdateKey, updateBadges } from '@/features/images/lib/image-updates'
import { ScanBadges } from '@/features/security/ui/report-dialog'
import { containerSearchPath } from '@/shared/lib/workspace-nav'

export interface ImageTableProps {
  controls: TableControls<Image>
  data: Image[]
  loading: boolean
  error: unknown
  empty: EmptyStateProps
  renderActions: (row: Image) => ReactNode
  latest: Map<string, VulnerabilityScanSummary>
  view: (id: string) => void
  active: Map<string, ImageTask>
  openTask: (id: string) => void
  updates: ReturnType<typeof useImageUpdates>
}

export const TableState = createContext<ImageTableProps | null>(null)

export function useImageTable(envId: string) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const columns: ColumnDef<Image>[] = useMemo(
    () => [
      {
        accessorKey: 'repository',
        ...flex(196, 3),
        enableHiding: false,
        header: t('ui.images.colRepository'),
        cell: ({ row }) => (
          <TableText value={row.original.repository} className="font-mono font-medium text-foreground" />
        ),
      },
      {
        accessorKey: 'tag',
        ...flex(104, 1, 320),
        enableHiding: false,
        header: t('ui.images.colTags'),
        cell: ({ row }) =>
          row.original.tag === '<none>' ? (
            <span className="text-xs text-muted-foreground">{t('ui.images.noTags')}</span>
          ) : (
            <TableText value={row.original.tag} className="font-mono text-xs text-foreground" />
          ),
      },
      {
        id: 'updates',
        ...compact('updates'),
        header: t('ui.images.updates'),
        cell: function Updates({ row }) {
          const { updates, active, openTask } = useContext(TableState)!
          const key = imageUpdateKey(imageRefLabel(row.original))
          const task = active.get(key)
          if (task) return <ImageTaskStatus task={task} open={openTask} />
          const result = updates?.get(key)
          if (!result) return MISSING_VALUE
          const badge = updateBadges[result.status]
          return (
            <span
              title={
                result.error
                  ? translateErrorCode(result.error_detail ?? result.error)
                  : t(badge.label) + (result.checked_at ? ' · ' + result.checked_at : '')
              }
            >
              <ToneBadge className={'max-w-full ' + badge.badgeClass} tone={badge.tone}>
                {t(badge.label)}
              </ToneBadge>
            </span>
          )
        },
      },
      {
        id: 'security',
        ...compact('findings'),
        header: 'CVE',
        cell: function Security({ row }) {
          const { latest, view } = useContext(TableState)!
          const scan = latest.get(row.original.id)
          return scan ? <ScanBadges compact scan={scan} onView={() => view(scan.id)} /> : MISSING_VALUE
        },
      },
      {
        accessorKey: 'used_by_count',
        ...compact('count'),
        header: t('ui.table.usedBy'),
        cell: ({ row }) => {
          const n = row.original.used_by_count
          if (n <= 0) return t('ui.table.unused')
          const img = row.original
          const label = t(n === 1 ? 'ui.table.containers_one' : 'ui.table.containers_other', { count: n })
          const query = img.tag !== '<none>' ? `${img.repository}:${img.tag}` : img.repository
          return (
            <button
              type="button"
              className="block max-w-full cursor-pointer truncate text-primary tabular-nums hover:underline"
              title={label}
              onClick={() => {
                navigate(containerSearchPath(envId, query))
              }}
            >
              {label}
            </button>
          )
        },
      },
      {
        id: 'size',
        ...compact('size'),
        header: t('ui.images.colSize'),
        cell: ({ row }) => <TableText value={row.original.size} className="tabular-nums" />,
      },
      {
        id: 'id',
        ...compact('id'),
        header: 'ID',
        cell: ({ row }) => (
          <span className="font-mono text-xs" title={row.original.id}>
            {shortDigest(row.original.id)}
          </span>
        ),
      },
      createdColumn<Image>(t),
      {
        id: 'actions',
        ...actions(1),
        header: t('ui.common.actions'),
        cell: ({ row }) => <RowMenuTrigger id={row.id} />,
      },
    ],
    [t, envId, navigate]
  )

  return useResourceTable('images', columns)
}
