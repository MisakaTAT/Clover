import { environmentPath, parseEnvironmentPath, type EnvironmentSection } from '@/shared/lib/app-router'
import type { EnvironmentSummary_Serialize } from '@/types/app-bindings'

export function canOpenSection(section: EnvironmentSection, environment: EnvironmentSummary_Serialize) {
  if (section === 'stacks') return environment.capabilities.host_shell
  if (section === 'terminal') return environment.connection.kind === 'ssh'
  if (section === 'engine') return environment.capabilities.daemon_config
  return true
}

export function containerSearchPath(envId: string, query: string) {
  return `${environmentPath(envId, 'containers')}?q=${encodeURIComponent(query)}`
}

export function switchEnvironmentPath(location: string, environment: EnvironmentSummary_Serialize) {
  const section = parseEnvironmentPath(location)?.section ?? 'dashboard'
  return environmentPath(environment.id, canOpenSection(section, environment) ? section : 'dashboard')
}
