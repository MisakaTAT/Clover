import { discardTasks } from '@/features/tasks/model/tasks'
import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { focusManager, QueryClientProvider } from '@tanstack/react-query'
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import i18n from '@/app/i18n'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import {
  commands,
  type DashboardSummary,
  type DockerEngineInfo,
  type DockerDiskUsage,
  type DockerDiskDetails,
  type HostDiskUsage,
  type HostMetrics,
} from '@/types/app-bindings'
import EnvironmentOverview from '@/features/engine/ui/environment-overview'
import { EnvironmentContext } from '@/features/environments/model/environment-context'
import { DiskUsage } from '@/features/engine/ui/disk-usage'
import { toast } from '@/shared/components/toast'
import { HostNetwork } from '@/features/engine/ui/host-network'

function mount(content: ReactNode, client = createQueryClient()) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  act(() => root.render(<QueryClientProvider client={client}>{content}</QueryClientProvider>))
  return {
    node,
    close() {
      act(() => root.unmount())
      client.clear()
      node.remove()
    },
  }
}

beforeEach(() => {
  vi.spyOn(commands, 'checkDockerAccess').mockResolvedValue(summary.info)
  vi.spyOn(commands, 'getDockerInfo').mockResolvedValue(summary.info)
})

afterEach(() => {
  vi.useRealTimers()
  focusManager.setFocused(undefined)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})

it.each([0, 100])('renders four proportional segments for %i bytes without dividing by zero', (total) => {
  const category = (p: number) => ({ size_bytes: (total * p) / 100, count: 1, reclaimable_bytes: 0 })
  const usage = {
    total_bytes: total,
    total_reclaimable_bytes: 0,
    images: category(40),
    containers: category(10),
    volumes: category(30),
    build_cache: category(20),
  }
  const { node, close } = mount(<DiskUsage envId="dev" usage={usage} />)
  try {
    expect(node.querySelector('strong')?.textContent).toBe(total + ' B')
    expect([...node.querySelectorAll<HTMLElement>('span[title]')].map((s) => s.style.width)).toEqual(
      total ? ['40%', '10%', '30%', '20%'] : Array(4).fill('0%')
    )
    expect(node.querySelectorAll('tbody tr')).toHaveLength(4)
    for (const segment of node.querySelectorAll('span[title]')) {
      expect(segment.getAttribute('title')).not.toMatch(/NaN|Infinity/)
    }
  } finally {
    close()
  }
})

const category = { size_bytes: 1, count: 1, reclaimable_bytes: 1 }
const volumeTarget = { name: 'vol', connection_revision: 1, fingerprint: 'first' }
const diskDetails: DockerDiskDetails = {
  usage: {
    total_bytes: 4,
    total_reclaimable_bytes: 4,
    images: category,
    containers: category,
    volumes: category,
    build_cache: category,
  },
  images: [{ id: 'image', name: 'web:v1', size_bytes: 1, status: 'reclaimable', volume_target: null }],
  containers: [{ id: 'container', name: 'api', size_bytes: 1, status: 'reclaimable', volume_target: null }],
  volumes: [{ id: 'vol', name: 'vol', size_bytes: 1, status: 'reclaimable', volume_target: volumeTarget }],
  build_cache: [{ id: 'layer', name: 'regular', size_bytes: 1, status: 'reclaimable', volume_target: null }],
}
function mountDisk() {
  stubChartSize()
  vi.useFakeTimers()
  const client = createQueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const read = vi.spyOn(commands, 'getDockerDiskDetails').mockResolvedValue(diskDetails)
  const result = { reclaimed: '1 B', deleted_count: 1 }
  const prune = [
    vi.spyOn(commands, 'pruneUnusedImages').mockResolvedValue(result),
    vi.spyOn(commands, 'pruneStoppedContainers').mockResolvedValue(result),
    vi.spyOn(commands, 'pruneUnusedVolumes').mockResolvedValue({ deleted_count: 1, skipped: [], failures: [] }),
    vi.spyOn(commands, 'pruneBuilderCache').mockResolvedValue(result),
  ] as const
  const { node, close } = mount(<DiskUsage envId="dev" usage={diskDetails.usage} />, client)
  const checkboxes = () => document.querySelectorAll<HTMLElement>('[role=dialog] [data-slot=checkbox][aria-label]')
  const review = () =>
    [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find(
      (button) => button.textContent === i18n.t('ui.dashboard.reviewCleanup')
    )!
  async function open(index = 0) {
    expect(read).not.toHaveBeenCalled()
    await act(async () => node.querySelectorAll<HTMLButtonElement>('tbody button')[index].click())
    await advance(0)
    expect(checkboxes()).toHaveLength(4)
    expect(review().disabled).toBe(true)
  }
  async function confirm(...indices: number[]) {
    for (const i of indices) await act(async () => checkboxes()[i].click())
    await act(async () => review().click())
    expect(document.querySelector('[role=alertdialog]')?.textContent).toContain(i18n.t('ui.dashboard.scope'))
    if (indices.includes(2))
      expect(document.querySelector('[role=alertdialog]')?.textContent).toContain(i18n.t('ui.volumes.pruneDesc'))
    for (const fn of prune) expect(fn).not.toHaveBeenCalled()
    await act(async () => document.querySelector<HTMLButtonElement>('[data-slot=alert-dialog-action]')!.click())
  }
  return { open, confirm, read, prune, invalidate, close, checkboxes, client, node }
}

it.each(['images', 'containers', 'volumes', 'build_cache'])('previews and confirms just %s', async (key) => {
  const { open, confirm, prune, invalidate, close } = mountDisk()
  try {
    const index = ['images', 'containers', 'volumes', 'build_cache'].indexOf(key)
    await open(index)
    expect(new URLSearchParams(location.search).get('disk')).toBe(key)
    await confirm(index)
    if (key === 'volumes') expect(prune[index]).toHaveBeenCalledWith('dev', [volumeTarget])
    else expect(prune[index]).toHaveBeenCalledWith('dev')
    expect(prune.filter((fn) => fn.mock.calls.length)).toHaveLength(1)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.hostDiskUsage('dev') })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.dockerDiskUsage('dev') })
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: qk.hostMetrics('dev') })
  } finally {
    close()
  }
})

