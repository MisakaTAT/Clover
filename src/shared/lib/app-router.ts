import { memoryLocation } from 'wouter/memory-location'

export const APP_PATHS = {
  environments: '/environments',
  automation: '/automation',
  activity: '/activity',
  gitops: '/gitops',
  registries: '/registries',
  portForward: '/port-forward',
  settings: '/settings',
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
export type ContainerEditor =
  { mode: 'create'; containerId?: never } | { mode: 'duplicate' | 'recreate'; containerId: string }
export type StackEditor = { mode: 'create' }
export type EnvironmentRoute = {
  envId: string
  section: EnvironmentSection
  detailId?: string
  editor?: ContainerEditor
  stackEditor?: StackEditor
}

export function environmentPath(envId: string, section?: EnvironmentSection): string
export function environmentPath(
  envId: string,
  section: 'stacks' | 'containers' | 'networks' | 'volumes',
  detailId: string
): string
export function environmentPath(envId: string, section: EnvironmentSection = 'dashboard', detailId?: string) {
  return `/env/${encodeURIComponent(envId)}/${section}${detailId ? '/' + encodeURIComponent(detailId) : ''}`
}

export function containerEditorPath(envId: string, editor: ContainerEditor) {
  return editor.mode === 'create'
    ? environmentPath(envId, 'containers') + '/new'
    : environmentPath(envId, 'containers', editor.containerId) + '/' + editor.mode
}

export function stackEditorPath(envId: string, mode?: 'manual' | 'git' | 'existing') {
  const base = environmentPath(envId, 'stacks') + '/new'
  return mode && mode !== 'manual' ? `${base}?mode=${mode}` : base
}

export function parseEnvironmentPath(path: string): EnvironmentRoute | null {
  const match = /^\/env\/([^/]+)\/([^/]+)(?:\/([^/]+)(?:\/(recreate|duplicate))?)?\/?$/.exec(path.split(/[?#]/)[0])
  if (!match) return null
  const section = sections.find((s) => s === match[2])
  if (!section || (match[3] && !['stacks', 'containers', 'networks', 'volumes'].includes(section))) return null
  try {
    const route = { envId: decodeURIComponent(match[1]), section }
    if (match[4]) {
      if (section !== 'containers') return null
      return {
        ...route,
        editor: {
          mode: match[4] === 'duplicate' ? 'duplicate' : 'recreate',
          containerId: decodeURIComponent(match[3]),
        },
      }
    }
    if (section === 'containers' && match[3] === 'new') return { ...route, editor: { mode: 'create' } }
    if (section === 'stacks' && match[3] === 'new') return { ...route, stackEditor: { mode: 'create' } }
    return match[3] ? { ...route, detailId: decodeURIComponent(match[3]) } : route
  } catch {
    return null
  }
}

export const appLocation = memoryLocation()
