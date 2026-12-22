import type { CreateGitRepositoryInput, GitRepositorySummary, UpdateGitStackBindingInput } from '@/types/app-bindings'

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

function validRemote({ url, auth_type }: CreateGitRepositoryInput) {
  if (/[?#\\]/.test(url)) return false
  if (auth_type === 'none' && url.startsWith('/')) return true
  if (auth_type === 'ssh_key' && !url.includes('://')) return /^([\w.-]+@)?[\w.-]+:.+$/.test(url)
  if (!url.includes('://')) return false
  try {
    const remote = new URL(url)
    if (remote.password) return false
    if (auth_type === 'ssh_key') return remote.protocol === 'ssh:' && !!remote.hostname
    if (remote.username) return false
    if (auth_type === 'https_token') return remote.protocol === 'https:'
    return ['https:', 'http:', 'file:'].includes(remote.protocol)
  } catch {
    return false
  }
}

export function repositoryError(input: CreateGitRepositoryInput, existing?: GitRepositorySummary) {
  if (!input.name.trim() || !validBranch(input.default_branch) || !validRemote(input))
    return 'backend.errors.gitops.invalid.message'
  const keep = existing?.url === input.url && existing.auth_type === input.auth_type
  if (input.auth_type !== 'none' && !keep && !input.secret?.trim())
    return 'backend.errors.gitops.secret_required.message'
  return null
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
