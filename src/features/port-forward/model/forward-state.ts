import type { ForwardInput, PortForward } from '@/types/app-bindings'
import type { SshHost } from '@/features/environments/api/use-environments'

function splitSpeed(bytesPerSecond: number | null): { value: string; unit: string } {
  if (bytesPerSecond == null || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return { value: '0', unit: 'B/s' }
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytesPerSecond
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit += 1
  }
  return {
    value: `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)}`,
    unit: `${units[unit]}/s`,
  }
}

export function formatSpeed(bytesPerSecond: number | null): string {
  const { value, unit } = splitSpeed(bytesPerSecond)
  return `${value} ${unit}`
}

export const filters = ['all', 'listening', 'stopped', 'issues'] as const
export type ForwardFilter = (typeof filters)[number]
export const statusLabels = {
  listening: 'ui.portForward.statusListening',
  starting: 'ui.portForward.starting',
  stopped: 'ui.portForward.stopped',
  failed: 'ui.portForward.failed',
  transfer_failed: 'ui.portForward.transferFailed',
  reconnecting: 'ui.portForward.reconnecting',
} as const
export const actionLabels = {
  start: 'ui.portForward.start',
  stop: 'ui.portForward.stop',
  restart: 'ui.portForward.restart',
  delete: 'ui.common.delete',
} as const
export const filterLabels = {
  all: 'ui.portForward.all',
  listening: statusLabels.listening,
  stopped: statusLabels.stopped,
  issues: 'ui.portForward.issues',
} as const

export function matchesStatus(rule: PortForward, filter: ForwardFilter) {
  if (filter === 'issues') return ['failed', 'transfer_failed', 'reconnecting'].includes(rule.status)
  return filter === 'all' || rule.status === filter
}

export function endpoint(host: string, port: string | number) {
  return (host.includes(':') ? '[' + host + ']' : host) + ':' + port
}
export function localAddress(rule: PortForward) {
  const port = rule.bound_port ?? rule.local_port
  return port ? endpoint(['0.0.0.0', '::'].includes(rule.bind_address) ? 'localhost' : rule.bind_address, port) : null
}
export function webUrl(rule: PortForward) {
  if (!rule.bound_port) return null
  const scheme = [443, 8443].includes(rule.container_port) ? 'https' : 'http'
  return scheme + '://' + localAddress(rule)
}

export function conflicts(rules: PortForward[], id: string | undefined, bind: string, port: number) {
  return (
    port > 0 &&
    rules.some(
      (r) =>
        r.id !== id &&
        (r.local_port === port || r.bound_port === port) &&
        (r.bind_address === bind || r.bind_address === '0.0.0.0' || bind === '0.0.0.0')
    )
  )
}

export function groupForwards(rules: PortForward[], environments: SshHost[]) {
  const groups = new Map<string, PortForward[]>()
  for (const rule of rules) {
    const group = groups.get(rule.environment_id) ?? []
    group.push(rule)
    groups.set(rule.environment_id, group)
  }
  return Array.from(groups, ([id, items]) => ({ id, environment: environments.find((e) => e.id === id), rules: items }))
}

export function selectVisible(rules: PortForward[], selected: Set<string>) {
  return rules.filter((rule) => selected.has(rule.id))
}

export interface ForwardDraft extends Partial<ForwardInput> {
  id?: string
}
export function duplicateDraft(rule: PortForward): ForwardDraft {
  return {
    environment_id: rule.environment_id,
    container_id: rule.container_id,
    container_port: rule.container_port,
    bind_address: rule.bind_address,
  }
}