it('stops the entire batch when a new candidate replaces one of the same size', async () => {
  const { open, confirm, read, prune, close } = mountDisk()
  const notice = vi.spyOn(toast, 'info').mockReturnValue('notice')
  try {
    await open()
    read.mockResolvedValue({ ...diskDetails, images: [{ ...diskDetails.images[0], id: 'replacement' }] })
    await confirm(0, 2)
    for (const fn of prune) expect(fn).not.toHaveBeenCalled()
    expect(notice).toHaveBeenCalledWith(i18n.t('ui.dashboard.previewChanged'))
  } finally {
    close()
  }
})

it.each([{ fingerprint: 'replacement' }, { connection_revision: 2 }])(
  'rejects a same-name volume after a change to %o',
  async (change) => {
    const { open, confirm, read, prune, close } = mountDisk()
    const notice = vi.spyOn(toast, 'info').mockReturnValue('notice')
    try {
      await open(2)
      read.mockResolvedValue({
        ...diskDetails,
        volumes: [{ ...diskDetails.volumes[0], volume_target: { ...volumeTarget, ...change } }],
      })
      await confirm(2)
      expect(prune[2]).not.toHaveBeenCalled()
      expect(notice).toHaveBeenCalledWith(i18n.t('ui.dashboard.previewChanged'))
    } finally {
      close()
    }
  }
)

it('reports volumes skipped by the final backend inspection', async () => {
  const { open, confirm, prune, close } = mountDisk()
  try {
    prune[2].mockResolvedValue({ deleted_count: 0, skipped: ['vol'], failures: [] })
    await open(2)
    await confirm(2)
    expect(document.querySelector('[role=dialog]')?.textContent).toContain(
      i18n.t('ui.volumes.skipped', { names: 'vol' })
    )
    expect(document.querySelector('[role=dialog]')?.textContent).toContain(i18n.t('ui.tasks.skippedStatus'))
  } finally {
    close()
  }
})

it('stops before the next cleanup step when the environment is replaced', async () => {
  const { open, confirm, prune, close } = mountDisk()
  try {
    prune[0].mockImplementationOnce(async () => {
      discardTasks('dev')
      return { reclaimed: '1 B', deleted_count: 1 }
    })
    await open()
    await confirm(0, 1)
    expect(prune[0]).toHaveBeenCalledOnce()
    expect(prune[1]).not.toHaveBeenCalled()
  } finally {
    close()
  }
})

it('shows partial failures and prunes containers last to avoid freeing references before other steps', async () => {
  const { open, confirm, prune, close } = mountDisk()
  try {
    prune[0].mockRejectedValue(new Error('image busy'))
    await open()
    await confirm(1, 0, 2)
    expect(prune[2]).toHaveBeenCalledBefore(prune[0])
    expect(prune[0]).toHaveBeenCalledBefore(prune[1])
    expect(document.querySelector('[role=dialog]')?.textContent).toContain(i18n.t('ui.tasks.partial'))
    expect(document.querySelector('[role=alert]')?.textContent).toContain('image busy')
    expect(document.querySelector('[role=dialog]')?.textContent).toContain('1 B')
  } finally {
    close()
  }
})

it('reattaches to running disk cleanup and returns to a fresh preview', async () => {
  const { node, open, confirm, read, prune, close, checkboxes } = mountDisk()
  let finish!: () => void
  prune[0].mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ reclaimed: '20 B', deleted_count: 2 })
      })
  )
  try {
    await open()
    await confirm(0)
    const buttons = () => document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')
    expect(buttons()).toHaveLength(1)
    await act(async () => buttons()[0].click())
    expect(document.querySelector('[role=dialog]')).toBeNull()
    await act(async () => node.querySelector<HTMLButtonElement>('tbody button')!.click())
    expect(document.querySelector('[role=dialog]')?.textContent).toContain(i18n.t('ui.workspace.tabImages'))
    expect(read).toHaveBeenCalledTimes(2)
    await act(async () => finish())
    expect(document.querySelector('[role=dialog]')?.textContent).toContain('20 B')
    await act(async () =>
      Array.from(buttons())
        .find((b) => b.getAttribute('aria-label') === i18n.t('ui.dashboard.reviewAgain'))!
        .click()
    )
    await advance(0)
    expect(checkboxes()).toHaveLength(4)
    expect(read).toHaveBeenCalledTimes(3)
    expect(prune[0]).toHaveBeenCalledOnce()
  } finally {
    await act(async () => finish?.())
    close()
  }
})

it('blocks volumes during backup and categories with incomplete details', async () => {
  const { open, read, checkboxes, client, close } = mountDisk()
  let finish!: () => void
  try {
    const transfer = client.getMutationCache().build(client, {
      mutationKey: [...qk.volumes('dev'), 'transfer'],
      mutationFn: () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    })
    const done = transfer.execute({ name: 'vol', kind: 'backup' })
    read.mockResolvedValue({ ...diskDetails, images: [] })
    await open()
    expect(checkboxes()[0].hasAttribute('data-disabled')).toBe(true)
    expect(checkboxes()[2].hasAttribute('data-disabled')).toBe(true)
    finish()
    await done
  } finally {
    close()
  }
})

