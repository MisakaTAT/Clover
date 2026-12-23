import { expect, it } from 'vitest'
import { detailSource, linkedDetailPath, resourcePath } from '@/shared/lib/workspace-nav'

it.each(['networks', 'volumes'] as const)('preserves a %s search when returning from a container', (section) => {
  const query = 'db + %20 & 日志'
  const path = resourcePath('dev', section, query, 'app')
  const [location, filters] = path.split('?')
  const link = linkedDetailPath('dev', 'containers', 'abc', location, new URLSearchParams(filters))
  const params = new URLSearchParams(link.split('?')[1])
  expect(detailSource('dev', params, 'container')).toEqual({ path, section })
  expect(detailSource('other', params, 'container')).toBeUndefined()
  expect(new URLSearchParams(filters).get('q')).toBe(query)
})

it('keeps only one return path and preserves the container filters', () => {
  const link = linkedDetailPath(
    'dev',
    'volumes',
    'cache',
    '/env/dev/containers/abc',
    new URLSearchParams({ from: '/env/dev/networks/lan', q: 'test', state: 'running' })
  )
  const params = new URLSearchParams(link.split('?')[1])
  expect(detailSource('dev', params, 'resource')?.path).toBe('/env/dev/containers/abc?q=test&state=running')
  expect(detailSource('dev', params, 'container')).toBeUndefined()
})

it.each(['container', 'stack', 'resource'] as const)(
  'accepts topology returns only within the same environment for %s',
  (target) => {
    const path = '/env/dev/topology?q=api&zoom=120&x=32&y=50&node=container%3Aabc'
    const params = new URLSearchParams({ from: path })
    expect(detailSource('dev', params, target)).toEqual({ path, section: 'topology' })
    expect(detailSource('other', params, target)).toBeUndefined()
  }
)

it.each(['container', 'resource'] as const)('returns to filtered Docker events from a %s detail', (target) => {
  const path = '/env/dev/events?q=start&type=container'
  expect(detailSource('dev', new URLSearchParams({ from: path }), target)).toEqual({ path, section: 'events' })
  expect(detailSource('other', new URLSearchParams({ from: path }), target)).toBeUndefined()
})

it.each(['container', 'resource'] as const)('keeps dashboard state only in the same environment for a %s', (target) => {
  const path = '/env/dev/dashboard?disk=volumes'
  const params = new URLSearchParams({ from: path })
  expect(detailSource('dev', params, target)).toEqual({ path, section: 'dashboard' })
  expect(detailSource('other', params, target)).toBeUndefined()
})

it('returns from a container to the services tab of its own stack', () => {
  const path = '/env/dev/stacks/site?tab=services'
  const params = new URLSearchParams({ from: path })
  expect(detailSource('dev', params, 'container')).toEqual({ path, section: 'stacks' })
  expect(detailSource('other', params, 'container')).toBeUndefined()
  expect(detailSource('dev', params, 'resource')).toBeUndefined()
  expect(detailSource('dev', new URLSearchParams({ from: '/env/dev/stacks' }), 'container')).toBeUndefined()
})
