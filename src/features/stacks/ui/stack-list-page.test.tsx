import { discardTasks } from '@/features/tasks/model/tasks'
import { openFilter } from '@/shared/components/__tests__/filter-select-helpers'
import { openUrl } from '@tauri-apps/plugin-opener'
import { AppRouter } from '@/shared/components/app-router'
import { appLocation } from '@/shared/lib/app-router'
import { useLocation } from 'wouter'
import { act, StrictMode, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import i18n from '@/app/i18n'
import * as clipboard from '@/shared/lib/clipboard'
import * as dialogs from '@/shared/lib/file-dialogs'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import {
  commands,
  events,
  type FormField,
  type StackSummary,
  type DeploymentFrame,
  type AppError,
  type StackDetail,
} from '@/types/app-bindings'
import { StackListPage } from '@/features/stacks/ui/stack-list-page'
import { StackDetailPage } from '@/features/stacks/ui/stack-detail-page'
import { actionLabels } from '@/features/activity/ui/activity-labels'
import { DeleteStackDialog } from '@/features/stacks/ui/delete-stack-dialog'
import { AppDetailDialog } from '@/features/appstore/ui/app-detail-dialog'
import type { Environment } from '@/features/environments/model/environment-schema'

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }))
vi.mock('@/features/stacks/ui/stack-diff', () => ({
  default: ({ original, modified }: { original: string; modified: string }) => (
    <div data-testid="diff">
      {original} → {modified}
    </div>
  ),
}))
vi.mock('@/shared/components/code-viewer', () => ({
  CodeViewer: ({ value, onChange }: { value: string; onChange?: (value: string) => void }) => (
    <input aria-label="yaml" value={value} onChange={(event) => onChange?.(event.target.value)} />
  ),
}))

const env: Environment = {
  id: 'dev',
  name: 'Development',
  group_name: null,
  tags: [],
  created_at: '',
  updated_at: '',
  connection_revision: 0,
  host_os: null,
  capabilities: { host_shell: true, daemon_config: true, port_forward: false },
  connection: { kind: 'local', socket_path: null },
}
const stack: StackSummary = {
  environment_id: env.id,
  id: 's1',
  name: 'website',
  working_dir: '/srv/site',
  compose_file: 'compose.yaml',
  source_type: 'manual',
  status: 'running',
  running_containers: 2,
  total_containers: 2,
  ports: ['0.0.0.0:8080->80/tcp'],
  source_meta: null,
  created_at: '',
  updated_at: '2026-01-01T00:00:00Z',
}
const detail: StackDetail = {
  summary: stack,
  containers: [],
  container_services: {},
  services: ['web'],
  missing_env_vars: [],
  compose_yaml: 'services: {}',
  env_vars: [{ key: 'TOKEN', value: 'abc', secret: true }],
}
const serviceContainer = {
  id: 'a',
  name: 'blue',
  stack: stack.name,
  image: 'web:1',
  ip: '',
  ports: '',
  volumes: [],
  status: '',
  created_at: '',
  created_ago: '',
  state: 'running',
}
const external = {
  project_name: 'legacy',
  working_dir: '/srv/legacy',
  compose_file: 'custom.yml',
  running_containers: 1,
  total_containers: 2,
  services: ['cache', 'db'],
}
const client = createQueryClient()
let root: Root
function render(page: ReactNode) {
  act(() => root.render(<QueryClientProvider client={client}>{page}</QueryClientProvider>))
}
function button(text: string) {
  const buttons = Array.from(document.querySelectorAll('button'))
  const found =
    buttons.find((el) => el.getAttribute('aria-label') === text || el.textContent === text) ??
    buttons.find((el) => el.textContent?.startsWith(text))
  if (!found) throw new Error('Missing button ' + text)
  return found
}
async function click(label: string) {
  await act(async () => button(label).click())
}
async function clickMenuItem(label: string) {
  await click(i18n.t('ui.common.moreActions'))
  const item = Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).find(
    (el) => el.textContent === label
  )
  if (!item) throw new Error('Missing menuitem ' + label)
  await act(async () => item.click())
}
function rowActions(name: string) {
  return document.querySelector<HTMLElement>('[role=group][aria-label="' + name + '"]')!
}
async function openRowMenu(name: string) {
  const trigger = rowActions(name).querySelector<HTMLButtonElement>(
    'button[aria-label="' + i18n.t('ui.common.moreActions') + '"]'
  )!
  await act(async () => trigger.click())
  return Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]'))
}
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
}
function input(element: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const failure: AppError = {
  code: 'environment.command_failed',
  kind: 'unavailable',
  params: { status: '1' },
  detail: 'compose failed',
  retryable: true,
}
function stream(...initial: DeploymentFrame[]) {
  let emit!: (frame: DeploymentFrame) => void
  const deploy = vi.spyOn(commands, 'startDeployment').mockImplementation(async (_, __, channel) => {
    emit = (frame) => channel.onmessage(frame)
    initial.forEach(emit)
    return 'job'
  })
  return { deploy, emit: (frame: DeploymentFrame) => emit(frame) }
}
function installed(id = stack.id) {
  return stream({ type: 'registered', payload: id }, { type: 'done', payload: null }).deploy
}
beforeEach(() => {
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  vi.spyOn(commands, 'checkStackDrift').mockResolvedValue({
    compose_drifted: false,
    env_drifted: false,
    compose_exists: true,
  })
  vi.spyOn(commands, 'cancelDeployment').mockResolvedValue(null)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  root = createRoot(node)
  vi.spyOn(commands, 'listImages').mockResolvedValue([])
  vi.spyOn(commands, 'listContainers').mockResolvedValue([])
  vi.spyOn(commands, 'getCachedImageUpdates').mockResolvedValue([])
  vi.spyOn(commands, 'listStacks').mockResolvedValue([stack])
  vi.spyOn(commands, 'discoverExternalStacks').mockResolvedValue([external])
  client.setQueryData(qk.stacks(env.id), [stack])
  client.setQueryData(qk.externalStacks(env.id), [external])
})
afterEach(() => {
  act(() => root.unmount())
  discardTasks('dev')
  discardTasks('remote')
  client.clear()
  document.body.replaceChildren()
  history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('groups all first-stack actions below the illustration without duplicating toolbar actions', async () => {
  client.setQueryData(qk.stacks(env.id), [])
  vi.mocked(commands.listStacks).mockResolvedValue([])
  render(<StackListPage environment={env} />)
  const empty = document.querySelector('h1')!.parentElement!
  expect(empty.querySelector('[aria-hidden=true] svg')).not.toBeNull()
  for (const label of [i18n.t('ui.stacks.create'), i18n.t('ui.stacks.discover'), i18n.t('ui.gitops.fromGit')]) {
    const actions = Array.from(document.querySelectorAll('button')).filter((b) => b.textContent?.startsWith(label))
    expect(actions).toHaveLength(1)
    expect(empty.contains(actions[0])).toBe(true)
  }
  await click(i18n.t('ui.stacks.discover'))
  expect(document.querySelector('[role=dialog]')?.textContent).toContain('legacy')
})

it('offers configuration-only stacks for adoption without invented service counts', async () => {
  const project = { ...external, services: [], running_containers: 0, total_containers: 0 }
  client.setQueryData(qk.externalStacks(env.id), [project])
  render(<StackListPage environment={env} />)
  await click(i18n.t('ui.stacks.discover'))
  const dialog = document.querySelector('[role=dialog]')!
  expect(dialog.textContent).toContain(i18n.t('ui.stacks.configOnly'))
  expect(dialog.querySelector('h4')).toBeNull()
  expect(dialog.querySelector('input')?.value).toBe(project.working_dir)
  expect(button(i18n.t('ui.stacks.adopt')).disabled).toBe(false)
})

it('renders managed stacks, lets the operator correct a discovered path and opens the adopted stack', async () => {
  const adopt = vi
    .spyOn(commands, 'adoptStack')
    .mockResolvedValue({ ...detail, summary: { ...stack, id: 's2', name: 'legacy' } })
  render(<StackListPage environment={env} />)
  expect(document.body.textContent).toContain('website')
  expect(document.body.textContent).toContain(i18n.t('ui.stacks.running'))
  expect(document.body.textContent).not.toContain('2/2')
  expect(button(stack.ports[0]).title).toContain('http://localhost:8080')
  expect(button(i18n.t('ui.stacks.discover')).textContent).toContain('1')
  await click(i18n.t('ui.stacks.discover'))
  const dialog = document.querySelector('[role=dialog]')!
  expect(dialog.textContent).toContain('legacy')
  expect(Array.from(dialog.querySelectorAll('li'), (item) => item.textContent)).toEqual(['cache', 'db'])
  const directory = dialog.querySelector('input')!
  expect(directory.value).toBe('/srv/legacy')
  input(directory, '/srv/fixed')
  await click(i18n.t('ui.stacks.adopt'))
  await settle()
  expect(adopt).toHaveBeenCalledWith('dev', {
    project_name: 'legacy',
    working_dir: '/srv/fixed',
    compose_file: 'custom.yml',
  })
  expect(location.pathname).toBe('/env/dev/stacks/s2')
})

it('keeps adoption drafts separate when switching projects and only submits the visible selection', async () => {
  const second = { ...external, project_name: 'metrics', working_dir: null, compose_file: null, services: ['grafana'] }
  client.setQueryData(qk.externalStacks(env.id), [external, second])
  const adopt = vi.spyOn(commands, 'adoptStack').mockResolvedValue(detail)
  render(<StackListPage environment={env} />)
  await click(i18n.t('ui.stacks.discover'))
  const dialog = document.querySelector('[role=dialog]')!
  const search = dialog.querySelector('input')!
  const directory = () => dialog.querySelector<HTMLInputElement>('input[required]')!
  const submit = button(i18n.t('ui.stacks.adopt'))
  input(directory(), '/srv/fixed')
  await click('metrics')
  expect(directory().value).toBe('')
  expect(submit.disabled).toBe(true)
  input(directory(), ' /srv/monitoring ')
  await click('legacy')
  expect(directory().value).toBe('/srv/fixed')
  input(search, 'not-found')
  expect(dialog.textContent).toContain(i18n.t('ui.common.noMatch'))
  expect(submit.disabled).toBe(true)
  input(search, 'GRAFANA')
  expect(dialog.querySelector('h3')?.textContent).toBe('metrics')
  input(search, '')
  expect(directory().value).toBe(' /srv/monitoring ')
  await click(i18n.t('ui.stacks.adopt'))
  await settle()
  expect(adopt).toHaveBeenCalledWith(env.id, {
    project_name: 'metrics',
    working_dir: '/srv/monitoring',
    compose_file: null,
  })
})

it('separates port numbers and opens additional published ports without navigating to the stack', async () => {
  const ports = ['0.0.0.0:8080->80/tcp', '127.0.0.1:5353->53/udp', '[::]:8443->443/tcp', '3306/tcp']
  client.setQueryData(qk.stacks(env.id), [{ ...stack, ports }])
  vi.mocked(openUrl).mockResolvedValue(undefined)
  render(<StackListPage environment={env} />)
  expect(button(ports[0]).querySelector('span + svg + span')?.textContent).toBe('80')
  expect(document.querySelector('article')?.textContent).toContain('53/udp')
  expect(document.querySelector('article')?.textContent).not.toContain('8443')
  await click('+2')
  expect(document.querySelector('[data-slot=popover-content]')?.textContent).toContain('3306/tcp')
  await click(ports[2])
  expect(openUrl).toHaveBeenCalledWith('https://localhost:8443')
  expect(location.pathname).toBe('/')
})

it.each([true, false])(
  'correlates early and live operation output and refreshes on completion (success=%s)',
  async (success) => {
    const { emit } = stream({ type: 'output', payload: 'first' })
    const detailKey = qk.stackDetail(env.id, stack.id)
    const otherKey = qk.stackDetail('remote', stack.id)
    client.setQueryData(detailKey, detail)
    client.setQueryData(otherKey, detail)
    render(<StackListPage environment={env} />)
    await click(i18n.t('ui.stacks.up'))
    act(() => emit({ type: 'output', payload: ' second' }))
    expect(document.querySelector('[role=log]')?.textContent).toBe('first second')
    act(() => {
      emit({ type: 'output', payload: '\n02738d953c6b Downloading 1MB/2MB\n' })
      emit({ type: 'output', payload: '02738d953c6b Pull complete\n' })
    })
    expect(document.querySelector('[role=log]')?.textContent).toBe('first second\n02738d953c6b Pull complete')
    expect(document.body.textContent).toContain(i18n.t('ui.stacks.inProgress'))
    expect(client.getQueryState(detailKey)?.isInvalidated).toBe(false)
    await act(async () => emit({ type: 'done', payload: success ? null : failure }))
    await settle()
    expect(document.body.textContent).toContain(i18n.t(success ? 'ui.stacks.success' : 'ui.stacks.failed'))
    expect(client.getQueryState(detailKey)?.isInvalidated).toBe(true)
    expect(client.getQueryState(otherKey)?.isInvalidated).toBe(false)
    expect(commands.listStacks).toHaveBeenCalledWith('dev')
    act(() => emit({ type: 'output', payload: 'too late' }))
    expect(document.body.textContent).not.toContain('too late')
  }
)

it('labels a build and deploy consistently in the deployment dialog and activity log', async () => {
  const { deploy } = stream()
  render(<StackListPage environment={env} />)
  await click(i18n.t('ui.common.moreActions'))
  const label = i18n.t('ui.stacks.buildUp')
  const item = Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).find(
    (el) => el.textContent === label
  )!
  await act(async () => item.click())
  expect(deploy.mock.calls[0][1]).toMatchObject({ kind: 'up', build: true })
  expect(document.querySelector('[role=dialog]')?.textContent).toContain(label)
  expect(actionLabels.get('build_up')).toBe('ui.stacks.buildUp')
})

it('checks only the distinct images of the selected stack and confirms before deployment', async () => {
  const web = {
    id: 'a',
    name: 'web-1',
    image: 'nginx',
    state: 'running',
    status: 'Up',
    stack: stack.name,
    ip: '',
    ports: '',
    created_at: '',
    created_ago: '',
    volumes: [],
  }
  const replicas = [web, { ...web, id: 'b', name: 'web-2', image: 'docker.io/library/nginx:latest' }]
  client.setQueryData(qk.containers(env.id), [...replicas, { ...web, id: 'c', stack: 'other', image: 'db' }])
  client.setQueryData(qk.imageUpdates(env.id), [])
  const checked = [{ image: 'nginx', status: 'update_available' as const, checked_at: '' }]
  vi.mocked(commands.getCachedImageUpdates).mockResolvedValue(checked)
  vi.spyOn(commands, 'getStackDetail').mockResolvedValue({
    ...detail,
    containers: replicas,
    container_services: { a: 'web', b: 'web' },
    services: ['web', 'worker'],
  })
  const check = vi.spyOn(commands, 'startImageTask').mockImplementation(async (_, __, output) => {
    output.onmessage({ type: 'checked', payload: checked })
    output.onmessage({ type: 'done' })
    return 'check'
  })
  const { deploy } = stream()
  render(<StackListPage environment={env} />)
  await clickMenuItem(i18n.t('ui.images.check'))
  await settle()
  expect(check.mock.calls[0][1]).toMatchObject({ kind: 'check', images: [expect.stringContaining('nginx')] })
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>('[role=dialog] button[aria-label="' + i18n.t('ui.common.close') + '"]')!
      .click()
  )
  await click(i18n.t('ui.stacks.pull'))
  await settle()
  const dialog = document.querySelector('[role=dialog]')!
  expect(dialog.textContent).toContain(i18n.t('ui.images.available'))
  expect(dialog.textContent).toContain(i18n.t('ui.stacks.noContainer'))
  await click(i18n.t('ui.common.cancel'))
  expect(deploy).not.toHaveBeenCalled()
  await click(i18n.t('ui.stacks.pull'))
  await settle()
  await act(async () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('[role=dialog] button'))
      .find((b) => b.textContent === i18n.t('ui.stacks.pull'))!
      .click()
  )
  expect(deploy.mock.calls[0][1]).toEqual({ kind: 'pull', stack_id: stack.id })
})

