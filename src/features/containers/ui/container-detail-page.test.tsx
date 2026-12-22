import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { it, expect, vi } from 'vitest'
import i18n from '@/app/i18n'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { commands, type ContainerDetail } from '@/types/app-bindings'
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

it('mounts the six container tabs on demand and masks sensitive overview values', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const id = '1234567890abcdef'
  client.setQueryData([...qk.containers('dev'), 'c1', 'detail'], { ...detail, id })
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const files = vi.spyOn(commands, 'listContainerFiles').mockResolvedValue([])
  const stats = vi.spyOn(commands, 'sampleContainerStatsHistory').mockResolvedValue([])
  const logs = vi.spyOn(commands, 'getContainerLogsStructured').mockResolvedValue([])
  function click(label: string) {
    const button = Array.from(node.querySelectorAll('button')).find((el) => el.textContent === label)
    expect(button).toBeDefined()
    return act(async () => button!.click())
  }
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ContainerDetailPage environment={environment} containerId="c1" />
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
    expect(node.querySelectorAll('[role=tab]')).toHaveLength(6)
    expect(node.textContent).toContain('LANG=en')
    expect(node.textContent).not.toContain('hide-me')
    await click(i18n.t('ui.workbench.reveal'))
    expect(node.textContent).toContain('hide-me')
    await click(i18n.t('ui.workbench.inspect'))
    expect(node.textContent).toContain(detail.raw_inspect_json)
    await click(i18n.t('ui.workbench.files'))
    expect(files).toHaveBeenCalledWith('dev', 'c1', '/')
    expect(node.textContent).toContain(i18n.t('ui.files.mkdir'))
    expect(stats).not.toHaveBeenCalled()
    expect(logs).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    client.clear()
    node.remove()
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
  const { SpecDialog } = await import('@/features/containers/ui/run-container/spec-dialog')
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <SpecDialog envId="dev" target={{ mode, containerId: 'c1' }} onClose={() => {}} />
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

it('uses the cached update and pulls before recreating from the original spec', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  client.setQueryData([...qk.containers('dev'), 'c1', 'detail'], detail)
  client.setQueryData(qk.imageUpdates('dev'), [{ image: 'docker.io/library/web:1', status: 'update_available' }])
  const spec = { name: 'api', image: 'web:1', restart_policy: 'always', env: ['A=b'] }
  vi.spyOn(commands, 'getContainerRecreateSpec').mockResolvedValue(spec)
  vi.spyOn(commands, 'getCachedImageUpdates').mockResolvedValue([])
  const check = vi.spyOn(commands, 'checkImageUpdates')
  const recreate = vi.spyOn(commands, 'recreateContainer').mockResolvedValue('new')
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ContainerDetailPage environment={environment} containerId="c1" />
        </QueryClientProvider>
      )
    )
    expect(node.textContent).toContain(i18n.t('ui.images.hasUpdate'))
    const action = Array.from(node.querySelectorAll('button')).find(
      (el) => el.textContent === i18n.t('ui.images.recreate')
    )
    await act(async () => action!.click())
    expect(check).not.toHaveBeenCalled()
    expect(recreate).toHaveBeenCalledWith('dev', 'c1', spec, true)
    expect(location.pathname).toBe('/env/dev/containers/new')
  } finally {
    act(() => root.unmount())
    client.clear()
    node.remove()
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