it('centers one loader per cold card and keeps workload navigation available with placeholder values', () => {
  vi.mocked(commands.checkDockerAccess).mockImplementation(() => new Promise(() => {}))
  vi.spyOn(commands, 'getDashboardSummary').mockImplementation(() => new Promise(() => {}))
  vi.spyOn(commands, 'getHostMetrics').mockImplementation(() => new Promise(() => {}))
  vi.spyOn(commands, 'getHostDiskUsage').mockImplementation(() => new Promise(() => {}))
  vi.spyOn(commands, 'getDockerDiskUsage').mockImplementation(() => new Promise(() => {}))
  const active = {
    id: 'lab/1',
    name: 'Lab',
    tags: [],
    connection_revision: 1,
    created_at: '',
    updated_at: '',
    host_os: { id: 'linux', name: 'Linux' },
    connection: { kind: 'ssh', host: 'lab.example', port: 22, username: 'alice', auth: { type: 'agent' } } as const,
    capabilities: { host_shell: true, daemon_config: true, port_forward: true },
  }
  const { node, close } = mount(
    <EnvironmentContext.Provider value={{ active, environments: [active], health: new Map() }}>
      <EnvironmentOverview envId={active.id} canMonitorHost />
    </EnvironmentContext.Provider>
  )
  try {
    expect(node.querySelector('h1')?.textContent).toBe('lab.example')
    expect(node.querySelector('header p')?.textContent).toBe('Linux')
    expect([...node.querySelectorAll('header dd')].map((dd) => dd.textContent)).toEqual(['—', '—/—/—'])
    const panels = node.querySelectorAll('section')
    expect(panels).toHaveLength(4)
    expect(panels[0].querySelector('[data-slot=loading-state] [role=status]')?.getAttribute('aria-label')).toBe(
      i18n.t('ui.overview.loadingHost')
    )
    expect(node.querySelector('header [data-slot=loading-state], header .animate-spin')).toBeNull()
    expect(panels[2].querySelector('h2 strong')?.textContent).toBe('—')
    expect(panels[2].querySelectorAll('tbody tr')).toHaveLength(4)
    expect(panels[2].querySelector('button:enabled')).toBeNull()
    expect(panels[2].textContent).not.toContain('0 B')
    expect(panels[3].querySelector('h2')?.textContent).toBe(i18n.t('ui.overview.engine'))
    expect([...panels[3].querySelectorAll('dd')].map((dd) => dd.textContent)).toEqual(Array(9).fill('—'))
    for (const panel of panels) {
      const loaders = panel.querySelectorAll('[data-slot=loading-state]')
      expect(loaders).toHaveLength(1)
      expect(loaders[0].parentElement).toBe(panel)
    }
    const cards = panels[1].querySelectorAll('button')
    expect(cards).toHaveLength(4)
    for (const [index, section] of ['containers', 'stacks', 'images', 'volumes'].entries()) {
      expect(cards[index].querySelector('strong')?.textContent).toBe('—')
      act(() => cards[index].click())
      expect(location.pathname).toBe('/env/lab%2F1/' + section)
    }
  } finally {
    close()
  }
})

const summary: DashboardSummary = {
  info: {
    name: 'lab-host',
    os: 'Linux',
    architecture: 'arm64',
    server_version: '28.1.0',
    api_version: '1.49',
    storage_driver: 'overlay2',
    logging_driver: 'json-file',
    default_runtime: 'runc',
    cgroup_driver: 'systemd',
    cgroup_version: '2',
    docker_root_dir: '/var/lib/docker',
    kernel_version: '6.12',
    live_restore_enabled: true,
    ncpu: '8',
    mem_total: '16 GiB',
    containers_running: '12',
    containers_paused: '1',
    containers_stopped: '3',
    images: '18',
    warning_details: ['Engine notice'],
  } as DockerEngineInfo,
  stack_count: 5,
  problem_count: 1,
}

const metrics: HostMetrics = {
  awaiting_delta: false,
  interfaces: [
    {
      name: 'wg0',
      address: '10.20.0.5',
      is_default: false,
      history: [
        { sampled_at: 1700000000, rx_per_sec: null, tx_per_sec: null },
        { sampled_at: 1700000002, rx_per_sec: 0, tx_per_sec: 900 },
      ],
    },
    {
      name: 'ens3',
      address: '192.0.2.4',
      is_default: true,
      history: [
        { sampled_at: 1700000000, rx_per_sec: 100, tx_per_sec: 80 },
        { sampled_at: 1700000002, rx_per_sec: 12400000, tx_per_sec: 856000 },
      ],
    },
  ],
  uptime_secs: 93780,
  load_avg: [0.4, 0.32, 0.165],
  mem_used_bytes: 8 * 1024 ** 3,
  mem_total_bytes: 16 * 1024 ** 3,
  cpu_percent: 12.5,
  mem_percent: 50,
}

const hostDisk: HostDiskUsage = {
  percent: 75,
  used_bytes: 30 * 1024 ** 3,
  total_bytes: 40 * 1024 ** 3,
}

const usage: DockerDiskUsage = {
  total_bytes: 4096,
  total_reclaimable_bytes: 1024,
  images: { count: 18, size_bytes: 2048, reclaimable_bytes: 1024 },
  containers: { count: 16, size_bytes: 1024, reclaimable_bytes: 0 },
  volumes: { count: 7, size_bytes: 1024, reclaimable_bytes: 0 },
  build_cache: { count: 0, size_bytes: 0, reclaimable_bytes: 0 },
}

function mountDashboard(data: DashboardSummary, canConfigureEngine = false, canMonitorHost = true) {
  const client = createQueryClient()
  client.setQueryData(qk.dockerAccess('lab/1'), data.info)
  client.setQueryData(qk.dashboard('lab/1'), data)
  client.setQueryData(qk.dockerDiskUsage('lab/1'), usage)
  if (canMonitorHost) {
    client.setQueryData(qk.hostMetrics('lab/1'), metrics)
    client.setQueryData(qk.hostDiskUsage('lab/1'), hostDisk)
  }
  vi.spyOn(commands, 'getDashboardSummary').mockImplementation(() => new Promise(() => {}))
  vi.spyOn(commands, 'getHostMetrics').mockImplementation(() => new Promise(() => {}))
  return mount(
    <EnvironmentOverview envId="lab/1" canMonitorHost={canMonitorHost} canConfigureEngine={canConfigureEngine} />,
    client
  )
}

function stubChartSize() {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
  // jsdom has no layout measurements for the responsive chart.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(640)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(210)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 210))
}

function expectNetworkBaseline(host: Element, fullWidth: boolean) {
  const chart = host.querySelector('.recharts-surface')!
  const bottom = Number(chart.getAttribute('height')) - 2
  const width = Number(chart.getAttribute('width'))
  const lines = chart.querySelectorAll('line[stroke^="var(--chart-"]')
  expect(lines).toHaveLength(2)
  for (const line of lines) {
    expect(line.getAttribute('x1')).toBe('0')
    expect(line.getAttribute('y1')).toBe(String(bottom))
    expect(line.getAttribute('y2')).toBe(String(bottom))
    const end = Number(line.getAttribute('x2'))
    if (fullWidth) expect(end).toBe(width)
    else expect(end).toBeLessThan(width)
  }
}

