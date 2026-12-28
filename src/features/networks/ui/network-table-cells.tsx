import { MISSING_VALUE } from '@/shared/lib/format'
import { Tags } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/table'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'
import type { Network } from '@/types/app-bindings'

export function NetworkAttributes({
  network,
  empty = null,
  pill = false,
}: {
  network: Pick<Network, 'internal' | 'attachable'>
  empty?: string | null
  pill?: boolean
}) {
  const { t } = useTranslation()
  if (!network.internal && !network.attachable) return empty
  if (pill) {
    return (
      <>
        {network.internal && (
          <span className="inline-flex items-center rounded-md border border-border/70 bg-muted/45 px-2 py-0.5 text-muted-foreground">
            {t('ui.networks.internalShort')}
          </span>
        )}
        {network.attachable && (
          <span className="inline-flex items-center rounded-md border border-border/70 bg-muted/45 px-2 py-0.5 text-muted-foreground">
            {t('ui.networks.attachableShort')}
          </span>
        )}
      </>
    )
  }
  return (
    <span className="inline-flex gap-2 text-xs text-muted-foreground">
      {network.internal && <span>{t('ui.networks.internalShort')}</span>}
      {network.attachable && <span>{t('ui.networks.attachableShort')}</span>}
    </span>
  )
}

export function NetworkSubnets({ network }: { network: Network }) {
  const { t } = useTranslation()
  const { subnets, gateways } = network
  const label = t('ui.networks.colSubnets')
  return (
    <div className="flex w-max items-center gap-1.5">
      {subnets[0] ? <span className="font-mono text-xs text-foreground select-text">{subnets[0]}</span> : MISSING_VALUE}
      {subnets.length > 1 && (
        <Popover>
          <PopoverTrigger
            aria-label={`${label} +${subnets.length - 1}`}
            className="cursor-pointer rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium tabular-nums hover:text-foreground"
          >
            +{subnets.length - 1}
          </PopoverTrigger>
          <PopoverContent align="start" className="w-max max-w-(--available-width) p-1">
            <PopoverTitle className="sr-only">{network.name}</PopoverTitle>
            <Table containerClassName="max-h-72 overflow-auto" className="text-xs select-text">
              <TableHeader className="sticky top-0 bg-popover">
                <TableRow>
                  <TableHead>{label}</TableHead>
                  <TableHead>{t('ui.networks.colGateways')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="bg-popover font-mono">
                {subnets.map((subnet, index) => (
                  <TableRow key={index}>
                    <TableCell>{subnet || MISSING_VALUE}</TableCell>
                    <TableCell>{gateways[index] || MISSING_VALUE}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}

export function NetworkLabels({ labels }: { labels: string[] }) {
  const { t } = useTranslation()
  if (!labels.length) return MISSING_VALUE
  const title = t('ui.common.labels')
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`${title} (${labels.length})`}
        className="inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-xs tabular-nums hover:bg-muted hover:text-foreground"
      >
        <Tags className="size-3.5" aria-hidden />
        {labels.length}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-max max-w-[min(28rem,var(--available-width))]">
        <PopoverTitle className="text-xs text-muted-foreground">{title}</PopoverTitle>
        <ul className="max-h-72 divide-y overflow-auto font-mono text-xs break-all select-text">
          {labels.map((label) => {
            const separator = label.indexOf('=')
            return (
              <li key={label} className="py-2 first:pt-0 last:pb-0">
                {separator < 0 ? (
                  label
                ) : (
                  <>
                    <span className="text-muted-foreground">{label.slice(0, separator + 1)}</span>
                    {label.slice(separator + 1)}
                  </>
                )}
              </li>
            )
          })}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