it('applies a locally updated service when one replica still uses the previous image', async () => {
  const { deploy } = stream()
  const web = {
    id: 'a',
    name: 'web-1',
    image: 'web',
    image_id: 'sha256:1',
    state: 'running',
    status: 'Up',
    stack: stack.name,
    ip: '',
    ports: '',
    volumes: [],
    created_at: '',
    created_ago: '',
  }
  const page = {
    ...detail,
    services: ['web', 'db'],
    containers: [web, { ...web, id: 'b', image_id: 'sha256:2' }],
    container_services: { a: 'web', b: 'web' },
  }
  client.setQueryData(qk.images(env.id), [{ id: 'sha256:2', repository: 'web', tag: 'latest' }])
  client.setQueryData(qk.stackDetail(env.id, stack.id), page)
  vi.spyOn(commands, 'getStackDetail').mockResolvedValue(page)
  history.replaceState(null, '', '/env/dev/stacks/s1?tab=services&update=web&container=a')
  render(<StackDetailPage envId={env.id} stackId={stack.id} />)
  await settle()
  const dialog = document.querySelector('[role=dialog]')!
  expect(dialog.textContent).toContain(i18n.t('ui.images.pending'))
  expect(dialog.querySelectorAll('tbody tr')).toHaveLength(1)
  await act(async () =>
    Array.from(dialog.querySelectorAll('button'))
      .find((b) => b.textContent === i18n.t('ui.images.apply'))!
      .click()
  )
  expect(deploy.mock.calls[0][1]).toEqual({ kind: 'apply_local', service: 'web', stack_id: 's1' })
})

it('confirms only the selected service and preserves its deployment scope', async () => {
  const { deploy } = stream()
  const page = { ...detail, services: ['web', 'db'] }
  client.setQueryData(qk.stackDetail(env.id, stack.id), page)
  vi.spyOn(commands, 'getStackDetail').mockResolvedValue(page)
  history.replaceState(null, '', '/env/dev/stacks/s1?tab=services')
  render(<StackDetailPage envId={env.id} stackId={stack.id} />)
  await settle()
  const items = await openRowMenu('web')
  expect(items.map((item) => item.textContent)).toEqual([i18n.t('ui.stacks.updateService'), i18n.t('ui.stacks.scale')])
  await act(async () => items[0].click())
  expect(deploy).not.toHaveBeenCalled()
  expect(document.querySelector('[role=dialog] tbody')?.textContent).not.toContain('db')
  await act(async () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('[role=dialog] button'))
      .find((b) => b.textContent === i18n.t('ui.stacks.updateService'))!
      .click()
  )
  expect(deploy.mock.calls[0][1]).toEqual({ kind: 'pull', stack_id: stack.id, service: 'web' })
})

