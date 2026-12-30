import { discardTasks } from '@/features/tasks/model/tasks'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { it, expect, vi } from 'vitest'
import i18n from '@/app/i18n'
import { AppSettingsProvider } from '@/app/settings-provider'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { commands, type ContainerDetail } from '@/types/app-bindings'
import { Overview } from '@/features/containers/ui/container-overview'
import { ContainerDetailPage } from '@/features/containers/ui/container-detail-page'
import type { Environment } from '@/features/environments/model/environment-schema'

vi.mock('@/shared/components/code-viewer', () => ({ CodeViewer: ({ value }: { value: string }) => <pre>{value}</pre> }))
const environment: Environment = {
  id: 'dev',
  name: 'Dev',
  group_name: null,
  tags: [],
  created_at: '',
  updated_at: '',
  connection_revision: 0,
  host_os: null,
  capabilities: { host_shell: true, daemon_config: true, port_forward: false },
  connection: { kind: 'local', socket_path: null },
}
const detail: ContainerDetail = {
  id: 'c1',
  name: 'api',
  image: 'web:1',
  image_id: 'sha256:1',
  state: 'running',
  status: 'running',
  health_status: 'healthy',
  restart_count: 0,
  started_at: '',
  finished_at: '',
  created_at: '',
  platform: 'linux',
  stack: '',
  command: ['serve'],
  entrypoint: [],
  working_dir: '/',
  user: 'app',
  hostname: 'web',
  restart_policy: 'always',
  env: ['DB_PASSWORD=hide-me', 'LANG=en'],
  ports: [],
  mounts: [],
  networks: [],
  labels: {},
  cpu_shares: 0,
  cpu_quota_cores: 1,
  memory_mb: 128,
  privileged: false,
  tty: false,
  open_stdin: false,
  raw_inspect_json: '{"Id":"c1"}',
}

it('filters long overview lists independently without matching hidden values', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  const root = createRoot(node)
  const client = createQueryClient()
  const d = {
    ...detail,
    env: [...detail.env, ...Array.from({ length: 100 }, (_, i) => 'URL_' + i + '=service-' + i)],
    labels: Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['app.' + i, 'label-' + i])),
  }
  function search(section: Element, value: string) {
    const input = section.querySelector('input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Overview d={d} environment={environment} />
        </QueryClientProvider>
      )
    )
    const [env, labels] = Array.from(node.querySelectorAll('[role=region]'), (list) => list.closest('section')!)
    search(env, 'hide-me')
    expect(env.textContent).toContain(i18n.t('ui.common.noMatch'))
    expect(env.textContent).not.toContain('DB_PASSWORD')
    search(env, 'db_password')
    expect(env.textContent).toContain('DB_PASSWORD=••••••••')
    expect(env.textContent).not.toContain('hide-me')
    expect(labels.textContent).toContain('label-0')
    search(labels, 'LABEL-99')
    expect(labels.textContent).toContain('app.99')
    expect(labels.textContent).not.toContain('label-0')
    expect(env.textContent).toContain('DB_PASSWORD')
    search(env, 'service-99')
    expect(env.textContent).toContain('URL_99=service-99')
  } finally {
    act(() => root.unmount())
    client.clear()
    vi.unstubAllGlobals()
  }
})

