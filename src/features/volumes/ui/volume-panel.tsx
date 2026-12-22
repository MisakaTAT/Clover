import { actions, flex, TableText, ColumnSettings } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { createdColumn, driverColumns } from '@/features/resources/ui/resource-columns'
import { DialogPresence } from '@/shared/ui/dialog-presence'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderOpen, Plus, Eraser, ScanSearch, Trash2 } from 'lucide-react'
import type { Volume } from '@/types/app-bindings'
import { VolumeFileBrowser } from '@/features/files/ui/file-browser'
import { VolumeTransfers } from '@/features/files/ui/volume-transfers'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import VolumeCreateDialog from '@/features/volumes/ui/volume-create-dialog'
import ResourceInspectDialog from '@/features/resources/ui/resource-inspect-dialog'
import { Button } from '@/shared/ui/button'
import {
  ConfirmDialog,
  DataTable,
  PageShell,
  PageToolbar,
  ToolbarButton,
  PageContent,
  ToolbarSearch,
  RefreshButton,
  type ColumnDef,
} from '@/shared/components'
import { usePruneUnusedVolumes, useVolumes, useRemoveVolume } from '@/features/volumes/api/use-volumes'
import { useLocation } from 'wouter'
import { environmentPath } from '@/shared/lib/app-router'
import { containerSearchPath } from '@/shared/lib/workspace-nav'

interface VolumePanelProps {
  detailId?: string
  envId: string
}

