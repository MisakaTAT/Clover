import { act } from 'react'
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
    const links = node.querySelectorAll<SVGGElement>('[role=link]')
    expect(links.length).toBe(4)
    act(() => {
      links[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    })
    expect(links[0].getAttribute('opacity')).toBe('0.35')
    expect(links[2].getAttribute('opacity')).toBe('1')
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
    links.forEach((link, i) => {
      act(() => {
        link.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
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
