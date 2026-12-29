import { describe, expect, it } from 'vitest'
import { isActiveContainer, parseContainerHealth } from '@/features/containers/lib/container-state'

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

  it('parses health status from Docker status strings and inspect enums', () => {
    expect(parseContainerHealth('Up 2 hours (healthy)')).toBe('healthy')
    expect(parseContainerHealth('Up 5 minutes (unhealthy)')).toBe('unhealthy')
    expect(parseContainerHealth('Up 4 seconds (health: starting)')).toBe('starting')
    expect(parseContainerHealth('Up 2 hours')).toBe('none')
    expect(parseContainerHealth('healthy')).toBe('healthy')
    expect(parseContainerHealth('unhealthy')).toBe('unhealthy')
    expect(parseContainerHealth('starting')).toBe('starting')
    expect(parseContainerHealth('none')).toBe('none')
    expect(parseContainerHealth(null)).toBe('none')
  })
})
