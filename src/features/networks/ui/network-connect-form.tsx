import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Cable, LoaderCircle } from 'lucide-react'
import { z } from 'zod'
import { useContainers } from '@/features/containers/api/use-containers'
import { DetailError } from '@/features/resources/ui/resource-detail'
import { FilterSelect } from '@/shared/components'
import { toast } from '@/shared/components/toast'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import type { NetworkConnectInput, NetworkDetail } from '@/types/app-bindings'

export function NetworkConnectForm({
  envId,
  network,
  pending,
  onCancel,
  onConnect,
}: {
  envId: string
  network: NetworkDetail
  pending: boolean
  onCancel: () => void
  onConnect: (input: NetworkConnectInput) => void
}) {
  const { t } = useTranslation()
  const containers = useContainers(envId)
  const [selected, setSelected] = useState('')
  if (containers.error)
    return (
      <>
        <DetailError message={getErrorMessage(containers.error)} retry={() => void containers.refetch()} />
        <Button variant="ghost" onClick={onCancel}>
          {t('ui.common.back')}
        </Button>
      </>
    )
  // Network inspect returns full IDs, while container summaries use short IDs.
  const connected = new Set(network.containers.map((c) => c.id.slice(0, 12)))
  const options = (containers.data ?? []).filter((c) => !connected.has(c.id.slice(0, 12)))
  const canConnect = !pending && options.some((c) => c.id === selected)
  return (
    <form
      className="grid gap-3 border-t pt-4 text-xs sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!canConnect) return
        const data = new FormData(e.currentTarget)
        const field = (name: string) => String(data.get(name) ?? '').trim()
        const ipv4 = field('ipv4')
        const ipv6 = field('ipv6')
        if (ipv4 && !z.ipv4().safeParse(ipv4).success) return toast.warning(t('ui.validation.ipv4Format'))
        if (ipv6 && !z.ipv6().safeParse(ipv6).success) return toast.warning(t('ui.validation.ipv6Format'))
        onConnect({
          container_id: selected,
          ipv4_address: ipv4 || null,
          ipv6_address: ipv6 || null,
          aliases: [
            ...new Set(
              field('aliases')
                .split(/[,，\s]+/)
                .filter(Boolean)
            ),
          ],
        })
      }}
    >
      <label className="grid min-w-0 gap-1.5 sm:col-span-2">
        {t('ui.workspace.tabContainers')}
        <FilterSelect
          size="default"
          className="w-full min-w-0"
          label={t('ui.workspace.tabContainers')}
          loading={containers.isPlaceholderData}
          disabled={pending || !options.length}
          value={selected}
          onValueChange={setSelected}
          options={[
            { value: '', label: options.length ? t('ui.common.selectPlaceholder') : t('ui.networks.noCandidates') },
            ...options.map((c) => ({ value: c.id, label: c.name || c.id })),
          ]}
        />
      </label>
      {network.name !== 'bridge' && !!options.length && (
        <>
          <label className="grid gap-1.5">
            {t('ui.networks.staticIp')}
            <Input disabled={pending} name="ipv4" placeholder="10.0.0.10" />
          </label>
          <label className="grid gap-1.5">
            {t('ui.networks.staticIpv6')}
            <Input disabled={pending} name="ipv6" placeholder="fd00::10" />
          </label>
          <label className="grid gap-1.5 sm:col-span-2">
            {t('ui.networks.aliases')}
            <Input disabled={pending} name="aliases" placeholder="web, api" />
          </label>
        </>
      )}
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          {t('ui.common.cancel')}
        </Button>
        <Button type="submit" disabled={!canConnect}>
          {pending ? <LoaderCircle className="animate-spin" /> : <Cable />}
          {t('ui.networks.connect')}
        </Button>
      </div>
    </form>
  )
}
