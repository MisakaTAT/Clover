import type { ParseKeys } from 'i18next'

export const statusLabels = new Map<string, ParseKeys>([
  ['synced', 'ui.gitops.synced'],
  ['deployed', 'ui.gitops.deployed'],
  ['unchanged', 'ui.gitops.unchanged'],
  ['deploying', 'ui.gitops.deploying'],
  ['deploy_failed', 'ui.gitops.deploy_failed'],
  ['sync_failed', 'ui.gitops.error'],
  ['error', 'ui.gitops.error'],
])

export function syncFailed(status: string | null | undefined) {
  return status === 'deploy_failed' || status === 'sync_failed' || status === 'error'
}
