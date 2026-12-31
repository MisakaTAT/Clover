import { MISSING_VALUE } from '@/shared/lib/format'
import { RowMenu, RowMenuTrigger } from '@/features/resources/ui/row-actions'
import { actions, flex, TableText, ColumnSettings } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { createdColumn, driverColumns } from '@/features/resources/ui/resource-columns'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { useListPosition } from '@/shared/hooks/use-list-position'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eraser, FolderOpen, Plus, ScanSearch, Trash2 } from 'lucide-react'
import type { Volume, VolumeTarget } from '@/types/app-bindings'
import { useRequestLeave } from '@/shared/hooks/use-request-leave'
import { FileBrowser } from '@/features/files/ui/file-browser'
import { useTransfers } from '@/features/files/api/use-transfers'
import { VolumeTransferScope, VolumeTransfers } from '@/features/files/ui/volume-transfers'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@/shared/ui/dropdown-menu'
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

const VolumeOpenContext = createContext<(name: string) => void>(() => {})
const VolumeTransfersContext = createContext<ReadonlyMap<string, unknown>>(new Map())

function VolumeNameCell({ name }: { name: string }) {
  const openDetail = useContext(VolumeOpenContext)
  return (
    <button type="button" className="block w-full cursor-pointer text-left" onClick={() => openDetail(name)}>
      <TableText value={name} className="font-medium text-primary hover:underline" />
    </button>
  )
}

function VolumeUsedByCell({ volume, value }: { volume: Volume; value: string }) {
  const openDetail = useContext(VolumeOpenContext)
  return volume.mounts.length ? (
    <button type="button" className="block w-full cursor-pointer text-left" onClick={() => openDetail(volume.name)}>
      <TableText value={value} className="hover:text-primary hover:underline" />
    </button>
  ) : (
    MISSING_VALUE
  )
}

function VolumeRowMenuTrigger({ name }: { name: string }) {
  const { t } = useTranslation()
  const transfers = useContext(VolumeTransfersContext)
  const transferring = transfers.has(name)
  return (
    <RowMenuTrigger id={name} busy={transferring} title={transferring ? t('ui.volumes.transferring') : undefined} />
  )
}