export default function VolumePanel({ envId, detailId }: VolumePanelProps) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const { data: volumes = [], isPending, isFetching, error, refetch } = useVolumes(envId)
  const removeVolume = useRemoveVolume(envId)
  const pruneUnusedVolumes = usePruneUnusedVolumes(envId)

  const [search, setSearch] = usePageSearch()
  const [browse, setBrowse] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  useCreateIntent(() => setShowCreate(true))
  const [removeTarget, setRemoveTarget] = useState<Volume | null>(null)
  const [inspectTarget, setInspectTarget] = useState<Volume | null>(null)
  const [cleanupOpen, setCleanupOpen] = useState(false)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return volumes
    return volumes.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.stack.toLowerCase().includes(q) ||
        v.used_by.toLowerCase().includes(q) ||
        v.driver.toLowerCase().includes(q) ||
        v.scope.toLowerCase().includes(q) ||
        v.mountpoint.toLowerCase().includes(q)
    )
  }, [volumes, search])

  const columns: ColumnDef<Volume>[] = useMemo(
    () => [
      {
        accessorKey: 'name',
        ...flex(200, 3),
        enableHiding: false,
        header: t('ui.common.name'),
        cell: ({ row }) => <TableText value={row.original.name} className="font-medium text-foreground" />,
      },
      {
        accessorKey: 'used_by',
        ...flex(120, 2, 360),
        header: t('ui.table.usedBy'),
        cell: ({ row }) => {
          const v = row.original
          if (!v.used_by) return <span>-</span>
          return (
            <button
              type="button"
              className="block w-full cursor-pointer truncate text-left"
              title={v.used_by}
              onClick={() => {
                navigate(containerSearchPath(envId, v.name))
              }}
            >
              {v.used_by}
            </button>
          )
        },
      },
      {
        accessorKey: 'stack',
        ...flex(104, 1, 260),
        header: t('ui.table.stack'),
        cell: ({ row }) => <TableText value={row.original.stack || '-'} />,
      },
      {
        accessorKey: 'mountpoint',
        ...flex(184, 4),
        header: t('ui.table.mountpoint'),
        cell: ({ row }) => <TableText value={row.original.mountpoint || '-'} />,
      },
      ...driverColumns<Volume>(t),
      createdColumn<Volume>(t),
      {
        id: 'actions',
        ...actions(5),
        header: t('ui.common.actions'),
        cell: ({ row }) => {
          const v = row.original
          return (
            <div className="flex items-center justify-center">
              <Button
                variant="ghost"
                size="icon-sm"
                title={t('ui.files.browse')}
                aria-label={t('ui.files.browse')}
                onClick={() => setBrowse(v.name)}
              >
                <FolderOpen />
              </Button>
              <VolumeTransfers compact envId={envId} name={v.name} />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                title={t('ui.workbench.inspect')}
                aria-label={t('ui.workbench.inspect')}
                onClick={() => setInspectTarget(v)}
              >
                <ScanSearch />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                title={t('ui.common.delete')}
                aria-label={t('ui.common.delete')}
                onClick={() => setRemoveTarget(v)}
                className="text-muted-foreground hover:bg-red-500/10 hover:text-red-500"
              >
                <Trash2 />
              </Button>
            </div>
          )
        },
      },
    ],
    [t, envId, navigate]
  )

  const controls = useResourceTable('volumes', columns)
  const filtering = Boolean(search.trim())
  const showEmptyAction = !filtering && !volumes.length && !isPending && !error
  const createButton = (
    <Button variant={showEmptyAction ? 'default' : 'outline'} onClick={() => setShowCreate(true)}>
      <Plus />
      {t('ui.volumes.createTitle')}
    </Button>
  )

  return (
    <PageShell>
      <PageToolbar
        right={!showEmptyAction && createButton}
        tools={
          <>
            <ToolbarButton
              iconOnly
              icon={Eraser}
              label={t('ui.volumes.pruneTitle')}
              onClick={() => setCleanupOpen(true)}
            />
            <ColumnSettings {...controls} />
            <RefreshButton busy={isFetching} onClick={() => void refetch()} />
          </>
        }
      >
        <ToolbarSearch placeholder={t('ui.pageSearch.volumes')} value={search} onChange={setSearch} />
      </PageToolbar>
      <PageContent bleed>
        <DataTable<Volume>
          label={t('ui.workspace.tabVolumes')}
          pinning={{ right: ['actions'] }}
          {...controls}
          data={filtered}
          getRowId={(v) => v.name}
          loading={isPending}
          error={error}
          empty={
            filtering
              ? { illustration: 'search', title: t('ui.volumes.noMatch', { query: search }) }
              : {
                  illustration: 'volumes',
                  title: t('ui.volumes.empty'),
                  description: t('ui.volumes.emptyBody'),
                  action: createButton,
                }
          }
        />
      </PageContent>

      <DialogPresence>
        {browse && (
          <Dialog
            open
            onOpenChange={(value) => {
              if (!value) {
                if (dirty) setDiscard(true)
                else setBrowse(null)
              }
            }}
          >
            <DialogContent className="h-[88vh] w-[95vw] grid-rows-[auto_minmax(0,1fr)] gap-2 overflow-hidden p-0 sm:max-w-[95vw]">
              <DialogTitle className="truncate px-4 pt-4 pr-12">
                {t('ui.files.browse')} · {browse}
              </DialogTitle>
              <VolumeFileBrowser name={browse} envId={envId} onDirtyChange={setDirty} />
              <ConfirmDialog
                open={discard}
                onOpenChange={setDiscard}
                title={t('ui.files.dirty')}
                description={t('ui.files.discard')}
                destructive
                onConfirm={() => {
                  setDirty(false)
                  setBrowse(null)
                }}
              />
            </DialogContent>
          </Dialog>
        )}
      </DialogPresence>

      <VolumeCreateDialog envId={envId} open={showCreate} onOpenChange={setShowCreate} />

      <DialogPresence>
        {detailId || inspectTarget ? (
          <ResourceInspectDialog
            envId={envId}
            kind="volume"
            targetId={detailId ?? inspectTarget?.name ?? ''}
            targetLabel={detailId ?? inspectTarget?.name ?? ''}
            onClose={() =>
              detailId ? navigate(environmentPath(envId, 'volumes'), { replace: true }) : setInspectTarget(null)
            }
          />
        ) : null}
      </DialogPresence>

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null)
        }}
        title={t('ui.volumes.deleteTitle')}
        description={removeTarget ? t('ui.volumes.deleteDesc', { name: removeTarget.name }) : ''}
        destructive
        confirmText={t('ui.common.delete')}
        onConfirm={() => {
          if (!removeTarget) return
          removeVolume.mutate(removeTarget.name)
        }}
      />

      <ConfirmDialog
        open={cleanupOpen}
        onOpenChange={setCleanupOpen}
        title={t('ui.volumes.pruneTitle')}
        description={t('ui.volumes.pruneDesc')}
        destructive
        confirmText={t('ui.volumes.pruneTitle')}
        onConfirm={() => {
          pruneUnusedVolumes.mutate()
        }}
      />
    </PageShell>
  )
}
