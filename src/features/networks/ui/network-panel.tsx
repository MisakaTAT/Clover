import { actions, content, compact, flex, TableText, ColumnSettings } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { AddressList } from '@/features/resources/ui/address-list'
import { createdColumn, driverColumns } from '@/features/resources/ui/resource-columns'
import { DialogPresence } from '@/shared/ui/dialog-presence'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Eraser, Workflow, Cable, ScanSearch, Trash2 } from 'lucide-react'
import type { Network } from '@/types/app-bindings'
import { useLocation } from 'wouter'
import { environmentPath } from '@/shared/lib/app-router'
import NetworkDetailDialog from '@/features/networks/ui/network-detail-dialog'
import NetworkCreateDialog from '@/features/networks/ui/network-create-dialog'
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
import { TruncatedChips } from '@/shared/components/truncated-chips'
import { useNetworks, usePruneUnusedNetworks, useRemoveNetwork } from '@/features/networks/api/use-networks'

interface NetworkPanelProps {
  detailId?: string
  envId: string
}

export default function NetworkPanel({ envId, detailId }: NetworkPanelProps) {
  const [, navigate] = useLocation()
  const { t } = useTranslation()
  const { data: networks = [], isPending, isFetching, error, refetch } = useNetworks(envId)
  const removeNetwork = useRemoveNetwork(envId)
  const pruneUnusedNetworks = usePruneUnusedNetworks(envId)

  const [search, setSearch] = usePageSearch()
  const [showCreate, setShowCreate] = useState(false)
  useCreateIntent(() => setShowCreate(true))
  const [removeTarget, setRemoveTarget] = useState<Network | null>(null)
  const [inspectTarget, setInspectTarget] = useState<Network | null>(null)
  const [cleanupOpen, setCleanupOpen] = useState(false)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return networks
    return networks.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        n.id.toLowerCase().includes(q) ||
        n.driver.toLowerCase().includes(q) ||
        n.scope.toLowerCase().includes(q) ||
        n.created_at.toLowerCase().includes(q) ||
        n.subnets.join(' ').toLowerCase().includes(q) ||
        n.gateways.join(' ').toLowerCase().includes(q) ||
        n.labels.join(' ').toLowerCase().includes(q)
    )
  }, [networks, search])

  const columns: ColumnDef<Network>[] = useMemo(
    () => [
      {
        accessorKey: 'name',
        ...flex(196, 3),
        enableHiding: false,
        header: t('ui.common.name'),
        cell: ({ row }) => {
          const n = row.original
          return (
            <>
              <TableText value={n.name} className="font-medium text-foreground" />
              <div className="truncate font-mono text-xs" title={n.id}>
                {n.id.slice(0, 12)}
              </div>
            </>
          )
        },
      },
      {
        id: 'subnets',
        ...content(144),
        enableHiding: false,
        header: t('ui.networks.colSubnets'),
        cell: ({ row }) => <AddressList label={t('ui.networks.colSubnets')} items={row.original.subnets} />,
      },
      {
        id: 'gateways',
        ...content(128),
        header: t('ui.networks.colGateways'),
        cell: ({ row }) => <AddressList label={t('ui.networks.colGateways')} items={row.original.gateways} />,
      },
      ...driverColumns<Network>(t),
      {
        id: 'attrs',
        ...compact('attributes'),
        header: t('ui.networks.colAttrs'),
        cell: ({ row }) => {
          const n = row.original
          const attrs = [n.internal && 'internal', n.attachable && 'attachable'].filter(Boolean).join(' · ')
          return <span title={attrs}>{attrs || '—'}</span>
        },
      },
      {
        id: 'labels',
        ...flex(128, 2),
        header: t('ui.common.labels'),
        cell: ({ row }) => <TruncatedChips items={row.original.labels} />,
      },
      createdColumn<Network>(t),
      {
        id: 'actions',
        ...actions(3),
        header: t('ui.common.actions'),
        cell: ({ row }) => {
          const n = row.original
          return (
            <div className="flex justify-center">
              <Button
                variant="ghost"
                size="icon-sm"
                title={t('ui.networks.manage')}
                aria-label={t('ui.networks.manage')}
                onClick={() => navigate(environmentPath(envId, 'networks', n.id))}
              >
                <Cable />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                title={t('ui.workbench.inspect')}
                aria-label={t('ui.workbench.inspect')}
                onClick={() => setInspectTarget(n)}
              >
                <ScanSearch />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                title={t('ui.common.delete')}
                aria-label={t('ui.common.delete')}
                onClick={() => setRemoveTarget(n)}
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

  const controls = useResourceTable('networks', columns)
  const filtering = Boolean(search.trim())
  const showEmptyAction = !filtering && !networks.length && !isPending && !error
  const createButton = (
    <Button variant={showEmptyAction ? 'default' : 'outline'} onClick={() => setShowCreate(true)}>
      <Plus />
      {t('ui.networks.createTitle')}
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
              icon={Workflow}
              label={t('ui.nav.topology')}
              onClick={() => navigate(environmentPath(envId, 'topology'))}
            />
            <ToolbarButton
              iconOnly
              icon={Eraser}
              label={t('ui.networks.pruneTitle')}
              onClick={() => setCleanupOpen(true)}
            />
            <ColumnSettings {...controls} />
            <RefreshButton busy={isFetching} onClick={() => void refetch()} />
          </>
        }
      >
        <ToolbarSearch placeholder={t('ui.pageSearch.networks')} value={search} onChange={setSearch} />
      </PageToolbar>
      <PageContent bleed>
        <DataTable<Network>
          label={t('ui.workspace.tabNetworks')}
          pinning={{ right: ['actions'] }}
          {...controls}
          data={filtered}
          getRowId={(n) => n.id}
          loading={isPending}
          error={error}
          empty={
            filtering
              ? { illustration: 'search', title: t('ui.networks.noMatch', { query: search }) }
              : {
                  illustration: 'networks',
                  title: t('ui.networks.empty'),
                  description: t('ui.networks.emptyBody'),
                  action: createButton,
                }
          }
        />
      </PageContent>

      <DialogPresence>
        {detailId && (
          <NetworkDetailDialog
            key={detailId}
            envId={envId}
            networkId={detailId}
            onClose={() => navigate(environmentPath(envId, 'networks'), { replace: true })}
          />
        )}
      </DialogPresence>
      <NetworkCreateDialog envId={envId} open={showCreate} onOpenChange={setShowCreate} />

      <DialogPresence>
        {inspectTarget ? (
          <ResourceInspectDialog
            envId={envId}
            kind="network"
            targetId={inspectTarget.id}
            targetLabel={inspectTarget.name}
            onClose={() => setInspectTarget(null)}
          />
        ) : null}
      </DialogPresence>

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null)
        }}
        title={t('ui.networks.deleteTitle')}
        description={removeTarget ? t('ui.networks.deleteDesc', { name: removeTarget.name }) : ''}
        destructive
        confirmText={t('ui.common.delete')}
        onConfirm={() => {
          if (!removeTarget) return
          removeNetwork.mutate(removeTarget.id)
        }}
      />

      <ConfirmDialog
        open={cleanupOpen}
        onOpenChange={setCleanupOpen}
        title={t('ui.networks.pruneTitle')}
        description={t('ui.networks.pruneDesc')}
        destructive
        confirmText={t('ui.networks.pruneTitle')}
        onConfirm={() => {
          pruneUnusedNetworks.mutate()
        }}
      />
    </PageShell>
  )
}
