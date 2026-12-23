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

export function resourcePath(envId: string, section: LinkedSection, query: string, id?: string, scroll = 0) {
  const path = id && section !== 'images' ? environmentPath(envId, section, id) : environmentPath(envId, section)
  const filters = new URLSearchParams()
  if (query) filters.set('q', query)
  if (scroll > 0) filters.set('scroll', String(scroll))
  return path + (filters.size ? '?' + filters : '')
}

const maxReturnDepth = 6

function appendHistory(envId: string, params: URLSearchParams, history: string[]) {
  for (const hop of history.slice(0, maxReturnDepth - 1)) {
    if (parseEnvironmentPath(hop)?.envId !== envId) break
    params.append('from', hop)
  }
}

export function linkedDetailPath(
  envId: string,
  section: DetailSection,
  id: string,
  location: string,
  params: URLSearchParams
) {
  // Store each hop separately so repeated links cannot recursively encode the previous URL.
  const filters = new URLSearchParams(params)
  filters.delete('from')
  const from = location + (filters.size ? '?' + filters : '')
  const trail = new URLSearchParams({ from })
  appendHistory(envId, trail, params.getAll('from'))
  return environmentPath(envId, section, id) + '?' + trail
}

export function detailSource(envId: string, params: URLSearchParams, target: 'stack' | 'container' | 'resource') {
  const [previous, ...trail] = params.getAll('from')
  if (!previous) return
  const route = parseEnvironmentPath(previous)
  if (!route || route.envId !== envId || route.editor) return
  const { section, detailId } = route
  const [location, search] = previous.split('?')
  const filters = new URLSearchParams(search)
  filters.delete('from')
  appendHistory(envId, filters, trail)
  const path = location + (filters.size ? '?' + filters : '')
  if (section === 'images' && target === 'container') return { path, section }
  if (section === 'dashboard' && target !== 'stack') return { path, section }
  if (section === 'topology' || section === 'events') return { path, section }
  if (target === 'stack' && (section === 'templates' || (section === 'stacks' && !detailId))) return { path, section }
  if (!detailId) return
  if (target !== 'container' && section === 'containers') return { path, section }
  if (target === 'container' && (section === 'stacks' || section === 'volumes' || section === 'networks'))
    return { path, section }
}
