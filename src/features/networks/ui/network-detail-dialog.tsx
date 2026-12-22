import { LoadingState, FilterSelect } from '@/shared/components'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Cable, Unplug } from 'lucide-react'
import { useContainers } from '@/features/containers/api/use-containers'
import { commands, type NetworkConnectInput, type NetworkDisconnectInput } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { getErrorMessage } from '@/shared/lib/errors'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'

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
    staleTime: 0,
  })
  const containers = useContainers(envId)
  const [selected, setSelected] = useState('')
  const [ipv4, setIpv4] = useState('')
  const [aliases, setAliases] = useState('')
  const [force, setForce] = useState(false)
  const change = useInvalidatingMutation({
    mutationFn: (input: Change) =>
      'connect' in input
        ? commands.connectContainerToNetwork(envId, networkId, input.connect)
        : commands.disconnectContainerFromNetwork(envId, networkId, input.disconnect),
    invalidate: [qk.networks(envId), qk.containers(envId), qk.topology(envId)],
    onSuccess: (_, input) => {
      if ('connect' in input) {
        setSelected('')
        setIpv4('')
        setAliases('')
      } else setForce(false)
    },
  })
  const n = detail.data
  // Network inspect uses full IDs while the list endpoint returns Docker's short IDs.
  const connected = new Set(n?.containers.map((c) => c.id.slice(0, 12)))
  const options = (containers.data ?? []).filter((c) => !connected.has(c.id.slice(0, 12)))
  const canConnect = options.some((c) => c.id === selected) && !change.isPending
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-3xl">
        <DialogTitle className="pr-8 break-all">
          {t('ui.networks.manage')} · {n?.name || networkId.slice(0, 12)}
        </DialogTitle>
        {detail.isPending ? (
          <LoadingState className="min-h-32" />
        ) : (
          <DialogDescription>
            {n
              ? [
                  n.driver,
                  n.scope,
                  n.subnet,
                  n.gateway,
                  n.internal && t('ui.networks.internal'),
                  n.attachable && t('ui.networks.attachable'),
                  n.created_at,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : getErrorMessage(detail.error)}
          </DialogDescription>
        )}
        {n && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">
                {t('ui.networks.connected')} ({n.containers.length})
              </h3>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
                {t('ui.networks.force')}
              </label>
            </div>
            <div className="max-h-64 overflow-auto rounded-lg border">
              <table className="w-full text-left text-xs whitespace-nowrap select-text [&_td]:p-2 [&_th]:p-2">
                <thead className="sticky top-0 bg-muted text-muted-foreground">
                  <tr>
                    <th>{t('ui.common.name')}</th>
                    <th>IPv4</th>
                    <th>IPv6</th>
                    <th>MAC</th>
                    <th>{t('ui.common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {n.containers.map((c) => (
                    <tr key={c.id}>
                      <td title={c.id}>{c.name || c.id.slice(0, 12)}</td>
                      <td>{c.ipv4_address || '—'}</td>
                      <td>{c.ipv6_address || '—'}</td>
                      <td>{c.mac_address || '—'}</td>
                      <td>
                        <Button
                          size="xs"
                          variant="destructive"
                          disabled={change.isPending}
                          onClick={() => change.mutate({ disconnect: { container_id: c.id, force } })}
                        >
                          <Unplug />
                          {t('ui.networks.disconnect')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {!n.containers.length && (
                    <tr>
                      <td colSpan={5} className="text-center text-muted-foreground">
                        {t('ui.common.none')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <form
              className="grid gap-3 rounded-lg bg-muted/40 p-3 sm:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault()
                if (canConnect)
                  change.mutate({
                    connect: {
                      container_id: selected,
                      ipv4_address: ipv4.trim() || null,
                      ipv6_address: null,
                      aliases: aliases.split(/[,，\s]+/).filter(Boolean),
                    },
                  })
              }}
            >
              <label className="grid min-w-0 gap-1 text-xs">
                {t('ui.workspace.tabContainers')}
                <FilterSelect
                  size="default"
                  className="w-full min-w-0"
                  label={t('ui.workspace.tabContainers')}
                  loading={containers.isPlaceholderData}
                  value={selected}
                  onValueChange={setSelected}
                  options={[
                    {
                      value: '',
                      label: options.length ? t('ui.common.selectPlaceholder') : t('ui.networks.noCandidates'),
                    },
                    ...options.map((c) => ({ value: c.id, label: c.name || c.id })),
                  ]}
                />
              </label>
              <label className="grid gap-1 text-xs">
                {t('ui.networks.staticIp')}
                <Input value={ipv4} onChange={(e) => setIpv4(e.target.value)} placeholder="10.0.0.10" />
              </label>
              <label className="grid gap-1 text-xs">
                {t('ui.networks.aliases')}
                <Input value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="web, api" />
              </label>
              {containers.error && (
                <p className="text-destructive sm:col-span-3">{getErrorMessage(containers.error)}</p>
              )}
              <Button type="submit" className="justify-self-end sm:col-span-3" disabled={!canConnect}>
                <Cable />
                {t('ui.networks.connect')}
              </Button>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
