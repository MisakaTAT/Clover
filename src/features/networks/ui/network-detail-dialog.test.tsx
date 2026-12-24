import { openFilter } from '@/shared/components/__tests__/filter-select-helpers'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { clearMocks } from '@tauri-apps/api/mocks'
import { expect, it, vi } from 'vitest'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { mockCommands } from '@/types/app-bindings'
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
    subnets: ['10.0.0.0/24', 'fd00::/64'],
    driver: 'bridge',
    scope: 'local',
    internal: false,
    attachable: false,
    gateways: ['', 'fd00::1'],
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
  const ipc = mockCommands({
    listContainers: () => rows,
    getNetworkDetail: () => detail,
    connectContainerToNetwork: () => null,
    disconnectContainerFromNetwork: () => null,
  })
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
    expect(document.body.textContent).toContain('::2/64')
    expect(document.body.textContent).toContain('fd00::1')
    expect(document.querySelector('form')).toBeNull()
    await click(i18n.t('ui.networks.connect'))
    const select = await openFilter(i18n.t('ui.workspace.tabContainers'))
    expect(select.options.map((item) => item.textContent)).toEqual([i18n.t('ui.common.selectPlaceholder'), 'worker'])
    await select.choose('worker')
    await act(async () => {
      const inputs = document.querySelectorAll<HTMLInputElement>('form input[placeholder]')
      for (const [index, value] of ['10.0.0.4', 'fd00::4', 'worker, api，worker'].entries()) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(inputs[index], value)
        inputs[index].dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
    await click(i18n.t('ui.networks.connect'))
    expect(ipc.calls).toContainEqual({
      command: 'connectContainerToNetwork',
      args: {
        envId: 'dev',
        networkId: 'n',
        input: { container_id: 'other', ipv4_address: '10.0.0.4', ipv6_address: 'fd00::4', aliases: ['worker', 'api'] },
      },
    })
    await act(async () => {
      await vi.waitFor(() => expect(client.isMutating()).toBe(0))
    })
    await click(i18n.t('ui.networks.disconnect'))
    expect(ipc.calls.some(({ command }) => command === 'disconnectContainerFromNetwork')).toBe(false)
    const checkbox = () => document.querySelector<HTMLElement>('[role=alertdialog] [role=checkbox]')!
    await act(async () => checkbox().click())
    await click(i18n.t('ui.common.cancel'))
    await click(i18n.t('ui.networks.disconnect'))
    expect(checkbox().getAttribute('aria-checked')).toBe('false')
    await act(async () => checkbox().click())
    const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')).find(
      (b) => b.textContent === i18n.t('ui.networks.disconnect')
    )!
    await act(async () => confirm.click())
    expect(ipc.calls).toContainEqual({
      command: 'disconnectContainerFromNetwork',
      args: { envId: 'dev', networkId: 'n', input: { container_id: id, force: true } },
    })
    expect(ipc.calls.filter(({ command }) => command === 'getNetworkDetail').length).toBeGreaterThanOrEqual(2)
  } finally {
    act(() => root.unmount())
    node.remove()
    client.clear()
    clearMocks()
    vi.unstubAllGlobals()
  }
})
