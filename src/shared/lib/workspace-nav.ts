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

type LinkedSection = 'stacks' | 'networks' | 'volumes' | 'containers' | 'images'
type DetailSection = Exclude<LinkedSection, 'images'>

export function resourcePath(envId: string, section: LinkedSection, query: string, id?: string) {
  if (section === 'images') {
    const path = environmentPath(envId, 'images')
    return query ? path + '?' + new URLSearchParams({ q: query }) : path
  }
  const path = id ? environmentPath(envId, section, id) : environmentPath(envId, section)
  return query ? path + '?' + new URLSearchParams({ q: query }) : path
}

export function linkedDetailPath(
  envId: string,
  section: DetailSection,
  id: string,
  location: string,
  params: URLSearchParams
) {
  // Keep one return target, even if the user follows links back and forth.
  const filters = new URLSearchParams(params)
  filters.delete('from')
  const from = location + (filters.size ? '?' + filters : '')
  return environmentPath(envId, section, id) + '?' + new URLSearchParams({ from })
}

export function detailSource(envId: string, params: URLSearchParams, target: 'stack' | 'container' | 'resource') {
  const path = params.get('from')
  if (!path) return
  const route = parseEnvironmentPath(path)
  if (!route || route.envId !== envId) return
  const { section } = route
  if (section === 'dashboard' && target !== 'stack') return { path, section }
  if (section === 'topology' || section === 'events') return { path, section }
  if (!route.detailId || target === 'stack') return
  if (target === 'container' && section === 'stacks') return { path, section }
  if (target === 'resource' ? section === 'containers' : section === 'volumes' || section === 'networks')
    return { path, section }
}
