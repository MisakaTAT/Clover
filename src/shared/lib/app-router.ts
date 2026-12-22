import { memoryLocation } from 'wouter/memory-location'

export const APP_PATHS = {
  environments: '/environments',
  automation: '/automation',
  activity: '/activity',
  gitops: '/gitops',
  registries: '/registries',
  portForward: '/port-forward',
  settings: '/settings',
  sshSecurity: '/settings?tab=ssh-security',
} as const

const sections = [
  'dashboard',
  'stacks',
  'containers',
  'images',
  'volumes',
  'networks',
  'topology',
  'security',
  'events',
  'terminal',
  'engine',
  'templates',
] as const
export type EnvironmentSection = (typeof sections)[number]
export type EnvironmentRoute = { envId: string; section: EnvironmentSection; detailId?: string }

export function environmentPath(envId: string, section?: EnvironmentSection): string
export function environmentPath(
  envId: string,
  section: 'stacks' | 'containers' | 'networks' | 'volumes',
  detailId: string
): string
export function environmentPath(envId: string, section: EnvironmentSection = 'dashboard', detailId?: string) {
  return `/env/${encodeURIComponent(envId)}/${section}${detailId ? '/' + encodeURIComponent(detailId) : ''}`
}

export function parseEnvironmentPath(path: string): EnvironmentRoute | null {
  const match = /^\/env\/([^/]+)\/([^/]+)(?:\/([^/]+))?\/?$/.exec(path.split(/[?#]/)[0])
  if (!match) return null
  const section = sections.find((s) => s === match[2])
  if (!section || (match[3] && !['stacks', 'containers', 'networks', 'volumes'].includes(section))) return null
  try {
    const route = { envId: decodeURIComponent(match[1]), section }
    return match[3] ? { ...route, detailId: decodeURIComponent(match[3]) } : route
  } catch {
    return null
  }
}

export const appLocation = memoryLocation()