it('shows the dashboard grid directly below the header even when there are problem containers', async () => {
  stubChartSize()
  const { node, close } = mountDashboard(summary, true)
  try {
    await act(async () => vi.dynamicImportSettled())
    const header = node.querySelector('header')!
    expect(header.querySelector('h1')?.textContent).toBe('lab-host')
    expect([...header.querySelectorAll('p span:not([aria-hidden])')].map((el) => el.textContent)).toEqual([
      'Linux',
      'arm64',
      '6.12',
    ])
    expect([...header.querySelectorAll('dt')].map((el) => el.textContent)).toEqual([
      i18n.t('ui.dashboard.uptime'),
      i18n.t('ui.dashboard.load'),
    ])
    expect([...header.querySelectorAll('dd')].map((el) => el.textContent)).toEqual([
      i18n.t('ui.dashboard.duration', { days: 1, hours: 2, minutes: 3 }),
      '0.40/0.32/0.17',
    ])
    expect(node.querySelector('[data-slot=loading-state]')).toBeNull()
    expect(node.querySelector('section[role=status]')).toBeNull()
    const cards = [...header.nextElementSibling!.children]
    expect(cards).toHaveLength(4)
    cards.forEach((card, i) => {
      expect(card.classList.contains('xl:col-span-' + [8, 4, 7, 5][i])).toBe(true)
      expect(card.classList.contains('bg-card')).toBe(true)
    })
    const [host, workload, disk, engine] = cards
    expect(host.querySelectorAll('dt')).toHaveLength(3)
    expect(host.textContent).toContain('8 cores')
    expect(host.textContent).toContain('8 GiB / 16 GiB')
    expect(host.textContent).toContain('30 GiB / 40 GiB')
    expect([...host.querySelectorAll<HTMLElement>('dd > div')].map((bar) => bar.style.width)).toEqual([
      '12.5%',
      '50%',
      '75%',
    ])
    expect(host.querySelectorAll('.recharts-responsive-container')).toHaveLength(1)
    expect(host.querySelector('button')?.textContent).toBe('ens3')
    expect([...host.querySelectorAll('strong')].map((el) => el.textContent)).toEqual(['12.4 MB/s', '856 KB/s'])
    expect(host.querySelector('.recharts-line-curve')).toBeNull()
    expect(host.querySelector('.recharts-xAxis, .recharts-yAxis, .recharts-cartesian-grid')).toBeNull()
    expect([...host.querySelectorAll('.recharts-area-curve')].map((line) => line.getAttribute('stroke'))).toEqual([
      'var(--chart-1)',
      'var(--chart-3)',
    ])
    expect(host.querySelectorAll('linearGradient')).toHaveLength(2)
    expectNetworkBaseline(host, false)
    const buttons = workload.querySelectorAll('button')
    expect(buttons).toHaveLength(4)
    expect([...buttons[0].querySelectorAll<HTMLElement>('span[style]')].map((bar) => bar.style.flexGrow)).toEqual([
      '12',
      '1',
      '3',
    ])
    expect(
      [...buttons[0].querySelectorAll('strong')].map((el) => [el.previousElementSibling?.textContent, el.textContent])
    ).toEqual([
      ['Running', '12'],
      ['Paused', '1'],
      ['Stopped', '3'],
    ])
    expect(buttons[1].textContent).toContain('5')
    expect(buttons[2].querySelector('strong')?.textContent).toBe('18')
    expect(buttons[2].textContent).toContain('2 KiB')
    expect(buttons[3].querySelector('strong')?.textContent).toBe('7')
    expect(buttons[3].textContent).toContain('1 KiB')
    expect(disk.textContent).toContain(i18n.t('ui.dashboard.reclaimable') + ' 1 KiB')
    expect(disk.querySelector<HTMLButtonElement>('tbody tr:last-child button')?.disabled).toBe(true)
    expect(engine.textContent).not.toContain('16 GiB')
    expect(engine.textContent).toContain('json-file')
    expect(engine.textContent).toContain('runc')
    expect(engine.textContent).toContain('systemd v2')
    expect(engine.textContent).not.toContain('Engine notice')
    const [details, settings] = engine.querySelectorAll('button')
    expect(details.textContent).toBe(i18n.t('ui.engineDetails.details'))
    expect(settings.textContent).toBe(i18n.t('ui.nav.engine'))
    act(() => settings.click())
    expect(location.pathname).toBe('/env/lab%2F1/engine')
  } finally {
    close()
  }
})

it('shows searchable engine details and copies the complete JSON on a read-only environment', async () => {
  stubChartSize()
  const info = {
    ...summary.info,
    debug: false,
    containers_running_percent: 75,
    network_plugins: ['bridge', 'overlay'],
    firewall_info: [],
    http_proxy: '',
  }
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  vi.spyOn(toast, 'success').mockReturnValue('copied')
  const { node, close } = mountDashboard({ ...summary, info }, false, false)
  try {
    const details = [...node.querySelectorAll('button')].find(
      (b) => b.textContent === i18n.t('ui.engineDetails.details')
    )!
    await act(async () => details.click())
    const dialog = document.querySelector('[role=dialog]')!
    const getValue = (key: string) => dialog.querySelector('dt[title="' + key + '"]')?.nextElementSibling?.textContent
    for (const key of Object.keys(info)) expect(getValue(key), key).toBeDefined()
    expect(getValue('network_plugins')).toBe('bridge\noverlay')
    expect(getValue('firewall_info')).toBe('—')
    expect(getValue('containers_running_percent')).toBe('75.00%')
    expect(getValue('debug')).toBe('false')
    expect(getValue('warning_details')).toBe('Engine notice')
    const input = dialog.querySelector('input')!
    for (const query of ['network_plugins', 'overlay']) {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(getValue('network_plugins')).toContain('overlay')
      expect(getValue('server_version')).toBeUndefined()
    }
    const copy = [...dialog.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === i18n.t('ui.common.copyJson')
    )!
    await act(async () => copy.click())
    expect(JSON.parse(writeText.mock.calls[0][0])).toEqual(info)
  } finally {
    close()
  }
})