it('confirms the target before forcing a stack recreation', async () => {
  const deploy = installed()
  render(<StackListPage environment={env} />)
  await clickMenuItem(i18n.t('ui.stacks.forceUp'))
  const dialog = document.querySelector('[role=alertdialog]')!
  expect(dialog.textContent).toContain(i18n.t('ui.stacks.confirmForceUp', { env: env.id, stack: stack.name }))
  expect(deploy).not.toHaveBeenCalled()
  await click(i18n.t('ui.stacks.forceUp'))
  expect(deploy.mock.calls[0][1]).toEqual({ kind: 'force_up', stack_id: stack.id })
})

it('keeps stack removal in the actions menu and opens the confirmation before deleting', async () => {
  const remove = vi.spyOn(commands, 'deleteStack')
  const down = vi.spyOn(commands, 'startDeployment')
  render(<StackListPage environment={env} />)
  expect(document.body.textContent).not.toContain(i18n.t('ui.stacks.down'))
  await click(i18n.t('ui.common.moreActions'))
  const items = Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]'))
  expect(items.map((item) => item.textContent)).toEqual([
    i18n.t('ui.containers.restart'),
    i18n.t('ui.stacks.pull'),
    i18n.t('ui.stacks.forceUp'),
    i18n.t('ui.stacks.build'),
    i18n.t('ui.stacks.buildUp'),
    i18n.t('ui.stacks.down'),
    i18n.t('ui.common.delete'),
  ])
  await act(async () => items[6].click())
  expect(document.querySelector('[role=dialog]')?.textContent).toContain(stack.name)
  expect(remove).not.toHaveBeenCalled()
  expect(down).not.toHaveBeenCalled()
})

it('lets the user delete only the record after host cleanup fails', async () => {
  const remove = vi
    .spyOn(commands, 'deleteStack')
    .mockRejectedValueOnce({ kind: 'permission', code: 'sftp.remove_failed' })
    .mockResolvedValueOnce(null)
  const deleted = vi.fn()
  render(<DeleteStackDialog stack={stack} onClose={vi.fn()} onDeleted={deleted} />)
  const [down, volumes, files] = document.querySelectorAll<HTMLElement>('[role=checkbox]')
  await act(async () => down.click())
  await act(async () => volumes.click())
  await act(async () => files.click())
  await click(i18n.t('ui.common.delete'))
  await settle()
  expect(remove).toHaveBeenCalledWith('dev', 's1', { down_first: true, remove_volumes: true, remove_files: true })
  expect(deleted).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain(i18n.t('ui.stacks.cleanupHint'))
  await act(async () => down.click())
  await act(async () => files.click())
  await click(i18n.t('ui.stacks.deleteRecordOnly'))
  await settle()
  expect(remove).toHaveBeenLastCalledWith('dev', 's1', {
    down_first: false,
    remove_volumes: false,
    remove_files: false,
  })
  expect(deleted).toHaveBeenCalledOnce()
})

function editStack() {
  client.setQueryData(qk.stackDetail('dev', 's1'), detail)
  client.setQueryData(qk.composeCli('dev'), { binary: 'docker compose', version: '2.20' })
  vi.spyOn(commands, 'getStackDetail').mockResolvedValue(detail)
  const update = vi
    .spyOn(commands, 'updateStack')
    .mockImplementation(async (_env, _id, config) => ({ ...detail, ...config }))
  return update
}

const changedYaml = 'services: {web: {image: nginx}}'
const yamlField = () => document.querySelector<HTMLInputElement>('[aria-label=yaml]')!
const saveAll = () => button(i18n.t('ui.stacks.saveAll'))

it('keeps container controls available when Compose is missing and rechecks it beside the warning', async () => {
  history.replaceState(null, '', '/env/dev/stacks/s1?tab=logs')
  const logs = vi.spyOn(commands, 'getStackLogs').mockResolvedValue('web | running')
  const partial = { ...stack, status: 'partial' as const, running_containers: 1, source_type: 'adopted' as const }
  const data = { ...detail, summary: partial }
  client.setQueryData(qk.stackDetail(env.id, stack.id), data)
  vi.spyOn(commands, 'getStackDetail').mockResolvedValue(data)
  const detect = vi
    .spyOn(commands, 'detectComposeCli')
    .mockRejectedValueOnce({ ...failure, code: 'stack.compose_cli_missing', detail: 'docker: command not found' })
    .mockResolvedValue({ binary: 'docker compose', version: '2.20' })
  render(<StackDetailPage envId={env.id} stackId={stack.id} />)
  await settle()
  const alert = document.querySelector('[role=alert]')!
  expect(alert.textContent).toContain(i18n.t('ui.stacks.composeMissing'))
  expect(alert.textContent).toContain('docker: command not found')
  expect(alert.contains(button(i18n.t('ui.stacks.recheckCompose')))).toBe(true)
  expect(logs).not.toHaveBeenCalled()
  expect(button(i18n.t('ui.common.moreActions')).disabled).toBe(false)
  expect(button(i18n.t('ui.stacks.up')).disabled).toBe(true)
  expect(button(i18n.t('ui.containers.restart')).disabled).toBe(true)
  expect(button(i18n.t('ui.containers.start')).disabled).toBe(false)
  expect(button(i18n.t('ui.containers.stop')).disabled).toBe(false)
  await click(i18n.t('ui.stacks.recheckCompose'))
  await settle()
  expect(detect).toHaveBeenCalledTimes(2)
  expect(logs).toHaveBeenCalledOnce()
  expect(document.querySelector('[role=alert]')).toBeNull()
  expect(button(i18n.t('ui.stacks.up')).disabled).toBe(false)
  expect(button(i18n.t('ui.containers.restart')).disabled).toBe(false)
})

it('distinguishes a failed Compose check from a missing CLI', async () => {
  client.setQueryData(qk.stackDetail(env.id, stack.id), detail)
  vi.spyOn(commands, 'detectComposeCli').mockRejectedValue(failure)
  render(<StackDetailPage envId={env.id} stackId={stack.id} />)
  await settle()
  const alert = document.querySelector('[role=alert]')!
  expect(alert.textContent).toContain(i18n.t('ui.stacks.composeCheckFailed'))
  expect(alert.textContent).not.toContain(i18n.t('ui.stacks.composeMissing'))
  expect(alert.textContent).toContain('compose failed')
  expect(button(i18n.t('ui.stacks.up')).disabled).toBe(false)
})

it('deploys both drafts together, streams progress and keeps secret metadata', async () => {
  const update = editStack()
  const { deploy, emit } = stream({ type: 'saved' })
  render(<StackDetailPage envId="dev" stackId="s1" />)
  const header = document.querySelector('header')!
  expect(header.textContent).toContain('/srv/site/compose.yaml')
  expect(header.contains(saveAll())).toBe(true)
  expect(saveAll().disabled).toBe(true)
  await click(i18n.t('ui.stacks.env'))
  expect(header.textContent).toContain('/srv/site/.env')
  expect(document.querySelector('input[type=password]')).toBeTruthy()
  await click(i18n.t('ui.stacks.raw'))
  const textarea = document.querySelector('textarea')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'TOKEN=changed')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click(i18n.t('ui.workspace.tabContainers'))
  expect(saveAll().disabled).toBe(false)
  await click(i18n.t('ui.stacks.compose'))
  expect(saveAll().disabled).toBe(false)
  input(yamlField(), changedYaml)
  await click(i18n.t('ui.stacks.env'))
  expect(document.querySelector('textarea')?.value).toBe('TOKEN=changed')
  await click(i18n.t('ui.stacks.redeploy'))
  expect(update).not.toHaveBeenCalled()
  expect(deploy).toHaveBeenCalledWith(
    'dev',
    {
      kind: 'up',
      stack_id: 's1',
      config: { compose_yaml: changedYaml, env_vars: [{ key: 'TOKEN', value: 'changed', secret: true }] },
    },
    expect.anything()
  )
  act(() => emit({ type: 'output', payload: 'starting web' }))
  expect(document.querySelector('[role=log]')?.textContent).toBe('starting web')
  expect(button(i18n.t('ui.stacks.up')).disabled).toBe(true)
  expect(button(i18n.t('ui.containers.restart')).disabled).toBe(true)
})

it('focuses invalid env drafts and saves both files from the Compose tab', async () => {
  const update = editStack()
  render(<StackDetailPage envId="dev" stackId="s1" />)
  input(yamlField(), changedYaml)
  await click(i18n.t('ui.stacks.env'))
  const key = () => document.querySelector<HTMLInputElement>(`input[aria-label="${i18n.t('ui.stacks.key')}"]`)!
  input(key(), 'bad key')
  await click(i18n.t('ui.stacks.compose'))
  await click(i18n.t('ui.stacks.saveAll'))
  expect(update).not.toHaveBeenCalled()
  expect(key().value).toBe('bad key')
  input(key(), 'UPDATED')
  await click(i18n.t('ui.stacks.compose'))
  await click(i18n.t('ui.stacks.saveAll'))
  await settle()
  expect(update).toHaveBeenCalledWith('dev', 's1', {
    compose_yaml: changedYaml,
    env_vars: [{ key: 'UPDATED', value: 'abc', secret: true }],
  })
  expect(saveAll().disabled).toBe(true)
  expect(yamlField().value).toBe(changedYaml)
})

