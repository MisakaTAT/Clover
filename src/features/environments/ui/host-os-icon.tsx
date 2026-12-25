import { Monitor, Network, Server } from 'lucide-react'
import { getHostOsIcon } from '@/shared/lib/host-os'
import type { EnvironmentConnection, HostOsInfo } from '@/types/app-bindings'

const connectionIcons = { local: Monitor, ssh: Server, tcp_tls: Network }

interface HostOsIconProps {
  os: HostOsInfo | null | undefined
  connectionKind: EnvironmentConnection['kind']
  className?: string
}

export function HostOsIcon({ os, connectionKind, className }: HostOsIconProps) {
  const icon = getHostOsIcon(os?.id)
  if (!icon) {
    const Icon = connectionIcons[connectionKind]
    return <Icon className={className} aria-hidden />
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
      className={className}
      style={icon.monochrome ? undefined : { color: '#' + icon.hex }}
    >
      <path d={icon.path} />
    </svg>
  )
}
