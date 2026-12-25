import { ChevronDown } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { NetworkTraffic } from '@/shared/components/network-traffic'
import { toast } from '@/shared/components/toast'
import { useStoredPreference } from '@/shared/lib/use-stored-preference'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import type { HostNetworkInterface } from '@/types/app-bindings'

interface HostNetworkProps {
  envId: string
  interfaces: HostNetworkInterface[]
  awaitingDelta?: boolean
}

export function HostNetwork({ envId, interfaces, awaitingDelta }: HostNetworkProps) {
  const { t } = useTranslation()
  const [preferred, setPreferred] = useStoredPreference('clover.networkInterface.' + envId)
  const manual = interfaces.find((net) => net.name === preferred)
  const automatic = interfaces.length === 1 ? interfaces[0] : interfaces.find((net) => net.is_default)
  const active = manual ?? automatic
  const missing = !!preferred && !manual
  useEffect(() => {
    if (!missing) return
    setPreferred('')
    toast.info(t('ui.dashboard.interfaceUnavailable', { name: preferred }), { id: 'network-interface-' + envId })
  }, [envId, missing, preferred, setPreferred, t])

  if (!interfaces.length) return null
  return (
    <div className="mt-4 grid grow grid-rows-[auto_minmax(7.5rem,1fr)] border-t border-border pt-3">
      <NetworkTraffic
        interfaceName={active?.name}
        samples={active?.history ?? []}
        awaitingDelta={!!active && awaitingDelta}
      >
        <div className="flex h-6 min-w-0 items-center gap-2">
          <h3 className="text-sm font-semibold">{t('ui.stats.traffic')}</h3>
          {interfaces.length === 1 ? (
            <span className="truncate font-mono text-xs text-muted-foreground" title={active?.address ?? undefined}>
              {active?.name}
            </span>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger
                className="inline-flex h-6 min-w-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                title={t('ui.dashboard.selectInterface')}
              >
                <span className={active?.name ? 'truncate font-mono' : 'truncate'}>
                  {active?.name ?? t('ui.dashboard.selectInterface')}
                </span>
                <ChevronDown aria-hidden className="size-3.5 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-max max-w-sm min-w-52">
                <DropdownMenuRadioGroup value={manual?.name ?? ''} onValueChange={setPreferred}>
                  <DropdownMenuRadioItem value="">
                    {t('ui.dashboard.autoInterface')}
                    <span className="ml-auto font-mono text-xs text-muted-foreground">{automatic?.name}</span>
                  </DropdownMenuRadioItem>
                  <DropdownMenuSeparator />
                  {interfaces.map(({ name, address }) => (
                    <DropdownMenuRadioItem key={name} value={name}>
                      <span className="truncate font-mono">{name}</span>
                      <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">{address}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </NetworkTraffic>
    </div>
  )
}