function SwitchEnvironment() {
  const [path, navigate] = useLocation()
  return (
    <>
      <button onClick={() => navigate('/env/prod/dashboard')}>switch</button>
      <output>{path}</output>
    </>
  )
}

it('cancels navigation, preserves drafts on save failure, then leaves after a successful save', async () => {
  const update = editStack().mockRejectedValueOnce(new Error('failed'))
  appLocation.navigate('/env/dev/stacks/s1')
  render(
    <AppRouter>
      <SwitchEnvironment />
      <StackDetailPage envId="dev" stackId="s1" />
    </AppRouter>
  )
  await click('switch')
  expect(document.querySelector('output')?.textContent).toBe('/env/prod/dashboard')
  act(() => appLocation.navigate('/env/dev/stacks/s1'))
  input(yamlField(), changedYaml)
  await click('switch')
  await click(i18n.t('ui.common.keepEditing'))
  expect(document.querySelector('output')?.textContent).toBe('/env/dev/stacks/s1')
  await click('switch')
  await click(i18n.t('ui.common.saveAndLeave'))
  await settle()
  expect(document.querySelector('output')?.textContent).toBe('/env/dev/stacks/s1')
  expect(yamlField().value).toBe(changedYaml)
  await click('switch')
  await click(i18n.t('ui.common.saveAndLeave'))
  await settle()
  expect(update).toHaveBeenCalledTimes(2)
  expect(document.querySelector('output')?.textContent).toBe('/env/prod/dashboard')
})

function renderTemplate(
  environment: Environment,
  defaults: Record<string, string> | FormField[] = {},
  multiple = false,
  mode: 'readme' | 'install' = 'install'
) {
  const fields = Array.isArray(defaults)
    ? defaults
    : Object.entries(defaults).map(([envKey, value]) => ({
        envKey,
        default: value,
        required: true,
        type: 'text',
        rule: 'runtime',
        label: {},
        values: [],
      }))
  client.setQueryData(qk.appDetail('custom', '_My.App'), {
    source_id: 'custom',
    key: '_My.App',
    name: 'My App',
    tags: [],
    tags_en: [],
    description: {},
    versions: [
      { version: '1.2', form_fields: fields, compose_preview: '' },
      ...(multiple ? [{ version: '2.0', form_fields: [], compose_preview: 'services: {}' }] : []),
    ],
    readme_en: '',
    readme_zh: '',
    document: 'https://example.org/docs',
  })

  render(
    <StrictMode>
      <AppDetailDialog environment={environment} appKey="_My.App" sourceId="custom" mode={mode} onClose={vi.fn()} />
    </StrictMode>
  )
}

it('shows the documentation link without an install action in the readme', () => {
  renderTemplate(env, {}, false, 'readme')
  expect(document.querySelector('#install-app')).toBeNull()
  expect(
    Array.from(document.querySelectorAll('button')).some((el) => el.textContent === i18n.t('ui.common.install'))
  ).toBe(false)
  expect(document.querySelector('a[href="https://example.org/docs"]')?.textContent).toContain(
    i18n.t('ui.appstore.document')
  )
})

it('generates empty random fields, preserves defaults and submits regenerated values', async () => {
  const install = installed()
  const field = { type: 'password', label: {}, random: true, required: true }
  renderTemplate(env, [
    { ...field, envKey: 'SECRET' },
    { ...field, envKey: 'PRESET', default: 'provided' },
  ])
  const secret = document.querySelector<HTMLInputElement>('input[name="SECRET"]')!
  const initial = secret.value
  expect(initial).toMatch(/^[a-zA-Z0-9]{16}$/)
  await click(i18n.t('ui.appstore.regenerate'))
  const regenerated = secret.value
  expect(regenerated).toMatch(/^[a-zA-Z0-9]{16}$/)
  expect(regenerated).not.toBe(initial)
  await click(i18n.t('ui.common.install'))
  await settle()
  expect(install).toHaveBeenCalledWith(
    env.id,
    expect.objectContaining({
      input: expect.objectContaining({
        env_values: expect.objectContaining({ SECRET: regenerated, PRESET: 'provided' }),
      }),
    }),
    expect.anything()
  )
})

it('renders short Compose chunks during installation and retains the last one in StrictMode', async () => {
  const { deploy: install, emit: receive } = stream()
  renderTemplate(env)
  await click(i18n.t('ui.common.install'))
  expect(install).toHaveBeenCalledOnce()
  const params = { transferred: '4 MB', total: '8 MB', percent: '50' }
  act(() =>
    receive({
      type: 'step',
      payload: { step: 'deploy', status: 'running', message_code: 'install.data_copy_progress', params },
    })
  )
  const header = document.querySelector('[role=status]')!.parentElement!
  expect(header.textContent).toContain(i18n.t('backend.install.data_copy_progress', params))
  const emit = (chunk: string | null, status = '', message_code = '') =>
    receive(
      chunk === null
        ? { type: 'step', payload: { step: 'start', status, message_code, params: {} } }
        : { type: 'output', payload: chunk }
    )
  act(() => {
    emit(null, 'running', 'install.start_running')
    emit('  \n')
  })
  expect(document.querySelector('pre')).toBeNull()
  expect(document.body.textContent).not.toContain('4 MB')
  expect(document.body.textContent).not.toContain(i18n.t('backend.install.start_running'))
  expect(document.querySelector('[aria-current="step"]')?.textContent).toBe(i18n.t('ui.appstore.stepStart'))
  act(() => {
    emit('\x1b[3')
    emit('2mCreating <web>\x1b[0m\r\n')
  })
  expect(document.querySelector('pre')?.textContent?.trim()).toBe('Creating <web>')
  act(() => {
    emit('02738d953c6b Downloading [==>       ]  12MB/45MB\n')
    emit('02738d953c6b Downloading [=====>    ]  26MB/45MB\n')
  })
  const lines = document.querySelector('pre')!.textContent!.trim().split('\n')
  expect(lines).toHaveLength(2)
  expect(lines[1]).toContain('26MB/45MB')
  await act(async () => {
    emit('02738d953c6b Pull complete\n')
    emit('Started\n')
    emit(null, 'done')
    receive({ type: 'registered', payload: stack.id })
    receive({ type: 'done', payload: null })
  })
  await settle()
  expect(document.querySelector('pre')?.textContent?.trim()).toBe('Creating <web>\n02738d953c6b Pull complete\nStarted')
  expect(document.querySelector('[role=status]')?.textContent).toBe(i18n.t('ui.appstore.installed'))
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
  await click(i18n.t('ui.common.copy'))
  expect(writeText).toHaveBeenCalledWith(document.querySelector('pre')?.textContent)
})

it('keeps the configuration on early failure and removes fields belonging to a previous version', async () => {
  const install = installed().mockRejectedValueOnce({ kind: 'validation', code: 'stack.already_exists', params: {} })
  renderTemplate(env, { HOST_IP: '127.0.0.1' }, true)
  expect(button(i18n.t('ui.common.install')).disabled).toBe(true)
  await (await openFilter(i18n.t('ui.appstore.version'))).choose('1.2')
  const host = () => document.querySelector<HTMLInputElement>('input[name="HOST_IP"]')
  input(host()!, '0.0.0.0')
  await click(i18n.t('ui.common.install'))
  await settle()
  await click(i18n.t('ui.appstore.editConfig'))
  await settle()
  expect(host()?.value).toBe('0.0.0.0')
  await (await openFilter(i18n.t('ui.appstore.version'))).choose('2.0')
  expect(host()).toBeNull()
  expect(button(i18n.t('ui.appstore.preview')).getAttribute('aria-expanded')).toBe('false')
  await click(i18n.t('ui.common.install'))
  await settle()
  expect(install).toHaveBeenLastCalledWith(
    env.id,
    {
      kind: 'install',
      input: expect.objectContaining({
        version: '2.0',
        env_values: { CONTAINER_NAME: expect.any(String) },
      }),
    },
    expect.anything()
  )
  expect(document.querySelector('pre')).toBeNull()
  expect(document.querySelector('[role=alert]')).toBeNull()
})

it('accepts manual template values only when no usable options exist and keeps passwords masked', async () => {
  const install = installed()
  const field = { type: 'select', required: true, label: {} }
  const valid = { value: 'dev', label: 'Development' }
  renderTemplate(env, [
    { ...field, envKey: 'EMPTY', values: [] },
    { ...field, envKey: 'BLANK', values: [{ value: '  ', label: 'Blank' }], default: 'fallback' },
    { ...field, envKey: 'MODE', type: 'text', values: [valid], default: 'dev' },
    { ...field, envKey: 'SECRET', type: 'password', values: [valid] },
  ])
  const empty = document.querySelector<HTMLInputElement>('#template-field-EMPTY')!
  const password = document.querySelector<HTMLInputElement>('#template-field-SECRET')!
  expect(empty.type).toBe('text')
  expect(password.type).toBe('password')
  expect(document.querySelector('#template-field-MODE')?.getAttribute('data-slot')).toBe('select-trigger')
  input(password, 'test')
  await click(i18n.t('ui.common.install'))
  await settle()
  expect(install).not.toHaveBeenCalled()
  input(empty, 'manual')
  await click(i18n.t('ui.common.install'))
  await settle()
  expect(install).toHaveBeenCalledWith(
    env.id,
    expect.objectContaining({
      input: expect.objectContaining({
        env_values: expect.objectContaining({ EMPTY: 'manual', BLANK: 'fallback', MODE: 'dev', SECRET: 'test' }),
      }),
    }),
    expect.anything()
  )
})

