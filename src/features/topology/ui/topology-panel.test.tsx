import { StrictMode, act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { it, expect, vi } from 'vitest'
import i18n from '@/app/i18n'
import { createQueryClient } from '@/shared/api/query-client'
import { commands } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { kinds } from '@/features/topology/model/graph'
import TopologyPanel from '@/features/topology/ui/topology-panel'

it('zooms, highlights paths and opens each resource by its own ID', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  const root = createRoot(node)
  const client = createQueryClient()
  const graph = {
    nodes: kinds.map((kind) => ({ id: kind, kind, label: kind, status: '', subtitle: '', resource_id: kind + '-id' })),
    edges: [{ source: 'container', target: 'network', label: '10.0.0.2', kind: 'network' }],
  }
  client.setQueryData(qk.topology('dev'), graph)
  vi.spyOn(commands, 'getTopologyGraph').mockResolvedValue(graph)
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <TopologyPanel envId="dev" />
        </QueryClientProvider>
      )
    )
    expect(node.textContent).toContain('10.0.0.2')
    const links = node.querySelectorAll<SVGGElement>('g[role=button]')
    expect(links.length).toBe(4)
    expect(links[1].querySelector('title')?.textContent).toContain('10.0.0.2')
    act(() => {
      links[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    })
    // Hovering highlights related edges without dimming unrelated nodes.
    expect(links[0].getAttribute('opacity')).toBe('1')
    expect(links[2].getAttribute('opacity')).toBe('1')
    expect(node.querySelectorAll('[data-topology-highlight] path')).toHaveLength(1)
    act(() => {
      links[1].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    })
    expect(links[0].getAttribute('opacity')).toBe('0.32')
    expect(links[2].getAttribute('opacity')).toBe('1')
    act(() => {
      links[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(links[0].getAttribute('opacity')).toBe('1')
    const zoom = Array.from(node.querySelectorAll('button')).find((b) => b.ariaLabel === i18n.t('ui.topology.in'))!
    act(() => zoom.click())
    expect(node.textContent).toContain('110%')
    const svg = links[0].ownerSVGElement!
    const viewport = svg.parentElement!
    const wheel = new WheelEvent('wheel', { ctrlKey: true, deltaY: -1, cancelable: true })
    act(() => {
      viewport.dispatchEvent(wheel)
    })
    expect(wheel.defaultPrevented).toBe(true)
    expect(node.textContent).toContain('120%')
    viewport.scrollTop = 30
    const reset = node.querySelector<HTMLButtonElement>(`[aria-label="${i18n.t('ui.topology.reset')}"]`)!
    act(() => reset.click())
    expect(node.textContent).toContain('100%')
    expect(viewport.scrollTop).toBe(0)
    expect(Number(svg.getAttribute('width'))).toBe(Number(svg.getAttribute('viewBox')!.split(' ')[2]))
    act(() => {
      links[1].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      links[1].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }))
      links[1].dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
    })
    expect(location.pathname).toBe('/env/dev/' + kinds[1] + 's/' + kinds[1] + '-id')
    expect(new URLSearchParams(location.search).get('from')).toContain('node=' + kinds[1])
    expect(node.querySelector('aside')).toBeNull()
    links.forEach((link, i) => {
      act(() => {
        link.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      const aside = node.querySelector('aside')!
      expect(aside.textContent).toContain(kinds[i] + '-id')
      const details = Array.from(aside.querySelectorAll('button')).find(
        (button) => button.textContent === i18n.t('ui.common.details')
      )!
      act(() => details.click())
      expect(location.pathname).toBe('/env/dev/' + kinds[i] + 's/' + kinds[i] + '-id')
    })
  } finally {
    act(() => root.unmount())
    client.clear()
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('restores a focused view and navigates matches and direct connections', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  const client = createQueryClient()
  const graph = {
    nodes: ['api-1', 'api-2', 'lan'].map((id) => ({
      id,
      kind: id === 'lan' ? ('network' as const) : ('container' as const),
      label: id,
      status: '',
      subtitle: '',
      resource_id: id,
    })),
    edges: ['api-1', 'api-2'].map((source, i) => ({
      source,
      target: 'lan',
      label: '10.0.0.' + (i + 1),
      kind: 'network',
    })),
  }
  client.setQueryData(qk.topology('dev'), graph)
  vi.spyOn(commands, 'getTopologyGraph').mockResolvedValue(graph)
  history.replaceState(null, '', '/env/dev/topology?q=api&match=api-2&node=api-2&focus=1&zoom=120&x=37&y=58&volumes=0')
  try {
    await act(async () =>
      root.render(
        <StrictMode>
          <QueryClientProvider client={client}>
            <TopologyPanel envId="dev" />
          </QueryClientProvider>
        </StrictMode>
      )
    )
    const nodes = () => host.querySelectorAll<SVGGElement>('g[role=button]')
    const viewport = nodes()[0].ownerSVGElement!.parentElement!
    expect(viewport.scrollLeft).toBe(37)
    expect(viewport.scrollTop).toBe(58)
    expect(host.textContent).toContain('120%')
    expect(nodes()).toHaveLength(2)
    expect(host.querySelector('aside')?.textContent).toContain('10.0.0.2')
    const lan = host.querySelector<HTMLButtonElement>('aside button[title]')!
    act(() => lan.click())
    expect(host.querySelector('aside h3')?.textContent).toBe('lan')
    expect(nodes()).toHaveLength(3)
    const next = Array.from(host.querySelectorAll('button')).find((b) => b.ariaLabel === i18n.t('ui.workbench.next'))!
    act(() => next.click())
    expect(host.querySelector('aside')).toBeNull()
    expect(host.textContent).toContain('1/2')
    act(() => {
      host
        .querySelector('input')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }))
    })
    expect(host.textContent).toContain('2/2')
    act(() => {
      nodes()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    const details = Array.from(host.querySelectorAll<HTMLButtonElement>('aside button')).find(
      (b) => b.textContent === i18n.t('ui.common.details')
    )!
    act(() => details.click())
    const from = new URLSearchParams(location.search).get('from')!
    expect(from).toContain('/env/dev/topology?')
    const state = new URLSearchParams(from.split('?')[1])
    expect(state.get('q')).toBe('api')
    expect(state.get('match')).toBe('api-2')
    expect(state.get('volumes')).toBe('0')
    expect(state.get('zoom')).toBe('120')
  } finally {
    act(() => root.unmount())
    client.clear()
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
