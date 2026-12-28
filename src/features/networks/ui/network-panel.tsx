import { MISSING_VALUE } from '@/shared/lib/format'
import { RowMenu, RowMenuTrigger } from '@/features/resources/ui/row-actions'
import { actions, content, compact, flex, TableText, ColumnSettings } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { isBuiltInNetwork } from '@/features/networks/model/network-create-schema'
import { NetworkAttributes, NetworkLabels, NetworkSubnets } from '@/features/networks/ui/network-table-cells'
import { createdColumn, driverColumns } from '@/features/resources/ui/resource-columns'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { detailSource, resourcePath } from '@/shared/lib/workspace-nav'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { useListPosition } from '@/shared/hooks/use-list-position'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Eraser, Workflow, Cable, ScanSearch, Trash2 } from 'lucide-react'
import type { Network } from '@/types/app-bindings'
import { useLocation } from 'wouter'
import { environmentPath } from '@/shared/lib/app-router'
import NetworkDetailDialog from '@/features/networks/ui/network-detail-dialog'
import NetworkCreateDialog from '@/features/networks/ui/network-create-dialog'
import ResourceInspectDialog from '@/features/resources/ui/resource-inspect-dialog'
import { Button } from '@/shared/ui/button'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@/shared/ui/dropdown-menu'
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
import { useNetworks, usePruneUnusedNetworks, useRemoveNetwork } from '@/features/networks/api/use-networks'

interface NetworkPanelProps {
  detailId?: string
  envId: string
}

const NetworkOpenContext = createContext<(id: string) => void>(() => {})

function NetworkNameCell({ network }: { network: Network }) {
  const openDetail = useContext(NetworkOpenContext)
  return (
    <button type="button" className="block w-full cursor-pointer text-left" onClick={() => openDetail(network.id)}>
      <TableText
        value={network.name}
        title={`${network.name} · ${network.id}`}
        className="font-medium text-primary hover:underline"
      />
    </button>
  )
}

function networkStack({ labels }: Network) {
  const label =
    labels.find((item) => item.startsWith('com.docker.compose.project=')) ??
    labels.find((item) => item.startsWith('com.docker.stack.namespace='))
  return label?.slice(label.indexOf('=') + 1) ?? ''
}

export default function NetworkPanel({ envId, detailId }: NetworkPanelProps) {
  const [, navigate] = useLocation()
  const { t } = useTranslation()
  const { data: networks = [], isPending, isFetching, error, refetch } = useNetworks(envId)
  const removeNetwork = useRemoveNetwork(envId)
  const pruneUnusedNetworks = usePruneUnusedNetworks(envId)

  const [search, setSearch] = usePageSearch()
  const searchRef = useRef(search)
  useEffect(() => {
    searchRef.current = search
  }, [search])
  const { ref, offset } = useListPosition(!isPending)
  const openDetail = useCallback(
    (id: string) => navigate(resourcePath(envId, 'networks', searchRef.current, id, offset())),
    [envId, navigate, offset]
  )
  const source = detailSource(envId, usePageParams(), 'resource')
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
        ...flex(160, 3),
        enableHiding: false,
        header: t('ui.common.name'),
        cell: ({ row }) => <NetworkNameCell network={row.original} />,
      },
      {
        accessorKey: 'id',
        ...compact('id'),
        header: 'ID',
        cell: ({ row }) => (
          <span className="font-mono text-xs select-text" title={row.original.id}>
            {row.original.id.slice(0, 12)}
          </span>
        ),
      },
      {
        id: 'stack',
        accessorFn: networkStack,
        ...flex(96, 2, 320),
        header: t('ui.table.stack'),
        cell: ({ getValue }) => <TableText value={getValue<string>() || MISSING_VALUE} />,
      },
      {
        id: 'subnets',
        accessorFn: (network) => network.subnets[0] ?? '',
        ...content(136),
        enableHiding: false,
        header: t('ui.networks.colSubnets'),
        cell: ({ row }) => <NetworkSubnets network={row.original} />,
      },
      {
        id: 'gateways',
        accessorFn: (network) => network.gateways[0] ?? '',
        ...content(116),
        header: t('ui.networks.colGateways'),
        cell: ({ row, getValue }) => {
          const gateway = getValue<string>()
          if (!gateway) return MISSING_VALUE
          const allGateways = row.original.gateways.filter(Boolean)
          const extra = allGateways.length - 1
          return (
            <span className="inline-flex max-w-full items-center gap-1.5" title={allGateways.join(', ')}>
              <span className="truncate font-mono text-xs select-text">{gateway}</span>
              {extra > 0 && (
                <span className="shrink-0 rounded-md bg-muted px-1.5 text-[11px] leading-5 font-medium tabular-nums">
                  +{extra}
                </span>
              )}
            </span>
          )
        },
      },
      ...driverColumns<Network>(t),
      {
        id: 'attrs',
        ...content(92),
        header: t('ui.networks.colAttrs'),
        cell: ({ row }) => <NetworkAttributes network={row.original} empty={MISSING_VALUE} />,
      },
      {
        id: 'labels',
        ...compact('labels'),
        header: t('ui.common.labels'),
        cell: ({ row }) => <NetworkLabels labels={row.original.labels} />,
      },
      createdColumn<Network>(t),
      {
        id: 'actions',
        ...actions(1),
        header: t('ui.common.actions'),
        cell: ({ row }) => <RowMenuTrigger id={row.id} />,
      },
    ],
    [t]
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
      <PageContent ref={ref} bleed>
        <NetworkOpenContext value={openDetail}>
          <RowMenu
            data={filtered}
            getRowId={(n) => n.id}
            renderActions={(n) => {
              const builtIn = isBuiltInNetwork(n.name)
              return (
                <DropdownMenuContent align="end" className="w-auto min-w-40">
                  <DropdownMenuItem onClick={() => openDetail(n.id)}>
                    <Cable />
                    {t('ui.networks.manage')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setInspectTarget(n)}>
                    <ScanSearch />
                    {t('ui.workbench.inspect')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={builtIn}
                    title={builtIn ? t('ui.networks.builtIn') : t('ui.common.delete')}
                    onClick={() => setRemoveTarget(n)}
                  >
                    <Trash2 />
                    {t('ui.common.delete')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              )
            }}
          >
            <DataTable<Network>
              label={t('ui.workspace.tabNetworks')}
              rowHeight={49}
              pinning={{ start: ['name'], end: ['actions'] }}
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
          </RowMenu>
        </NetworkOpenContext>
      </PageContent>

      <DialogPresence>
        {detailId && (
          <NetworkDetailDialog
            key={detailId}
            envId={envId}
            networkId={detailId}
            onClose={() => navigate(source?.path ?? resourcePath(envId, 'networks', search), { replace: true })}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {showCreate && <NetworkCreateDialog existing={networks} envId={envId} onOpenChange={setShowCreate} />}
      </DialogPresence>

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
