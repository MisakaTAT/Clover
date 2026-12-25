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

export function isProblemContainer({ state, status }: { state: string; status: string }) {
  const s = state.toLowerCase().trim()
  return (
    /unhealthy/i.test(status) ||
    s === 'dead' ||
    s === 'restarting' ||
    (s === 'exited' && !/^Exited \(0\)/i.test(status))
  )
}
