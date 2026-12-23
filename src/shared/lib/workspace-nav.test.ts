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
