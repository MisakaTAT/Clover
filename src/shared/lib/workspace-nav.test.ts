import { expect, it } from 'vitest'
import { detailSource, linkedDetailPath, resourcePath } from '@/shared/lib/workspace-nav'

it.each(['networks', 'volumes'] as const)('preserves a %s search when returning from a container', (section) => {
  const query = 'db + %20 & 日志'
  const path = resourcePath('dev', section, query, 'app', 342)
  const [location, filters] = path.split('?')
  const link = linkedDetailPath('dev', 'containers', 'abc', location, new URLSearchParams(filters))
  const params = new URLSearchParams(link.split('?')[1])
  expect(detailSource('dev', params, 'container')).toEqual({ path, section })
  expect(detailSource('other', params, 'container')).toBeUndefined()
  expect(new URLSearchParams(filters).get('q')).toBe(query)
  expect(new URLSearchParams(filters).get('scroll')).toBe('342')
})

it('returns from a newly created container to its filtered images', () => {
  const path = '/env/dev/images?q=api%3Alatest&scroll=98'
  const params = new URLSearchParams({ from: path })
  expect(detailSource('dev', params, 'container')).toEqual({ path, section: 'images' })
  expect(detailSource('dev', params, 'resource')).toBeUndefined()
})

it('preserves filters through a container and a second resource', () => {
  const link = linkedDetailPath(
    'dev',
    'volumes',
    'cache',
    '/env/dev/containers/abc',
    new URLSearchParams({ from: '/env/dev/networks/lan', q: 'test', state: 'running' })
  )
  const params = new URLSearchParams(link.split('?')[1])
  const back = detailSource('dev', params, 'resource')!.path
  const restored = new URLSearchParams(back.split('?')[1])
  expect(restored.get('q')).toBe('test')
  expect(restored.get('state')).toBe('running')
  expect(detailSource('dev', restored, 'container')?.path).toBe('/env/dev/networks/lan')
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

it('keeps a bounded, flat, same-environment return history through repeated hops', () => {
  let path = '/env/dev/containers/app?q=%E6%97%A5%E5%BF%97&scroll=432'
  for (let index = 0; index < 40; index++) {
    const [location, query] = path.split('?')
    path = linkedDetailPath(
      'dev',
      index % 2 ? 'containers' : 'volumes',
      'item-' + index,
      location,
      new URLSearchParams(query)
    )
  }
  const history = new URLSearchParams(path.split('?')[1]).getAll('from')
  expect(history).toHaveLength(6)
  expect(history.every((entry) => !entry.includes('from='))).toBe(true)
  const params = new URLSearchParams({ from: '/env/dev/containers/item?tab=logs' })
  params.append('from', '/env/other/networks/hidden')
  expect(detailSource('dev', params, 'stack')?.path).toBe('/env/dev/containers/item?tab=logs')
})

it('returns to filtered templates and stack lists with the original scroll offset', () => {
  for (const path of [
    '/env/dev/templates?tag=web&tag=db&scroll=500',
    '/env/dev/stacks?q=app&status=running&source=manual&scroll=85',
  ]) {
    const params = new URLSearchParams({ from: path })
    expect(detailSource('dev', params, 'stack')?.path).toBe(path)
    expect(detailSource('dev', params, 'container')).toBeUndefined()
  }
})
