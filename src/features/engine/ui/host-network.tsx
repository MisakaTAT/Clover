import { currentReading, staleTimestamp, type Reading, type ReadingClock } from '@/shared/api/recent-metrics'
import { MISSING_VALUE } from '@/shared/lib/format'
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
import type { HostNetworkInterface, NetworkSample } from '@/types/app-bindings'

interface HostNetworkProps {
  envId: string
  interfaces?: HostNetworkInterface[]
  networks?: Record<string, Reading<NetworkSample> | undefined>
  clock?: ReadingClock
}

export function HostNetwork({ envId, interfaces, networks, clock }: HostNetworkProps) {
  const { t } = useTranslation()
  const [preferred, setPreferred] = useStoredPreference('clover.networkInterface.' + envId)
  const manual = interfaces?.find((net) => net.name === preferred)
  const automatic = interfaces?.length === 1 ? interfaces[0] : interfaces?.find((net) => net.is_default)
  const active = manual ?? automatic
  const now = clock?.now ?? Date.now()
  const reading = active && currentReading(networks?.[active.name], clock ?? now)
  const missing = !!interfaces && !!preferred && !manual
  useEffect(() => {
    if (!missing) return
    setPreferred('')
    toast.info(t('ui.dashboard.interfaceUnavailable', { name: preferred }), { id: 'network-interface-' + envId })
  }, [envId, missing, preferred, setPreferred, t])

  if (interfaces?.length === 0) return null
  return (
    <div className="mt-4 grid grow grid-rows-[auto_minmax(7.5rem,1fr)] border-t border-border pt-3">
      <NetworkTraffic
        reading={networks ? (reading?.value ?? null) : undefined}
        staleAt={staleTimestamp(reading?.at, now)}
        interfaceName={active?.name}
        samples={active?.history ?? []}
      >
        <div className="flex h-6 min-w-0 items-center gap-2">
          <h3 className="text-sm font-semibold">{t('ui.stats.traffic')}</h3>
          {!interfaces || interfaces.length === 1 ? (
            <span className="truncate font-mono text-xs text-muted-foreground" title={active?.address ?? undefined}>
              {active?.name || MISSING_VALUE}
            </span>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger
                className="inline-flex h-6 min-w-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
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
