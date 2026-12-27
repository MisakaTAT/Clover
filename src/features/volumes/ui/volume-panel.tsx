import { MISSING_VALUE } from '@/shared/lib/format'
import { RowAction } from '@/features/resources/ui/row-actions'
import { actions, flex, TableText, ColumnSettings } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { createdColumn, driverColumns } from '@/features/resources/ui/resource-columns'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { useListPosition } from '@/shared/hooks/use-list-position'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Ellipsis, Eraser, FolderOpen, LoaderCircle, Plus, ScanSearch, Trash2 } from 'lucide-react'
import type { Volume } from '@/types/app-bindings'
import { useRequestLeave } from '@/shared/hooks/use-request-leave'
import { FileBrowser } from '@/features/files/ui/file-browser'
import { useTransfers } from '@/features/files/api/use-transfers'
import { VolumeTransferScope, VolumeTransfers } from '@/features/files/ui/volume-transfers'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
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
import {
  useVolumeCleanup,
  usePruneUnusedVolumes,
  useVolumes,
  useRemoveVolume,
} from '@/features/volumes/api/use-volumes'
import { useLocation } from 'wouter'
import { detailSource, resourcePath } from '@/shared/lib/workspace-nav'
import { usePageParams } from '@/shared/hooks/use-page-params'
import VolumeDetailDialog from '@/features/volumes/ui/volume-detail-dialog'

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
  const { ref, offset } = useListPosition(!isPending)
  const transfers = useTransfers(envId)
  const { pruning, removing } = useVolumeCleanup(envId)
  const canPrune = !transfers.size && !pruning && !removing.length
  const source = detailSource(envId, usePageParams(), 'resource')
  const [browse, setBrowse] = useState<string | null>(null)
  const requestLeave = useRequestLeave()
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
        v.mounts.some((m) => m.container_name.toLowerCase().includes(q) || m.destination.toLowerCase().includes(q)) ||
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
        cell: ({ row }) => (
          <button
            type="button"
            className="block w-full cursor-pointer text-left"
            onClick={() => navigate(resourcePath(envId, 'volumes', search, row.original.name, offset()))}
          >
            <TableText value={row.original.name} className="font-medium text-foreground" />
          </button>
        ),
      },
      {
        id: 'used_by',
        accessorFn: (v) => [...new Set(v.mounts.map((m) => m.container_name))].join(', '),
        ...flex(120, 2, 360),
        header: t('ui.table.usedBy'),
        cell: ({ row, getValue }) =>
          row.original.mounts.length ? (
            <button
              type="button"
              className="block w-full cursor-pointer text-left"
              onClick={() => navigate(resourcePath(envId, 'volumes', search, row.original.name, offset()))}
            >
              <TableText value={getValue<string>()} />
            </button>
          ) : (
            MISSING_VALUE
          ),
      },
      {
        accessorKey: 'stack',
        ...flex(104, 1, 260),
        header: t('ui.table.stack'),
        cell: ({ row }) => (row.original.stack ? <TableText value={row.original.stack} /> : MISSING_VALUE),
      },
      {
        accessorKey: 'mountpoint',
        ...flex(184, 4),
        header: t('ui.table.mountpoint'),
        cell: ({ row }) =>
          row.original.mountpoint ? (
            <TableText value={row.original.mountpoint} className="font-mono text-xs" />
          ) : (
            MISSING_VALUE
          ),
      },
      ...driverColumns<Volume>(t),
      createdColumn<Volume>(t),
      {
        id: 'actions',
        ...actions(3),
        header: t('ui.common.actions'),
        cell: ({ row }) => {
          const v = row.original
          const deleting = pruning || removing.includes(v.name)
          const transferring = transfers.has(v.name)
          const blocked = v.mounts.length ? t('ui.volumes.inUse') : transferring ? t('ui.volumes.transferring') : null
          return (
            <div className="flex items-center justify-center">
              <RowAction disabled={deleting} title={t('ui.files.browse')} onClick={() => setBrowse(v.name)}>
                <FolderOpen />
              </RowAction>
              <RowAction title={t('ui.workbench.inspect')} onClick={() => setInspectTarget(v)}>
                <ScanSearch />
              </RowAction>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <RowAction
                      title={transferring ? t('ui.volumes.transferring') : t('ui.common.moreActions')}
                      aria-label={t('ui.common.moreActions')}
                    />
                  }
                >
                  {transferring ? <LoaderCircle className="animate-spin text-primary" /> : <Ellipsis />}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto min-w-40">
                  <VolumeTransfers disabled={deleting} menu name={v.name} />
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={deleting || !!blocked}
                    title={blocked ?? t('ui.common.delete')}
                    onClick={() => setRemoveTarget(v)}
                  >
                    <Trash2 />
                    {t('ui.common.delete')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )
        },
      },
    ],
    [t, envId, navigate, search, offset, transfers, pruning, removing]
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
    <VolumeTransferScope envId={envId} busy={transfers}>
      <PageShell>
        <PageToolbar
          right={!showEmptyAction && createButton}
          tools={
            <>
              <ToolbarButton
                iconOnly
                icon={Eraser}
                disabled={!canPrune}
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
        <PageContent ref={ref} bleed>
          <DataTable<Volume>
            label={t('ui.workspace.tabVolumes')}
            rowHeight={49}
            pinning={{ end: ['actions'] }}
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
          {detailId && (
            <VolumeDetailDialog
              key={detailId}
              envId={envId}
              volume={volumes.find((v) => v.name === detailId)}
              pending={isPending || pruning || removing.includes(detailId)}
              error={error}
              retry={() => void refetch()}
              onClose={() => navigate(source?.path ?? resourcePath(envId, 'volumes', search), { replace: true })}
              onBrowse={setBrowse}
              onInspect={setInspectTarget}
            />
          )}
        </DialogPresence>
        <DialogPresence>
          {browse && (
            <Dialog
              open
              onOpenChange={(value) => {
                if (!value) requestLeave(() => setBrowse(null))
              }}
            >
              <DialogContent className="h-[88vh] w-[95vw] grid-rows-[auto_minmax(0,1fr)] gap-2 overflow-hidden p-0 sm:max-w-[95vw]">
                <DialogTitle className="flex min-w-0 items-baseline gap-3 px-4 pt-4 pr-12">
                  <span className="truncate" title={browse}>
                    {browse}
                  </span>
                  <span className="shrink-0 text-xs font-normal text-muted-foreground">{t('ui.files.browse')}</span>
                </DialogTitle>
                <FileBrowser key={browse} target={{ kind: 'volume', id: browse }} envId={envId} />
              </DialogContent>
            </Dialog>
          )}
        </DialogPresence>

        <DialogPresence>
          {showCreate && <VolumeCreateDialog existing={volumes} envId={envId} onOpenChange={setShowCreate} />}
        </DialogPresence>

        <DialogPresence>
          {inspectTarget ? (
            <ResourceInspectDialog
              envId={envId}
              kind="volume"
              targetId={inspectTarget.name}
              targetLabel={inspectTarget.name}
              onClose={() => setInspectTarget(null)}
            />
          ) : null}
        </DialogPresence>

        <DialogPresence>
          {removeTarget && (
            <ConfirmDialog
              open
              onOpenChange={(open) => {
                if (!open) setRemoveTarget(null)
              }}
              title={t('ui.volumes.deleteTitle')}
              description={t('ui.volumes.deleteDesc', { name: removeTarget.name })}
              destructive
              confirmText={t('ui.common.delete')}
              onConfirm={() => removeVolume.mutate(removeTarget.name)}
            />
          )}
        </DialogPresence>

        <ConfirmDialog
          open={cleanupOpen}
          onOpenChange={setCleanupOpen}
          title={t('ui.volumes.pruneTitle')}
          description={t('ui.volumes.pruneDesc')}
          destructive
          confirmText={t('ui.volumes.pruneTitle')}
          onConfirm={() => pruneUnusedVolumes.mutate()}
        />
      </PageShell>
    </VolumeTransferScope>
  )
}
