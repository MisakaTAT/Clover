import { openUrl } from '@tauri-apps/plugin-opener'
import { ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Environment } from '@/features/environments/model/environment-schema'
import { toastAppError } from '@/shared/lib/errors'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'

function StackPort({ port, environment }: { port: string; environment?: Environment }) {
  const match = /^(.+):(\d+)->(\d+)\/(\w+)$/.exec(port)
  if (!match) return <span>{port}</span>

  const [, ip, published, target, protocol] = match
  const tcp = protocol.toLowerCase() === 'tcp'
  const detailed = !environment
  const mapping = (
    <>
      {(detailed || ip !== '0.0.0.0') && <span className="wrap-anywhere">{ip}:</span>}
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        <span className="text-foreground">{published}</span>
        <ArrowRight className="size-3 shrink-0" />
        <span>{!detailed && tcp ? target : `${target}/${protocol}`}</span>
      </span>
    </>
  )
  const layout = 'inline-flex max-w-full flex-wrap items-center text-left'
  const connection = environment?.connection
  if (!connection || !tcp || (connection.kind === 'ssh' && ['127.0.0.1', '[::1]'].includes(ip))) {
    return (
      <span className={layout} title={port}>
        {mapping}
      </span>
    )
  }
  const host = connection.kind === 'ssh' ? connection.host : 'localhost'
  const address = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  const url = `${target === '443' ? 'https' : 'http'}://${address}:${published}`
  return (
    <button
      type="button"
      className={`${layout} cursor-pointer hover:underline`}
      title={`${port}\n${url}`}
      aria-label={port}
      onClick={() => void openUrl(url).catch((error) => toastAppError(error))}
    >
      {mapping}
    </button>
  )
}

export function StackServicePorts({ ports }: { ports: string }) {
  return (
    <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground">
      {ports.split(', ').map((port) => (
        <StackPort key={port} port={port} />
      ))}
    </div>
  )
}

export function StackPorts({ ports, environment }: { ports: string[]; environment: Environment }) {
  const { t } = useTranslation()
  const hidden = ports.slice(2)
  const renderPort = (port: string) => <StackPort key={port} port={port} environment={environment} />
  return (
    <div className="relative flex min-h-5 max-w-full flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs">
      {ports.slice(0, 2).map(renderPort)}
      {hidden.length > 0 && (
        <Popover>
          <PopoverTrigger className="rounded-md bg-muted px-1.5 py-0.5 hover:text-foreground">
            +{hidden.length}
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="max-h-64 w-max max-w-[90vw] items-start overflow-auto font-mono text-xs text-muted-foreground"
          >
            <PopoverTitle className="font-sans">{t('ui.containers.colPorts')}</PopoverTitle>
            {hidden.map(renderPort)}
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}