it('copies the full Docker data directory even when the visible path is truncated', async () => {
  const path = '/mnt/' + 'storage/'.repeat(10) + 'docker'
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const copied = vi.spyOn(toast, 'success').mockReturnValue('copied')
  const { node, close } = mountDashboard({ ...summary, info: { ...summary.info, docker_root_dir: path } }, false, false)
  try {
    const button = node.querySelector<HTMLButtonElement>(
      'button[aria-label="' + i18n.t('ui.overview.copyDirectory') + '"]'
    )!
    expect(button.title).toBe(path)
    await act(async () => button.click())
    expect(writeText).toHaveBeenCalledWith(path)
    expect(copied).toHaveBeenCalledWith(i18n.t('ui.overview.directoryCopied'))
  } finally {
    close()
  }
})

it('balances Docker-only hosts, shows capacity, and omits unavailable actions and empty status segments', () => {
  const { node, close } = mountDashboard(
    {
      ...summary,
      info: {
        ...summary.info,
        docker_root_dir: '',
        cgroup_version: '',
        kernel_version: '',
        containers_running: '0',
        containers_paused: '0',
        containers_stopped: '0',
        warning_details: [],
      },
      problem_count: 0,
    },
    false,
    false
  )
  try {
    const header = node.querySelector('header')!
    expect([...header.querySelectorAll('p span:not([aria-hidden])')].map((el) => el.textContent)).toEqual([
      'Linux',
      'arm64',
    ])
    expect(header.textContent).not.toContain(i18n.t('ui.dashboard.uptime'))
    expect(header.textContent).not.toContain(i18n.t('ui.dashboard.load'))
    expect(node.querySelector('[role=status]')).toBeNull()
    const cards = node.querySelectorAll('section')
    expect(cards).toHaveLength(3)
    const [workload, engine, disk] = cards
    expect(workload.classList.contains('xl:col-span-6')).toBe(true)
    expect(engine.classList.contains('xl:col-span-6')).toBe(true)
    expect(disk.classList.contains('xl:col-span-12')).toBe(true)
    expect(workload.querySelector('button span[style]')).toBeNull()
    expect(workload.textContent).not.toContain(i18n.t('ui.nav.stacks'))
    expect([...workload.querySelector('button')!.querySelectorAll('strong')].map((el) => el.textContent)).toEqual([
      '0',
      '0',
      '0',
    ])
    expect([...engine.querySelectorAll('dd')].map((el) => el.textContent)).toEqual(
      expect.arrayContaining(['8', '16 GiB', 'systemd'])
    )
    expect([...engine.querySelectorAll('button')].map((button) => button.textContent)).toEqual([
      i18n.t('ui.engineDetails.details'),
    ])
    expect(disk.querySelectorAll('tbody tr')).toHaveLength(4)
  } finally {
    close()
  }
})

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

const visibleError = '[data-slot=dashboard-error][role=status]'

it('masks failed cards independently, keeps cached values and releases each card on recovery', async () => {
  stubChartSize()
  vi.useFakeTimers()
  const client = createQueryClient()
  const host = vi.spyOn(commands, 'getHostMetrics').mockResolvedValue(metrics)
  const systemDisk = vi.spyOn(commands, 'getHostDiskUsage').mockResolvedValue(hostDisk)
  const space = vi.spyOn(commands, 'getDockerDiskUsage').mockResolvedValue(usage)
  const workload = vi.spyOn(commands, 'getDashboardSummary').mockResolvedValue(summary)
  const { node, close } = mount(<EnvironmentOverview envId="dev" canMonitorHost canConfigureEngine />, client)
  try {
    await advance(10)
    await act(async () => vi.dynamicImportSettled())
    const cards = [...node.querySelectorAll('section')]
    const refresh = async () => {
      await act(async () => node.querySelector<HTMLButtonElement>('header button')!.click())
      await advance(10)
    }
    function expectBlocked(...indices: number[]) {
      expect(node.querySelector('[role=alert]')).toBeNull()
      expect(node.querySelectorAll('section')).toHaveLength(4)
      cards.forEach((card, i) => {
        expect(card.isConnected).toBe(true)
        expect(card.querySelector('[inert]') !== null).toBe(indices.includes(i))
        expect(card.querySelector(visibleError) !== null).toBe(indices.includes(i))
        expect(card.querySelector('[data-slot=dashboard-error] button')).toBeNull()
      })
    }
    expectBlocked()
    host.mockRejectedValueOnce({ code: 'environment.metrics_timeout', kind: 'timeout', detail: 'SSH 192.0.2.4:22' })
    space.mockRejectedValueOnce(new Error('disk offline'))
    await refresh()
    expectBlocked(2)
    expect(cards[0].textContent).toContain('50.0%')
    host.mockRejectedValueOnce({ code: 'environment.metrics_timeout', kind: 'timeout', detail: 'SSH 192.0.2.4:22' })
    space.mockRejectedValueOnce(new Error('disk offline'))
    await refresh()
    expectBlocked(0, 2)
    expect(cards[0].querySelector(visibleError)?.textContent).toContain(
      i18n.t('backend.errors.environment.metrics_timeout.message')
    )
    expect(cards[0].querySelector(visibleError + ' .font-mono')?.textContent).toBe('SSH 192.0.2.4:22')
    expect(cards[0].textContent).not.toContain('50.0%')
    expect(cards[2].querySelectorAll('tbody tr')).toHaveLength(4)
    expect(cards[1].textContent).toContain('2 KiB')
    act(() => cards[2].querySelector('button')!.click())
    expect(location.search).toBe('')
    host.mockRejectedValueOnce({ code: 'ssh.auth_incomplete', kind: 'auth', params: {}, detail: null })
    await refresh()
    const sshDetail = cards[0].querySelector(visibleError)?.textContent ?? ''
    expect(sshDetail).toContain(i18n.t('backend.errors.ssh.auth_incomplete.action'))
    expect(sshDetail).not.toContain('ssh.auth_incomplete')

    host.mockRejectedValueOnce({
      code: 'ssh.connect_timeout',
      kind: 'timeout',
      params: { host: '192.0.2.4', port: '22' },
      detail: 'deadline has elapsed',
    })
    await refresh()
    expect(cards[0].querySelector(visibleError + ' .font-mono')?.textContent).toBe(
      i18n.t('ui.dashboard.sshTimeout', { endpoint: '192.0.2.4:22' })
    )

    systemDisk.mockRejectedValueOnce(new Error('root disk offline'))
    space.mockRejectedValueOnce(new Error('disk offline'))
    workload.mockRejectedValueOnce(new Error('summary offline'))
    vi.mocked(commands.getDockerInfo).mockRejectedValueOnce(new Error('engine offline'))
    await refresh()
    expectBlocked(1, 2, 3)
    expect(cards[0].textContent).toContain('75.0%')
    expect(cards[1].textContent).toContain('12')
    expect(cards[3].textContent).toContain('28.1.0')
    expect(node.querySelector('h1')?.textContent).toBe('lab-host')
    const settings = cards[3].querySelectorAll('button')[1]
    act(() => settings.click())
    expect(location.pathname).toBe('/')
    workload.mockRejectedValueOnce(new Error('summary offline'))
    await refresh()
    expectBlocked(1)
    vi.mocked(commands.getDockerInfo).mockRejectedValueOnce(new Error('engine offline'))
    await refresh()
    expectBlocked(3)
    await refresh()
    expectBlocked()
    act(() => settings.click())
    expect(location.pathname).toBe('/env/dev/engine')
  } finally {
    close()
  }
})

