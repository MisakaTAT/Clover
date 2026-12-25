import { expect, it } from 'vitest'
import { validGitPath, validBranch } from '@/features/gitops/model/repository-form'

it('accepts nested Git paths and rejects traversal, absolute paths and invalid refs', () => {
  expect(validGitPath('deploy/.env')).toBe(true)
  for (const path of ['../escape.yml', '/tmp/file', 'a/../b', 'C:\\tmp', 'a//b', '.git/config', ''])
    expect(validGitPath(path)).toBe(false)
  for (const branch of ['-bad', 'a..b', 'test/', 'bad name', '*.lock', 'HEAD', 'x:y', 'a[b'])
    expect(validBranch(branch)).toBe(false)
})
