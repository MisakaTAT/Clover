import type { EnvironmentSummary } from '@/types/app-bindings'

export function environmentTypeKey({ connection }: EnvironmentSummary) {
  if (connection.kind === 'tcp_tls') return connection.endpoint.startsWith('tcp://') ? 'ui.env.tcp' : 'ui.env.tcp_tls'
  return connection.kind === 'ssh' ? 'ui.env.ssh' : 'ui.env.local'
}

export function environmentAddress({ connection: c }: EnvironmentSummary) {
  switch (c.kind) {
    case 'local':
      return c.socket_path ?? ''
    case 'ssh':
      return `${c.username}@${c.host}:${c.port}`
    case 'tcp_tls':
      return c.endpoint
  }
}
