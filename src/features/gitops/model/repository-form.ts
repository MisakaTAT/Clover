import type { UpdateGitStackBindingInput } from '@/types/app-bindings'

export function validBranch(branch: string) {
  return (
    !!branch &&
    branch !== 'HEAD' &&
    !branch.startsWith('-') &&
    !branch.endsWith('.') &&
    !/[\s~^:?*[\\]/.test(branch) &&
    !branch.includes('..') &&
    !branch.includes('@{') &&
    branch.split('/').every((part) => part && !part.startsWith('.') && !part.endsWith('.lock'))
  )
}

export function validGitPath(path: string) {
  return (
    !!path.trim() &&
    !/\p{Cc}/u.test(path) &&
    !/[:\\]/.test(path) &&
    path.split('/').every((part) => part && !['.', '..', '.git'].includes(part.toLowerCase()))
  )
}

export const authLabels = {
  none: 'ui.gitops.none',
  https_token: 'ui.gitops.https_token',
  ssh_key: 'ui.gitops.ssh_key',
} as const

export function validBinding(source: UpdateGitStackBindingInput) {
  return (
    validBranch(source.branch) &&
    validGitPath(source.compose_path) &&
    (!source.env_path || validGitPath(source.env_path))
  )
}