it('mounts the six container tabs on demand and masks sensitive overview values', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const id = '1234567890abcdef'
  client.setQueryData([...qk.containers('dev'), 'c1', 'detail'], { ...detail, id })
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { languages: navigator.languages, platform: navigator.platform, clipboard: { writeText } })
  const files = vi
    .spyOn(commands, 'listFiles')
    .mockResolvedValue({ entries: [], identity: { env_id: 'dev', connection_revision: 0, resource: 'container:id' } })
  const points = [
    {
      sampled_at: 100,
      awaiting_delta: false,
      cpu_percent: 20,
      mem_used_bytes: 1500,
      mem_percent: 5,
      rx_per_sec: 1200,
      tx_per_sec: 0,
      blk_read_bytes: 12,
      blk_write_bytes: 18,
    },
  ]
  points.unshift({ ...points[0], sampled_at: 98, cpu_percent: 135 })
  let resolveStats!: (data: typeof points) => void
  const pending = new Promise<typeof points>((resolve) => {
    resolveStats = resolve
  })
  const stats = vi.spyOn(commands, 'getContainerStatsHistory').mockReturnValue(pending)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(640)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(175)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('recharts-responsive-container')
      ? new DOMRect(0, 0, 640, 175)
      : new DOMRect(0, 0, 24, 12)
  })
  const logs = vi.spyOn(commands, 'getContainerLogsStructured').mockResolvedValue({ lines: [], truncated: false })
  function click(label: string) {
    const button = Array.from(node.querySelectorAll('button')).find((el) => el.textContent === label)
    expect(button).toBeDefined()
    return act(async () => button!.click())
  }
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <AppSettingsProvider>
            <ContainerDetailPage environment={environment} containerId="c1" />
          </AppSettingsProvider>
        </QueryClientProvider>
      )
    )
    const hero = node.querySelector('header')!
    expect(hero.textContent).not.toContain(id.slice(0, 12))
    expect(hero.textContent).not.toContain(detail.image)
    expect(hero.querySelector('[data-slot=badge]')).toBeNull()
    expect(node.textContent).toContain(id.slice(0, 12))
    expect(node.textContent).not.toContain(id)
    await act(async () =>
      node.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('ui.containers.copyId')}"]`)!.click()
    )
    expect(writeText).toHaveBeenCalledWith(id)
    expect(node.querySelectorAll('[role=tab]')).toHaveLength(7)
    expect(node.textContent).toContain('LANG=en')
    expect(node.textContent).not.toContain('hide-me')
    await click(i18n.t('ui.workbench.reveal'))
    expect(node.textContent).toContain('hide-me')
    await click(i18n.t('ui.workbench.inspect'))
    expect(node.textContent).toContain(detail.raw_inspect_json)
    await click(i18n.t('ui.workbench.files'))
    expect(location.search).toBe('?tab=files')
    expect(files).toHaveBeenCalledWith('dev', { kind: 'container', id: 'c1' }, '/')
    const filter = node.querySelector<HTMLInputElement>('input[aria-label="' + i18n.t('ui.files.filter') + '"]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(filter, 'nginx')
      filter.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(node.textContent).toContain(i18n.t('ui.files.mkdir'))
    expect(stats).toHaveBeenCalledTimes(1)
    expect(stats).toHaveBeenCalledWith('dev', id)
    expect(node.querySelector('.recharts-surface')).toBeNull()
    expect(logs).not.toHaveBeenCalled()
    await click(i18n.t('ui.containers.stats'))
    await act(() => vi.dynamicImportSettled())
    expect(stats).toHaveBeenCalledTimes(1)
    const waiting = node.querySelector('[aria-busy="true"]')!
    expect([...waiting.querySelectorAll('strong')].map((el) => el.textContent)).toEqual(Array(7).fill('—'))
    expect(waiting.querySelectorAll('line[stroke^="var(--chart-"]')).toHaveLength(7)
    expect(waiting.textContent).not.toMatch(/\d\d:\d\d:\d\d/)
    await act(async () => {
      resolveStats(points)
      await pending
    })
    await vi.waitFor(() => expect(waiting.getAttribute('aria-busy')).toBe('false'))
    expect(node.textContent).toContain('128 MiB')
    expect(node.textContent).toContain('1.2 KB/s')
    expect(node.textContent).toContain('0 B/s')
    expect(node.textContent).toContain('12 B')
    expect(node.querySelectorAll('.recharts-area-curve')).toHaveLength(7)
    expect(node.querySelectorAll('linearGradient')).toHaveLength(7)
    const baselines = node.querySelectorAll('line[stroke^="var(--chart-"]')
    expect(baselines).toHaveLength(7)
    for (const line of baselines) {
      // The 175px chart reserves 24px for the time axis and 2px for the bottom margin.
      expect(line.getAttribute('y1')).toBe('149')
      expect(line.getAttribute('y2')).toBe('149')
    }
    const timeAxes = node.querySelectorAll('.recharts-xAxis-tick-labels')
    expect(timeAxes).toHaveLength(4)
    for (const axis of timeAxes) {
      expect(axis.textContent).toMatch(/\d\d:\d\d:\d\d/)
    }
    const axes = [...node.querySelectorAll('.recharts-yAxis-tick-labels')]
    const cpuTicks = [...axes[0].querySelectorAll('text')].map((tick) => parseFloat(tick.textContent ?? ''))
    expect(Math.max(...cpuTicks)).toBeGreaterThanOrEqual(135)
    expect(axes.map((axis) => axis.textContent)).toEqual([
      expect.stringContaining('%'),
      expect.stringContaining('KiB'),
      expect.stringContaining('100%'),
      expect.stringContaining('KB/s'),
      expect.stringMatching(/\sB/),
    ])
    for (const tick of node.querySelectorAll('.recharts-yAxis-tick-labels text')) {
      expect(tick.querySelectorAll('tspan')).toHaveLength(1)
    }
    await click(i18n.t('ui.workbench.inspect'))
    expect(client.getQueryData(qk.statsHistory('dev', id))).toEqual(points)
    expect(client.isFetching({ queryKey: qk.statsHistory('dev', id) })).toBe(0)
    const baseline = {
      ...points[1],
      sampled_at: 120,
      awaiting_delta: true,
      cpu_percent: null,
      rx_per_sec: null,
      tx_per_sec: null,
      blk_read_bytes: 42,
    }
    // A follow-up poll during chart rendering must see the same new baseline.
    stats.mockResolvedValue([baseline])
    client.setQueryData(qk.statsHistory('dev', id), [baseline])
    await click(i18n.t('ui.containers.stats'))
    expect(node.textContent).toContain('20.0%')
    expect(node.textContent).toContain('1.2 KB/s')
    expect(node.textContent).toContain('0 B/s')
    expect(node.textContent).toContain('42 B')
    expect(client.getQueryData(qk.statsHistory('dev', id))).toEqual([baseline])
    await click(i18n.t('ui.workbench.files'))
    expect(node.querySelector<HTMLInputElement>('input[aria-label="' + i18n.t('ui.files.filter') + '"]')?.value).toBe(
      'nginx'
    )
    await click(i18n.t('ui.workbench.overview'))
    expect(location.search).toBe('')
    expect(node.textContent).not.toContain('hide-me')
    expect(logs).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    client.clear()
    node.remove()
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('renders, filters and sorts container processes in the processes tab', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  client.setQueryData([...qk.containers('dev'), 'c1', 'detail'], detail)
  const top = vi.spyOn(commands, 'getContainerProcesses').mockResolvedValue({
    titles: ['USER', 'PID', '%CPU', '%MEM', 'RSS', 'STAT', 'COMMAND'],
    processes: [
      ['root', '1', '0.5', '1.2', '2048', 'Ss', '/usr/bin/node server.js'],
      ['app', '42', '64.2', '8.4', '16384', 'Rl', 'worker --queue=default'],
    ],
  })
  history.replaceState(null, '', '/env/dev/containers/c1?tab=processes')
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <AppSettingsProvider>
            <ContainerDetailPage environment={environment} containerId="c1" />
          </AppSettingsProvider>
        </QueryClientProvider>
      )
    )
    await vi.waitFor(() => expect(top).toHaveBeenCalledWith('dev', 'c1'))
    await vi.waitFor(() => expect(node.textContent).toContain('/usr/bin/node server.js'))
    expect(node.textContent).toContain('64.2%')
    expect(node.textContent).toContain('16 MiB')
    const cpuHeader = Array.from(node.querySelectorAll<HTMLButtonElement>('th button')).find(
      (b) => b.textContent === '%CPU'
    )!
    await act(async () => cpuHeader.click())
    const firstRowPid = node.querySelector('tbody tr td:nth-child(2)')?.textContent
    expect(firstRowPid).toBe('42')
    const search = node.querySelector<HTMLInputElement>(
      `input[placeholder="${i18n.t('ui.containers.searchProcesses')}"]`
    )!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'node')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(node.querySelectorAll('tbody tr')).toHaveLength(1)
    expect(node.textContent).not.toContain('worker --queue=default')
  } finally {
    act(() => root.unmount())
    client.clear()
    node.remove()
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it.each(['recreate', 'duplicate'] as const)('submits a prefilled %s and navigates to the returned ID', async (mode) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const search = new URLSearchParams({ from: '/env/dev/stacks/site?tab=services', tab: 'logs' })
  history.replaceState(
    null,
    '',
    '/env/dev/containers/c1/' + mode + '?' + new URLSearchParams({ from: '/env/dev/containers/c1?' + search })
  )
  const spec = {
    name: 'api',
    image: 'web:1',
    restart_policy: 'always',
    env: ['API_KEY=a=b'],
    command: ['echo', 'hello world'],
    user: 'app',
  }
  client.setQueryData(qk.images('dev'), [{ repository: 'web', tag: '1' }])
  client.setQueryData(qk.networks('dev'), [])
  const read = vi.spyOn(commands, 'getContainerRecreateSpec').mockResolvedValue(spec)
  const recreate = vi.spyOn(commands, 'recreateContainer').mockResolvedValue('replaced')
  const run = vi.spyOn(commands, 'runContainer').mockResolvedValue('copy')
  vi.spyOn(commands, 'listImages').mockResolvedValue([])
  const { default: RunContainerPage } = await import('@/features/containers/ui/run-container/run-container-page')
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <RunContainerPage envId="dev" editor={{ mode, containerId: 'c1' }} />
        </QueryClientProvider>
      )
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(read).toHaveBeenCalledWith('dev', 'c1')
    const name = mode === 'duplicate' ? 'api-copy' : 'api'
    expect(document.querySelector<HTMLInputElement>('#run-ctr-name')?.value).toBe(name)
    if (mode === 'recreate') await act(async () => document.querySelector<HTMLElement>('[role=switch]')!.click())
    await act(async () =>
      document.querySelector<HTMLButtonElement>('button[form="run-container-builder-form"]')!.click()
    )
    expect(location.search).toBe('?' + search)
    const match = expect.objectContaining({ ...spec, name })
    if (mode === 'recreate') {
      expect(recreate).toHaveBeenCalledWith('dev', 'c1', match, true)
      expect(run).not.toHaveBeenCalled()
      expect(location.pathname).toBe('/env/dev/containers/replaced')
    } else {
      expect(run).toHaveBeenCalledWith('dev', match)
      expect(recreate).not.toHaveBeenCalled()
      expect(location.pathname).toBe('/env/dev/containers/copy')
    }
  } finally {
    act(() => root.unmount())
    client.clear()
    node.remove()
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it.each([false, true])('confirms the cached update and reports recovery on failure (%s)', async (fail) => {
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  client.setQueryData([...qk.containers('dev'), 'c1', 'detail'], detail)
  client.setQueryData(qk.imageUpdates('dev'), [
    { image: 'docker.io/library/web:1', local_image_id: detail.image_id, status: 'update_available' },
  ])
  vi.spyOn(commands, 'getCachedImageUpdates').mockResolvedValue([])
  const search = new URLSearchParams({ from: '/env/dev/topology?node=c1&zoom=125' })
  history.replaceState(null, '', '/env/dev/containers/c1?' + search)
  const check = vi.spyOn(commands, 'startImageTask')
  client.setQueryData(qk.images('dev'), [{ id: detail.image_id, repository: 'web', tag: '1' }])
  const recreate = vi.spyOn(commands, 'updateContainer').mockImplementation(async (_, __, _localId, output) => {
    output.onmessage('pull')
    output.onmessage('stop')
    output.onmessage('create')
    if (fail) {
      output.onmessage('rollback')
      throw { kind: 'internal', code: 'internal.error', detail: 'failed to create', params: { rollback: 'restored' } }
    }
    output.onmessage('start')
    return 'new'
  })
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ContainerDetailPage environment={environment} containerId="c1" />
        </QueryClientProvider>
      )
    )
    const action = Array.from(node.querySelectorAll('button')).find(
      (el) => el.textContent === i18n.t('ui.images.recreate')
    )
    await act(async () => action!.click())
    expect(check).not.toHaveBeenCalled()
    expect(recreate).not.toHaveBeenCalled()
    const dialog = document.querySelector('[role=alertdialog]')!
    expect(dialog.textContent).toContain(i18n.t('ui.containers.updateStorage'))
    const confirm = Array.from(dialog.querySelectorAll('button')).find(
      (el) => el.textContent === i18n.t('ui.images.recreate')
    )!
    await act(async () => confirm.click())
    expect(recreate).toHaveBeenCalledWith('dev', 'c1', null, expect.anything())
    if (fail) {
      expect(document.body.textContent).toContain(i18n.t('ui.containers.restored'))
      expect(document.body.textContent).toContain('failed to create')
      expect(location.pathname).toBe('/env/dev/containers/c1')
    } else expect(location.pathname).toBe('/env/dev/containers/new')
    expect(location.search).toBe('?' + search)
  } finally {
    act(() => root.unmount())
    discardTasks('dev')
    client.clear()
    node.remove()
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it.each([true, false])('applies the local image through the correct owner (Compose %s)', async (compose) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const updated = vi.spyOn(commands, 'updateContainer').mockResolvedValue('new')
  const managed = {
    ...detail,
    stack: 'demo',
    labels: { 'com.docker.compose.project': 'demo', 'com.docker.compose.service': 'web' },
  }
  client.setQueryData([...qk.containers('dev'), 'c1', 'detail'], compose ? managed : detail)
  client.setQueryData(qk.stacks('dev'), [{ name: 'demo', id: 's1' }])
  client.setQueryData(qk.images('dev'), [{ id: 'sha256:2', repository: 'docker.io/library/web', tag: '1' }])
  client.setQueryData(qk.imageUpdates('dev'), [{ image: 'web:1', status: 'up_to_date' }])
  vi.spyOn(commands, 'getCachedImageUpdates').mockResolvedValue([])
  vi.spyOn(commands, 'listImages').mockResolvedValue([])
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ContainerDetailPage environment={environment} containerId="c1" />
        </QueryClientProvider>
      )
    )
    expect(node.textContent).toContain(i18n.t('ui.images.pending'))
    await act(async () =>
      node.querySelector<HTMLButtonElement>('button[aria-label="' + i18n.t('ui.images.apply') + '"]')!.click()
    )
    if (compose) {
      expect(location.pathname).toBe('/env/dev/stacks/s1')
      expect(new URLSearchParams(location.search).get('update')).toBe('web')
      expect(updated).not.toHaveBeenCalled()
    } else {
      const button = Array.from(document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')).find(
        (b) => b.textContent === i18n.t('ui.images.apply')
      )!
      await act(async () => button.click())
      expect(updated).toHaveBeenCalledWith('dev', 'c1', 'sha256:2', expect.anything())
    }
  } finally {
    act(() => root.unmount())
    discardTasks('dev')
    client.clear()
    node.remove()
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('keeps stopped containers offline and returns to the filtered list', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  history.replaceState(null, '', '/env/dev/containers/c1?state=stopped&q=api&tab=stats')
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const stopped = { ...detail, state: 'exited', health_status: '' }
  client.setQueryData([...qk.containers('dev'), 'c1', 'detail'], stopped)
  vi.spyOn(commands, 'getContainerDetail').mockResolvedValue(stopped)
  vi.spyOn(commands, 'getCachedImageUpdates').mockResolvedValue([])
  const stats = vi.spyOn(commands, 'getContainerStatsHistory')
  const button = (label: string) => node.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ContainerDetailPage environment={environment} containerId="c1" />
        </QueryClientProvider>
      )
    )
    expect(node.textContent).toContain(i18n.t('ui.workbench.requiresRunning'))
    expect(button(i18n.t('ui.containers.start'))?.disabled).toBe(false)
    expect(button(i18n.t('ui.containers.stop'))).toBeNull()
    expect(button(i18n.t('ui.containers.restart'))).toBeNull()
    expect(button(i18n.t('ui.common.moreActions'))?.disabled).toBe(false)
    await act(async () => button(i18n.t('ui.containers.terminal'))!.click())
    expect(node.textContent).toContain(i18n.t('ui.workbench.requiresRunning'))
    expect(stats).not.toHaveBeenCalled()
    await act(async () => button(i18n.t('ui.common.moreActions'))!.click())
    expect([...document.querySelectorAll('[role=menuitem]')].map((item) => item.textContent)).toEqual([
      i18n.t('ui.workbench.recreate'),
      i18n.t('ui.workbench.duplicate'),
      i18n.t('ui.common.delete'),
    ])
  } finally {
    act(() => root.unmount())
    node.remove()
    client.clear()
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