it('requires the host directory and startup command before installing a runtime template', async () => {
  const install = installed()
  const defaults = {
    DOTNET_VERSION: '10.0',
    HOST_IP: '127.0.0.1',
    PANEL_APP_PORT_HTTP: '8080',
    APP_PORT: '8080',
    CODE_DIR: '',
    EXEC_SCRIPT: '',
  }
  renderTemplate(env, defaults)
  await click(i18n.t('ui.common.install'))
  await settle()
  expect(install).not.toHaveBeenCalled()
  input(document.querySelector<HTMLInputElement>('input[name="CODE_DIR"]')!, '/srv/web')
  input(document.querySelector<HTMLInputElement>('input[name="EXEC_SCRIPT"]')!, 'dotnet Web.dll')
  await click(i18n.t('ui.common.install'))
  await settle()
  expect(install).toHaveBeenCalledWith(
    env.id,
    {
      kind: 'install',
      input: expect.objectContaining({
        env_values: {
          ...defaults,
          CONTAINER_NAME: expect.any(String),
          CODE_DIR: '/srv/web',
          EXEC_SCRIPT: 'dotnet Web.dll',
        },
      }),
    },
    expect.anything()
  )
})

it('adds missing runtime variables to the draft without overwriting or submitting existing values', async () => {
  const data = {
    ...detail,
    missing_env_vars: [
      { key: 'HOST_IP', value: '127.0.0.1', secret: false },
      { key: 'CODE_DIR', value: '', secret: false },
    ],
  }
  client.setQueryData(qk.stackDetail(env.id, stack.id), data)
  client.setQueryData(qk.composeCli(env.id), { binary: 'docker compose', version: '2.20' })
  vi.spyOn(commands, 'getStackDetail').mockResolvedValue(data)
  const save = vi.spyOn(commands, 'updateStack')
  render(<StackDetailPage envId={env.id} stackId={stack.id} />)
  await click(i18n.t('ui.stacks.addRuntimeVars'))
  await click(i18n.t('ui.stacks.raw'))
  expect(document.querySelector('textarea')?.value).toBe('TOKEN=abc\nHOST_IP=127.0.0.1\nCODE_DIR=""')
  expect(save).not.toHaveBeenCalled()
})

it('does not offer installation without shell access in the current environment', () => {
  renderTemplate({ ...env, capabilities: { ...env.capabilities, host_shell: false } })
  expect(document.querySelector('[role=dialog]')?.textContent).toContain(i18n.t('ui.stacks.unsupported'))
  expect(document.querySelector('form')).toBeNull()
})

it('installs on the current environment without listing environments and follows the returned stack ID', async () => {
  const list = vi.spyOn(commands, 'listEnvironments')
  const install = installed('s3')
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  renderTemplate({ ...env, id: 'remote', name: 'Remote' })
  expect(document.querySelector('[data-slot=select-trigger]')).toBeNull()
  const name = document.querySelector<HTMLInputElement>('input[required]')!
  expect(name.value).toBe('my-app')
  input(name, 'custom-name')
  expect(document.querySelector('[role=dialog]')?.textContent).not.toContain('Remote')
  expect(list).not.toHaveBeenCalled()
  await click(i18n.t('ui.common.install'))
  await settle()
  expect(install).toHaveBeenCalledWith(
    'remote',
    {
      kind: 'install',
      input: expect.objectContaining({
        source_id: 'custom',
        stack_name: 'custom-name',
        app_key: '_My.App',
        version: '1.2',
      }),
    },
    expect.anything()
  )
  expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.stacks('remote') })
  await click(i18n.t('ui.stacks.go'))
  expect(location.pathname).toBe('/env/remote/stacks/s3')
})

it('opens the registered stack when the first template deployment fails', async () => {
  vi.spyOn(commands, 'startDeployment').mockRejectedValue({
    kind: 'unavailable',
    code: 'environment.command_failed',
    params: { stack_id: 'partial', status: '1' },
  })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  renderTemplate(env)
  await click(i18n.t('ui.common.install'))
  await settle()
  expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.stacks(env.id) })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.externalStacks(env.id) })
  await click(i18n.t('ui.stacks.go'))
  expect(location.pathname).toBe('/env/dev/stacks/partial')
})

it('only adopts conflicting template files on explicit request and uses the reported directory', async () => {
  const params = { working_dir: '/home/user/clover/stacks/my-app', compose_file: 'docker-compose.yml' }
  vi.spyOn(commands, 'startDeployment').mockRejectedValue({ kind: 'conflict', code: 'stack.files_exist', params })
  const adopt = vi.spyOn(commands, 'adoptStack').mockResolvedValue(detail)
  renderTemplate(env)
  await click(i18n.t('ui.common.install'))
  await settle()
  expect(document.querySelector('[role=alert]')?.textContent).toContain(params.working_dir)
  expect(adopt).not.toHaveBeenCalled()
  await click(i18n.t('ui.stacks.adopt'))
  await settle()
  expect(adopt).toHaveBeenCalledWith(env.id, { project_name: 'my-app', ...params })
  expect(location.pathname).toBe('/env/dev/stacks/s1')
})

function measureLogs() {
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(100)
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20)
}

it('filters aggregate logs by service, highlights literal matches and exports the original text', async () => {
  measureLogs()
  history.replaceState(null, '', '/env/dev/stacks/s1?tab=logs')
  client.setQueryData(qk.stackDetail('dev', 's1'), detail)
  client.setQueryData(qk.composeCli('dev'), { binary: 'docker compose', version: '2.20' })
  const text = 'web | [OK] listening\n'.repeat(510)
  const logs = vi.spyOn(commands, 'getStackLogs').mockResolvedValue(text)
  const save = vi.spyOn(dialogs, 'saveTextFile').mockResolvedValue(true)
  render(<StackDetailPage envId="dev" stackId="s1" />)
  await settle()
  expect(logs).toHaveBeenCalledWith('dev', 's1', 100, false, null)
  const service = await openFilter(i18n.t('ui.stacks.allServices'))
  await service.choose('web')
  await settle()
  expect(logs).toHaveBeenLastCalledWith('dev', 's1', 100, false, 'web')
  input(document.querySelector<HTMLInputElement>('input[type=search]')!, '[ok]')
  expect(document.querySelector('mark')?.textContent).toBe('[OK]')
  expect(document.querySelectorAll('mark').length).toBeLessThan(510)
  expect(document.body.textContent).toContain('1 / 510')
  await click(i18n.t('ui.workbench.previous'))
  expect(document.body.textContent).toContain('510 / 510')
  await click(i18n.t('ui.common.export'))
  expect(save).toHaveBeenCalledWith('website.log', text)
  await click(i18n.t('ui.logs.clearLogs'))
  expect(document.querySelector('[role=log]')?.textContent).toBe(i18n.t('ui.workbench.noLogs'))
})

it('renders ANSI 256 colors in Compose snapshots, searches and copies text, and exports the original bytes', async () => {
  measureLogs()
  editStack()
  history.replaceState(null, '', '/env/dev/stacks/s1?tab=logs')
  const color = (code: number, value: string) => '\x1b[38;5;' + code + 'm' + value + '\x1b[0m'
  const fields = [color(117, '04-08 09:16:42'), color(129, '[cache_refresh]'), color(129, '缓存刷新完成')]
  const raw = 'demo-worker-1   | ' + fields.join(' ') + '\n'
  const plain = 'demo-worker-1   | 04-08 09:16:42 [cache_refresh] 缓存刷新完成\n'
  vi.spyOn(commands, 'getStackLogs').mockResolvedValue(raw)
  const copy = vi.spyOn(clipboard, 'copyText').mockResolvedValue(true)
  const save = vi.spyOn(dialogs, 'saveTextFile').mockResolvedValue(true)
  render(<StackDetailPage envId="dev" stackId="s1" />)
  await settle()
  const log = document.querySelector('[role=log]')!
  expect(log.textContent).toBe(plain.trimEnd())
  const colors = log.querySelectorAll<HTMLElement>('span[style]')
  expect(colors[0].style.color).toBe('rgb(135, 215, 255)')
  expect(colors[1].style.color).toBe('rgb(175, 0, 255)')
  expect(colors[2].style.color).toBe('rgb(175, 0, 255)')
  input(document.querySelector<HTMLInputElement>('input[type=search]')!, '42 [cache_refresh] 缓存')
  expect(log.querySelector('mark')?.textContent).toBe('42 [cache_refresh] 缓存')
  await click(i18n.t('ui.logs.copyAll'))
  expect(copy).toHaveBeenCalledWith(plain)
  await click(i18n.t('ui.common.export'))
  expect(save).toHaveBeenCalledWith('website.log', raw)
})

it.each(['start', 'stop'] as const)('uses %s only for eligible existing stack containers', async (kind) => {
  const partial = { ...stack, status: 'partial' as const, running_containers: 1 }
  const container = {
    name: 'web',
    stack: stack.name,
    image: 'web:1',
    ip: '',
    ports: '',
    volumes: [],
    status: '',
    created_at: '',
    created_ago: '',
  }
  client.setQueryData(qk.stacks(env.id), [partial])
  vi.spyOn(commands, 'getStackDetail').mockResolvedValue({
    ...detail,
    summary: partial,
    containers: [
      { ...container, id: 'active', state: 'running' },
      { ...container, id: 'inactive', state: 'exited' },
      { ...container, id: 'paused', state: 'paused' },
    ],
  })
  const batch = vi.spyOn(commands, 'batchContainerAction').mockResolvedValue({ items: [] })
  const down = vi.spyOn(commands, 'startDeployment')
  render(<StackListPage environment={env} />)
  if (kind === 'start') await clickMenuItem(i18n.t(`ui.containers.${kind}`))
  else await click(i18n.t(`ui.containers.${kind}`))
  await settle()
  expect(batch).toHaveBeenCalledWith('dev', [kind === 'start' ? 'inactive' : 'active'], { kind })
  expect(down).not.toHaveBeenCalled()
})

