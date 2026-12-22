import { expect, it } from 'vitest'
import { repositoryError, validGitPath, validBranch } from '@/features/gitops/model/repository-form'
import type { CreateGitRepositoryInput } from '@/types/app-bindings'

const input: CreateGitRepositoryInput = {
  name: 'api',
  url: 'https://example.org/api.git',
  default_branch: 'release/stable',
  auth_type: 'none',
  username: null,
  secret: null,
}
it('validates Git URLs and requires new credentials when changing remotes', () => {
  expect(repositoryError(input)).toBeNull()
  const privateRepo = { ...input, auth_type: 'https_token' as const }
  expect(repositoryError(privateRepo)).toBeTruthy()
  const saved = { ...privateRepo, id: '1', created_at: '', updated_at: '' }
  expect(repositoryError({ ...privateRepo, secret: '' }, saved)).toBeNull()
  expect(repositoryError({ ...privateRepo, url: 'https://other.example.org/repo' }, saved)).toBeTruthy()
  expect(repositoryError({ ...privateRepo, secret: 'token' })).toBeNull()
  expect(repositoryError({ ...input, name: '   ' })).toBeTruthy()
  for (const url of [
    'http://example.org/api',
    'https://me:password@example.org',
    'https://example.org/?token=hidden',
    'invalid',
  ])
    expect(repositoryError({ ...privateRepo, url, secret: 'token' })).toBeTruthy()
  for (const url of ['git@example.org:org/repo.git', 'ssh://git@example.org:22/org/repo.git'])
    expect(repositoryError({ ...input, auth_type: 'ssh_key', url, secret: 'key' })).toBeNull()
})

it('accepts nested Git paths and rejects traversal, absolute paths and invalid refs', () => {
  expect(validGitPath('deploy/.env')).toBe(true)
  for (const path of ['../escape.yml', '/tmp/file', 'a/../b', 'C:\\tmp', 'a//b', '.git/config', ''])
    expect(validGitPath(path)).toBe(false)
  for (const branch of ['-bad', 'a..b', 'test/', 'bad name', '*.lock', 'HEAD', 'x:y', 'a[b'])
    expect(validBranch(branch)).toBe(false)
})
