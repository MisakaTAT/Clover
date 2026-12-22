import { openFilter } from '@/shared/components/__tests__/filter-select-helpers'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { commands } from '@/types/app-bindings'
import i18n from '@/app/i18n'
import NetworkDetailDialog from '@/features/networks/ui/network-detail-dialog'

it('excludes connected short IDs, connects with static IP and aliases, then force disconnects', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const id = 'a'.repeat(64)
  const detail = {
    name: 'lan',
    id: 'n',
    subnet: '10.0.0.0/24',
    driver: 'bridge',
    scope: 'local',
    internal: false,
    attachable: false,
    gateway: '',
    created_at: '',
    raw_inspect_json: '{}',
    containers: [
      { id, name: 'web', ipv4_address: '10.0.0.2/24', ipv6_address: '::2/64', mac_address: '00:00:00:00:00:01' },
    ],
  }
  const container = {
    image: 'demo',
    state: 'running',
    stack: '',
    ip: '',
    status: '',
    ports: '',
    created_at: '',
    created_ago: '',
    volumes: [],
  }
  const rows = [
    { ...container, id: id.slice(0, 12), name: 'web' },
    { ...container, id: 'other', name: 'worker' },
  ]
  client.setQueryData(qk.containers('dev'), rows)
  client.setQueryData(qk.networkDetail('dev', 'n'), detail)
  vi.spyOn(commands, 'listContainers').mockResolvedValue(rows)
  const inspect = vi.spyOn(commands, 'getNetworkDetail').mockResolvedValue(detail)
  const connect = vi.spyOn(commands, 'connectContainerToNetwork').mockResolvedValue(null)
  const disconnect = vi.spyOn(commands, 'disconnectContainerFromNetwork').mockResolvedValue(null)
  const click = (label: string) =>
    act(async () => {
      Array.from(document.querySelectorAll('button'))
        .find((b) => b.textContent === label)!
        .click()
    })
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <NetworkDetailDialog envId="dev" networkId="n" onClose={() => {}} />
        </QueryClientProvider>
      )
    )
    const select = await openFilter(i18n.t('ui.workspace.tabContainers'))
    expect(select.options.map((item) => item.textContent)).toEqual([i18n.t('ui.common.selectPlaceholder'), 'worker'])
    expect(document.body.textContent).toContain('::2/64')
    await select.choose('worker')
    await act(async () => {
      const inputs = document.querySelectorAll<HTMLInputElement>('form input[placeholder]')
      for (const [index, value] of ['10.0.0.4', 'worker, api'].entries()) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(inputs[index], value)
        inputs[index].dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
    await click(i18n.t('ui.networks.connect'))
    expect(connect).toHaveBeenCalledWith('dev', 'n', {
      container_id: 'other',
      ipv4_address: '10.0.0.4',
      ipv6_address: null,
      aliases: ['worker', 'api'],
    })
    await act(async () => document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click())
    await click(i18n.t('ui.networks.disconnect'))
    expect(disconnect).toHaveBeenCalledWith('dev', 'n', { container_id: id, force: true })
    expect(inspect.mock.calls.length).toBeGreaterThanOrEqual(3)
  } finally {
    act(() => root.unmount())
    node.remove()
    client.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