it('keeps single-container actions available when Compose commands are disabled', async () => {
  history.replaceState(null, '', '/env/dev/stacks/s1?tab=services')
  const page = { ...detail, container_services: { a: 'web' }, containers: [serviceContainer] }
  client.setQueryData(qk.stackDetail(env.id, stack.id), page)
  vi.spyOn(commands, 'getStackDetail').mockResolvedValue(page)
  vi.spyOn(commands, 'detectComposeCli').mockRejectedValue({ ...failure, code: 'stack.compose_cli_missing' })
  const restart = vi.spyOn(commands, 'restartContainer').mockResolvedValue(null)
  const { deploy } = stream()
  render(<StackDetailPage envId="dev" stackId="s1" />)
  await settle()
  const items = await openRowMenu('blue')
  expect(items.filter((item) => item.hasAttribute('data-disabled')).map((item) => item.textContent)).toEqual([
    i18n.t('ui.stacks.updateService'),
    i18n.t('ui.stacks.restartService'),
    i18n.t('ui.stacks.scale'),
  ])
  await act(async () => items.find((item) => item.textContent === i18n.t('ui.stacks.restartContainer'))!.click())
  expect(restart).toHaveBeenCalledWith('dev', 'a')
  expect(deploy).not.toHaveBeenCalled()
})

it('offers unpause for paused containers in the stack service menu', async () => {
  history.replaceState(null, '', '/env/dev/stacks/s1?tab=services')
  const paused = { ...serviceContainer, state: 'paused' }
  const page = { ...detail, container_services: { a: 'web' }, containers: [paused] }
  client.setQueryData(qk.stackDetail(env.id, stack.id), page)
  vi.spyOn(commands, 'getStackDetail').mockResolvedValue(page)
  const unpause = vi.spyOn(commands, 'unpauseContainer').mockResolvedValue(null)
  render(<StackDetailPage envId="dev" stackId="s1" />)
  await settle()
  const items = await openRowMenu('blue')
  expect(items[0].textContent).toBe(i18n.t('ui.containers.unpause'))
  expect(items[0].hasAttribute('data-disabled')).toBe(false)
  await act(async () => items[0].click())
  expect(unpause).toHaveBeenCalledWith('dev', 'a')
})

it('keeps service operations on the group when a search narrows the list to one replica', async () => {
  editStack()
  const { deploy } = stream()
  const restart = vi.spyOn(commands, 'restartContainer').mockResolvedValue(null)
  const page = {
    ...detail,
    container_services: { a: 'web', b: 'web' },
    containers: [serviceContainer, { ...serviceContainer, id: 'b', name: 'green' }],
  }
  client.setQueryData(qk.stackDetail(env.id, stack.id), page)
  vi.mocked(commands.getStackDetail).mockResolvedValue(page)
  history.replaceState(null, '', '/env/dev/stacks/s1?tab=services&q=green')
  render(<StackDetailPage envId="dev" stackId="s1" />)
  const items = await openRowMenu('green')
  expect(items.map((item) => item.textContent)).toEqual([
    i18n.t('ui.containers.stop'),
    i18n.t('ui.stacks.restartContainer'),
  ])
  await act(async () => items[1].click())
  await settle()
  expect(restart).toHaveBeenCalledWith('dev', 'b')
  const groupItems = await openRowMenu('web')
  await act(async () => groupItems.find((item) => item.textContent === i18n.t('ui.stacks.restartService'))!.click())
  expect(deploy.mock.calls[0][1]).toEqual({ kind: 'restart', stack_id: 's1', service: 'web' })
  expect(restart).toHaveBeenCalledOnce()
})

it('shows containers without service mappings individually and limits them to container commands', async () => {
  editStack()
  client.setQueryData(qk.stackDetail(env.id, stack.id), {
    ...detail,
    containers: [serviceContainer, { ...serviceContainer, id: 'b', name: 'green', state: 'dead' }],
  })
  render(<StackDetailPage envId="dev" stackId="s1" />)
  await click(i18n.t('ui.workspace.tabContainers'))
  expect(rowActions('web').closest('section')?.textContent).toContain(i18n.t('ui.stacks.noContainer'))
  expect(rowActions('blue').querySelectorAll('button')).toHaveLength(2)
  const items = await openRowMenu('green')
  expect(items.map((item) => item.textContent)).toEqual([
    i18n.t('ui.containers.start'),
    i18n.t('ui.stacks.restartContainer'),
  ])
  expect(items.every((item) => item.hasAttribute('data-disabled'))).toBe(true)
})

it('shows unknown status instead of empty or stale running counts when the Docker snapshot is unavailable', async () => {
  editStack()
  client.setQueryData(qk.stackDetail(env.id, stack.id), {
    ...detail,
    summary: { ...stack, status: 'unknown' },
    services: ['web', 'db', 'worker'],
    container_services: { a: 'web', b: 'web', c: 'db' },
    containers: [
      serviceContainer,
      { ...serviceContainer, id: 'b', name: 'green' },
      { ...serviceContainer, id: 'c', name: 'data' },
    ],
  })
  render(<StackDetailPage envId="dev" stackId="s1" />)
  await click(i18n.t('ui.workspace.tabContainers'))
  expect(button('web').textContent).toContain(i18n.t('ui.stacks.unknown'))
  expect(button('web').textContent).not.toContain('2/2')
  expect(button('data').closest('[data-service-row]')?.textContent).toContain(i18n.t('ui.stacks.unknown'))
  expect(rowActions('worker').closest('section')?.textContent).toContain(i18n.t('ui.stacks.unknown'))
})

it('groups renamed replicas by Compose label and links to their logs with a return path', async () => {
  editStack()
  const ports = ['0.0.0.0:5700->5700/tcp', '[::]:5700->5700/tcp', '0.0.0.0:5780->5780/tcp', '[::]:5780->5780/tcp']
  const common = { ...serviceContainer, ports: ports.join(', ') }
  client.setQueryData(qk.stackDetail('dev', 's1'), {
    ...detail,
    services: ['web', 'worker', 'db', 'scheduler'],
    container_services: { a: 'web', b: 'web', c: 'worker', d: 'worker', e: 'db' },
    containers: [
      { ...common, id: 'a', name: 'blue' },
      { ...common, id: 'b', name: 'green', state: 'exited' },
      { ...common, id: 'c', name: 'worker-1', ports: '' },
      { ...common, id: 'd', name: 'worker-2', ports: '' },
      { ...common, id: 'e', name: 'postgres', ports: '' },
    ],
  })
  render(<StackDetailPage envId="dev" stackId="s1" />)
  await click(i18n.t('ui.workspace.tabContainers'))
  const group = button('web').closest('section')!
  const running = i18n.t('ui.stacks.runningReplicas', { running: 1, total: 2 })
  expect(button('web').textContent).toContain(running)
  expect(button('web').getAttribute('aria-expanded')).toBe('false')
  expect(group.textContent).not.toContain('blue')
  expect(button('worker').textContent).toContain(i18n.t('ui.stacks.runningReplicas', { running: 2, total: 2 }))
  expect(button('postgres').parentElement?.textContent).toContain('db')
  expect(rowActions('postgres').querySelectorAll('button')).toHaveLength(2)
  expect(rowActions('scheduler').closest('section')?.textContent).toContain(i18n.t('ui.stacks.noContainer'))
  await click('web')
  expect(group.contains(button('blue'))).toBe(true)
  expect(group.contains(button('green'))).toBe(true)
  const primary = group.querySelector('[title="' + ports[0] + '"]')!
  expect(primary.textContent).not.toContain('->')
  const morePorts = group.querySelector<HTMLButtonElement>(
    'button[aria-label="' + i18n.t('ui.containers.colPorts') + ' (+3)"]'
  )!
  await act(async () => morePorts.click())
  const popover = document.querySelector('[data-slot="popover-content"]')!
  for (const port of ports) {
    const mapping = popover.querySelector('[title="' + port + '"]')!
    expect(mapping.querySelector('span + svg + span')?.textContent).toBe(port.split('->')[1])
    expect(mapping.textContent).not.toContain('->')
  }
  await act(async () => morePorts.click())
  const search = document.querySelector<HTMLInputElement>(
    'input[placeholder="' + i18n.t('ui.stacks.searchServices') + '"]'
  )!
  await click('web')
  expect(group.textContent).not.toContain('green')
  input(search, 'green')
  expect(button('web').getAttribute('aria-expanded')).toBe('true')
  expect(group.textContent).not.toContain('blue')
  expect(button('web').textContent).toContain(running)
  await act(async () =>
    group.querySelector<HTMLButtonElement>('button[aria-label="' + i18n.t('ui.containers.logs') + '"]')!.click()
  )
  expect(location.pathname).toBe('/env/dev/containers/b')
  expect(new URLSearchParams(location.search).get('from')).toBe('/env/dev/stacks/s1?tab=services&q=green')
  expect(new URLSearchParams(location.search).get('tab')).toBe('logs')
})