it('keeps the cold grid covered during pending retries until data arrives', async () => {
  vi.useFakeTimers()
  const offline = new Error('offline')
  vi.mocked(commands.checkDockerAccess).mockRejectedValueOnce(offline)
  vi.spyOn(commands, 'getHostMetrics').mockRejectedValue(offline)
  vi.spyOn(commands, 'getHostDiskUsage').mockRejectedValue(offline)
  vi.spyOn(commands, 'getDashboardSummary').mockRejectedValue(offline)
  let resolveUsage!: (data: DockerDiskUsage) => void
  vi.spyOn(commands, 'getDockerDiskUsage')
    .mockRejectedValueOnce(offline)
    .mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUsage = resolve
        })
    )
  const { node, close } = mount(<EnvironmentOverview envId="dev" canMonitorHost />)
  try {
    const cards = [...node.querySelectorAll('section')]
    await advance(10)
    await act(async () => vi.dynamicImportSettled())
    expect(node.querySelectorAll(visibleError)).toHaveLength(4)
    expect(node.querySelector('[data-slot=loading-state]')).toBeNull()
    expect(node.querySelector('[role=alert]')).toBeNull()
    for (const card of cards) expect(card.isConnected).toBe(true)
    await act(async () => node.querySelector<HTMLButtonElement>('header button')!.click())
    await advance(10)
    expect(node.querySelector('header button .animate-spin')).not.toBeNull()
    expect(cards[2].querySelector(visibleError)).not.toBeNull()
    expect(cards[2].querySelector('[data-slot=loading-state]')).toBeNull()
    expect(cards[3].querySelector(visibleError)).toBeNull()
    resolveUsage(usage)
    await advance(10)
    expect(node.querySelector('header .animate-spin')).toBeNull()
    expect(cards[2].querySelector(visibleError)).toBeNull()
    expect(cards[2].querySelectorAll('tbody tr')).toHaveLength(4)
  } finally {
    close()
  }
})

it('dismisses an open cleanup preview if the disk query fails and does not reopen it on recovery', async () => {
  stubChartSize()
  vi.useFakeTimers()
  const client = createQueryClient()
  vi.spyOn(commands, 'getDashboardSummary').mockResolvedValue(summary)
  const disk = vi.spyOn(commands, 'getDockerDiskUsage').mockResolvedValue(diskDetails.usage)
  const details = vi.spyOn(commands, 'getDockerDiskDetails').mockResolvedValue(diskDetails)
  const { node, close } = mount(<EnvironmentOverview envId="dev" canMonitorHost={false} />, client)
  try {
    await advance(10)
    await act(async () => node.querySelector<HTMLButtonElement>('tbody button')!.click())
    await advance(10)
    expect(document.querySelector('[role=dialog]')).not.toBeNull()
    disk.mockRejectedValueOnce(new Error('offline'))
    await act(async () => client.invalidateQueries({ queryKey: qk.dockerDiskUsage('dev') }))
    await advance(10)
    expect(document.querySelector('[role=dialog]')).toBeNull()
    expect(location.search).toBe('')
    client.setQueryData(qk.dockerDiskUsage('dev'), usage)
    await advance(10)
    expect(details).toHaveBeenCalledTimes(1)
  } finally {
    close()
  }
})

it('keeps cached values visible while pending disk queries settle independently', async () => {
  stubChartSize()
  vi.useFakeTimers()
  const client = createQueryClient()
  const pending = () => new Promise<never>(() => {})
  vi.spyOn(commands, 'getDashboardSummary').mockImplementation(pending)
  vi.spyOn(commands, 'getHostMetrics').mockResolvedValue(metrics)
  vi.spyOn(commands, 'getHostDiskUsage').mockImplementation(pending)
  vi.spyOn(commands, 'getDockerDiskUsage').mockImplementation(pending)
  client.setQueryData(qk.dockerAccess('dev'), summary.info)
  const { node, close } = mount(<EnvironmentOverview envId="dev" canMonitorHost />, client)
  try {
    await advance(10)
    await act(async () => vi.dynamicImportSettled())
    const [host, workload, disk, engine] = node.querySelectorAll('section')
    const loading = '[data-slot=loading-state]'
    expect(host.textContent).toContain('50.0%')
    expect(host.querySelector(loading)).toBeNull()
    expect(host.querySelector('dl > div:last-child dt + dd')?.textContent).toBe('—')
    expect(workload.querySelector(loading)).toBeNull()
    expect(workload.querySelectorAll('button')[2].textContent).toContain('18')
    expect(disk.querySelector(loading)).not.toBeNull()
    expect(engine.querySelector(loading)).toBeNull()
    client.setQueryData(qk.hostDiskUsage('dev'), hostDisk)
    await advance(10)
    expect(host.textContent).toContain('75.0%')
    expect(host.querySelector(loading)).toBeNull()
    expect(disk.querySelector(loading)).not.toBeNull()
    client.setQueryData(qk.dockerDiskUsage('dev'), usage)
    await advance(10)
    expect(disk.querySelectorAll('tbody tr')).toHaveLength(4)
    expect(disk.querySelector(loading)).toBeNull()
    expect(disk.querySelector('tbody tr:last-child td:nth-child(4)')?.textContent).toBe('0')
    expect(workload.querySelector(loading)).toBeNull()
    expect(workload.querySelectorAll('button')[1].querySelector('strong')?.textContent).toBe('—')
  } finally {
    close()
  }
})

