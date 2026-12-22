import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { it, expect, vi, afterEach } from 'vitest'
import i18n from '@/app/i18n'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { commands, type DashboardSummary, type DockerEngineInfo } from '@/types/app-bindings'
import EnvironmentOverview from '@/features/engine/ui/environment-overview'
import { DiskUsage } from '@/features/engine/ui/disk-usage'
import { ProblemList } from '@/features/engine/ui/problem-list'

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

afterEach(() => {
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

const problem = {
  id: 'abc',
  name: 'web',
  image: 'web:1',
  state: 'running',
  status: 'Up (unhealthy)',
  stack: 'shop',
  health_status: 'unhealthy',
  restart_count: 3,
}

it('shows only present problems and routes restart, logs and detail to the right container', async () => {
  const empty = mount(<ProblemList envId="dev" items={[]} />)
  expect(empty.node.textContent).toBe('')
  empty.close()
  const restart = vi.spyOn(commands, 'restartContainer').mockResolvedValue(null)
  const { node, close } = mount(<ProblemList envId="dev" items={[problem]} />)
  const click = (text: string) =>
    act(async () =>
      Array.from(node.querySelectorAll('button'))
        .find((b) => b.textContent === text || b.getAttribute('aria-label') === text)!
        .click()
    )
  try {
    expect(node.textContent).toContain('web')
    await click(i18n.t('ui.dashboard.viewProblems'))
    expect(location.pathname + location.search).toBe('/env/dev/containers?state=problem')
    await act(async () => node.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!.click())
    expect(node.textContent).toContain('Up (unhealthy)')
    await click(i18n.t('ui.containers.restart'))
    expect(restart).toHaveBeenCalledWith('dev', 'abc')
    await click(i18n.t('ui.containers.logs'))
    expect(location.pathname + location.search).toBe('/env/dev/containers/abc?tab=logs')
    await click('web')
    expect(location.pathname + location.search).toBe('/env/dev/containers/abc')
  } finally {
    close()
  }
})

it.each(['pruneUnusedImages', 'pruneStoppedContainers', 'pruneUnusedVolumes', 'pruneBuilderCache'] as const)(
  'confirms the selected category before calling %s',
  async (method) => {
    const methods = ['pruneUnusedImages', 'pruneStoppedContainers', 'pruneUnusedVolumes', 'pruneBuilderCache']
    const prune = vi.spyOn(commands, method).mockResolvedValue({ reclaimed: '1 B', deleted_count: 1 })
    const category = { size_bytes: 1, count: 1, reclaimable_bytes: 1 }
    const usage = {
      total_bytes: 4,
      total_reclaimable_bytes: 4,
      images: category,
      containers: category,
      volumes: category,
      build_cache: category,
    }
    const { node, close } = mount(<DiskUsage envId="dev" usage={usage} />)
    try {
      const clean = node.querySelectorAll<HTMLButtonElement>('tbody button')[methods.indexOf(method)]
      await act(async () => clean.click())
      expect(document.querySelector('[role=alertdialog]')?.textContent).toContain(clean.title)
      expect(prune).not.toHaveBeenCalled()
      await act(async () => document.querySelector<HTMLButtonElement>('[data-slot=alert-dialog-action]')!.click())
      expect(prune).toHaveBeenCalledWith('dev')
    } finally {
      close()
    }
  }
)

it('routes all four workload buttons within the active environment while metrics load', () => {
  vi.spyOn(commands, 'getDashboardSummary').mockImplementation(() => new Promise(() => {}))
  const { node, close } = mount(<EnvironmentOverview envId="lab/1" />)
  try {
    expect(node.querySelector('h1')?.textContent).toBe(i18n.t('ui.nav.dashboard'))
    expect(node.querySelector('[data-slot=loading-state] [role=status]')?.getAttribute('aria-label')).toBe(
      i18n.t('ui.overview.loadingHost')
    )
    const cards = node.querySelectorAll<HTMLButtonElement>('button:not(header button)')
    expect(cards).toHaveLength(4)
    for (const [index, section] of ['containers', 'stacks', 'images', 'volumes'].entries()) {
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
  host_metrics: {
    uptime_secs: 93780,
    load_avg: [0.4, 0.32, 0.165],
    cpu_percent: 12.5,
    mem_percent: 50,
    mem_used_bytes: 8 * 1024 ** 3,
    mem_total_bytes: 16 * 1024 ** 3,
    disk_percent: 75,
    disk_used_bytes: 30 * 1024 ** 3,
    disk_total_bytes: 40 * 1024 ** 3,
  },
  metrics_history: [10, 12.5].map((cpu_percent, index) => ({
    sampled_at: 1700000000 + index * 30,
    cpu_percent,
    mem_used_bytes: 8 * 1024 ** 3,
    mem_total_bytes: 16 * 1024 ** 3,
    mem_percent: 50,
  })),
  stack_count: 5,
  disk_usage: {
    total_bytes: 4096,
    total_reclaimable_bytes: 1024,
    images: { count: 18, size_bytes: 2048, reclaimable_bytes: 1024 },
    containers: { count: 16, size_bytes: 1024, reclaimable_bytes: 0 },
    volumes: { count: 7, size_bytes: 1024, reclaimable_bytes: 0 },
    build_cache: { count: 0, size_bytes: 0, reclaimable_bytes: 0 },
  },
  problem_containers: [problem],
}

function mountDashboard(data: DashboardSummary, canConfigureEngine = false) {
  const client = createQueryClient()
  client.setQueryData(qk.dashboard('lab/1'), data)
  vi.spyOn(commands, 'getDashboardSummary').mockImplementation(() => new Promise(() => {}))
  return mount(<EnvironmentOverview envId="lab/1" canConfigureEngine={canConfigureEngine} />, client)
}

it('shows host telemetry and attention above the asymmetric grid with an engine shortcut', async () => {
  // jsdom has no layout measurements for the responsive chart.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 210))
  const { node, close } = mountDashboard(summary, true)
  try {
    await act(async () => vi.dynamicImportSettled())
    const header = node.querySelector('header')!
    expect(header.querySelector('h1')?.textContent).toBe('lab-host')
    expect(header.textContent).toContain('Linux · arm64')
    expect([...header.querySelectorAll('dt')].map((el) => el.textContent)).toEqual([
      i18n.t('ui.dashboard.uptime'),
      i18n.t('ui.dashboard.load'),
    ])
    expect([...header.querySelectorAll('dd')].map((el) => el.textContent)).toEqual([
      i18n.t('ui.dashboard.duration', { days: 1, hours: 2, minutes: 3 }),
      '0.40/0.32/0.17',
    ])
    const banner = node.querySelector('[role=status]')!
    expect(header.nextElementSibling).toBe(banner)
    const cards = [...banner.nextElementSibling!.children]
    expect(cards).toHaveLength(4)
    cards.forEach((card, i) => {
      expect(card.classList.contains('xl:col-span-' + [8, 4, 7, 5][i])).toBe(true)
      expect(card.classList.contains('bg-card')).toBe(true)
    })
    const [host, workload, disk, engine] = cards
    expect(host.querySelectorAll('dt')).toHaveLength(3)
    expect(host.textContent).toContain(i18n.t('ui.dashboard.cores') + ' · 8')
    expect(host.textContent).toContain('8 GiB / 16 GiB')
    expect(host.textContent).toContain('30 GiB / 40 GiB')
    expect([...host.querySelectorAll<HTMLElement>('dd > div')].map((bar) => bar.style.width)).toEqual([
      '12.5%',
      '50%',
      '75%',
    ])
    expect(host.querySelector<HTMLElement>('.recharts-responsive-container')?.style.height).toBe('210px')
    expect([...host.querySelectorAll('.recharts-area-curve')].map((line) => line.getAttribute('stroke'))).toEqual([
      'var(--chart-1)',
      'var(--chart-2)',
    ])
    expect(host.querySelectorAll('linearGradient')).toHaveLength(2)
    const buttons = workload.querySelectorAll('button')
    expect(buttons).toHaveLength(4)
    expect([...buttons[0].querySelectorAll<HTMLElement>('span[style]')].map((bar) => bar.style.flexGrow)).toEqual([
      '12',
      '1',
      '3',
    ])
    expect(buttons[0].textContent).toContain('12 Running · 1 Paused · 3 Stopped')
    expect(buttons[1].textContent).toContain('5')
    expect(buttons[2].textContent).toContain('18· 2 KiB')
    expect(buttons[3].textContent).toContain('7· 1 KiB')
    expect(disk.textContent).toContain(i18n.t('ui.dashboard.reclaimable') + ' 1 KiB')
    expect(disk.querySelector<HTMLButtonElement>('tbody tr:last-child button')?.disabled).toBe(true)
    expect(engine.textContent).not.toContain('16 GiB')
    expect(engine.querySelector('details')?.open).toBe(false)
    expect(engine.querySelector('details')?.textContent).toContain('Engine notice')
    const settings = engine.querySelector('button')!
    expect(settings.textContent).toBe(i18n.t('ui.nav.engine'))
    act(() => settings.click())
    expect(location.pathname).toBe('/env/lab%2F1/engine')
  } finally {
    close()
  }
})

it('balances Docker-only hosts, shows capacity, and omits unavailable actions and empty status segments', () => {
  const { node, close } = mountDashboard({
    ...summary,
    info: {
      ...summary.info,
      containers_running: '0',
      containers_paused: '0',
      containers_stopped: '0',
      warning_details: [],
    },
    host_metrics: null,
    problem_containers: [],
  })
  try {
    const header = node.querySelector('header')!
    expect(header.textContent).toContain('Linux · arm64')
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
    expect(workload.textContent).toContain('0 Running · 0 Paused · 0 Stopped')
    expect(engine.textContent).toContain('8 · 16 GiB')
    expect(engine.querySelector('button, details')).toBeNull()
    expect(disk.querySelectorAll('tbody tr')).toHaveLength(4)
  } finally {
    close()
  }
})