it('opens a read-only comparison for both drafts without exposing secret values', async () => {
  const update = editStack()
  render(<StackDetailPage envId="dev" stackId="s1" />)
  input(yamlField(), changedYaml)
  await click(i18n.t('ui.stacks.env'))
  input(document.querySelector('input[type=password]')!, 'private-value')
  await click(i18n.t('ui.stacks.compare'))
  await settle()
  const diff = () => document.querySelector('[data-testid=diff]')?.textContent
  expect(diff()).toContain(i18n.t('ui.stacks.valueChanged'))
  expect(diff()).not.toMatch(/abc|private-value/)
  await click(stack.compose_file)
  expect(diff()).toContain(changedYaml)
  expect(diff()).toContain(detail.compose_yaml)
  expect(update).not.toHaveBeenCalled()
})

it('keeps receiving output after navigation and retries an accepted operation without replaying drafts', async () => {
  editStack()
  const { deploy, emit } = stream({ type: 'saved' })
  render(<StackDetailPage envId="dev" stackId="s1" />)
  input(yamlField(), changedYaml)
  await click(i18n.t('ui.stacks.redeploy'))
  expect(document.querySelector('[role=dialog] [data-slot=loading-state]')).toBeTruthy()
  render(null)
  emit({ type: 'output', payload: 'background output' })
  emit({ type: 'done', payload: failure })
  await settle()

  render(<StackListPage environment={env} />)
  await click(i18n.t('ui.stacks.operation'))
  expect(document.querySelector('[role=log]')?.textContent).toContain('background output')
  await click(i18n.t('ui.common.retry'))
  expect(deploy).toHaveBeenLastCalledWith('dev', { kind: 'up', stack_id: 's1', config: null }, expect.anything())
  expect(document.body.textContent).not.toContain('background output')
  await act(async () => emit({ type: 'done', payload: null }))
})

it('keeps a rejected draft editable and retries with the latest changes', async () => {
  editStack()
  const deploy = vi
    .spyOn(commands, 'startDeployment')
    .mockRejectedValue({ kind: 'validation', code: 'stack.config_invalid', detail: 'web: invalid property' })
  render(<StackDetailPage envId="dev" stackId="s1" />)
  input(yamlField(), changedYaml)
  await click(i18n.t('ui.stacks.redeploy'))
  expect(document.querySelector('[role=alert]')?.textContent).toContain('invalid property')

  await click(i18n.t('ui.common.close'))
  expect(yamlField().value).toBe(changedYaml)
  const corrected = changedYaml.replace('nginx', 'httpd')
  input(yamlField(), corrected)
  await click(i18n.t('ui.stacks.operation'))
  await click(i18n.t('ui.common.retry'))
  expect(deploy).toHaveBeenLastCalledWith(
    'dev',
    { kind: 'up', stack_id: 's1', config: { compose_yaml: corrected, env_vars: detail.env_vars } },
    expect.anything()
  )
})

it('opens the Git sync tab from a failed deployment badge and fetches bindings once', async () => {
  client.setQueryData(qk.stacks('dev'), [{ ...stack, source_type: 'git' }])
  const bindings = vi.spyOn(commands, 'listGitStackBindings').mockResolvedValue([
    {
      stack_name: stack.name,
      binding: {
        stack_id: stack.id,
        repository_id: 'r1',
        repository_name: 'repo',
        repository_url: 'repo',
        branch: 'main',
        compose_path: 'compose.yaml',
        env_path: null,
        auto_sync_interval_secs: null,
        last_commit_sha: '1234',
        last_sync_at: null,
        last_sync_status: 'deploy_failed',
        last_sync_error: 'stack.config_invalid',
      },
    },
  ])
  render(<StackListPage environment={env} />)
  await settle()
  expect(bindings).toHaveBeenCalledTimes(1)
  expect(button('main').textContent).toContain(i18n.t('ui.gitops.deploy_failed'))
  await click('main')
  expect(location.pathname + location.search).toBe('/env/dev/stacks/s1?tab=git')
})

it('refetches the Git binding cleanly after syncing from the Git tab without missing queryFn', async () => {
  const gitStack = { ...stack, source_type: 'git' as const }
  const gitDetail = { ...detail, summary: gitStack }
  const initialBinding = {
    stack_id: stack.id,
    repository_id: 'r1',
    repository_name: 'repo',
    repository_url: 'https://example.com/repo.git',
    branch: 'main',
    compose_path: 'compose.yaml',
    env_path: null,
    auto_sync_interval_secs: null,
    last_commit_sha: '11111111',
    last_sync_at: '2026-01-01T00:00:00Z',
    last_sync_status: 'deployed',
    last_sync_error: null,
  }
  const syncedBinding = { ...initialBinding, last_commit_sha: '22222222', last_sync_at: '2026-01-01T00:05:00Z' }
  client.setQueryData(qk.stackDetail(env.id, stack.id), gitDetail)
  vi.spyOn(commands, 'getStackDetail').mockResolvedValue(gitDetail)
  vi.spyOn(commands, 'detectComposeCli').mockResolvedValue({ binary: 'docker compose', version: 'v2.29.0' })
  const getBinding = vi
    .spyOn(commands, 'getGitStackBinding')
    .mockResolvedValueOnce(initialBinding)
    .mockResolvedValue(syncedBinding)
  vi.spyOn(commands, 'syncGitStack').mockResolvedValue({
    changed: true,
    deployed: true,
    op_id: null,
    stack_id: stack.id,
    current_commit: '22222222',
    previous_commit: '11111111',
    synced_at: syncedBinding.last_sync_at,
  })
  history.replaceState(null, '', '/env/dev/stacks/s1?tab=git')
  render(<StackDetailPage envId={env.id} stackId={stack.id} />)
  await settle()
  expect(document.body.textContent).toContain('11111111')
  await click(i18n.t('ui.gitops.sync'))
  await settle()
  expect(getBinding).toHaveBeenCalledTimes(2)
  expect(document.body.textContent).toContain('22222222')
  expect(document.body.textContent).not.toContain('Missing queryFn')
})

it('registers a new stack once and uses the same deployment dialog for immediate deployment', async () => {
  const create = vi.spyOn(commands, 'createStack').mockResolvedValue(stack)
  const { deploy: up } = stream({ type: 'registered', payload: stack.id }, { type: 'done', payload: failure })
  render(<StackListPage environment={env} />)
  await click(i18n.t('ui.stacks.create'))
  const dialog = document.querySelector('[role=dialog]')!
  input(dialog.querySelector('input[required]')!, stack.name)
  await act(async () => dialog.querySelector<HTMLElement>('[role=checkbox]')!.click())
  await click(i18n.t('ui.common.create'))
  await settle()
  expect(document.querySelector('[role=alert]')?.textContent).toContain('compose failed')
  await click(i18n.t('ui.common.retry'))
  expect(up).toHaveBeenCalledTimes(2)
  expect(create).not.toHaveBeenCalled()
  expect(up.mock.calls.map(([, request]) => request.kind)).toEqual(['create', 'up'])
})
it('queues cancellation before the command returns and waits for confirmation', async () => {
  let accept!: (id: string) => void
  const deploy = vi.spyOn(commands, 'startDeployment').mockImplementation(
    () =>
      new Promise((resolve) => {
        accept = resolve
      })
  )
  render(<StackListPage environment={env} />)
  await click(i18n.t('ui.stacks.up'))
  await click(i18n.t('ui.tasks.cancel'))
  expect(commands.cancelDeployment).not.toHaveBeenCalled()
  await act(async () => accept('pending'))
  expect(commands.cancelDeployment).toHaveBeenCalledWith('pending')
  expect(document.querySelector('[role=status]')?.textContent).toBe(i18n.t('ui.tasks.cancelling'))
  act(() => deploy.mock.calls[0][2].onmessage({ type: 'done', payload: { ...failure, code: 'stack.cancelled' } }))
  expect(document.querySelector('[role=status]')?.textContent).toBe(i18n.t('ui.tasks.cancelled'))
})
it('reopens the active template stream and does not report unconfirmed SSH cancellation as cancelled', async () => {
  const { deploy, emit } = stream()
  renderTemplate(env)
  await click(i18n.t('ui.common.install'))
  await click(i18n.t('ui.tasks.background'))
  render(null)
  expect(commands.cancelDeployment).not.toHaveBeenCalled()
  emit({ type: 'output', payload: 'background' })
  renderTemplate(env)
  expect(document.querySelector('[role=log]')?.textContent).toBe('background')
  await click(i18n.t('ui.tasks.cancel'))
  act(() => emit({ type: 'done', payload: { ...failure, code: 'stack.cancel_unconfirmed' } }))
  expect(document.querySelector('[role=alert]')).toBeTruthy()
  expect(document.querySelector('[role=status]')?.textContent).toBe(i18n.t('ui.appstore.failed'))
  expect(deploy).toHaveBeenCalledOnce()
})

it('keeps the create form editable if registration fails', async () => {
  stream({ type: 'done', payload: { ...failure, code: 'stack.already_exists' } })
  render(<StackListPage environment={env} />)
  await click(i18n.t('ui.stacks.create'))
  const dialog = document.querySelector('[role=dialog]')!
  input(dialog.querySelector('input[required]')!, 'draft-name')
  await act(async () => dialog.querySelector<HTMLElement>('[role=checkbox]')!.click())
  await click(i18n.t('ui.common.create'))
  await click(i18n.t('ui.appstore.editConfig'))
  expect(document.querySelector<HTMLInputElement>('[role=dialog] input[required]')?.value).toBe('draft-name')
})