it('polls only the live sample at 2s, keeps slow reads independent and pauses when hidden', async () => {
  stubChartSize()
  vi.useFakeTimers()
  const host = vi.spyOn(commands, 'getHostMetrics').mockResolvedValue(metrics)
  const disk = vi.spyOn(commands, 'getHostDiskUsage').mockResolvedValue(hostDisk)
  const docker = vi.spyOn(commands, 'getDockerDiskUsage').mockResolvedValue(usage)
  const info = vi.spyOn(commands, 'getDashboardSummary').mockResolvedValue(summary)
  const client = createQueryClient()
  const { node, close } = mount(<EnvironmentOverview envId="dev" canMonitorHost />, client)
  const counts = () => [host, disk, info, docker].map((fn) => fn.mock.calls.length)
  try {
    await advance(0)
    expect(counts()).toEqual([1, 1, 1, 1])
    await advance(2_000)
    expect(counts()).toEqual([2, 1, 1, 1])
    await advance(28_000)
    expect(counts()).toEqual([16, 2, 2, 1])
    await advance(30_000)
    expect(counts()).toEqual([31, 3, 3, 2])
    await act(async () => {
      await client.invalidateQueries({ queryKey: qk.dashboard('dev') })
    })
    expect(counts()).toEqual([31, 3, 4, 2])
    await act(async () => node.querySelector<HTMLButtonElement>('header button')!.click())
    expect(counts()).toEqual([32, 4, 5, 3])
    focusManager.setFocused(false)
    await advance(62_000)
    expect(counts()).toEqual([32, 4, 5, 3])
    await act(async () => focusManager.setFocused(true))
    expect(counts()).toEqual([33, 5, 6, 4])
  } finally {
    close()
  }
})

it('backs off after unavailable host readings, then resumes at 2s without showing a false CPU zero', async () => {
  stubChartSize()
  vi.useFakeTimers()
  const first = {
    ...metrics,
    awaiting_delta: true,
    cpu_percent: null,
    interfaces: [
      { ...metrics.interfaces[1], history: [{ sampled_at: 1700000000, rx_per_sec: null, tx_per_sec: null }] },
    ],
  }
  const host = vi
    .spyOn(commands, 'getHostMetrics')
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(first)
    .mockResolvedValue(metrics)
  vi.spyOn(commands, 'getHostDiskUsage').mockResolvedValue(hostDisk)
  vi.spyOn(commands, 'getDockerDiskUsage').mockResolvedValue(usage)
  vi.spyOn(commands, 'getDashboardSummary').mockResolvedValue(summary)
  const { node, close } = mount(<EnvironmentOverview envId="dev" canMonitorHost />)
  const cpu = () => [...node.querySelectorAll('section dt')].find((dt) => dt.textContent === 'CPU')?.nextElementSibling
  try {
    await advance(59_999)
    expect(host).toHaveBeenCalledTimes(2)
    expect(node.querySelector(visibleError)?.textContent).toContain('offline')
    expect(node.querySelector('[role=alert]')).toBeNull()
    await advance(100)
    await act(async () => vi.dynamicImportSettled())
    expect(host).toHaveBeenCalledTimes(3)
    expect(node.querySelector(visibleError)).toBeNull()
    expect(cpu()?.textContent).toBe('—')
    expect(node.querySelector('[data-slot=loading-state]')).toBeNull()
    const speeds = () => [...node.querySelector('section')!.querySelectorAll('strong')].map((el) => el.textContent)
    expect(speeds()).toEqual(['—', '—'])
    expectNetworkBaseline(node, true)
    await advance(400)
    expect(host).toHaveBeenCalledTimes(3)
    await advance(10)
    expect(host).toHaveBeenCalledTimes(4)
    expect(cpu()?.textContent).toBe('12.5%')
    expect(speeds()).toEqual(['12.4 MB/s', '856 KB/s'])
    expect(node.querySelector('[data-slot=loading-state]')).toBeNull()
  } finally {
    close()
  }
})

it('keeps CPU and the selected interface through a new baseline without copying stale rates into the graph', async () => {
  stubChartSize()
  vi.useFakeTimers()
  const client = createQueryClient()
  client.setQueryData(qk.hostMetrics('dev'), metrics)
  client.removeQueries({ queryKey: qk.hostMetrics('dev') })
  await advance(15000)
  const baseline = {
    ...metrics,
    awaiting_delta: true,
    cpu_percent: null,
    mem_percent: 40,
    interfaces: [
      { ...metrics.interfaces[1], history: [{ sampled_at: 1700000017, rx_per_sec: null, tx_per_sec: null }] },
    ],
  }
  vi.spyOn(commands, 'getHostMetrics')
    .mockResolvedValueOnce(baseline)
    .mockResolvedValue({ ...metrics, cpu_percent: 0 })
  vi.spyOn(commands, 'getHostDiskUsage').mockResolvedValue(hostDisk)
  vi.spyOn(commands, 'getDockerDiskUsage').mockResolvedValue(usage)
  vi.spyOn(commands, 'getDashboardSummary').mockResolvedValue(summary)
  const { node, close } = mount(<EnvironmentOverview envId="dev" canMonitorHost />, client)
  try {
    await advance(10)
    await act(async () => vi.dynamicImportSettled())
    const card = node.querySelector('section')!
    expect(card.textContent).toContain('40.0%')
    expect(card.textContent).toContain('12.5%')
    expect(card.textContent).toContain('12.4 MB/s')
    expect(card.querySelector('dl div')?.getAttribute('title')).toContain('15')
    expectNetworkBaseline(node, true)
    await advance(500)
    expect(card.textContent).toContain('0.0%')
    expect(card.querySelector('dl div')?.hasAttribute('title')).toBe(false)
  } finally {
    close()
  }
})

