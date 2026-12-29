import type { TFunction } from 'i18next'

const activeStates = new Set(['running', 'restarting'])
export function isActiveContainer(state: string) {
  return activeStates.has(state.toLowerCase().trim())
}

export function removeContainerPrompt(t: TFunction, name: string, force: boolean) {
  return {
    title: t('ui.containers.deleteTitle'),
    description: t(force ? 'ui.containers.forceRemoveDesc' : 'ui.containers.removeDesc', { name }),
    confirmText: t(force ? 'ui.containers.forceRemove' : 'ui.common.delete'),
  }
}

export type ContainerHealth = 'healthy' | 'unhealthy' | 'starting' | 'none'

export const containerHealthOrder: Record<ContainerHealth, number> = {
  unhealthy: 0,
  starting: 1,
  healthy: 2,
  none: 3,
}

export function parseContainerHealth(value?: string | null): ContainerHealth {
  const s = (value ?? '').toLowerCase().trim()
  if (!s || s === 'none') return 'none'
  if (s === 'unhealthy' || s.includes('(unhealthy)')) return 'unhealthy'
  if (s === 'healthy' || s.includes('(healthy)')) return 'healthy'
  if (s === 'starting' || s.includes('(health: starting)')) return 'starting'
  return 'none'
}

export function isProblemContainer({ state, status }: { state: string; status: string }) {
  const s = state.toLowerCase().trim()
  return (
    parseContainerHealth(status) === 'unhealthy' ||
    s === 'dead' ||
    s === 'restarting' ||
    (s === 'exited' && !/^Exited \(0\)/i.test(status))
  )
}
