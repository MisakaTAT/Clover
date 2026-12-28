import { MISSING_VALUE } from '@/shared/lib/format'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { TableHead, TableCell, TableRow } from '@/shared/components/table'
import { ConfirmDialog, LoadingState } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Cable, Unplug } from 'lucide-react'
import { NetworkIcon } from '@/shared/lib/resource-icons'
import { AttachmentTable, ContainerLink, ResourceSummary } from '@/features/resources/ui/resource-detail'
import { NetworkAttributes } from '@/features/networks/ui/network-table-cells'
import { NetworkConnectForm } from '@/features/networks/ui/network-connect-form'
import {
  commands,
  type NetworkConnectedContainer,
  type NetworkConnectInput,
  type NetworkDisconnectInput,
} from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { Checkbox } from '@/shared/ui/checkbox'
import { Button } from '@/shared/ui/button'

type Change = { connect: NetworkConnectInput } | { disconnect: NetworkDisconnectInput }

export default function NetworkDetailDialog({
  envId,
  networkId,
  onClose,
}: {
  envId: string
  networkId: string
  onClose: () => void
}) {
  const { t } = useTranslation()
  const detail = useQuery({
    queryKey: qk.networkDetail(envId, networkId),
    queryFn: () => commands.getNetworkDetail(envId, networkId),
  })
  const [connecting, setConnecting] = useState(false)
  const [target, setTarget] = useState<NetworkConnectedContainer | null>(null)
  const [force, setForce] = useState(false)
  const n = detail.data
  const change = useInvalidatingMutation({
    mutationFn: (input: Change) =>
      'connect' in input
        ? commands.connectContainerToNetwork(envId, n?.id || networkId, input.connect)
        : commands.disconnectContainerFromNetwork(envId, n?.id || networkId, input.disconnect),
    invalidate: [qk.networks(envId), qk.containers(envId), qk.topology(envId)],
    onSuccess: () => setConnecting(false),
  })
  const editable = n && !['host', 'null', 'none'].includes(n.driver) && (n.scope !== 'swarm' || n.attachable)
  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('ui.networks.details')}
      icon={NetworkIcon}
      widthClassName="w-[min(780px,94vw)]"
      heightClassName="h-[min(80vh,600px)]"
      disableClose={change.isPending}
    >
      {detail.isPending ? (
        <LoadingState />
      ) : !n || detail.error ? (
        <QueryErrorAlert error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <div className="min-w-0 space-y-5">
          <ResourceSummary resource={n} attributes={<NetworkAttributes network={n} pill />}>
            {!!n.subnets.length && (
              <dl className="grid max-h-28 grid-cols-[auto_1fr_auto_1fr] gap-x-3 gap-y-2 overflow-auto rounded-md bg-muted/50 p-3 select-text">
                {n.subnets.map((subnet, i) => (
                  <div key={i} className="contents">
                    <dt className="text-muted-foreground">{t('ui.networks.colSubnets')}</dt>
                    <dd className="font-mono">{subnet || MISSING_VALUE}</dd>
                    <dt className="text-muted-foreground">{t('ui.networks.colGateways')}</dt>
                    <dd className="font-mono">{n.gateways[i] || MISSING_VALUE}</dd>
                  </div>
                ))}
              </dl>
            )}
          </ResourceSummary>
          {connecting && editable ? (
            <NetworkConnectForm
              network={n}
              envId={envId}
              pending={change.isPending}
              onCancel={() => setConnecting(false)}
              onConnect={(connect) => change.mutate({ connect })}
            />
          ) : (
            <AttachmentTable
              title={t('ui.networks.connected')}
              rows={n.containers}
              searchText={(c) => [c.name, c.id, c.ipv4_address, c.ipv6_address, c.mac_address].join(' ')}
              actions={
                editable && (
                  <Button disabled={change.isPending} onClick={() => setConnecting(true)}>
                    <Cable />
                    {t('ui.networks.connect')}
                  </Button>
                )
              }
              headers={[
                <TableHead key="ipv4">IPv4</TableHead>,
                <TableHead key="ipv6">IPv6</TableHead>,
                <TableHead key="mac">MAC</TableHead>,
                editable && (
                  <TableHead key="actions" pinned className="w-20">
                    {t('ui.common.actions')}
                  </TableHead>
                ),
              ]}
              renderRow={(c) => (
                <TableRow key={c.id}>
                  <TableCell className="max-w-0">
                    <ContainerLink envId={envId} name={c.name} id={c.id} />
                  </TableCell>
                  <TableCell className="font-mono">{c.ipv4_address || MISSING_VALUE}</TableCell>
                  <TableCell className="font-mono">{c.ipv6_address || MISSING_VALUE}</TableCell>
                  <TableCell className="font-mono">{c.mac_address || MISSING_VALUE}</TableCell>
                  {editable && (
                    <TableCell pinned>
                      <Button
                        size="xs"
                        variant="ghost"
                        className="hover:text-destructive"
                        disabled={change.isPending}
                        onClick={() => {
                          setForce(false)
                          setTarget(c)
                        }}
                      >
                        <Unplug />
                        {t('ui.networks.disconnect')}
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              )}
            />
          )}
          <ConfirmDialog
            open={!!target}
            onOpenChange={(open) => {
              if (!open) setTarget(null)
            }}
            title={t('ui.networks.disconnectTitle')}
            description={
              target &&
              t('ui.networks.disconnectDesc', { name: target.name || target.id.slice(0, 12), network: n.name })
            }
            extra={
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox checked={force} onCheckedChange={setForce} />
                {t('ui.networks.force')}
              </label>
            }
            destructive
            confirmText={t('ui.networks.disconnect')}
            onConfirm={() => {
              if (target && !change.isPending) change.mutate({ disconnect: { container_id: target.id, force } })
            }}
          />
        </div>
      )}
    </StandardDialog>
  )
}
