import { AppSettingsProvider } from '@/app/settings-provider'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { it, expect, vi } from 'vitest'
import i18n from '@/app/i18n'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { commands } from '@/types/app-bindings'
import ContainerPanel from '@/features/containers/ui/container-panel'

async function mountPanel() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn() })
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const base = { image: 'web:1', stack: '', ip: '', ports: '', volumes: [], created_at: '', created_ago: '' }
  const rows = [
    { ...base, id: 'a', name: 'api', state: 'running', status: 'Up (healthy)' },
    { ...base, id: 'b', name: 'db', state: 'running', status: 'Up (unhealthy)' },
    { ...base, id: 'c', name: 'old', state: 'exited', status: 'Exited (0)' },
  ]
  client.setQueryData(qk.containers('dev'), rows)
  client.setQueryData(qk.imageUpdates('dev'), [])
  vi.spyOn(commands, 'listContainers').mockResolvedValue(rows)
  const click = async (label: string) =>
    act(async () =>
      Array.from(node.querySelectorAll('button'))
        .find((el) => el.textContent === label)!
        .click()
    )
  const count = () => node.querySelectorAll('tbody tr').length
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <AppSettingsProvider>
          <ContainerPanel envId="dev" />
        </AppSettingsProvider>
      </QueryClientProvider>
    )
  )
  function close() {
    act(() => root.unmount())
    node.remove()
    client.clear()
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
  return { node, click, count, close }
}

it.each([
  ['stats', 'ui.containers.stats'],
  ['terminal', 'ui.containers.terminal'],
  ['logs', 'ui.containers.logs'],
  ['files', 'ui.workbench.files'],
  ['inspect', 'ui.workbench.inspect'],
] as const)('opens the selected container on its %s tab', async (tab, label) => {
  const { node, close } = await mountPanel()
  try {
    const row = [...node.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes('api'))!
    await act(async () => row.querySelector<HTMLButtonElement>('[data-slot="dropdown-menu-trigger"]')!.click())
    const menuItem = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(
      (item) => item.textContent === i18n.t(label)
    )
    await act(async () => menuItem!.click())
    expect(location.pathname + location.search).toBe('/env/dev/containers/a?tab=' + tab)
    expect(document.querySelector('[role=dialog]')).toBeNull()
  } finally {
    close()
  }
})

it('restores the list offset and captures the current position on the next detail visit', async () => {
  history.replaceState(null, '', '/env/dev/containers?q=api&scroll=172')
  const { node, click, close } = await mountPanel()
  try {
    const viewport = node.querySelector<HTMLElement>('[data-table-viewport]')!
    expect(viewport.scrollTop).toBe(172)
    viewport.scrollTop = 296
    await click('api')
    expect(location.pathname + location.search).toBe('/env/dev/containers/a?q=api&scroll=296')
  } finally {
    close()
  }
})

it('keeps batch actions scoped to selected rows matching the active state and search', async () => {
  const { node, click, count, close } = await mountPanel()
  const batch = vi
    .spyOn(commands, 'batchContainerAction')
    .mockResolvedValue({ items: [{ container_id: 'b', success: true, error: null }] })
  try {
    expect(count()).toBe(3)
    await click(i18n.t('ui.containers.stateExited'))
    expect(count()).toBe(1)
    await click(i18n.t('ui.containers.stateRunning'))
    expect(count()).toBe(2)
    const selectAll = node.querySelector<HTMLElement>('thead [role=checkbox]')!
    const firstRow = node.querySelector<HTMLElement>('tbody [role=checkbox]')!
    selectAll.focus()
    await act(async () => selectAll.click())
    expect(document.activeElement).toBe(selectAll)
    expect(node.querySelector('tbody [role=checkbox]')).toBe(firstRow)
    await click(i18n.t('ui.containers.problem'))
    expect(count()).toBe(1)
    const search = node.querySelector<HTMLInputElement>('input[placeholder]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'api')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(count()).toBe(0)
    expect(node.textContent).not.toContain(i18n.t('ui.workbench.selected', { count: '1' }))
    await act(async () =>
      node.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('ui.common.clearSearch')}"]`)!.click()
    )
    expect(node.textContent).toContain(i18n.t('ui.workbench.selected', { count: '1' }))
    await click(i18n.t('ui.containers.restart'))
    expect(batch).toHaveBeenCalledWith('dev', ['b'], { kind: 'restart' })
  } finally {
    close()
  }
})
