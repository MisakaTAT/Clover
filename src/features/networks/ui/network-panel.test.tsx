import { QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { AppSettingsProvider } from '@/app/settings-provider'
import NetworkPanel from '@/features/networks/ui/network-panel'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { commands, type Network } from '@/types/app-bindings'

it('shows stack names and keeps each subnet with its own gateway when the first gateway is missing', async () => {
  const network: Network = {
    id: 'a'.repeat(64),
    name: 'lan',
    driver: 'bridge',
    scope: 'local',
    created_at: '',
    created_ago: '',
    internal: false,
    attachable: true,
    subnets: ['10.0.0.0/24', 'fd00:1::/64'],
    gateways: ['', 'fd00:1::1'],
    labels: ['com.docker.compose.project=shop', 'tier=a=b', 'public'],
  }
  const rows = [network, { ...network, id: 'b', name: 'edge', labels: ['com.docker.stack.namespace=proxy'] }]
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn() })
  vi.spyOn(commands, 'listNetworks').mockResolvedValue(rows)
  const client = createQueryClient()
  client.setQueryData(qk.networks('dev'), rows)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <AppSettingsProvider>
            <NetworkPanel envId="dev" />
          </AppSettingsProvider>
        </QueryClientProvider>
      )
    )
    const table = node.querySelector('table')!
    const cell = (column: string, row = 0) =>
      table.tBodies[0].rows[row].cells[
        table.querySelector<HTMLTableCellElement>(`th[data-column="${column}"]`)!.cellIndex
      ]
    expect(cell('id').textContent).toBe(network.id.slice(0, 12))
    expect(cell('stack').textContent).toBe('shop')
    expect(cell('stack', 1).textContent).toBe('proxy')
    expect(cell('gateways').textContent).toBe('—')
    expect(cell('labels').textContent).toBe('3')
    const toggle = (column: string) => act(async () => cell(column).querySelector('button')!.click())
    await toggle('subnets')
    const pairs = document.querySelectorAll<HTMLTableRowElement>('[data-slot="popover-content"] tbody tr')
    expect([...pairs].map((row) => [...row.cells].map((item) => item.textContent))).toEqual([
      ['10.0.0.0/24', '—'],
      ['fd00:1::/64', 'fd00:1::1'],
    ])
    await toggle('subnets')
    await toggle('labels')
    const labels = document.querySelectorAll('[data-slot="popover-content"] li')
    expect([...labels].map((item) => item.textContent)).toEqual(network.labels)
  } finally {
    act(() => root.unmount())
    node.remove()
    client.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
