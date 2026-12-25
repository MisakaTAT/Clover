import { describe, expect, it } from 'vitest'
import { isActiveContainer } from '@/features/containers/lib/container-state'

describe('container state helpers', () => {
  it('allows stopping running containers', () => {
    expect(isActiveContainer('running')).toBe(true)
  })

  it('forces removal for restarting containers', () => {
    expect(isActiveContainer('restarting')).toBe(true)
  })

  it('does not force removal for exited containers', () => {
    expect(isActiveContainer('exited')).toBe(false)
  })
})