export default function VolumePanel({ envId, detailId }: VolumePanelProps) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const { data: volumes = [], isPending, isFetching, error, refetch } = useVolumes(envId)
  const removeVolume = useRemoveVolume(envId)
  const pruneUnusedVolumes = usePruneUnusedVolumes(envId)

  const [search, setSearch] = usePageSearch()
  const searchRef = useRef(search)
  useEffect(() => {
    searchRef.current = search
  }, [search])
  const { ref, offset } = useListPosition(!isPending)
  const openDetail = useCallback(
    (name: string) => navigate(resourcePath(envId, 'volumes', searchRef.current, name, offset())),
    [envId, navigate, offset]
  )
  const transfers = useTransfers(envId)
  const { pruning, removing } = useVolumeCleanup(envId)
  const candidates = useMemo(
    () => volumes.flatMap((v) => (v.target && v.driver === 'local' && !v.mounts.length ? [v.target] : [])),
    [volumes]
  )
  const canPrune = !transfers.size && !pruning && !removing.length
  const source = detailSource(envId, usePageParams(), 'resource')
  const [browse, setBrowse] = useState<string | null>(null)
  const requestLeave = useRequestLeave()
  const [showCreate, setShowCreate] = useState(false)
  useCreateIntent(() => setShowCreate(true))
  const [removeTarget, setRemoveTarget] = useState<VolumeTarget | null>(null)
  const [inspectTarget, setInspectTarget] = useState<Volume | null>(null)
  const [cleanupTargets, setCleanupTargets] = useState<VolumeTarget[]>([])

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
        cell: ({ row }) => <VolumeNameCell name={row.original.name} />,
      },
      {
        id: 'used_by',
        accessorFn: (v) => [...new Set(v.mounts.map((m) => m.container_name))].join(', '),
        ...flex(120, 2, 360),
        header: t('ui.table.usedBy'),
        cell: ({ row, getValue }) => <VolumeUsedByCell volume={row.original} value={getValue<string>()} />,
      },
      {
        accessorKey: 'stack',
        ...flex(120, 1, 260),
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
        ...actions(1),
        header: t('ui.common.actions'),
        cell: ({ row }) => <VolumeRowMenuTrigger name={row.original.name} />,
      },
    ],
    [t]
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
                disabled={!canPrune || !candidates.length || !!error}
                label={t('ui.volumes.pruneTitle')}
                onClick={() => setCleanupTargets(candidates)}
              />
              <ColumnSettings {...controls} />
              <RefreshButton busy={isFetching} onClick={() => void refetch()} />
            </>
          }
        >
          <ToolbarSearch placeholder={t('ui.pageSearch.volumes')} value={search} onChange={setSearch} />
        </PageToolbar>
        <PageContent ref={ref} bleed>
          <VolumeOpenContext value={openDetail}>
            <VolumeTransfersContext value={transfers}>
              <RowMenu
                data={filtered}
                getRowId={(v) => v.name}
                renderActions={(v) => {
                  const deleting = pruning || removing.includes(v.name)
                  const transferring = transfers.has(v.name)
                  const blocked = v.mounts.length
                    ? t('ui.volumes.inUse')
                    : transferring
                      ? t('ui.volumes.transferring')
                      : !v.target
                        ? t('ui.volumes.unknownIdentity')
                        : null
                  return (
                    <DropdownMenuContent align="end" className="w-auto min-w-44">
                      <DropdownMenuItem disabled={deleting} onClick={() => setBrowse(v.name)}>
                        <FolderOpen />
                        {t('ui.files.browse')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setInspectTarget(v)}>
                        <ScanSearch />
                        {t('ui.workbench.inspect')}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <VolumeTransfers disabled={deleting} menu name={v.name} />
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant="destructive"
                        disabled={deleting || !!blocked}
                        title={blocked ?? t('ui.common.delete')}
                        onClick={() => setRemoveTarget(v.target ?? null)}
                      >
                        <Trash2 />
                        {t('ui.common.delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  )
                }}
              >
                <DataTable<Volume>
                  label={t('ui.workspace.tabVolumes')}
                  rowHeight={49}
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
              </RowMenu>
            </VolumeTransfersContext>
          </VolumeOpenContext>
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
            <StandardDialog
              open
              onOpenChange={(value) => {
                if (!value) requestLeave(() => setBrowse(null))
              }}
              title={<span title={browse}>{browse}</span>}
              subtitle={t('ui.files.browse')}
              icon={FolderOpen}
              widthClassName="w-[95vw]"
              heightClassName="top-[6vh] h-[88vh] max-h-[88vh]"
              bodyClassName="flex flex-col overflow-hidden p-0"
            >
              <FileBrowser key={browse} target={{ kind: 'volume', id: browse }} envId={envId} />
            </StandardDialog>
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
              onConfirm={() => removeVolume.mutate(removeTarget)}
            />
          )}
        </DialogPresence>

        <ConfirmDialog
          open={cleanupTargets.length > 0 && canPrune}
          onOpenChange={(open) => {
            if (!open) setCleanupTargets([])
          }}
          extra={
            <ul className="max-h-[40vh] overflow-y-auto text-sm break-all">
              {cleanupTargets.map(({ name }) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          }
          title={t('ui.volumes.pruneTitle')}
          description={t('ui.volumes.pruneDesc')}
          destructive
          confirmText={t('ui.volumes.pruneTitle')}
          onConfirm={() => pruneUnusedVolumes.mutate(cleanupTargets)}
        />
      </PageShell>
    </VolumeTransferScope>
  )
}
