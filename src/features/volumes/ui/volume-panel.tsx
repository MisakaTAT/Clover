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
    if (!search.trim()) return volumes
    const q = search.toLowerCase()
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
        id: 'name',
        header: t('ui.common.name'),
        meta: { width: '16rem' },
        cell: ({ row }) => (
          <span className="font-medium text-foreground" title={row.original.name}>
            {row.original.name}
          </span>
        ),
      },
      {
        id: 'driver',
        header: 'Driver',
        meta: { width: '6rem' },
        cell: ({ row }) => row.original.driver || '-',
      },
      {
        id: 'scope',
        header: 'Scope',
        meta: { width: '6rem' },
        cell: ({ row }) => row.original.scope || '-',
      },
      {
        id: 'stack',
        header: 'Stack',
        meta: { width: '10rem' },
        cell: ({ row }) => row.original.stack || '-',
      },
      {
        id: 'used_by',
        header: 'Used by',
        meta: { width: '10rem' },
        cell: ({ row }) => {
          const v = row.original
          if (!v.used_by) return <span>-</span>
          return (
            <button
              type="button"
              className="text-primary underline-offset-2 hover:underline"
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
        id: 'mountpoint',
        header: 'Mountpoint',
        cell: ({ row }) => <span title={row.original.mountpoint}>{row.original.mountpoint || '-'}</span>,
      },
      {
        id: 'created',
        header: t('ui.common.created'),
        meta: { width: '12rem' },
        cell: ({ row }) => <span title={row.original.created_at || undefined}>{row.original.created_ago}</span>,
      },
      {
        id: 'actions',
        header: t('ui.common.actions'),
        meta: { width: '10rem' },
        cell: ({ row }) => {
          const v = row.original
          return (
            <div className="flex items-center">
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
              <Button type="button" variant="ghost" size="icon-sm" title="Inspect" onClick={() => setInspectTarget(v)}>
                <ScanSearch />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                title={t('ui.common.delete')}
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
            <RefreshButton busy={isFetching} onClick={() => void refetch()} />
          </>
        }
      >
        <ToolbarSearch placeholder={t('ui.pageSearch.volumes')} value={search} onChange={setSearch} />
      </PageToolbar>
      <PageContent bleed>
        <DataTable<Volume>
          tableClassName="min-w-[1160px]"
          columns={columns}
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
