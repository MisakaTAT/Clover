import { AppSettingsProvider } from '@/app/settings-provider'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { it, expect, vi } from 'vitest'
import i18n from '@/app/i18n'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { commands, type StackSummary } from '@/types/app-bindings'
import ContainerPanel from '@/features/containers/ui/container-panel'

async function mountPanel(ports = '', stackName = '', managedStacks: StackSummary[] = []) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn() })
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  client.setQueryDefaults(qk.stacks('dev'), { retry: false })
  const base = {
    image: 'web:1',
    stack: '',
    ip: '',
    ports: '',
    volumes: [],
    networks: [],
    created_at: '',
    created_ago: '',
  }
  const rows = [
    {
      ...base,
      id: 'a',
      name: 'api',
      stack: stackName,
      ports,
      volumes: ['pgdata', 'cache'],
      networks: ['frontend', 'backend'],
      state: 'running',
      status: 'Up (healthy)',
    },
    { ...base, id: 'b', name: 'db', state: 'running', status: 'Up (unhealthy)' },
    { ...base, id: 'c', name: 'old', state: 'exited', status: 'Exited (0)' },
    { ...base, id: 'd', name: 'new', state: 'created', status: 'Created' },
    { ...base, id: 'e', name: 'worker', state: 'paused', status: 'Paused' },
  ]
  client.setQueryData(qk.containers('dev'), rows)
  client.setQueryData(qk.stacks('dev'), managedStacks)
  vi.spyOn(commands, 'listContainers').mockResolvedValue(rows)
  vi.spyOn(commands, 'listStacks').mockResolvedValue(managedStacks)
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
          <ContainerPanel envId="dev" canManageStacks />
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
  return { node, click, count, close, client }
}

it('opens a registered stack from its container row', async () => {
  const managed: StackSummary = {
    id: 'stack-1',
    environment_id: 'dev',
    name: 'website',
    source_type: 'local',
    working_dir: '/srv/site',
    compose_file: 'compose.yaml',
    status: 'running',
    running_containers: 1,
    total_containers: 1,
    service_count: 1,
    editable: true,
    registered: true,
    ports: [],
    volumes: [],
    networks: [],
    created_at: '',
    updated_at: '',
  }
  const { node, close } = await mountPanel('', 'website', [managed])
  try {
    const stack = node.querySelector<HTMLButtonElement>('tbody tr[data-row-id="a"] button[title*="website"]')!
    expect(stack.title).toBe(i18n.t('ui.containers.viewStack', { name: 'website' }))
    await act(async () => stack.click())
    expect(location.pathname).toBe('/env/dev/stacks/stack-1')
  } finally {
    close()
  }
})

it('blocks stale stack links and allows retry when the stack lookup fails', async () => {
  const { node, click, client, close } = await mountPanel('', 'website')
  const link = () => node.querySelector('tbody tr[data-row-id="a"] button[title*="website"]')
  try {
    vi.mocked(commands.listStacks).mockRejectedValueOnce(new Error('offline'))
    await act(async () => {
      await client.invalidateQueries({ queryKey: qk.stacks('dev') })
    })
    await vi.waitFor(() => expect(node.textContent).toContain(i18n.t('ui.containers.stackLookupFailed')))
    expect(link()).toBeNull()
    await click(i18n.t('ui.common.retry'))
    await vi.waitFor(() => expect(link()).not.toBeNull())
    expect(node.textContent).not.toContain(i18n.t('ui.containers.stackLookupFailed'))
  } finally {
    close()
  }
})

it('opens a discovered compose project directly from its container row', async () => {
  const { node, close } = await mountPanel('', 'website')
  try {
    const stack = node.querySelector<HTMLButtonElement>('tbody tr[data-row-id="a"] button[title*="website"]')!
    expect(stack.title).toBe(i18n.t('ui.containers.viewStack', { name: 'website' }))
    await act(async () => stack.click())
    expect(location.pathname).toBe('/env/dev/stacks/website')
  } finally {
    close()
  }
})

it('keeps the ID below the name and previews the first published port without reordering the popover', async () => {
  const address = '2001:db8:1234:abcd:ffff:ffff:ffff:1234'
  const primary = '[' + address + ']:65000->443/tcp'
  const { node, close } = await mountPanel('53/udp, ' + primary + ', 127.0.0.1:8080->80/tcp')
  try {
    const row = node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="a"]')!
    expect(node.querySelector('th[data-column="id"]')).toBeNull()
    expect(node.querySelector('th[data-column="created"]')?.textContent).toContain(i18n.t('ui.common.created'))
    expect(row.cells[1].querySelector('button')?.textContent).toBe('api')
    expect(row.cells[1].querySelector('[title="a"]')?.textContent).toBe('a')
    const ports = row.cells[node.querySelector<HTMLTableCellElement>('th[data-column="ports"]')!.cellIndex]
    expect(ports.textContent).toBe('65000/TCP+2')
    expect(document.querySelector('[data-slot=popover-content]')).toBeNull()
    await act(async () => ports.querySelector<HTMLSpanElement>('button > span:last-child')!.click())
    const table = document.querySelector('[data-slot=popover-content] table')!
    expect(table.querySelector('thead')?.textContent).toContain(i18n.t('ui.containers.colHostAddress'))
    expect(
      Array.from(table.querySelectorAll('tbody tr'), (row) =>
        Array.from(row.querySelectorAll('td'), (cell) => cell.textContent)
      )
    ).toEqual([
      ['UDP', '—', '—', '53'],
      ['TCP', address, '65000', '443'],
      ['TCP', '127.0.0.1', '8080', '80'],
    ])
  } finally {
    close()
  }
})