it('hides reload when the Compose file is missing', async () => {
  editStack()
  vi.mocked(commands.checkStackDrift).mockResolvedValue({
    compose_exists: false,
    compose_drifted: true,
    env_drifted: false,
  })
  render(<StackDetailPage envId="dev" stackId="s1" />)
  await settle()
  expect(document.body.textContent).toContain(i18n.t('backend.errors.stack.compose_file_missing.message'))
  expect(document.body.textContent).not.toContain(i18n.t('ui.stacks.reloadDisk'))
})

it('retains unsaved edits until a disk reload is confirmed and succeeds', async () => {
  editStack()
  const disk = 'services: {db: {image: postgres}}'
  vi.mocked(commands.checkStackDrift).mockResolvedValueOnce({
    compose_drifted: true,
    env_drifted: false,
    compose_exists: true,
  })
  const reload = vi.spyOn(commands, 'reloadStackFromDisk').mockResolvedValue({ ...detail, compose_yaml: disk })
  render(<StackDetailPage envId="dev" stackId="s1" />)
  await settle()
  input(yamlField(), changedYaml)
  await click(i18n.t('ui.stacks.reloadDisk'))
  expect(reload).not.toHaveBeenCalled()
  await click(i18n.t('ui.common.cancel'))
  expect(yamlField().value).toBe(changedYaml)
  await click(i18n.t('ui.stacks.reloadDisk'))
  await click(i18n.t('ui.common.reload'))
  await settle()
  expect(reload).toHaveBeenCalledWith('dev', 's1')
  expect(yamlField().value).toBe(disk)
  expect(saveAll().disabled).toBe(true)
})

it.each([0, 2])('scales a declared service to %i replicas and preserves the service on retry', async (count) => {
  editStack()
  const { deploy } = stream({ type: 'done', payload: failure })
  render(<StackDetailPage envId="dev" stackId="s1" />)
  await click(i18n.t('ui.workspace.tabContainers'))
  const items = await openRowMenu('web')
  await act(async () => items.find((item) => item.textContent === i18n.t('ui.stacks.scale'))!.click())
  const replicas = document.querySelector<HTMLInputElement>('input[type=number]')!
  input(replicas, '51')
  expect(button(i18n.t('ui.common.confirm')).disabled).toBe(true)
  input(replicas, String(count))
  await click(i18n.t('ui.common.confirm'))
  await settle()
  expect(document.querySelector('[role=dialog] ol')?.textContent).toContain(
    i18n.t(count === 0 ? 'ui.tasks.scaleToZero' : 'ui.appstore.stepStart')
  )
  await click(i18n.t('ui.common.retry'))
  expect(deploy).toHaveBeenCalledTimes(2)
  for (const [, request] of deploy.mock.calls)
    expect(request).toEqual({ kind: 'scale', stack_id: 's1', service: 'web', replicas: count })
})

function mockLogStream() {
  editStack()
  vi.spyOn(commands, 'getStackLogs').mockResolvedValue('snapshot')
  const stop = vi.spyOn(commands, 'stopStackLogStream').mockResolvedValue(null)
  const off = vi.fn()
  const listen = vi.spyOn(events.stackLogChunk, 'listen').mockResolvedValue(off)
  function send(stream_id: string, chunk: string, done = false) {
    listen.mock.calls[listen.mock.calls.length - 1][0]({
      event: 'stack-log-chunk',
      id: 1,
      payload: { stream_id, chunk, done, error: null },
    })
  }
  const start = vi.spyOn(commands, 'startStackLogStream').mockResolvedValue('first')
  const flush = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 70))
    })
  return { start, stop, off, send, flush }
}

async function openStream() {
  measureLogs()
  history.replaceState(null, '', '/env/dev/stacks/s1?tab=logs')
  render(<StackDetailPage envId="dev" stackId="s1" />)
  await settle()
  await click(i18n.t('ui.logs.follow'))
  return document.querySelector<HTMLElement>('[role=log]')!
}

it('preserves scroll position while reading history and follows again near the bottom', async () => {
  const { send, flush } = mockLogStream()
  const log = await openStream()
  send('first', 'line\n'.repeat(25))
  await flush()
  const viewport = log.firstElementChild as HTMLElement
  const sizer = viewport.firstElementChild as HTMLElement
  Object.defineProperties(viewport, {
    scrollHeight: { get: () => Number.parseInt(sizer.style.height) },
    scrollTo: {
      value: ({ top }: ScrollToOptions) => {
        viewport.scrollTop = top!
      },
    },
  })
  const scroll = (top: number) =>
    act(() => {
      viewport.scrollTop = top
      viewport.dispatchEvent(new Event('scroll'))
    })
  scroll(140)
  send('first', 'first line\n')
  await flush()
  expect(viewport.scrollHeight).toBe(520)
  expect(viewport.scrollTop).toBe(140)
  scroll(400)
  send('first', 'second line')
  await flush()
  expect(viewport.scrollTop).toBe(440)
  scroll(viewport.scrollTop)
  expect(log.textContent).toContain('second line')
})

it('discards buffered and pending logs on stop and shows the final frame even while paused', async () => {
  const { start, stop, send, flush } = mockLogStream()
  const log = await openStream()
  send('first', 'old')
  await flush()
  expect(log.textContent).toBe('old')
  send('first', 'pending')
  await click(i18n.t('ui.logs.stopFollow'))
  await settle()
  expect(stop).toHaveBeenCalledWith('first')
  expect(log.textContent).toBe('snapshot')
  start.mockResolvedValueOnce('second')
  await click(i18n.t('ui.logs.follow'))
  expect(log.textContent).toBe(i18n.t('ui.workbench.noLogs'))
  await click(i18n.t('ui.logs.pauseLogs'))
  act(() => send('second', 'final', true))
  expect(log.textContent).toBe('final')
  expect(document.body.textContent).toContain(i18n.t('ui.logs.logsEnded'))
  expect(
    document.querySelector<HTMLButtonElement>('button[aria-label="' + i18n.t('ui.logs.pauseLogs') + '"]')?.disabled
  ).toBe(true)
  expect(document.querySelector('button[aria-label="' + i18n.t('ui.logs.resumeLogs') + '"]')).toBeNull()
})

it('reassembles split colors without leaking formatting to another service', async () => {
  const { send, flush } = mockLogStream()
  const log = await openStream()
  send('first', 'demo-worker-1 | \x1b[38;5;')
  await flush()
  expect(log.textContent).toBe('demo-worker-1 | ')
  send('first', '117mready')
  await flush()
  expect(log.querySelector<HTMLElement>('span[style]')?.style.color).toBe('rgb(135, 215, 255)')
  send('first', ' <ok>\nweb | plain\n')
  await flush()
  expect(log.querySelector('span[style]')?.textContent).toBe('ready <ok>')
  expect(log.querySelector('[data-index="1"]')?.textContent).toBe('web | plain')
  expect(log.querySelectorAll('span[style]')).toHaveLength(1)
})

it('trims a full log buffer to the next complete line', async () => {
  const { send } = mockLogStream()
  const log = await openStream()
  act(() => send('first', 'x'.repeat(1024 * 1024) + '😀\nretained', true))
  expect(log.textContent).toBe('retained')
})

it('copies the paused output with original line endings and clears partial lines without restarting', async () => {
  const { send, flush, start } = mockLogStream()
  const copy = vi.spyOn(clipboard, 'copyText').mockResolvedValue(true)
  const log = await openStream()
  send('first', 'first\r')
  send('first', '\n\npartial')
  await flush()
  await click(i18n.t('ui.logs.pauseLogs'))
  send('first', ' hidden')
  await flush()
  await click(i18n.t('ui.logs.copyAll'))
  expect(copy).toHaveBeenCalledWith('first\r\n\npartial')
  await click(i18n.t('ui.logs.clearLogs'))
  send('first', 'new')
  await flush()
  expect(log.textContent).toBe(i18n.t('ui.workbench.noLogs'))
  await click(i18n.t('ui.logs.resumeLogs'))
  expect(log.textContent).toBe('new')
  expect(start).toHaveBeenCalledOnce()
})

it('follows only its own log stream, freezes the view and stops on filter changes and unmount', async () => {
  const { start, stop, off, send, flush } = mockLogStream()
  let resolve!: (id: string) => void
  const pending = new Promise<string>((accept) => {
    resolve = accept
  })
  start
    .mockImplementationOnce(async () => {
      send('other', 'wrong')
      send('first', 'hello')
      return 'first'
    })
    .mockReturnValueOnce(pending)
  const log = await openStream()
  await flush()
  expect(log.textContent).toBe('hello')
  await click(i18n.t('ui.logs.pauseLogs'))
  send('first', ' world')
  await flush()
  expect(log.textContent).toBe('hello')
  await click(i18n.t('ui.logs.resumeLogs'))
  expect(log.textContent).toBe('hello world')
  await click(i18n.t('ui.logs.clearLogs'))
  expect(log.textContent).toBe(i18n.t('ui.workbench.noLogs'))
  const service = await openFilter(i18n.t('ui.stacks.allServices'))
  await service.choose('web')
  await settle()
  expect(stop).toHaveBeenCalledWith('first')
  expect(start).toHaveBeenLastCalledWith('dev', 's1', 100, false, 'web')
  render(null)
  await act(async () => resolve('second'))
  expect(stop).toHaveBeenCalledWith('second')
  expect(off).toHaveBeenCalledTimes(2)
})
