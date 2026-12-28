import { MISSING_VALUE } from '@/shared/lib/format'
import { useTranslation } from 'react-i18next'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/table'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'

interface PortBinding {
  raw: string
  address?: string
  hostPort?: string
  containerPort: string
  protocol: string
}

function parsePortBinding(value: string): PortBinding | null {
  const raw = value.trim()
  const match = /^(?:(.+):(\d+)->)?(\d+)\/(\w+)$/.exec(raw)
  if (!match) return null
  const [, host, hostPort, containerPort, protocol] = match
  return { raw, address: host?.replace(/^\[(.+)\]$/, '$1'), hostPort, containerPort, protocol: protocol.toUpperCase() }
}

function PortBindingsTable({ bindings }: { bindings: PortBinding[] }) {
  const { t } = useTranslation()
  return (
    <Table containerClassName="max-h-72 overflow-auto" className="text-xs select-text">
      <TableHeader className="sticky top-0 bg-popover">
        <TableRow>
          <TableHead>{t('ui.run.protocol')}</TableHead>
          <TableHead>{t('ui.containers.colHostAddress')}</TableHead>
          <TableHead>{t('ui.run.hostPortLabel')}</TableHead>
          <TableHead>{t('ui.run.containerPortLabel')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody className="bg-popover font-mono">
        {bindings.map((binding) => (
          <TableRow key={binding.raw}>
            <TableCell>{binding.protocol}</TableCell>
            <TableCell>{binding.address ?? MISSING_VALUE}</TableCell>
            <TableCell>{binding.hostPort ?? MISSING_VALUE}</TableCell>
            <TableCell>{binding.containerPort}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

const emptyHostPort = MISSING_VALUE

export function ContainerPortsCell({ ports }: { ports: string }) {
  const { t } = useTranslation()
  const bindings = ports
    .split(',')
    .map(parsePortBinding)
    .filter((binding) => binding !== null)
  if (!bindings.length) return emptyHostPort

  const published = bindings.find((binding) => binding.hostPort)
  const badgeCount = published ? bindings.length - 1 : bindings.length
  const label = t('ui.containers.colPorts')
  const title = bindings.map((binding) => binding.raw).join(', ')
  return (
    <Popover>
      <PopoverTrigger
        title={title}
        aria-label={published ? undefined : label + ' (' + bindings.length + ')'}
        className="-mx-1.5 inline-flex h-7 w-max cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-xs tabular-nums transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-muted data-popup-open:text-foreground"
      >
        {published ? (
          <span className="font-mono">
            {published.hostPort}
            <span className="text-[11px] opacity-75">/{published.protocol}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">{emptyHostPort}</span>
        )}
        {badgeCount > 0 && (
          <span className="rounded-md bg-muted px-1.5 text-[11px] leading-5 font-medium">
            {badgeCount > 999 ? '999+' : '+' + badgeCount}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-max max-w-(--available-width) p-1">
        <PopoverTitle className="sr-only">{label}</PopoverTitle>
        <PortBindingsTable bindings={bindings} />
      </PopoverContent>
    </Popover>
  )
}