it('skips a new sample while a previous one is pending and stops polling on unmount', async () => {
  vi.useFakeTimers()
  const host = vi.spyOn(commands, 'getHostMetrics').mockImplementation(() => new Promise(() => {}))
  vi.spyOn(commands, 'getHostDiskUsage').mockResolvedValue(hostDisk)
  vi.spyOn(commands, 'getDockerDiskUsage').mockResolvedValue(usage)
  const info = vi.spyOn(commands, 'getDashboardSummary').mockResolvedValue(summary)
  const { node, close } = mount(<EnvironmentOverview envId="dev" canMonitorHost />)
  try {
    await advance(6000)
    expect(host).toHaveBeenCalledTimes(1)
    expect(node.querySelector('h1')?.textContent).toBe('lab-host')
    expect(node.querySelector('tbody tr')).not.toBeNull()
  } finally {
    close()
  }
  await vi.advanceTimersByTimeAsync(60_000)
  expect(host).toHaveBeenCalledTimes(1)
  expect(info).toHaveBeenCalledTimes(1)
})

it('recovers Docker disk usage by polling without an inline retry or alert', async () => {
  vi.useFakeTimers()
  const info = vi.spyOn(commands, 'getDashboardSummary').mockResolvedValue(summary)
  const disk = vi
    .spyOn(commands, 'getDockerDiskUsage')
    .mockRejectedValueOnce(new Error('disk unavailable'))
    .mockResolvedValue(usage)
  const { node, close } = mount(<EnvironmentOverview envId="dev" canMonitorHost={false} />)
  try {
    await advance(10)
    const overlay = node.querySelector(visibleError)!
    expect(overlay.textContent).toContain('disk unavailable')
    expect(overlay.querySelector('button')).toBeNull()
    expect(node.querySelector('[role=alert]')).toBeNull()
    expect(node.querySelector('h1')?.textContent).toBe('lab-host')
    await advance(60_000)
    expect(overlay.getAttribute('aria-hidden')).toBe('true')
    expect(node.querySelectorAll('tbody tr')).toHaveLength(4)
    expect(info).toHaveBeenCalledTimes(3)
    expect(disk).toHaveBeenCalledTimes(2)
  } finally {
    close()
  }
})

it('never starts host reads on Docker-only connections, including manual refresh', async () => {
  const host = vi.spyOn(commands, 'getHostMetrics')
  const disk = vi.spyOn(commands, 'getHostDiskUsage')
  const docker = vi.spyOn(commands, 'getDockerDiskUsage').mockResolvedValue(usage)
  const info = vi.spyOn(commands, 'getDashboardSummary').mockResolvedValue(summary)
  const { node, close } = mount(<EnvironmentOverview envId="tls" canMonitorHost={false} />)
  try {
    await act(async () => {})
    await act(async () => node.querySelector<HTMLButtonElement>('header button')!.click())
    expect(docker).toHaveBeenCalledTimes(2)
    expect(info).toHaveBeenCalledTimes(2)
    expect(host).not.toHaveBeenCalled()
    expect(disk).not.toHaveBeenCalled()
  } finally {
    close()
  }
})

it('remembers a manual interface per environment and falls back when it disappears', async () => {
  stubChartSize()
  const info = vi.spyOn(toast, 'info').mockReturnValue('notice')
  const show = (envId: string, interfaces = metrics.interfaces) =>
    mount(<HostNetwork envId={envId} interfaces={interfaces} />)
  const first = show('dev')
  try {
    await act(async () => first.node.querySelector('button')!.click())
    const wg = [...document.querySelectorAll<HTMLElement>('[role=menuitemradio]')].find((el) =>
      el.textContent?.includes('10.20.0.5')
    )
    expect(wg).toBeDefined()
    await act(async () => wg!.click())
    expect(first.node.querySelector('button')?.textContent).toBe('wg0')
    expect(first.node.textContent).toContain('0 B/s')
    expect(first.node.textContent).not.toContain('12.4 MB/s')
    first.close()
    const other = show('other')
    expect(other.node.querySelector('button')?.textContent).toBe('ens3')
    other.close()
    const pending = mount(<HostNetwork envId="dev" />)
    expect([...pending.node.querySelectorAll('strong')].map((el) => el.textContent)).toEqual(['—', '—'])
    expect(info).not.toHaveBeenCalled()
    pending.close()
    const again = show('dev')
    expect(again.node.querySelector('button')?.textContent).toBe('wg0')
    again.close()
    const missing = show('dev', [{ ...metrics.interfaces[1], is_default: false }])
    expect(missing.node.querySelector('button')).toBeNull()
    expect(missing.node.textContent).toContain('ens3')
    expect(missing.node.textContent).toContain('12.4 MB/s')
    expect(info).toHaveBeenCalledTimes(1)
    expect(info.mock.calls[0][0]).toContain('wg0')
    missing.close()
    const reset = show('dev')
    expect(reset.node.querySelector('button')?.textContent).toBe('ens3')
    reset.close()
  } finally {
    if (first.node.isConnected) first.close()
  }
})

it('asks for a choice with ambiguous routes and keeps unknown rates distinct from zero', () => {
  stubChartSize()
  const ambiguous = mount(
    <HostNetwork envId="test" interfaces={metrics.interfaces.map((net) => ({ ...net, is_default: false }))} />
  )
  expect(ambiguous.node.querySelector('button')?.textContent).toBe(i18n.t('ui.dashboard.selectInterface'))
  expect(ambiguous.node.textContent).not.toContain('B/s')
  ambiguous.close()
  for (const history of [[], metrics.interfaces[0].history.slice(0, 1)]) {
    const first = mount(<HostNetwork envId="test" interfaces={[{ ...metrics.interfaces[0], history }]} />)
    expect([...first.node.querySelectorAll('strong')].map((el) => el.textContent)).toEqual(['—', '—'])
    expectNetworkBaseline(first.node, true)
    first.close()
  }
  const empty = mount(<HostNetwork envId="test" interfaces={[]} />)
  expect(empty.node.textContent).toBe('')
  empty.close()
})
