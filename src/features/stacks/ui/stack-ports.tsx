import { ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'

function StackPort({ port, compact = false }: { port: string; compact?: boolean }) {
  const match = /^(.+):(\d+)->(\d+)\/(\w+)$/.exec(port)
  if (!match) return <span title={port}>{port}</span>

  const [, ip, published, target, protocol] = match
  const tcp = protocol.toLowerCase() === 'tcp'
  const detailed = !compact
  const showIp = detailed || (ip !== '0.0.0.0' && ip !== '[::]')
  return (
    <span
      className={
        compact
          ? 'inline-flex max-w-full items-center text-left whitespace-nowrap'
          : 'inline-flex max-w-full flex-wrap items-center text-left'
      }
      title={port}
    >
      {showIp && <span className={compact ? 'truncate' : 'wrap-anywhere'}>{ip}:</span>}
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        <span className="text-foreground">{published}</span>
        <ArrowRight className="size-3 shrink-0" />
        <span>{!detailed && tcp ? target : `${target}/${protocol}`}</span>
      </span>
    </span>
  )
}

export function StackServicePorts({ ports }: { ports: string }) {
  const { t } = useTranslation()
  const items = ports
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  if (!items.length) return <span className="text-muted-foreground">-</span>

  const primaryIndex = items.findIndex((item) => item.includes('->'))
  const first = primaryIndex >= 0 ? items[primaryIndex] : items[0]
  const extra = items.length - 1
  return (
    <div className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-muted-foreground">
      <div className="min-w-0 truncate">
        <StackPort port={first} compact />
      </div>
      {extra > 0 && (
        <Popover>
          <PopoverTrigger
            aria-label={`${t('ui.containers.colPorts')} (+${extra})`}
            className="shrink-0 cursor-pointer rounded-md bg-muted px-1.5 py-0.5 font-sans text-2xs leading-4 font-medium text-muted-foreground tabular-nums transition-colors hover:text-foreground"
          >
            +{extra}
          </PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={6}
            className="max-h-64 w-max max-w-[90vw] items-start gap-1.5 overflow-auto font-mono text-xs text-muted-foreground"
          >
            <PopoverTitle className="font-sans">{t('ui.containers.colPorts')}</PopoverTitle>
            <div className="flex flex-col gap-1">
              {items.map((port) => (
                <StackPort key={port} port={port} />
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}
