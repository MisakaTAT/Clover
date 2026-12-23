import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Router, useLocation, useSearch } from 'wouter'
import { afterEach, expect, it, vi } from 'vitest'

function RouteProbe() {
  const [path, navigate] = useLocation()
  const search = useSearch()
  return (
    <button onClick={() => navigate('/settings?tab=ssh-security')}>
      {path}?{search}
    </button>
  )
}

async function mountRouter() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const { appLocation } = await import('@/shared/lib/app-router')
  const container = document.createElement('div')
  const root = createRoot(container)
  act(() =>
    root.render(
      <Router hook={appLocation.hook} searchHook={appLocation.searchHook}>
        <RouteProbe />
      </Router>
    )
  )
  return { container, unmount: () => act(() => root.unmount()) }
}

afterEach(() => {
  history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('keeps navigation in memory', async () => {
  history.replaceState(null, '', '/settings?section=general')
  const { container, unmount } = await mountRouter()
  try {
    expect(container.textContent).toBe('/?')
    act(() => container.querySelector('button')!.click())
    expect(container.textContent).toBe('/settings?tab=ssh-security')
    expect(location.search).toBe('?section=general')
  } finally {
    unmount()
  }
})

it('round-trips all environment sections and defaults to the dashboard', async () => {
  const { environmentPath, parseEnvironmentPath } = await import('@/shared/lib/app-router')
  expect(environmentPath('dev')).toBe('/env/dev/dashboard')
  for (const section of [
    'dashboard',
    'stacks',
    'containers',
    'images',
    'volumes',
    'networks',
    'events',
    'topology',
    'terminal',
    'engine',
    'templates',
  ] as const) {
    const path = environmentPath('a/b', section)
    expect(path).toBe(`/env/a%2Fb/${section}`)
    expect(parseEnvironmentPath(path + '?q=example')).toEqual({ envId: 'a/b', section })
  }
})

it('encodes detail IDs and rejects malformed, global or unsupported routes', async () => {
  const { environmentPath, parseEnvironmentPath } = await import('@/shared/lib/app-router')
  for (const section of ['stacks', 'containers', 'networks', 'volumes'] as const) {
    const detailId = '服务 / #1'
    const path = environmentPath('dev', section, detailId)
    expect(parseEnvironmentPath(path)).toEqual({ envId: 'dev', section, detailId })
  }
  const { containerEditorPath } = await import('@/shared/lib/app-router')
  expect(parseEnvironmentPath(containerEditorPath('dev', { mode: 'create' }))).toEqual({
    envId: 'dev',
    section: 'containers',
    editor: { mode: 'create' },
  })
  expect(parseEnvironmentPath(containerEditorPath('dev', { mode: 'recreate', containerId: 'c1' }))).toEqual({
    envId: 'dev',
    section: 'containers',
    editor: { mode: 'recreate', containerId: 'c1' },
  })
  expect(parseEnvironmentPath(containerEditorPath('dev', { mode: 'duplicate', containerId: 'c1' }))).toEqual({
    envId: 'dev',
    section: 'containers',
    editor: { mode: 'duplicate', containerId: 'c1' },
  })
  for (const path of [
    '/settings',
    '/environments',
    '/env//images',
    '/env/%zz/stacks',
    '/env/dev/invalid',
    '/env/dev/images/xxx',
    '/env/a/containers/c/b',
  ]) {
    expect(parseEnvironmentPath(path)).toBeNull()
  }
})