it.each([
  ['53/udp', '—+1'],
  ['[::]:8053->53/udp', '8053/UDP'],
  ['0.0.0.0:8053->53/udp, 80/tcp', '8053/UDP+1'],
])('opens %s from the host port cell and leaves empty rows without a trigger', async (ports, preview) => {
  const { node, click, close } = await mountPanel(ports)
  try {
    const index = node.querySelector<HTMLTableCellElement>('th[data-column="ports"]')!.cellIndex
    const empty = node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="b"]')!.cells[index]
    expect(empty.textContent).toBe('—')
    expect(empty.querySelector('button')).toBeNull()
    await click(preview)
    expect(document.querySelector('[data-slot=popover-content] tbody')?.textContent).toContain('UDP')
  } finally {
    close()
  }
})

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

it.each([
  ['a', 'ui.containers.pause', 'pauseContainer'],
  ['e', 'ui.containers.unpause', 'unpauseContainer'],
] as const)('runs %s menu action %s on the selected container', async (id, label, command) => {
  const { node, close } = await mountPanel()
  const invoke = vi.spyOn(commands, command).mockResolvedValue(null)
  try {
    const row = node.querySelector('tr[data-row-id="' + id + '"]')!
    await act(async () => row.querySelector<HTMLButtonElement>('[data-slot="dropdown-menu-trigger"]')!.click())
    const item = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(
      (entry) => entry.textContent === i18n.t(label)
    )
    await act(async () => item!.click())
    expect(invoke).toHaveBeenCalledWith('dev', id)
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

it.each(['restart', 'remove'] as const)('selects and retries only failed containers for %s', async (kind) => {
  const { node, click, close } = await mountPanel()
  const batch = vi
    .spyOn(commands, 'batchContainerAction')
    .mockResolvedValueOnce({
      items: [
        { container_id: 'a', success: true },
        {
          container_id: 'c',
          success: false,
          error: { code: 'docker.request_failed', kind: 'unavailable', params: {}, retryable: true },
        },
      ],
    })
    .mockResolvedValueOnce({ items: [{ container_id: 'c', success: true }] })
  const select = (name: string) => node.querySelector<HTMLElement>('[role=checkbox][aria-label="' + name + '"]')!
  const confirm = () =>
    act(async () =>
      [...document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')]
        .find((button) => button.textContent === i18n.t('ui.common.delete'))!
        .click()
    )
  try {
    await act(async () => select('api').click())
    await act(async () => select('old').click())
    await click(i18n.t(kind === 'remove' ? 'ui.common.delete' : 'ui.containers.restart'))
    if (kind === 'remove') await confirm()
    await vi.waitFor(() =>
      expect(document.querySelector('[role=dialog]')?.textContent).toContain(i18n.t('ui.tasks.partial'))
    )
    expect(select('api').getAttribute('aria-checked')).toBe('false')
    expect(select('old').getAttribute('aria-checked')).toBe('true')
    const retry = [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find(
      (button) => button.textContent === i18n.t('ui.workbench.retryFailed')
    )!
    await act(async () => retry.click())
    if (kind === 'remove') {
      expect(batch).toHaveBeenCalledTimes(1)
      expect(document.querySelector('[role=alertdialog]')?.textContent).toContain('old')
      expect(document.querySelector('[role=alertdialog]')?.textContent).not.toContain('api')
      await confirm()
    }
    expect(batch).toHaveBeenLastCalledWith('dev', ['c'], kind === 'remove' ? { kind, force: false } : { kind })
    expect(select('old').getAttribute('aria-checked')).toBe('false')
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
    expect(count()).toBe(5)
    await click(i18n.t('ui.containers.stateExited'))
    expect([...node.querySelectorAll('tbody tr')].map((row) => row.getAttribute('data-row-id'))).toEqual(['c', 'd'])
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

it('renders restart counts and live network/disk I/O columns for visible rows', async () => {
  let showRows!: (ids: string[]) => void
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private rows = new Map<string, Element>()
      constructor(callback: IntersectionObserverCallback) {
        showRows = (ids) => {
          const entries = ids.map((id) => ({ target: this.rows.get(id)!, isIntersecting: true }))
          callback(entries as IntersectionObserverEntry[], this as unknown as IntersectionObserver)
        }
      }
      observe(target: HTMLElement) {
        this.rows.set(target.dataset.rowId!, target)
      }
      unobserve() {}
      disconnect() {}
    }
  )
  const restartSpy = vi.spyOn(commands, 'listContainersRestartCounts').mockResolvedValue([
    { container_id: 'a', restart_count: 0 },
    { container_id: 'b', restart_count: 4 },
    { container_id: 'c', restart_count: 2 },
  ])
  const statsSpy = vi.spyOn(commands, 'listContainersInlineStats').mockResolvedValue([
    {
      container_id: 'a',
      awaiting_delta: false,
      cpu_percent: 12.5,
      mem_percent: 25,
      mem_used_bytes: 67108864,
      mem_limit_bytes: 268435456,
      mem_usage: '64 MiB',
      mem_limit: '256 MiB',
      net_rx_bytes: 2048,
      net_tx_bytes: 1024,
      blk_read_bytes: 1048576,
      blk_write_bytes: 524288,
    },
  ])
  const { node, close } = await mountPanel()
  try {
    expect(node.querySelector('th[data-column="restarts"]')?.textContent).toContain(i18n.t('ui.workbench.restarts'))
    expect(node.querySelector('th[data-column="volumes"]')?.textContent).toContain(i18n.t('ui.workspace.tabVolumes'))
    expect(node.querySelector('th[data-column="networks"]')?.textContent).toContain(i18n.t('ui.workspace.tabNetworks'))
    const volIdx = node.querySelector<HTMLTableCellElement>('th[data-column="volumes"]')!.cellIndex
    const netColIdx = node.querySelector<HTMLTableCellElement>('th[data-column="networks"]')!.cellIndex
    expect(node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="a"]')!.cells[volIdx].textContent).toBe('2')
    expect(node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="a"]')!.cells[netColIdx].textContent).toBe('2')
    expect(node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="b"]')!.cells[volIdx].textContent).toBe('0')
    expect(node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="b"]')!.cells[netColIdx].textContent).toBe('0')
    const healthIdx = node.querySelector<HTMLTableCellElement>('th[data-column="health"]')!.cellIndex
    expect(node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="a"]')!.cells[healthIdx].textContent).toBe(
      i18n.t('ui.containers.healthy')
    )
    expect(node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="b"]')!.cells[healthIdx].textContent).toBe(
      i18n.t('ui.containers.unhealthy')
    )
    expect(node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="c"]')!.cells[healthIdx].textContent).toBe('—')
    expect(node.querySelector('th[data-column="netIo"]')?.textContent).toContain(i18n.t('ui.containers.colNetIo'))
    expect(node.querySelector('th[data-column="diskIo"]')?.textContent).toContain(i18n.t('ui.containers.colDiskIo'))

    vi.useFakeTimers()
    try {
      await act(async () => showRows(['a', 'b', 'c']))
      expect(restartSpy).toHaveBeenCalledWith('dev', ['a', 'b', 'c'])
      expect(statsSpy).toHaveBeenCalledWith('dev', ['a', 'b'])
      act(() => showRows(['d']))
      await act(async () => vi.advanceTimersByTimeAsync(150))
      act(() => showRows(['e']))
      await act(async () => vi.advanceTimersByTimeAsync(249))
      expect(restartSpy).toHaveBeenCalledTimes(1)
      await act(async () => vi.advanceTimersByTimeAsync(1))
      expect(restartSpy).toHaveBeenLastCalledWith('dev', ['a', 'b', 'c', 'd', 'e'])
      await act(async () => vi.advanceTimersByTimeAsync(1))
    } finally {
      vi.useRealTimers()
    }
    const restartIdx = node.querySelector<HTMLTableCellElement>('th[data-column="restarts"]')!.cellIndex
    await vi.waitFor(() =>
      expect(node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="b"]')!.cells[restartIdx].textContent).toBe(
        '4'
      )
    )
    expect(node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="a"]')!.cells[restartIdx].textContent).toBe(
      '0'
    )
    expect(node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="c"]')!.cells[restartIdx].textContent).toBe(
      '2'
    )
    expect(node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="d"]')!.cells[restartIdx].textContent).toBe(
      '—'
    )
    expect(
      node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="b"]')!.cells[restartIdx].querySelector('span')
        ?.className
    ).toContain('text-warning-foreground')

    const netIdx = node.querySelector<HTMLTableCellElement>('th[data-column="netIo"]')!.cellIndex
    const diskIdx = node.querySelector<HTMLTableCellElement>('th[data-column="diskIo"]')!.cellIndex
    const rowA = node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="a"]')!
    const rowC = node.querySelector<HTMLTableRowElement>('tbody tr[data-row-id="c"]')!

    await vi.waitFor(() => expect(rowA.cells[netIdx].textContent).toContain('2 KiB'))
    expect(rowA.cells[netIdx].textContent).toContain('1 KiB')
    expect(rowA.cells[diskIdx].textContent).toContain('1 MiB')
    expect(rowA.cells[diskIdx].textContent).toContain('512 KiB')
    expect(rowC.cells[netIdx].textContent).toBe('—')
    expect(rowC.cells[diskIdx].textContent).toBe('—')

    const inlineButton = node.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('ui.workbench.inline')}"]`)!
    await act(async () => inlineButton.click())
    expect(node.querySelector('th[data-column="netIo"]')).toBeNull()
    expect(node.querySelector('th[data-column="diskIo"]')).toBeNull()
  } finally {
    close()
  }
})
