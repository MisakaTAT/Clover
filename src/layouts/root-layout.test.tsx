import { openFilter } from '@/shared/components/__tests__/filter-select-helpers'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { clearMocks } from '@tauri-apps/api/mocks'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { APP_SETTINGS_STORAGE_KEY } from '@/app/settings-store'
import { appLocation as router } from '@/shared/lib/app-router'

import { formatHotkeyLabel } from '@/shared/lib/hotkeys'
import { getErrorMessage } from '@/shared/lib/errors'
import TerminalPanel from '@/features/terminal/ui/terminal-panel'
import { AppSettingsProvider } from '@/app/settings-provider'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components/toast'
import { commands, events, mockCommands, type DockerEngineInfo, type ImageTaskFrame } from '@/types/app-bindings'
import type { Environment } from '@/features/environments/model/environment-schema'
import Layout from '@/layouts/root-layout'
import i18n from '@/app/i18n'

vi.mock('@/shared/lib/app-router', async (original) => {
  const { memoryLocation } = await import('wouter/memory-location')
  return {
    ...(await original<typeof import('@/shared/lib/app-router')>()),
    appLocation: memoryLocation({ record: true }),
  }
})
const appLocation = router as typeof router & { history: string[]; reset: () => void }
const currentPath = () => new URL(appLocation.history[appLocation.history.length - 1], 'https://example.org')

const stream = vi.hoisted(() => ({ status: 'connected', subscriptions: 0 }))
vi.mock('@/shared/api/events', async (original) => {
  const { useEffect } = await import('react')
  const empty: never[] = []
  const history = { subscribe: () => () => {}, getSnapshot: () => empty }
  return {
    ...(await original<typeof import('@/shared/api/events')>()),
    useDockerEventInvalidation(id: string, enabled: boolean) {
      useEffect(() => {
        if (!enabled) return
        stream.subscriptions++
        return () => {
          stream.subscriptions--
        }
      }, [id, enabled])
      return { history, status: stream.status, clearEvents: vi.fn() }
    },
  }
})
vi.mock('@/features/containers/ui/container-detail-page', () => ({ ContainerDetailPage: () => null }))
vi.mock('@/features/containers/ui/container-panel', () => ({ default: () => null }))
vi.mock('@/pages/port-forward', () => ({ default: () => null }))
vi.mock('@/features/engine/ui/environment-overview', () => ({
  default: ({ envId }: { envId: string }) => <div data-dashboard={envId} />,
}))
vi.mock('@/features/terminal/ui/terminal-panel', () => ({
  default: vi.fn(({ envId }: { envId: string }) => <div data-terminal={envId} />),
}))

const local: Environment = {
  id: 'local',
  name: 'Local',
  created_at: '',
  updated_at: '',
  connection_revision: 0,
  host_os: null,
  group_name: null,
  tags: [],
  connection: { kind: 'local', socket_path: '/run/docker.sock' },
  capabilities: { daemon_config: true, port_forward: false, host_shell: true },
}
const ssh: Environment = {
  ...local,
  id: 'ssh',
  name: 'Production',
  connection: {
    kind: 'ssh',
    host: 'host.test',
    port: 22,
    username: 'alice',
    auth: { type: 'agent' },
    elevation: { mode: 'none', reuse_ssh_password: false, has_password: false },
    proxy_jump: null,
    docker_host_override: null,
  },
  capabilities: { ...local.capabilities, port_forward: true },
}
const tls: Environment = {
  ...local,
  id: 'remote',
  name: 'Remote',
  connection: {
    kind: 'tcp_tls',
    endpoint: 'https://example.test',
    tls_verify: true,
    ca_cert_pem: null,
    client_cert_pem: null,
  },
  capabilities: { ...local.capabilities, host_shell: false, daemon_config: false },
}

beforeEach(() => {
  vi.spyOn(events.imageUpdatesChanged, 'listen').mockResolvedValue(vi.fn())
  vi.spyOn(events.portForwardsChanged, 'listen').mockResolvedValue(vi.fn())
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  })
})
let root: Root
const client = createQueryClient()
async function mount(path: string, environments: Environment[], checked = environments) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  appLocation.navigate(path)
  vi.spyOn(commands, 'listEnvironments').mockResolvedValue(environments)
  vi.spyOn(commands, 'checkDockerAccess').mockRejectedValue(new Error('Unexpected access check'))
  vi.spyOn(commands, 'getDockerInfo').mockRejectedValue(new Error('Unexpected info request'))
  vi.spyOn(commands, 'listKnownHosts').mockResolvedValue([])
  client.setQueryData(qk.environments(), environments)
  for (const env of checked) client.setQueryData(qk.dockerAccess(env.id), { containers: '3', containers_running: '2' })
  const node = document.createElement('div')
  document.body.appendChild(node)
  root = createRoot(node)
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <AppSettingsProvider>
          <Layout />
        </AppSettingsProvider>
      </QueryClientProvider>
    )
  )
  await act(async () => vi.dynamicImportSettled())
  return node
}

afterEach(() => {
  act(() => root.unmount())
  clearMocks()
  stream.status = 'connected'
  client.clear()
  document.body.replaceChildren()
  appLocation.reset()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('restores the last environment and gates direct routes by capabilities', async () => {
  localStorage.setItem('clover.activeEnvironmentId', tls.id)
  const node = await mount('/', [local, tls])
  expect(currentPath().pathname).toBe('/env/remote/dashboard')
  expect(node.querySelector('[data-dashboard="remote"]')).toBeTruthy()
  expect(node.querySelector(`nav [title="${i18n.t('ui.workspace.tabTerminal')}"]`)).toBeNull()
  act(() => appLocation.navigate('/env/remote/engine'))
  expect(currentPath().pathname).toBe('/env/remote/dashboard')
})

it('opens the default environment on startup and keeps manual switches for the current session', async () => {
  localStorage.setItem('clover.activeEnvironmentId', tls.id)
  localStorage.setItem('clover.defaultEnvironmentId', ssh.id)
  const node = await mount('/', [local, ssh, tls])
  expect(currentPath().pathname).toBe('/env/ssh/dashboard')
  expect(node.querySelector('[data-dashboard="ssh"]')).toBeTruthy()
  act(() => appLocation.navigate('/env/remote/containers'))
  await act(async () => appLocation.navigate('/environments'))
  await act(async () => vi.dynamicImportSettled())
  expect(node.querySelector('article[aria-current=true] h2')?.textContent).toBe(tls.name)
  await click(rail, i18n.t('ui.nav.workspace'))
  expect(currentPath().pathname).toBe('/env/remote/dashboard')
  expect(localStorage.getItem('clover.defaultEnvironmentId')).toBe(ssh.id)
})

it('sets, moves and clears the startup star without switching environments', async () => {
  const node = await mount('/environments', [local, ssh, tls])
  const star = (env: Environment) => labeled(`article[aria-label="${env.name}"]`, i18n.t('ui.env.makeDefault'))!
  await act(async () => star(ssh).click())
  expect(star(ssh).getAttribute('aria-pressed')).toBe('true')
  expect(localStorage.getItem('clover.defaultEnvironmentId')).toBe(ssh.id)
  await act(async () => star(tls).click())
  expect(star(ssh).getAttribute('aria-pressed')).toBe('false')
  expect(star(tls).getAttribute('aria-pressed')).toBe('true')
  expect(localStorage.getItem('clover.defaultEnvironmentId')).toBe(tls.id)
  expect(node.querySelector('article[aria-current=true] h2')?.textContent).toBe(local.name)
  await act(async () => star(tls).click())
  expect(star(tls).getAttribute('aria-pressed')).toBe('false')
  expect(localStorage.getItem('clover.defaultEnvironmentId')).toBe('')
  expect(currentPath().pathname).toBe('/environments')
})

it('clears a deleted default and falls back to the last available environment', async () => {
  localStorage.setItem('clover.defaultEnvironmentId', 'gone')
  localStorage.setItem('clover.activeEnvironmentId', tls.id)
  await mount('/', [local, tls])
  expect(currentPath().pathname).toBe('/env/remote/dashboard')
  expect(localStorage.getItem('clover.defaultEnvironmentId')).toBe('')
})

it('keeps host terminal navigation out of local Docker environments', async () => {
  const node = await mount('/env/local/terminal', [local])
  expect(currentPath().pathname).toBe('/env/local/dashboard')
  expect(node.querySelector('[data-terminal]')).toBeNull()
  expect(labeled('nav', i18n.t('ui.workspace.tabTerminal'))).toBeNull()
  act(() => appLocation.navigate('/environments'))
  expect(labeled('article', i18n.t('ui.workspace.tabTerminal'))).toBeNull()
})

it('prefetches host metrics once for the current supported environment only', async () => {
  const read = vi.spyOn(commands, 'getHostMetrics').mockResolvedValue(null)
  await mount('/env/ssh/containers', [ssh, local, tls])
  expect(read).toHaveBeenCalledExactlyOnceWith(ssh.id)
  await act(async () => appLocation.navigate('/env/ssh/dashboard'))
  await act(async () => appLocation.navigate('/env/remote/dashboard'))
  expect(read).toHaveBeenCalledTimes(1)
  await act(async () => appLocation.navigate('/env/local/containers'))
  expect(read).toHaveBeenCalledTimes(2)
  expect(read).toHaveBeenLastCalledWith(local.id)
})

it('keeps SSH handshakes and live sessions mounted beyond the three recent terminal views', async () => {
  const hosts = Array.from({ length: 6 }, (_, i) => ({ ...ssh, id: 'host' + i, name: 'Host ' + i }))
  const node = await mount('/env/host0/terminal', hosts)
  const terminal = (id: string) => node.querySelector('[data-terminal="' + id + '"]')
  const first = terminal('host0')
  const report = vi.mocked(TerminalPanel).mock.lastCall![0].onSessionChange!
  act(() => report('host0', 'connecting'))
  await act(async () => appLocation.navigate('/env/host1/terminal'))
  const second = terminal('host1')
  act(() => report('host1', 'connected'))
  for (const host of hosts.slice(2)) await act(async () => appLocation.navigate('/env/' + host.id + '/terminal'))
  expect(terminal('host0')).toBe(first)
  expect(terminal('host1')).toBe(second)
  expect(terminal('host2')).toBeNull()
  expect(node.querySelectorAll('[data-terminal]')).toHaveLength(5)
  await click('nav', hosts[5].name)
  expect(button(hosts[0].name).textContent).toContain(i18n.t('ui.terminal.connectingRemote'))
  expect(button(hosts[1].name).textContent).toContain(i18n.t('ui.terminal.connected'))
  act(() => report('host0'))
  expect(terminal('host0')).toBeNull()
})

it('respects deep links and keeps the terminal mounted across environment changes', async () => {
  localStorage.setItem('clover.defaultEnvironmentId', tls.id)
  localStorage.setItem('clover.activeEnvironmentId', tls.id)
  const node = await mount('/env/ssh/terminal', [ssh, tls])
  const terminal = node.querySelector('[data-terminal="ssh"]')
  expect(terminal).toBeTruthy()
  expect(localStorage.getItem('clover.activeEnvironmentId')).toBe(ssh.id)
  act(() => appLocation.navigate('/env/remote/dashboard'))
  expect(node.querySelector('[data-terminal="ssh"]')).toBe(terminal)
  expect(terminal?.closest('[aria-hidden="true"]')).toBeTruthy()
  act(() => appLocation.navigate('/env/ssh/terminal'))
  expect(node.querySelector('[data-terminal="ssh"]')).toBe(terminal)
  expect(terminal?.closest('[aria-hidden="true"]')).toBeNull()
})

it('falls back to the first environment for a stale ID', async () => {
  localStorage.setItem('clover.activeEnvironmentId', 'gone')
  await mount('/env/gone/images', [local, tls])
  expect(currentPath().pathname).toBe('/env/local/dashboard')
})

it('offers all onboarding actions without environments', async () => {
  const node = await mount('/', [])
  expect(currentPath().pathname).toBe('/environments')
  expect(labeled(bar, i18n.t('ui.common.search'))).toBeNull()
  for (const key of ['ui.env.add', 'ui.env.import', 'ui.env.detect'] as const)
    expect(node.querySelector('main')?.textContent).toContain(i18n.t(key))
})

it('opens SSH security settings with filters', async () => {
  const node = await mount('/settings?tab=ssh-security&q=alpha', [])
  expect(currentPath().pathname + currentPath().search).toBe('/settings?tab=ssh-security&q=alpha')
  expect(node.querySelector('main aside')).toBeNull()
  expect(node.querySelector('nav [aria-current="page"]')?.textContent).toBe(i18n.t('ui.settings.nav.sshSecurity'))
  expect(node.querySelector('main > header')?.textContent).toContain(i18n.t('ui.settings.nav.sshSecurity'))
})

const button = (text: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes(text))!

function dialogGroup(label: string) {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('[role=dialog] nav button')).find(
    (item) => item.textContent === label
  )!
}

async function waitForButton(text: string) {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(button(text)).toBeDefined()
  })
}

it('tests an unnamed draft with the current socket and validates it without creating an environment', async () => {
  vi.spyOn(commands, 'detectLocalSockets').mockResolvedValue([])
  const create = vi.spyOn(commands, 'createEnvironment').mockResolvedValue('new')
  const test = vi.spyOn(commands, 'testEnvironmentConnection').mockResolvedValue(null)
  await mount('/environments?new=1', [])
  const socket = document.querySelector<HTMLInputElement>('input[name=socket_path]')!
  const changeSocket = (value: string) => {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(socket, value)
      socket.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const check = button(i18n.t('ui.environmentDialog.testConnection'))
  changeSocket('invalid')
  await act(async () => check.click())
  expect(test).not.toHaveBeenCalled()
  expect(socket.getAttribute('aria-invalid')).toBe('true')
  changeSocket(' /run/draft.sock ')
  await act(async () => check.click())
  expect(test).toHaveBeenCalledWith({
    source: 'draft',
    id: null,
    connection: { kind: 'local', socket_path: '/run/draft.sock' },
  })
  expect(create).not.toHaveBeenCalled()
  expect(commands.checkDockerAccess).not.toHaveBeenCalled()
  expect(document.querySelector('form')).toBeTruthy()
})

it('opens the certificate panel and focuses an invalid CA on connection test', async () => {
  vi.spyOn(commands, 'detectLocalSockets').mockResolvedValue([])
  const test = vi.spyOn(commands, 'testEnvironmentConnection').mockResolvedValue(null)
  await mount('/environments?new=1', [])
  await act(async () => button(i18n.t('ui.env.tcpTls')).click())
  enterText(document.querySelector<HTMLInputElement>('input[name=endpoint]')!, 'https://docker.test')
  const certificates = dialogGroup(i18n.t('ui.environmentDialog.certificates'))
  expect(certificates.hasAttribute('aria-current')).toBe(false)
  await act(async () => certificates.click())
  const ca = document.querySelector<HTMLTextAreaElement>('textarea[name=ca_cert_pem]')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ca, 'bad certificate')
    ca.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => dialogGroup(i18n.t('ui.environmentDialog.connection')).click())
  expect(ca.closest('section')?.hidden).toBe(true)
  await act(async () => button(i18n.t('ui.environmentDialog.testConnection')).click())
  expect(test).not.toHaveBeenCalled()
  expect(certificates.getAttribute('aria-current')).toBe('true')
  expect(certificates.getAttribute('aria-invalid')).toBe('true')
  expect(ca.closest('section')?.hidden).toBe(false)
  await vi.waitFor(() => expect(document.activeElement).toBe(ca))
  expect(ca.getAttribute('aria-invalid')).toBe('true')
})

it('navigates to the first invalid group on submit and skips the name error when testing', async () => {
  vi.spyOn(commands, 'detectLocalSockets').mockResolvedValue([])
  const create = vi.spyOn(commands, 'createEnvironment').mockResolvedValue('new')
  const test = vi.spyOn(commands, 'testEnvironmentConnection').mockResolvedValue(null)
  await mount('/environments?new=1', [])
  await act(async () => button(i18n.t('ui.env.sshRemote')).click())
  enterText(document.querySelector<HTMLInputElement>('input[name=host]')!, 'server.test')
  const connection = dialogGroup(i18n.t('ui.environmentDialog.connection'))
  const organization = dialogGroup(i18n.t('ui.environmentDialog.organization'))
  const submit = document.querySelector<HTMLButtonElement>('button[type=submit]')!
  await act(async () => organization.click())
  await act(async () => submit.click())
  expect(connection.getAttribute('aria-current')).toBe('true')
  await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector('input[name=name]')))
  expect(connection.getAttribute('aria-invalid')).toBe('true')
  await act(async () => organization.click())
  await act(async () => button(i18n.t('ui.environmentDialog.testConnection')).click())
  expect(connection.getAttribute('aria-current')).toBe('true')
  await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector('input[name=password]')))
  enterText(document.querySelector<HTMLInputElement>('input[name=name]')!, 'Production')
  await act(async () => organization.click())
  await act(async () => submit.click())
  expect(connection.getAttribute('aria-current')).toBe('true')
  await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector('input[name=password]')))
  expect(create).not.toHaveBeenCalled()
  expect(test).not.toHaveBeenCalled()
})

it('returns to connection and retains group and tag values across connection type changes', async () => {
  vi.spyOn(commands, 'detectLocalSockets').mockResolvedValue([])
  const create = vi.spyOn(commands, 'createEnvironment').mockResolvedValue('new')
  await mount('/environments?new=1', [])
  const organization = dialogGroup(i18n.t('ui.environmentDialog.organization'))
  await act(async () => organization.click())
  enterText(document.querySelector<HTMLInputElement>('input[name=group_name]')!, 'Infra')
  enterText(document.querySelector<HTMLInputElement>('input[name=tags]')!, 'dev, lab')
  expect(organization.getAttribute('aria-description')).toBe(i18n.t('ui.environmentDialog.configured'))
  await act(async () => button(i18n.t('ui.env.tcpTls')).click())
  expect(dialogGroup(i18n.t('ui.environmentDialog.connection')).getAttribute('aria-current')).toBe('true')
  enterText(document.querySelector<HTMLInputElement>('input[name=name]')!, 'Remote')
  enterText(document.querySelector<HTMLInputElement>('input[name=endpoint]')!, 'https://docker.test')
  await act(async () => document.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Remote', group_name: 'Infra', tags: ['dev', 'lab'] })
  )
})

it('tests unsaved TLS edits without updating the saved environment or its health', async () => {
  const update = vi.spyOn(commands, 'updateEnvironment').mockResolvedValue(true)
  const success = vi.spyOn(toast, 'success')
  const test = vi.spyOn(commands, 'testEnvironmentConnection').mockResolvedValue('27.5.1')
  await mount('/environments', [tls])
  await click('article', i18n.t('ui.common.edit'))
  await act(async () => document.querySelector<HTMLButtonElement>('[role=switch]')!.click())
  await act(async () => button(i18n.t('ui.environmentDialog.testConnection')).click())
  expect(test).toHaveBeenCalledWith({
    source: 'draft',
    id: tls.id,
    connection: { ...tls.connection, tls_verify: false, client_key_pem: null },
  })
  expect(success).toHaveBeenCalledWith(i18n.t('ui.env.success'), { description: 'Docker 27.5.1' })
  expect(update).not.toHaveBeenCalled()
  expect(commands.checkDockerAccess).not.toHaveBeenCalled()
  expect(document.querySelector('form')).toBeTruthy()
})

it('selects a detected socket and saves it with the Environment API', async () => {
  vi.spyOn(commands, 'detectLocalSockets').mockResolvedValue([
    { path: '/run/colima.sock', label: 'Colima', exists: true, accessible: true },
  ])
  const create = vi.spyOn(commands, 'createEnvironment').mockResolvedValue('new')
  await mount('/environments', [])
  await act(async () => button(i18n.t('ui.env.detect')).click())
  await waitForButton('Colima')
  await act(async () => button('Colima').click())
  expect(document.querySelector<HTMLInputElement>('input[name=socket_path]')?.value).toBe('/run/colima.sock')
  await act(async () => document.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ connection: { kind: 'local', socket_path: '/run/colima.sock' } })
  )
  expect(document.querySelector('form')).toBeNull()
})

it('switches SSH authentication, reveals individual secrets and focuses invalid custom proxy settings', async () => {
  vi.spyOn(commands, 'detectLocalSockets').mockResolvedValue([])
  const test = vi.spyOn(commands, 'testEnvironmentConnection').mockResolvedValue(null)
  await mount('/environments?new=1', [])
  await act(async () => button(i18n.t('ui.env.sshRemote')).click())
  const field = (name: string) => document.querySelector<HTMLInputElement>('input[name=' + name + ']')!
  const toggleVisibility = async (name: string) => {
    const input = field(name)
    const toggle = input.parentElement!.querySelector('button')!
    expect(input.type).toBe('password')
    expect(toggle.getAttribute('aria-label')).toBe(i18n.t('ui.settings.network.show'))
    await act(async () => toggle.click())
    expect(input.type).toBe('text')
    expect(toggle.getAttribute('aria-label')).toBe(i18n.t('ui.settings.network.hide'))
    await act(async () => toggle.click())
    expect(input.type).toBe('password')
  }
  enterText(field('host'), 'server.test')
  expect(field('port').placeholder).toBe('22')
  expect(field('username').placeholder).toBe('root')
  const docker = dialogGroup(i18n.t('ui.environmentDialog.dockerAccess'))
  const agent = button(i18n.t('ui.env.agent'))
  expect(agent.closest('section')?.hidden).toBe(false)
  expect(field('password').placeholder).toBe(i18n.t('ui.env.loginHint'))
  await toggleVisibility('password')
  const key = button(i18n.t('ui.env.keyFile'))
  await act(async () => key.click())
  expect(key.getAttribute('aria-pressed')).toBe('true')
  expect(field('passphrase').placeholder).toBe(i18n.t('ui.env.passphraseHint'))
  await toggleVisibility('passphrase')
  await act(async () => agent.click())
  expect(agent.getAttribute('aria-pressed')).toBe('true')
  expect(field('passphrase')).toBeNull()
  expect(document.body.textContent).toContain(i18n.t('ui.environmentDialog.agentDesc'))
  await act(async () => docker.click())
  await act(async () => environmentSwitch(i18n.t('ui.env.elevation')).click())
  expect(field('sudo_password').placeholder).toBe(i18n.t('ui.env.sudoHint'))
  await toggleVisibility('sudo_password')
  const network = dialogGroup(i18n.t('ui.environmentDialog.network'))
  await act(async () => network.click())
  await act(async () => button(i18n.t('ui.env.proxyManual')).click())
  expect(field('proxy_url').placeholder).toBe('http://127.0.0.1:7890')
  expect(field('proxy_password').placeholder).toBe(i18n.t('ui.env.proxyPassword'))
  await toggleVisibility('proxy_password')
  await act(async () => docker.click())
  expect(network.getAttribute('aria-description')).toBe(i18n.t('ui.environmentDialog.configured'))
  await act(async () => button(i18n.t('ui.environmentDialog.testConnection')).click())
  expect(network.getAttribute('aria-current')).toBe('true')
  expect(network.getAttribute('aria-invalid')).toBe('true')
  expect(network.hasAttribute('aria-description')).toBe(false)
  await vi.waitFor(() => expect(document.activeElement).toBe(field('proxy_url')))
  expect(field('proxy_url').getAttribute('aria-invalid')).toBe('true')
  expect(test).not.toHaveBeenCalled()
})

it('tests an SSH Agent connection directly from the connection panel without a login secret', async () => {
  const test = vi.spyOn(commands, 'testEnvironmentConnection').mockResolvedValue(null)
  await mount('/environments?new=ssh', [])
  const agent = button(i18n.t('ui.env.agent'))
  expect(agent.closest('section')?.hidden).toBe(false)
  enterText(document.querySelector<HTMLInputElement>('input[name=host]')!, 'server.test')
  await act(async () => agent.click())
  expect(document.querySelector('input[name=password]')).toBeNull()
  await act(async () => button(i18n.t('ui.environmentDialog.testConnection')).click())
  expect(test).toHaveBeenCalledWith(
    expect.objectContaining({
      connection: expect.objectContaining({ kind: 'ssh', auth: { type: 'agent' } }),
    })
  )
})

it('only validates and sends a jump host when enabled', async () => {
  vi.spyOn(commands, 'detectLocalSockets').mockResolvedValue([])
  const test = vi.spyOn(commands, 'testEnvironmentConnection').mockResolvedValue(null)
  await mount('/environments?new=1', [])
  const sshTab = Array.from(document.querySelectorAll<HTMLButtonElement>('[role=tab]')).find(
    (tab) => tab.textContent === i18n.t('ui.env.sshRemote')
  )!
  await act(async () => sshTab.click())
  const input = (name: string) => document.querySelector<HTMLInputElement>(`input[name=${name}]`)
  const type = (name: string, value: string) => {
    const field = input(name)!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  type('host', 'server.test')
  expect(input('password')?.value).toBe('')
  type('password', 'draft')
  const network = dialogGroup(i18n.t('ui.environmentDialog.network'))
  await act(async () => network.click())
  const toggle = environmentSwitch(i18n.t('ui.env.useJump'))
  const check = button(i18n.t('ui.environmentDialog.testConnection'))
  expect(input('proxy_jump')).toBeNull()
  await act(async () => toggle.click())
  await act(async () => dialogGroup(i18n.t('ui.environmentDialog.connection')).click())
  await act(async () => check.click())
  expect(network.getAttribute('aria-current')).toBe('true')
  await vi.waitFor(() => expect(document.activeElement).toBe(input('proxy_jump')))
  expect(test).not.toHaveBeenCalled()
  expect(input('proxy_jump')?.getAttribute('aria-invalid')).toBe('true')
  type('proxy_jump', 'user@gateway:22')
  await act(async () => check.click())
  expect(test).toHaveBeenCalledWith(
    expect.objectContaining({
      connection: expect.objectContaining({
        proxy_jump: 'user@gateway:22',
        auth: { type: 'password', password: 'draft' },
      }),
    })
  )
  await act(async () => toggle.click())
  expect(input('proxy_jump')).toBeNull()
  await act(async () => check.click())
  expect(test).toHaveBeenLastCalledWith(
    expect.objectContaining({
      connection: expect.objectContaining({ proxy_jump: null }),
    })
  )
})

function environmentSwitch(label: string) {
  return Array.from(document.querySelectorAll('label'))
    .find((el) => el.textContent === label)!
    .querySelector<HTMLElement>('[role=switch]')!
}

it.each([null, 'gateway'])('allows changing jump hosts when editing SSH (%s)', async (proxy_jump) => {
  if (ssh.connection.kind !== 'ssh') throw new Error('Expected SSH fixture')
  await mount('/environments', [{ ...ssh, connection: { ...ssh.connection, proxy_jump } }])
  await click('article', i18n.t('ui.common.edit'))
  const input = document.querySelector<HTMLInputElement>('input[name=proxy_jump]')
  expect(input?.value ?? null).toBe(proxy_jump)
  const network = dialogGroup(i18n.t('ui.environmentDialog.network'))
  expect(network.hasAttribute('aria-description')).toBe(!!proxy_jump)
  await act(async () => network.click())
  if (input) expect(input.readOnly).toBe(false)
  const toggle = environmentSwitch(i18n.t('ui.env.useJump'))
  await act(async () => toggle.click())
  expect(!!document.querySelector('input[name=proxy_jump]')).toBe(!proxy_jump)
})

it('isolates login and sudo drafts when changing a saved SSH target', async () => {
  if (ssh.connection.kind !== 'ssh') throw new Error('Expected SSH fixture')
  const test = vi.spyOn(commands, 'testEnvironmentConnection').mockResolvedValue(null)
  const save = vi.spyOn(commands, 'updateEnvironment').mockResolvedValue(true)
  await mount('/environments', [
    {
      ...ssh,
      connection: {
        ...ssh.connection,
        auth: { type: 'password' },
        elevation: { mode: 'sudo', reuse_ssh_password: false, has_password: true },
      },
    },
  ])
  await click('article', i18n.t('ui.common.edit'))
  const field = (name: string) => document.querySelector<HTMLInputElement>('input[name=' + name + ']')!
  const check = button(i18n.t('ui.environmentDialog.testConnection'))
  const docker = dialogGroup(i18n.t('ui.environmentDialog.dockerAccess'))
  expect(field('sudo_password').type).toBe('password')
  for (const name of ['password', 'sudo_password']) {
    expect(field(name).placeholder).toBe(i18n.t('ui.settings.network.keep'))
    if (name === 'sudo_password') await act(async () => docker.click())
    enterText(field(name), 'old draft')
  }
  const connection = dialogGroup(i18n.t('ui.environmentDialog.connection'))
  await act(async () => connection.click())
  enterText(field('host'), 'new.test')
  expect(document.body.textContent).toContain(i18n.t('ui.env.targetChanged'))
  for (const name of ['password', 'sudo_password']) {
    expect(field(name).value).toBe('')
  }
  expect(field('password').placeholder).toBe(i18n.t('ui.env.loginHint'))
  expect(field('sudo_password').placeholder).toBe(i18n.t('ui.env.enterSudo'))
  await act(async () => check.click())
  expect(connection.getAttribute('aria-current')).toBe('true')
  expect(docker.getAttribute('aria-invalid')).toBe('true')
  await vi.waitFor(() => expect(document.activeElement).toBe(field('password')))
  await act(async () => document.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
  expect(test).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  enterText(field('password'), 'new login')
  await act(async () => check.click())
  expect(docker.getAttribute('aria-current')).toBe('true')
  await vi.waitFor(() => expect(document.activeElement).toBe(field('sudo_password')))
  enterText(field('sudo_password'), 'new sudo')
  await act(async () => connection.click())
  enterText(field('port'), '2222')
  await act(async () => check.click())
  expect(test).toHaveBeenCalledWith(
    expect.objectContaining({
      id: ssh.id,
      connection: expect.objectContaining({
        host: 'new.test',
        port: 2222,
        auth: { type: 'password', password: 'new login' },
        elevation: expect.objectContaining({ mode: 'sudo', reuse_ssh_password: false, password: 'new sudo' }),
      }),
    })
  )
  await act(async () => docker.click())
  await act(async () => environmentSwitch(i18n.t('ui.env.reuseLoginPassword')).click())
  expect(field('sudo_password')).toBeNull()
  await act(async () => document.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
  expect(save).toHaveBeenCalledWith(
    ssh.id,
    expect.objectContaining({
      connection: expect.objectContaining({
        elevation: expect.objectContaining({ mode: 'sudo', reuse_ssh_password: true, password: null }),
      }),
    })
  )
})

it('imports SSH configuration from the add dialog without creating a test environment', async () => {
  const test = vi.spyOn(commands, 'testEnvironmentConnection').mockResolvedValue(null)
  vi.spyOn(commands, 'detectLocalSockets').mockResolvedValue([])
  vi.spyOn(commands, 'listSshConfigHosts').mockResolvedValue([
    {
      alias: 'production',
      hostname: 'host.test',
      port: 2200,
      user: 'alice',
      identity_file: '~/.ssh/key',
      proxy_jump: 'jump',
    },
  ])
  const create = vi.spyOn(commands, 'createEnvironment').mockResolvedValue('new')
  await mount('/environments?new=1', [])
  expect(currentPath().search).toBe('')
  const tab = Array.from(document.querySelectorAll<HTMLButtonElement>('[role=tab]')).find(
    (b) => b.textContent === i18n.t('ui.env.sshRemote')
  )!
  await act(async () => tab.click())
  expect(document.querySelector('input[name=proxy_jump]')).toBeNull()
  expect(commands.listSshConfigHosts).not.toHaveBeenCalled()
  await act(async () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('[role=dialog] button'))
      .find((b) => b.textContent === i18n.t('ui.environmentDialog.importSsh'))!
      .click()
  )
  const options = () => document.querySelectorAll<HTMLElement>('[data-slot=combobox-content] [role=option]')
  await vi.waitFor(async () => {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(options()[0]?.textContent).toContain('production')
  })
  expect(document.querySelectorAll('[data-slot=dialog-content]')).toHaveLength(1)
  const search = document.querySelector<HTMLInputElement>('[data-slot=combobox-content] input')!
  enterText(search, 'unmatched')
  expect(options()).toHaveLength(0)
  enterText(search, 'ALICE')
  expect(options()).toHaveLength(1)
  await act(async () => options()[0].click())
  expect(document.querySelector('[data-slot=combobox-content]')).toBeNull()
  expect(dialogGroup(i18n.t('ui.environmentDialog.connection')).getAttribute('aria-current')).toBe('true')
  expect(dialogGroup(i18n.t('ui.environmentDialog.network')).getAttribute('aria-description')).toBe(
    i18n.t('ui.environmentDialog.configured')
  )
  expect(document.querySelector<HTMLInputElement>('input[name=proxy_jump]')?.value).toBe('jump')
  expect(document.querySelector<HTMLInputElement>('input[name=key_path]')?.value).toBe('~/.ssh/key')
  await act(async () => button(i18n.t('ui.environmentDialog.testConnection')).click())
  expect(test).toHaveBeenCalledWith({
    source: 'draft',
    id: null,
    connection: expect.objectContaining({
      kind: 'ssh',
      host: 'host.test',
      port: 2200,
      proxy_jump: 'jump',
      auth: { type: 'key_file', key_path: '~/.ssh/key', passphrase: null, has_passphrase: false },
      elevation: { mode: 'none', reuse_ssh_password: false, has_password: false, password: null },
      proxy: { mode: 'direct', url: '', username: null, password: null, has_password: false },
    }),
  })
  expect(create).not.toHaveBeenCalled()
  await act(async () => document.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'production',
      connection: {
        kind: 'ssh',
        host: 'host.test',
        port: 2200,
        username: 'alice',
        auth: { type: 'key_file', key_path: '~/.ssh/key', passphrase: null, has_passphrase: false },
        elevation: { mode: 'none', reuse_ssh_password: false, has_password: false, password: null },
        proxy: { mode: 'direct', url: '', username: null, password: null, has_password: false },
        proxy_jump: 'jump',
        docker_host_override: null,
      },
    })
  )
})

it('shows Docker Access on initial connection failure and restores the dashboard after automatic recovery', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  let finish!: (info: DockerEngineInfo) => void
  try {
    const node = await mount('/env/local/dashboard', [local], [])
    const next = i18n.t('ui.accessGuide.retryIn', { seconds: 30 })
    await vi.waitFor(() => expect(node.textContent).toContain(next))
    expect(node.querySelector('[data-dashboard]')).toBeNull()
    expect(node.textContent).toContain(i18n.t('ui.workspace.recheck'))
    const check = vi.mocked(commands.checkDockerAccess).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    await act(async () => vi.advanceTimersByTimeAsync(28_000))
    expect(check).toHaveBeenCalledTimes(1)
    await act(async () => vi.advanceTimersByTimeAsync(2_000))
    const note = () => node.querySelector('p[role=timer]')?.textContent
    await vi.waitFor(() => expect(note()).toBe(i18n.t('ui.accessGuide.checkingTimeout', { seconds: 90 })))
    await act(async () => vi.advanceTimersByTimeAsync(1_000))
    expect(note()).toBe(i18n.t('ui.accessGuide.checkingTimeout', { seconds: 89 }))
    await act(async () => finish({ containers: '1' } as DockerEngineInfo))
    await vi.waitFor(() => expect(node.querySelector('[data-dashboard]')).toBeTruthy())
    expect(node.textContent).not.toContain(next)
    await act(async () => vi.advanceTimersByTimeAsync(60_000))
    expect(check).toHaveBeenCalledTimes(2)
    expect(commands.getDockerInfo).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('keeps the access countdown visible and counts down the probe timeout during a manual retry', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  let finish!: (info: DockerEngineInfo) => void
  try {
    const node = await mount('/env/local/dashboard', [local], [])
    await vi.waitFor(() => expect(node.textContent).toContain(i18n.t('ui.accessGuide.retryIn', { seconds: 30 })))
    await act(async () => vi.advanceTimersByTimeAsync(1_000))
    expect(node.textContent).toContain(i18n.t('ui.accessGuide.retryIn', { seconds: 29 }))
    vi.mocked(commands.checkDockerAccess).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    await act(async () => button(i18n.t('ui.workspace.recheck')).click())
    const note = () => node.querySelector('p.text-xs.text-muted-foreground.tabular-nums')?.textContent
    await vi.waitFor(() => expect(note()).toBe(i18n.t('ui.accessGuide.checkingTimeout', { seconds: 90 })))
    await act(async () => vi.advanceTimersByTimeAsync(1_000))
    expect(note()).toBe(i18n.t('ui.accessGuide.checkingTimeout', { seconds: 89 }))
    expect(node.textContent).toContain(i18n.t('ui.workspace.recheck'))
    await act(async () => finish({ containers: '1' } as DockerEngineInfo))
    await vi.waitFor(() => expect(node.querySelector('[data-dashboard]')).toBeTruthy())
  } finally {
    vi.useRealTimers()
  }
})

it('returns to Docker Access when a background probe fails and restores the dashboard on recheck', async () => {
  const node = await mount('/env/local/dashboard', [local])
  expect(node.querySelector('[data-dashboard]')).toBeTruthy()
  await act(async () => {
    await client.invalidateQueries({ queryKey: qk.dockerAccess(local.id) })
  })
  await vi.waitFor(() => expect(node.textContent).toContain(i18n.t('ui.env.manage')))
  expect(node.querySelector('[data-dashboard]')).toBeNull()
  expect(node.textContent).toContain(i18n.t('ui.workspace.recheck'))
  vi.mocked(commands.checkDockerAccess).mockResolvedValue({ containers: '1' } as DockerEngineInfo)
  await act(async () => button(i18n.t('ui.workspace.recheck')).click())
  await vi.waitFor(() => expect(node.querySelector('[data-dashboard]')).toBeTruthy())
  expect(node.textContent).not.toContain(i18n.t('ui.workspace.recheck'))
  expect(currentPath().pathname).toBe('/env/local/dashboard')
})

it('collapses the Docker Access details by default and when the SSH error changes', async () => {
  const node = await mount('/env/ssh/dashboard', [ssh], [])
  vi.mocked(commands.checkDockerAccess).mockRejectedValue({
    kind: 'timeout',
    code: 'ssh.connect_timeout',
    params: { host: 'host.test', port: 22 },
    detail: 'SSH handshake did not respond',
    retryable: true,
  })
  await act(async () => button(i18n.t('ui.workspace.recheck')).click())
  await vi.waitFor(() =>
    expect(node.querySelector('[role=alert]')?.textContent).toContain(
      i18n.t('backend.errors.ssh.connect_timeout.message', { host: 'host.test', port: 22 })
    )
  )
  const details = () => node.querySelector('details')!
  expect(details().open).toBe(false)
  await act(async () => details().querySelector('summary')!.click())
  expect(details().open).toBe(true)
  expect(details().querySelector('pre')?.textContent).toBe('SSH handshake did not respond')
  expect(node.textContent).not.toContain(i18n.t('ui.accessGuide.sshTitle'))
  vi.mocked(commands.checkDockerAccess).mockRejectedValue({
    kind: 'auth',
    code: 'ssh.auth_incomplete',
    params: {},
    detail: 'SSH authentication incomplete (partial success: false, remaining methods: [publickey])',
    retryable: false,
  })
  await act(async () => button(i18n.t('ui.workspace.recheck')).click())
  const alert = () => node.querySelector('[role=alert]')?.textContent ?? ''
  await vi.waitFor(() => expect(alert()).toContain(i18n.t('backend.errors.ssh.auth_incomplete.action')))
  expect(details().open).toBe(false)
  expect(details().querySelector('pre')?.textContent).toContain('remaining methods: [publickey]')
  expect(alert()).not.toContain('ssh.auth_incomplete')
  let finish!: (info: DockerEngineInfo) => void
  vi.mocked(commands.checkDockerAccess).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  await act(async () => button(i18n.t('ui.workspace.recheck')).click())
  await vi.waitFor(() =>
    expect(node.querySelector('[role=timer]')?.textContent).toBe(
      i18n.t('ui.accessGuide.checkingTimeout', { seconds: 12 })
    )
  )
  expect(button(i18n.t('ui.workspace.recheck')).disabled).toBe(false)
  await act(async () => finish({ containers: '1' } as DockerEngineInfo))
  await vi.waitFor(() => expect(node.querySelector('[data-dashboard]')).toBeTruthy())
})

it('restarts an in-flight access check and ignores its cancelled result', async () => {
  const node = await mount('/env/local/dashboard', [local], [])
  const pending: Array<(info: DockerEngineInfo) => void> = []
  const check = vi.mocked(commands.checkDockerAccess).mockImplementation(
    () =>
      new Promise((resolve) => {
        pending.push(resolve)
      })
  )

  const initialCalls = check.mock.calls.length
  await act(async () => button(i18n.t('ui.workspace.recheck')).click())
  await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(initialCalls + 1))
  const recheck = button(i18n.t('ui.workspace.recheck'))
  expect(recheck.disabled).toBe(false)

  await act(async () => recheck.click())
  await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(initialCalls + 2))
  await act(async () => pending[1]({ containers: '2' } as DockerEngineInfo))
  await vi.waitFor(() => expect(node.querySelector('[data-dashboard]')).toBeTruthy())
  await act(async () => pending[0]({ containers: '1' } as DockerEngineInfo))
  expect(client.getQueryData<DockerEngineInfo>(qk.dockerAccess(local.id))?.containers).toBe('2')
})

it('checks unseen environments when the switcher opens without switching workspaces', async () => {
  await mount('/env/local/dashboard', [local, ssh, tls], [local])
  const check = vi.mocked(commands.checkDockerAccess).mockImplementation(async (id) => {
    if (id === tls.id) throw new Error('offline')
    return { containers: '3', containers_running: '2' } as DockerEngineInfo
  })
  expect(check).not.toHaveBeenCalled()
  await click('nav', local.name)
  const status = (env: Environment) => button(env.name).querySelector('span[title]')?.getAttribute('title')
  await vi.waitFor(async () => {
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))
    expect(status(ssh)).toBe(i18n.t('ui.env.online'))
    expect(status(tls)).toContain(i18n.t('ui.env.offline') + ' · ' + getErrorMessage(new Error('offline')))
  })
  await click('nav', local.name)
  await click('nav', local.name)
  expect(check).toHaveBeenCalledTimes(2)
  expect(commands.getDockerInfo).not.toHaveBeenCalled()
  await click('nav', local.name)
  client.setQueryData(
    qk.dockerAccess(ssh.id),
    { containers: '3', containers_running: '2' },
    { updatedAt: Date.now() - 31_000 }
  )
  vi.mocked(commands.getDockerInfo).mockResolvedValue({ containers: '4', containers_running: '2' } as DockerEngineInfo)
  await click('nav', local.name)
  expect(commands.getDockerInfo).toHaveBeenCalledExactlyOnceWith(ssh.id)
  expect(check).toHaveBeenCalledTimes(2)
  expect(stream.subscriptions).toBe(1)
  expect(currentPath().pathname).toBe('/env/local/dashboard')
})

it('switches from an open terminal to a Docker-only environment via the sidebar', async () => {
  const node = await mount('/env/ssh/terminal', [ssh, tls])
  await act(async () => node.querySelector<HTMLButtonElement>('nav [aria-label="Production"]')!.click())
  await act(async () => button('Remote').click())
  expect(currentPath().pathname).toBe('/env/remote/dashboard')
  expect(localStorage.getItem('clover.activeEnvironmentId')).toBe(tls.id)
  expect(node.querySelector('[data-terminal="ssh"]')?.closest('[aria-hidden="true"]')).toBeTruthy()
})

const labeled = (scope: string, label: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>(`${scope} button`)).find(
    (button) => button.getAttribute('aria-label') === label
  ) ?? null

const click = async (scope: string, label: string) => {
  const target = labeled(scope, label)
  expect(target, label).toBeTruthy()
  await act(async () => target!.click())
}

const bar = 'main > header'
const rail = 'nav > :first-child'
const globalPages = [
  ['environments', '/environments'],
  ['gitops', '/gitops'],
  ['registries', '/registries'],
  ['automation', '/automation'],
  ['portForward', '/port-forward'],
  ['activity', '/activity'],
] as const

function expectContextSidebar(hidden: boolean) {
  const panel = document.querySelector('nav > :nth-child(2)')!
  expect(panel.getAttribute('aria-hidden')).toBe(hidden ? 'true' : null)
  expect(panel.hasAttribute('inert')).toBe(hidden)
  expect(panel.classList.contains('w-0')).toBe(hidden)
  expect(panel.classList.contains('w-[220px]')).toBe(!hidden)
  expect(panel.classList.contains('pointer-events-none')).toBe(hidden)
  expect(panel.classList.contains('opacity-0')).toBe(hidden)
  expect(panel.firstElementChild?.classList.contains('-translate-x-2.5')).toBe(hidden)
}

async function tooltipText(el: HTMLElement) {
  await act(async () => {
    el.focus()
    await Promise.resolve()
  })
  const text = document.querySelector('[data-slot="tooltip-content"]')?.textContent ?? ''
  await act(async () => {
    el.blur()
    await Promise.resolve()
  })
  return text
}

it('opens each global page directly from the rail and restores the workspace with the same terminal', async () => {
  const node = await mount('/env/ssh/terminal', [ssh, tls])
  const terminal = node.querySelector('[data-terminal="ssh"]')
  expect(terminal).toBeTruthy()
  const workspace = labeled(rail, i18n.t('ui.nav.workspace'))!
  expect(workspace.getAttribute('aria-current')).toBe('true')
  expect(labeled(rail, i18n.t('ui.nav.platform'))).toBeNull()
  expectContextSidebar(false)
  expect(node.querySelectorAll('nav h2')).toHaveLength(4)
  expect(node.querySelectorAll('nav h2 ~ button')).toHaveLength(12)
  expect(labeled('nav', i18n.t('ui.nav.templates'))?.parentElement?.querySelector('h2')?.textContent).toBe(
    i18n.t('ui.nav.workloads')
  )

  for (const [key, path] of globalPages) {
    const label = i18n.t(`ui.nav.${key}`)
    await click(rail, label)
    expect(currentPath().pathname).toBe(path)
    expect(workspace.hasAttribute('aria-current')).toBe(false)
    expect(node.querySelectorAll(`${rail} [aria-current]`)).toHaveLength(1)
    expect(labeled(rail, label)?.getAttribute('aria-current')).toBe('page')
    expect(await tooltipText(labeled(rail, label)!)).toBe(label)
    expectContextSidebar(true)
    expect(labeled(bar, i18n.t('ui.nav.collapse'))).toBeNull()
    expect(labeled(bar, i18n.t('ui.nav.expand'))).toBeNull()
    expect(labeled(bar, 'Production')).toBeNull()
    expect(labeled(bar, i18n.t('ui.common.search'))).toBeNull()
    expect(labeled(rail, i18n.t('ui.palette.title'))).toBeTruthy()
    expect(labeled(bar, i18n.t('ui.nav.openMenu'))).toBeTruthy()
    expect(labeled(bar, i18n.t('ui.tasks.title'))).toBeNull()
    expect(node.querySelector(`${bar} h1`)?.textContent).toBe(label)
    if (path === '/environments') expect(node.querySelector('main [name=environment-search]')).toBeTruthy()
    expect(node.querySelector('[data-terminal="ssh"]')).toBe(terminal)
    expect(terminal?.closest('[aria-hidden="true"]')).toBeTruthy()
  }

  await click(rail, i18n.t('ui.nav.workspace'))
  expect(currentPath().pathname).toBe('/env/ssh/dashboard')
  expectContextSidebar(false)
  expect(labeled(bar, i18n.t('ui.nav.collapse'))).toBeTruthy()
  await click('nav', i18n.t('ui.workspace.tabTerminal'))
  expect(node.querySelector('[data-terminal="ssh"]')).toBe(terminal)
  expect(terminal?.closest('[aria-hidden="true"]')).toBeNull()
})

it('keeps the settings button name and shows only the release hint on hover', async () => {
  vi.spyOn(await import('@/app/app-updater'), 'useUpdateBadge').mockReturnValue('1.2.0')
  await mount('/environments', [])
  expect(await tooltipText(labeled(rail, i18n.t('ui.nav.settings'))!)).toBe(
    i18n.t('ui.settings.general.update.availableDesc', { version: '1.2.0' })
  )
})

it('toggles the context sidebar when clicking workspace while already in the workspace', async () => {
  await mount('/env/local/containers', [local])
  expectContextSidebar(false)
  await click(rail, i18n.t('ui.nav.workspace'))
  expect(currentPath().pathname).toBe('/env/local/containers')
  expectContextSidebar(true)
  await click(rail, i18n.t('ui.nav.workspace'))
  expect(currentPath().pathname).toBe('/env/local/containers')
  expectContextSidebar(false)
})

it('restores the settings sidebar from a global page and shows the active section in the breadcrumb', async () => {
  const node = await mount('/activity', [])
  await click(rail, i18n.t('ui.nav.settings'))
  expect(currentPath().pathname).toBe('/settings')
  expect(labeled(rail, i18n.t('ui.nav.settings'))?.getAttribute('aria-current')).toBe('true')
  expectContextSidebar(false)
  expect(labeled(bar, i18n.t('ui.nav.collapse'))).toBeTruthy()
  expect(node.querySelector('main aside')).toBeNull()
  await click('nav', i18n.t('ui.settings.nav.hotkeys'))
  expect(currentPath().pathname + currentPath().search).toBe('/settings?tab=hotkeys')
  expect(node.querySelector('main section h2')?.textContent).toContain(
    i18n.t('ui.settings.hotkeys.commandPalette.title')
  )
  expect(node.querySelector(bar)?.textContent).toContain(
    i18n.t('ui.nav.settings') + '/' + i18n.t('ui.settings.nav.hotkeys')
  )
  expect(node.querySelector(`${bar} h1`)?.textContent).toBe(i18n.t('ui.settings.nav.hotkeys'))
  await click('nav', i18n.t('ui.settings.nav.general'))
  expect(currentPath().pathname + currentPath().search).toBe('/settings')
  await click(rail, i18n.t('ui.nav.workspace'))
  expect(currentPath().pathname).toBe('/environments')
  expectContextSidebar(true)
})

it('returns from a decoded detail breadcrumb and switches environments with the collapsed sidebar', async () => {
  const node = await mount('/env/local/containers/web%2F01?state=stopped&q=api&tab=logs', [local, tls])
  const header = node.querySelector(bar)!
  expect(header.textContent).toContain('web/01')
  expect(labeled(bar, i18n.t('ui.common.back'))).toBeTruthy()
  expect(labeled(bar, 'Local')).toBeNull()
  await click(bar, i18n.t('ui.common.back'))
  expect(currentPath().pathname + currentPath().search).toBe('/env/local/containers?state=stopped&q=api')
  expect(labeled(bar, i18n.t('ui.common.back'))).toBeNull()
  expect(header.textContent).not.toContain('web/01')
  expect(header.querySelector('h1')?.textContent).toBe(i18n.t('ui.workspace.tabContainers'))
  await click(bar, i18n.t('ui.nav.collapse'))
  expect(labeled(bar, 'Local')?.classList.contains('border')).toBe(false)
  await click(bar, 'Local')
  const popover = document.querySelector('[data-slot="popover-content"]')!
  expect(popover.querySelector('input')?.placeholder).toBe(i18n.t('ui.env.search'))
  const remote = Array.from(popover.querySelectorAll('button')).find((b) => b.textContent?.includes('Remote'))!
  await act(async () => remote.click())
  expect(currentPath().pathname).toBe('/env/remote/containers')
  expect(labeled(bar, 'Remote')).toBeTruthy()
  await click(bar, i18n.t('ui.nav.expand'))
  expect(labeled(bar, 'Remote')).toBeNull()
  expect(labeled('nav', i18n.t('ui.nav.engine'))).toBeNull()
})

it('shows the workspace switcher on narrow screens and reacts to changes in window width', async () => {
  const media = Object.assign(new EventTarget(), { matches: false })
  const matchMedia = vi.fn(() => media)
  vi.stubGlobal('matchMedia', matchMedia)
  await mount('/env/local/dashboard', [local])
  expect(matchMedia).toHaveBeenCalledWith('(min-width: 64rem)')
  expect(labeled(bar, 'Local')).toBeTruthy()
  expect(labeled(bar, i18n.t('ui.nav.collapse'))).toBeNull()
  act(() => {
    media.matches = true
    media.dispatchEvent(new Event('change'))
  })
  expect(labeled(bar, 'Local')).toBeNull()
  expect(labeled(bar, i18n.t('ui.nav.collapse'))).toBeTruthy()
})

const paletteInput = () => document.querySelector<HTMLInputElement>('[role=dialog] [role=combobox]')!
const paletteOptions = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role=dialog] [role=option]'))
function enterText(input: HTMLInputElement, text: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function keyDown(key: string, options: KeyboardEventInit = {}) {
  await act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
    )
  })
}
const mod = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }

it('opens the rail palette without querying business resources and honors the configured shortcut', async () => {
  localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({ hotkeys: { commandPalette: 'Mod+Shift+K' } }))
  const forwards = vi.spyOn(commands, 'listPortForwardsAll')
  const apps = vi.spyOn(commands, 'listApps')
  await mount('/env/local/dashboard', [local])
  const trigger = labeled(rail, i18n.t('ui.palette.title'))!
  expect(await tooltipText(trigger)).toContain(formatHotkeyLabel('Mod+Shift+K'))
  expect(labeled(bar, i18n.t('ui.common.search'))).toBeNull()
  await act(async () => trigger.click())
  expect(paletteInput().placeholder).toBe(i18n.t('ui.palette.placeholder'))
  expect(commands.listKnownHosts).not.toHaveBeenCalled()
  expect(forwards).not.toHaveBeenCalled()
  expect(apps).not.toHaveBeenCalled()
  await keyDown('k', { ...mod, shiftKey: true })
  expect(paletteInput()).toBeNull()
})

it('prioritizes exact page names and supports aliases and arrow navigation', async () => {
  await mount('/environments', [local])
  await keyDown('k', mod)
  paletteInput().focus()
  const images = i18n.t('ui.palette.open', { page: i18n.t('ui.workspace.tabImages') })
  for (const term of ['镜像', 'IMAGE', 'images']) {
    enterText(paletteInput(), term)
    expect(paletteOptions()[0].textContent).toContain(images)
  }
  enterText(paletteInput(), '容器')
  await keyDown('ArrowDown')
  expect(paletteOptions()[1].getAttribute('aria-selected')).toBe('true')
  await keyDown('ArrowUp')
  await keyDown('Enter')
  expect(currentPath().pathname).toBe('/env/local/containers')
})

it('honors a cleared palette shortcut and a reassigned page search shortcut', async () => {
  localStorage.setItem(
    APP_SETTINGS_STORAGE_KEY,
    JSON.stringify({ hotkeys: { commandPalette: null, pageSearch: 'Mod+K' } })
  )
  const node = await mount('/settings?tab=ssh-security', [])
  const input = node.querySelector<HTMLInputElement>('main input[data-page-search]')!
  expect(await tooltipText(labeled(rail, i18n.t('ui.palette.title'))!)).toBe(i18n.t('ui.palette.title'))
  await keyDown('f', mod)
  expect(document.activeElement).not.toBe(input)
  await keyDown('k', mod)
  expect(document.activeElement).toBe(input)
})

it('keeps page find editable, preserves other query params and leaves dialog focus alone', async () => {
  const node = await mount('/settings?tab=ssh-security&q=alpha', [])
  const input = node.querySelector<HTMLInputElement>('main input[data-page-search]')!
  expect(input.value).toBe('alpha')
  await keyDown('f', mod)
  expect(document.activeElement).toBe(input)
  expect(input.selectionEnd).toBe(5)
  enterText(input, 'literal %20 + ?')
  expect(input.value).toBe('literal %20 + ?')
  enterText(input, 'host:22 & demo')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 180))
  })
  expect(currentPath().searchParams.get('q')).toBe('host:22 & demo')
  expect(currentPath().searchParams.get('tab')).toBe('ssh-security')
  await keyDown('Escape')
  expect(document.activeElement).not.toBe(input)
  await keyDown('k', mod)
  paletteInput().focus()
  await keyDown('f', mod)
  expect(document.activeElement).toBe(paletteInput())
  await keyDown('Escape')
  enterText(input, '')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 180))
  })
  expect(currentPath().search).toBe('?tab=ssh-security')
})

it('switches environments from a detail page without carrying the resource ID or search', async () => {
  await mount('/env/local/containers/web?q=old', [local, tls])
  await click(rail, i18n.t('ui.palette.title'))
  enterText(paletteInput(), 'Remote')
  expect(paletteOptions()[0].textContent).toContain('Remote')
  paletteInput().focus()
  await keyDown('Enter')
  expect(currentPath().pathname).toBe('/env/remote/containers')
  expect(currentPath().search).toBe('')
  await click(rail, i18n.t('ui.palette.title'))
  expect(paletteInput().value).toBe('')
  expect(paletteOptions()[0].textContent).toContain('Remote')
  expect(localStorage.getItem('clover.recentCommands')).toBe('["environment:remote"]')
  const labels = paletteOptions().map((item) => item.querySelector('span')?.textContent)
  for (const page of ['ui.workspace.tabTerminal', 'ui.nav.engine'] as const)
    expect(labels).not.toContain(i18n.t('ui.palette.open', { page: i18n.t(page) }))
  expect(labels).toContain(i18n.t('ui.palette.open', { page: i18n.t('ui.nav.stacks') }))
  expect(labels).not.toContain(i18n.t('ui.stacks.create'))
})

it('opens creation forms from a command without submitting or reopening them', async () => {
  vi.spyOn(commands, 'detectLocalSockets').mockResolvedValue([])
  const create = vi.spyOn(commands, 'createEnvironment')
  await mount('/env/local/dashboard', [local])
  await keyDown('k', mod)
  enterText(paletteInput(), '添加环境')
  paletteInput().focus()
  await keyDown('Enter')
  expect(currentPath().pathname).toBe('/environments')
  expect(currentPath().search).toBe('')
  expect(document.querySelector('input[name=socket_path]')).toBeTruthy()
  expect(create).not.toHaveBeenCalled()
  await act(async () => button(i18n.t('ui.common.cancel')).click())
  expect(document.querySelector('form')).toBeNull()
})

it('keeps filters when creating on the same page and ignores composing Enter', async () => {
  vi.spyOn(commands, 'detectLocalSockets').mockResolvedValue([])
  await mount('/environments?q=local', [local])
  await keyDown('k', mod)
  enterText(paletteInput(), '添加环境')
  paletteInput().focus()
  await keyDown('Enter', { isComposing: true })
  expect(paletteInput()).toBeTruthy()
  await keyDown('Enter')
  expect(currentPath().search).toBe('?q=local')
  expect(document.querySelector('input[name=socket_path]')).toBeTruthy()
  await act(async () => button(i18n.t('ui.common.cancel')).click())
  expect(document.querySelector<HTMLInputElement>('main input[data-page-search]')?.value).toBe('local')
})

it('opens the palette from the navigation drawer and uses the dashboard for unsupported sections', async () => {
  await mount('/env/ssh/terminal', [ssh, tls])
  await click(bar, i18n.t('ui.nav.openMenu'))
  await click('[role=dialog] nav', i18n.t('ui.palette.title'))
  expect(document.querySelector('[role=dialog] nav')).toBeNull()
  enterText(paletteInput(), 'Remote')
  await act(async () => paletteOptions()[0].click())
  expect(currentPath().pathname).toBe('/env/remote/dashboard')
})

it('restores the collapsed preference while keeping the rail, environment switcher and terminal usable', async () => {
  const key = 'clover.sidebarCollapsed'
  localStorage.setItem(key, '1')
  const node = await mount('/env/ssh/terminal', [ssh])
  const terminal = node.querySelector('[data-terminal]')
  const switcher = labeled('nav', 'Production')
  expect(switcher).toBeTruthy()
  expectContextSidebar(true)
  expect(labeled(bar, 'Production')).toBeTruthy()
  expect(labeled('nav', i18n.t('ui.nav.workspace'))).toBeTruthy()
  await click(bar, i18n.t('ui.nav.expand'))
  expect(localStorage.getItem(key)).toBe('0')
  expectContextSidebar(false)
  expect(labeled('nav', 'Production')).toBe(switcher)
  expect(labeled(bar, 'Production')).toBeNull()
  await click(bar, i18n.t('ui.nav.collapse'))
  expect(localStorage.getItem(key)).toBe('1')
  expectContextSidebar(true)
  expect(labeled('nav', 'Production')).toBe(switcher)
  expect(labeled(bar, 'Production')).toBeTruthy()
  await click(rail, i18n.t('ui.nav.environments'))
  expect(labeled(bar, i18n.t('ui.nav.expand'))).toBeNull()
  await click(rail, i18n.t('ui.nav.workspace'))
  expectContextSidebar(true)
  expect(labeled(bar, i18n.t('ui.nav.expand'))).toBeTruthy()
  expect(node.querySelector('[data-terminal]')).toBe(terminal)
})

it('opens the full drawer even when the sidebar is collapsed and dismisses on Escape and navigation', async () => {
  localStorage.setItem('clover.sidebarCollapsed', '1')
  await mount('/env/local/dashboard', [local])
  const drawer = '[role="dialog"] nav'
  await click(bar, i18n.t('ui.nav.openMenu'))
  expect(labeled(drawer, 'Local')).toBeTruthy()
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(document.querySelector(drawer)).toBeNull()
  await click(bar, i18n.t('ui.nav.openMenu'))
  await click(drawer, i18n.t('ui.nav.environments'))
  expect(currentPath().pathname).toBe('/environments')
  expect(document.querySelector(drawer)).toBeNull()
  await click(bar, i18n.t('ui.nav.openMenu'))
  const list = `${drawer} > :last-child`
  expect(document.querySelector(list)?.textContent).toContain(i18n.t('ui.nav.platform'))
  for (const [key] of globalPages) {
    const label = i18n.t(`ui.nav.${key}`)
    expect(labeled(list, label)?.textContent).toBe(label)
  }
  await click(list, i18n.t('ui.nav.activity'))
  expect(currentPath().pathname).toBe('/activity')
  expect(document.querySelector(drawer)).toBeNull()
  await click(bar, i18n.t('ui.nav.openMenu'))
  await act(async () => appLocation.navigate('/settings?tab=hotkeys'))
  expect(document.querySelector(drawer)).toBeNull()
  expect(localStorage.getItem('clover.sidebarCollapsed')).toBe('1')
})

it('closes the drawer when the backdrop is clicked', async () => {
  await mount('/environments', [])
  await click(bar, i18n.t('ui.nav.openMenu'))
  const overlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]')!
  await act(async () => {
    overlay.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }))
    overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    overlay.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    overlay.click()
  })
  expect(document.querySelector('[role="dialog"] nav')).toBeNull()
})

it('prefetches only after sustained resource navigation intent and reuses the cached list', async () => {
  const images = vi.spyOn(commands, 'listImages').mockResolvedValue([])
  const networks = vi.spyOn(commands, 'listNetworks').mockResolvedValue([])
  await mount('/env/local/dashboard', [local])
  vi.useFakeTimers()
  try {
    const imageLink = labeled('nav', i18n.t('ui.workspace.tabImages'))!
    const networkLink = labeled('nav', i18n.t('ui.workspace.tabNetworks'))!
    imageLink.dispatchEvent(new Event('pointerover', { bubbles: true }))
    imageLink.dispatchEvent(new Event('pointerout', { bubbles: true }))
    networkLink.dispatchEvent(new Event('pointerover', { bubbles: true }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120)
    })
    expect(images).not.toHaveBeenCalled()
    expect(networks).toHaveBeenCalledExactlyOnceWith('local')
    await act(async () => networkLink.click())
    expect(networks).toHaveBeenCalledTimes(1)
    expect(currentPath().pathname).toBe('/env/local/networks')
  } finally {
    vi.useRealTimers()
  }
})

it('shares one live stream with the Events page and follows reconnect and stop transitions', async () => {
  await mount('/env/ssh/dashboard', [ssh])
  expect(stream.subscriptions).toBe(1)
  const buttons = () => document.querySelectorAll(`${bar} button`).length
  const healthy = buttons()
  stream.status = 'connecting'
  await click('nav', i18n.t('ui.workspace.tabTerminal'))
  expect(stream.subscriptions).toBe(0)
  expect(labeled(bar, i18n.t('ui.topbar.eventsReconnecting'))).toBeNull()
  await act(async () => appLocation.navigate('/env/ssh/containers'))
  expect(stream.subscriptions).toBe(1)
  expect(labeled(bar, i18n.t('ui.topbar.eventsReconnecting'))).toBeTruthy()
  expect(buttons()).toBe(healthy + 1)
  stream.status = 'disconnected'
  await click(bar, i18n.t('ui.topbar.eventsReconnecting'))
  await act(async () => vi.dynamicImportSettled())
  expect(currentPath().pathname).toBe('/env/ssh/events')
  expect(labeled(bar, i18n.t('ui.topbar.eventsReconnecting'))).toBeTruthy()
  expect(document.querySelector('main')?.textContent).toContain(i18n.t('ui.events.reconnecting'))
  expect(stream.subscriptions).toBe(1)
  stream.status = 'stopped'
  await click('nav', i18n.t('ui.nav.dashboard'))
  expect(labeled(bar, i18n.t('ui.topbar.eventsOffline'))).toBeTruthy()
})

async function updateStatusCache(update: () => void) {
  await act(async () => {
    update()
    // TanStack Query batches external store notifications on the next tick.
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

it('defers status notifications when the stacks page creates the container query during render', async () => {
  client.setQueryData(qk.stacks(local.id), [])
  client.setQueryData(qk.imageUpdates(local.id), [])
  await mount('/env/local/dashboard', [local])
  const errors = vi.spyOn(console, 'error')
  expect(client.getQueryState(qk.containers(local.id))).toBeUndefined()
  await act(async () => appLocation.navigate('/env/local/stacks'))
  await act(async () => vi.dynamicImportSettled())
  expect(client.getQueryState(qk.containers(local.id))).toBeDefined()
  expect(errors).not.toHaveBeenCalled()
})

it('shows current engine warnings in a popover without reloading the dashboard', async () => {
  const dashboard = vi.spyOn(commands, 'getDashboardSummary')
  await mount('/env/local/dashboard', [local, tls])
  const label = i18n.t('ui.topbar.engineWarnings', { count: 1 })
  const time = Date.now()
  await updateStatusCache(() => {
    client.setQueryData(qk.dockerAccess(tls.id), { warning_details: ['remote warning'] })
  })
  expect(labeled(bar, label)).toBeNull()
  await updateStatusCache(() => {
    client.setQueryData(qk.dockerAccess(local.id), { warning_details: ['initial warning'] }, { updatedAt: time })
  })
  await click(bar, label)
  const popup = () => document.querySelector('[data-slot=popover-content]')
  expect(popup()?.textContent).toContain('initial warning')
  await updateStatusCache(() => {
    client.setQueryData(
      qk.dashboard(local.id),
      { problem_count: 2, info: { warning_details: ['updated warning'] } },
      { updatedAt: time + 1 }
    )
  })
  expect(popup()?.textContent).toContain('updated warning')
  expect(labeled(bar, i18n.t('ui.topbar.problemContainers', { count: 2 }))).toBeTruthy()
  await updateStatusCache(() => {
    client.setQueryData(qk.dockerAccess(local.id), { warning_details: [] }, { updatedAt: time + 2 })
  })
  expect(labeled(bar, label)).toBeNull()
  expect(popup()).toBeNull()
  expect(dashboard).not.toHaveBeenCalled()
  expect(commands.getDockerInfo).not.toHaveBeenCalled()
})

it('reacts to the latest cached problems in this environment without requesting summaries, containers or forwards', async () => {
  const containers = vi.spyOn(commands, 'listContainers')
  const dashboard = vi.spyOn(commands, 'getDashboardSummary')
  const forwards = vi.spyOn(commands, 'listPortForwardsAll')
  await mount('/env/local/dashboard', [local, tls])
  const alert = (count: number) => labeled(bar, i18n.t('ui.topbar.problemContainers', { count }))
  await updateStatusCache(() => {
    client.setQueryData(qk.dashboard(tls.id), { problem_count: 1 })
    client.setQueryData(qk.portForwards(), [{ status: 'listening' }])
  })
  expect(alert(1)).toBeNull()
  expect(labeled(bar, i18n.t('ui.topbar.activeForwards', { count: 1 }))).toBeNull()
  await updateStatusCache(() => {
    client.setQueryData(qk.dashboard(local.id), { problem_count: 1 }, { updatedAt: 1 })
  })
  expect(alert(1)).toBeTruthy()
  await updateStatusCache(() => {
    client.setQueryData(
      qk.containers(local.id),
      [
        { state: 'running', status: 'Up (unhealthy)' },
        { state: 'exited', status: 'Exited (1)' },
        { state: 'exited', status: 'Exited (0)' },
        { state: 'running', status: 'Up' },
      ],
      { updatedAt: 2 }
    )
  })
  expect(alert(2)).toBeTruthy()
  await updateStatusCache(() => {
    client.setQueryData(qk.dashboard(local.id), { problem_count: 0 }, { updatedAt: 3 })
  })
  expect(alert(2)).toBeNull()
  await updateStatusCache(() => client.removeQueries({ queryKey: qk.dashboard(local.id) }))
  await click(bar, i18n.t('ui.topbar.problemContainers', { count: 2 }))
  expect(currentPath().pathname + currentPath().search).toBe('/env/local/containers?state=problem')
  expect(containers).not.toHaveBeenCalled()
  expect(dashboard).not.toHaveBeenCalled()
  expect(forwards).not.toHaveBeenCalled()
})

it('counts listening forwards when any environment supports forwarding', async () => {
  const forwards = vi.spyOn(commands, 'listPortForwardsAll').mockResolvedValue([])
  client.setQueryData(qk.portForwards(), [{ status: 'listening' }, { status: 'stopped' }])
  await mount('/env/remote/dashboard', [tls, { ...local, capabilities: { ...local.capabilities, port_forward: true } }])
  await click(bar, i18n.t('ui.topbar.activeForwards', { count: 1 }))
  expect(currentPath().pathname).toBe('/port-forward')
  expect(forwards).not.toHaveBeenCalled()
})

it('keeps failed auto-starts visible without counting them as listeners', async () => {
  client.setQueryData(qk.portForwards(), [{ status: 'failed' }, { status: 'reconnecting' }, { status: 'stopped' }])
  await mount('/env/ssh/dashboard', [ssh])
  expect(
    labeled(bar, i18n.t('ui.topbar.activeForwards', { count: 0 }) + ' · ' + i18n.t('ui.portForward.issues') + ' 2')
  ).toBeTruthy()
})

it('filters by connection and opens the requested environment', async () => {
  const node = await mount('/environments', [ssh, tls])
  expect(node.querySelectorAll('article')).toHaveLength(2)
  expect(labeled('article', i18n.t('ui.workspace.tabTerminal'))).toBeTruthy()
  await (await openFilter(i18n.t('ui.env.type'))).choose(i18n.t('ui.env.tcpTls'))
  expect(node.querySelectorAll('article')).toHaveLength(1)
  expect(node.querySelector('article h2')?.textContent).toBe(tls.name)
  expect(labeled('article', i18n.t('ui.workspace.tabTerminal'))).toBeNull()
  await act(async () => button(i18n.t('ui.env.open')).click())
  expect(currentPath().pathname).toBe('/env/remote/dashboard')
})

it('tests the saved connection from the environment row', async () => {
  const success = vi.spyOn(toast, 'success')
  const test = vi.spyOn(commands, 'testEnvironmentConnection').mockResolvedValue('27.5.1')
  await mount('/environments', [local])
  await click('article', i18n.t('ui.environmentDialog.testConnection'))
  expect(test).toHaveBeenCalledWith({ source: 'saved', id: local.id })
  expect(success).toHaveBeenCalledWith(i18n.t('ui.env.success'), { description: 'Docker 27.5.1' })
  expect(commands.checkDockerAccess).not.toHaveBeenCalled()
  expect(commands.getDockerInfo).toHaveBeenCalledWith(local.id)
  expect(currentPath().pathname).toBe('/environments')
})

it('opens a shell directly from a shell-capable environment card', async () => {
  await mount('/environments', [tls, ssh])
  await click('article', i18n.t('ui.workspace.tabTerminal'))
  expect(currentPath().pathname).toBe('/env/ssh/terminal')
})

it('shows unknown counts and the reason for offline environments', async () => {
  const node = await mount('/environments', [local, ssh], [local])
  await vi.waitFor(async () => {
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))
    const row = node.querySelector('article[aria-label="' + ssh.name + '"]')!
    expect(row.textContent).toContain('—')
    const reason = getErrorMessage(new Error('Unexpected access check'))
    expect(Array.from(row.querySelectorAll('span')).some((item) => item.title === reason)).toBe(true)
  })
  expect(node.querySelector('article[aria-label="' + local.name + '"]')?.textContent).toContain('2 / 3')
})

it('groups environments and filters by tags, health and connection without opening the workspace', async () => {
  const node = await mount('/environments', [
    { ...ssh, group_name: 'Edge', tags: ['primary', 'proxy', 'public', 'canary'] },
    { ...tls, group_name: 'Edge' },
    local,
  ])
  expect(node.querySelectorAll('section[aria-label="Edge"] article')).toHaveLength(2)
  expect(node.querySelector('article[aria-current=true] h2')?.textContent).toBe(ssh.name)
  expect(node.querySelector('article')?.textContent).toContain('2 / 3')
  const search = node.querySelector<HTMLInputElement>('[name=environment-search]')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'CANARY')
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(node.querySelectorAll('article')).toHaveLength(1)
  await (await openFilter(i18n.t('ui.env.type'))).choose(i18n.t('ui.env.ssh'))
  await act(async () => button(i18n.t('ui.env.offline')).click())
  expect(node.querySelector('article')).toBeNull()
  expect(node.textContent).toContain(i18n.t('ui.common.noMatch'))
  await act(async () => button(i18n.t('ui.filter.clear')).click())
  expect(search.value).toBe('')
  expect(node.querySelectorAll('article')).toHaveLength(3)
  expect(currentPath().pathname).toBe('/environments')
})

it('keeps the import and local detection options in the add menu', async () => {
  vi.spyOn(commands, 'listSshConfigHosts').mockResolvedValue([])
  await mount('/environments', [local])
  await click('main', i18n.t('ui.common.moreActions'))
  const items = Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]'))
  expect(items.map((item) => item.textContent)).toEqual([i18n.t('ui.env.detect'), i18n.t('ui.env.import')])
  await act(async () => items[1].click())
  expect(document.querySelectorAll('[data-slot=dialog-content]')).toHaveLength(1)
  expect(document.querySelector('[role=dialog] input[name=host]')).toBeTruthy()
  await vi.waitFor(async () => {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(document.querySelector('[data-slot=combobox-content]')?.textContent).toContain(i18n.t('ui.env.noHosts'))
  })
  expect(currentPath().pathname).toBe('/environments')
})

it('finds an image from a task link containing a repository and tag', async () => {
  const base = { repository: 'demo', size: '4 MB', created_at: '', created_ago: '', used_by_count: 0 }
  client.setQueryData(qk.images(local.id), [
    { ...base, id: 'a', tag: 'v1' },
    { ...base, id: 'b', tag: 'v2' },
  ])
  const node = await mount('/env/local/images?q=demo%3Av1&scroll=240', [local])
  expect([...node.querySelectorAll('tbody tr[data-row-id]')].map((row) => row.getAttribute('data-row-id'))).toEqual([
    'demo:v1',
  ])
  expect(node.querySelector<HTMLElement>('[data-table-viewport]')?.scrollTop).toBe(240)
})

it('keeps an image update check visible across pages and shows the finished batch', async () => {
  const { discardTasks } = await import('@/features/tasks/model/tasks')
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  vi.spyOn(toast, 'success').mockReturnValue(1)
  const base = { repository: 'demo', size: '4 MB', created_at: '', created_ago: '', used_by_count: 0 }
  client.setQueryData(qk.images(local.id), [
    { ...base, id: 'a', tag: 'v1' },
    { ...base, id: 'b', tag: 'v2' },
  ])
  vi.spyOn(commands, 'getCachedImageUpdates').mockResolvedValue([])
  let emit!: (frame: ImageTaskFrame) => void
  const start = vi.spyOn(commands, 'startImageTask').mockImplementation(async (_, __, channel) => {
    emit = (frame) => channel.onmessage(frame)
    return 'check'
  })
  await mount('/env/local/images', [local])
  try {
    await click('main', i18n.t('ui.images.check'))
    expect(start).toHaveBeenCalledWith(local.id, { kind: 'check', images: ['demo:v1', 'demo:v2'] }, expect.anything())
    expect(document.querySelector('[role=dialog]')).toBeNull()
    await act(async () => appLocation.navigate('/env/local/dashboard'))
    emit({ type: 'checking', payload: 1 })
    await click(bar, i18n.t('ui.tasks.title'))
    const task = button('1 / 2')
    expect(task.textContent).toContain(i18n.t('ui.tasks.checkImages'))
    await act(async () => task.click())
    expect(currentPath().pathname).toBe('/env/local/images')
    await act(async () => {
      const row = { local_digest: 'a', remote_digest: 'a', checked_at: '', error: null, error_detail: null }
      emit({
        type: 'checked',
        payload: [
          { ...row, image: 'demo:v1', status: 'up_to_date' },
          { ...row, image: 'demo:v2', status: 'update_available', remote_digest: 'b' },
        ],
      })
      emit({ type: 'done', payload: null })
    })
    const detail = document.querySelector('[role=dialog]')?.textContent
    expect(detail).toContain('demo:v2')
    expect([...document.querySelectorAll('[role=dialog] dl dd')].map((el) => el.textContent)).toEqual([
      '2',
      '1',
      '0',
      '0',
    ])
    expect(detail).toContain(i18n.t('ui.images.available'))
    expect(document.querySelector('[role=dialog] details:not([open])')?.textContent).toContain('demo:v1')
  } finally {
    act(() => discardTasks(local.id))
  }
})

it('retries failed image references from task history without expanding to the environment', async () => {
  const { discardTasks } = await import('@/features/tasks/model/tasks')
  const { startImageTask } = await import('@/features/images/model/image-tasks')
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  vi.spyOn(toast, 'error').mockReturnValue(1)
  vi.spyOn(toast, 'warning').mockReturnValue(1)
  vi.spyOn(toast, 'success').mockReturnValue(1)
  const base = { repository: 'demo', size: '4 MB', created_at: '', created_ago: '', used_by_count: 0 }
  client.setQueryData(
    qk.images(local.id),
    ['v1', 'v2', 'v3'].map((tag) => ({ ...base, tag, id: tag }))
  )
  vi.spyOn(commands, 'getCachedImageUpdates').mockResolvedValue([])
  let emit!: (frame: ImageTaskFrame) => void
  const start = vi.spyOn(commands, 'startImageTask').mockImplementation(async (_, __, channel) => {
    emit = (frame) => channel.onmessage(frame)
    return 'check'
  })
  await mount('/env/local/images', [local])
  try {
    await act(async () => vi.dynamicImportSettled())
    await act(async () => {
      startImageTask(client, local.id, { kind: 'check', images: ['demo:v1', 'demo:v2'] })
    })
    await click(bar, i18n.t('ui.tasks.title'))
    await act(async () => button('0 / 2').click())
    const failure = { image: 'demo:v2', checked_at: '', status: 'error' as const, error: 'registry.request_failed' }
    await act(async () => {
      emit({ type: 'checked', payload: [{ image: 'demo:v1', status: 'up_to_date', checked_at: '' }, failure] })
      emit({ type: 'done' })
    })
    expect(document.querySelector('[role=dialog]')?.textContent).toContain('demo:v2')
    await click('[role=dialog]', i18n.t('ui.workbench.retryFailed'))
    const request = { kind: 'check', images: ['demo:v2'] }
    expect(start.mock.calls[1][1]).toEqual(request)
    await act(async () => {
      emit({ type: 'checked', payload: [failure] })
      emit({ type: 'done' })
    })
    await click('[role=dialog]', i18n.t('ui.common.retry'))
    expect(start.mock.calls[2][1]).toEqual(request)
    await act(async () =>
      emit({ type: 'done', payload: { kind: 'conflict', code: 'image.task_cancelled', params: {}, retryable: false } })
    )
    await click('[role=dialog]', i18n.t('ui.common.retry'))
    expect(start.mock.calls[3][1]).toEqual(request)
    await act(async () => emit({ type: 'done' }))
  } finally {
    act(() => discardTasks(local.id))
  }
})

it('shows tasks only in the workspace and keeps them running across global pages and settings', async () => {
  const { discardTasks } = await import('@/features/tasks/model/tasks')
  const { startImageTask } = await import('@/features/images/model/image-tasks')
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  vi.spyOn(commands, 'listImages').mockResolvedValue([])
  vi.spyOn(commands, 'cancelImageTask').mockResolvedValue(null)
  vi.spyOn(toast, 'success').mockReturnValue(1)
  let finish!: () => void
  vi.spyOn(commands, 'startImageTask').mockImplementation(async (_, __, channel) => {
    finish = () => channel.onmessage({ type: 'done', payload: null })
    return 'stream'
  })
  const label = i18n.t('ui.tasks.title')
  await mount('/env/local/dashboard', [local, tls])
  try {
    expect(labeled(bar, label)).toBeNull()
    await act(async () => {
      startImageTask(client, local.id, { kind: 'pull', image: 'demo:v1', platform: null })
    })
    expect(labeled(bar, label)?.textContent).toBe('1')
    await act(async () => appLocation.navigate('/env/remote/dashboard'))
    expect(labeled(bar, label)?.textContent).toBe('1')
    await click(bar, label)
    expect(document.querySelector('[data-slot=popover-content]')?.textContent).toContain('demo:v1')
    for (const path of ['/settings', ...globalPages.map(([, path]) => path)]) {
      await act(async () => appLocation.navigate(path))
      await act(() => vi.dynamicImportSettled())
      expect(labeled('main', label), path).toBeNull()
      expect(document.querySelector('[data-slot=popover-content]'), path).toBeNull()
    }
    expect(commands.cancelImageTask).not.toHaveBeenCalled()
    await act(async () => appLocation.navigate('/env/remote/dashboard'))
    expect(labeled(bar, label)?.textContent).toBe('1')
    await click(bar, label)
    const task = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-slot=popover-content] button')).find(
      (b) => b.textContent?.includes('demo:v1')
    )
    expect(task).toBeTruthy()
    await act(async () => task!.click())
    await act(() => vi.dynamicImportSettled())
    expect(currentPath().pathname).toBe('/env/local/images')
    expect(currentPath().searchParams.has('task')).toBe(false)
    expect(document.querySelector('[role=dialog]')?.textContent).toContain('demo:v1')
    const cancel = labeled('[role=dialog]', i18n.t('ui.tasks.cancel'))!
    expect(cancel.title).toBe(i18n.t('ui.tasks.cancel'))
    expect(cancel.textContent).toBe('')
    expect(cancel.querySelector('svg')).toBeTruthy()
    expect(document.querySelectorAll('[role=dialog] button')).toHaveLength(2)
    await click('[role=dialog]', i18n.t('ui.common.close'))
    expect(commands.cancelImageTask).not.toHaveBeenCalled()
    expect(labeled(bar, label)?.textContent).toBe('1')
    await act(async () => finish())
    await click(bar, label)
    await act(async () => button('demo:v1').click())
    expect(document.querySelector('[role=dialog]')?.textContent).toContain(i18n.t('ui.tasks.completed'))
    expect(document.querySelectorAll('[role=dialog] button')).toHaveLength(1)
  } finally {
    act(() => discardTasks(local.id))
  }
})

it('keeps task summaries inline, revealing only completed local files and opening errors', async () => {
  const { beginTask, clearFinished, discardTasks } = await import('@/features/tasks/model/tasks')
  const invoke = vi.fn().mockResolvedValue(null)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const sync = beginTask({ envId: null, kind: 'templates', title: 'ui.tasks.syncTemplates', name: '' })
  sync.update({ sync: [{ source_id: 'a', source_name: 'A', phase: 'downloading', percent: 30, error: null }] })
  const backup = beginTask({
    envId: local.id,
    kind: 'transfer',
    title: 'ui.tasks.backup',
    name: 'data.tar.gz',
    target: 'data',
    path: '/tmp/data.tar.gz',
    destination: '/tmp/data.tar.gz',
  })
  const report = beginTask({ envId: local.id, kind: 'report', title: 'ui.security.scan', name: 'redis:latest' })
  await mount('/env/local/dashboard', [local])
  try {
    await click(bar, i18n.t('ui.tasks.title'))
    const selector = '[data-slot=popover-content]'
    const popover = document.querySelector(selector)!
    expect(popover.textContent).toContain('30%')
    expect(popover.textContent).not.toContain(i18n.t('ui.activity.global'))
    expect(popover.querySelector('button')).toBeNull()
    expect(popover.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('30')
    act(() => {
      sync.update({ state: 'completed' })
      backup.update({ state: 'completed', bytes: 4096 })
      report.update({ state: 'failed', error: new Error('scan error') })
    })
    expect(popover.querySelector('[role=progressbar]')).toBeNull()
    expect(button(i18n.t('ui.tasks.syncTemplates'))).toBeUndefined()
    expect(popover.querySelector('[title="4 KiB"]')?.textContent).toBe('4 KiB')
    await click(selector, i18n.t('ui.tasks.reveal'))
    expect(invoke).toHaveBeenCalledWith('plugin:opener|reveal_item_in_dir', { paths: ['/tmp/data.tar.gz'] }, undefined)
    await act(async () => button('redis:latest').click())
    expect(document.querySelector('[role=alert]')?.textContent).toContain('scan error')
    expect(document.querySelectorAll('[role=dialog] button')).toHaveLength(1)
  } finally {
    act(() => {
      sync.update({ state: 'completed' })
      discardTasks(local.id)
      clearFinished()
    })
  }
})

it('opens historical task output in the read-only deployment dialog', async () => {
  const { beginTask, discardTasks } = await import('@/features/tasks/model/tasks')
  const { Deployment } = await import('@/features/stacks/model/deployment')
  function op(output: string) {
    const deployment = new Deployment(local.id, 'web', { kind: 'up', stack_id: 'web', config: null })
    deployment.output.write(output)
    return beginTask({ envId: local.id, kind: 'stack', title: 'ui.stacks.up', name: 'web', deployment })
  }
  op('old output').update({ state: 'failed', error: new Error('old error') })
  op('new output').update({ state: 'completed' })
  await mount('/env/remote/dashboard', [local, tls])
  try {
    await click(bar, i18n.t('ui.tasks.title'))
    const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-slot=popover-content] button')).filter(
      (b) => b.textContent?.includes('web')
    )
    await act(async () => rows[1].click())
    const log = document.querySelector('[role=log]')!
    expect(log.textContent).toContain('old output')
    expect(log.textContent).not.toContain('new output')
    expect(document.querySelector('[role=dialog]')?.textContent).toContain(local.name)
    expect(labeled('[role=dialog]', i18n.t('ui.common.retry'))).toBeNull()
    expect(currentPath().pathname).toBe('/env/remote/dashboard')
  } finally {
    act(() => discardTasks(local.id))
  }
})

it('reports partial template sync as a warning and preserves the successful source', async () => {
  const { clearFinished, getTasks } = await import('@/features/tasks/model/tasks')
  const warning = vi.spyOn(toast, 'warning').mockReturnValue(1)
  const sources = ['Primary', 'Mirror'].map((name) => ({
    id: name.toLowerCase(),
    name,
    repo_url: 'https://example.org/' + name + '.git',
    enabled: true,
  }))
  mockCommands({
    getAppstoreSettings: () => ({ sources }),
    listApps: () => [],
    syncAppstore: () => [
      { source_id: 'primary', source_name: 'Primary', phase: 'updated' },
      { source_id: 'mirror', source_name: 'Mirror', phase: 'failed' },
    ],
  })
  await mount('/env/local/templates', [local])
  try {
    await waitForButton(i18n.t('ui.appstore.syncNow'))
    await act(async () => button(i18n.t('ui.appstore.syncNow')).click())
    expect(getTasks().find((task) => task.kind === 'templates')).toMatchObject({
      state: 'partial',
      sync: [{ phase: 'updated' }, { phase: 'failed' }],
    })
    expect(warning).toHaveBeenCalledWith(i18n.t('ui.appstore.sourcesFailed', { names: 'Mirror' }), {
      description: i18n.t('ui.workbench.results', { ok: 1, total: 2 }),
    })
  } finally {
    act(() => clearFinished())
  }
})

it('shares template sync progress across page changes without opening another popover', async () => {
  const { clearFinished, getTasks } = await import('@/features/tasks/model/tasks')
  vi.spyOn(toast, 'success').mockReturnValue(1)
  const source = { source_id: '1panel', source_name: '1Panel', error: null }
  let report!: (percent: number) => void
  let finish!: () => void
  const ipc = mockCommands({
    getAppstoreSettings: () => ({
      sources: [{ id: '1panel', name: '1Panel', repo_url: 'https://example.org/templates.git', enabled: true }],
    }),
    listApps: () => [],
    syncAppstore: ({ progress }) =>
      new Promise((resolve) => {
        report = (percent) => progress.onmessage({ ...source, phase: 'downloading', percent })
        finish = () => resolve([{ ...source, phase: 'updated', percent: null }])
      }),
  })
  const node = await mount('/env/local/templates', [local])
  try {
    expect(stream.subscriptions).toBe(0)
    await waitForButton(i18n.t('ui.appstore.syncNow'))
    await act(async () => button(i18n.t('ui.appstore.syncNow')).click())
    await act(async () => appLocation.navigate('/env/local/dashboard'))
    expect(stream.subscriptions).toBe(1)
    act(() => report(70))
    await act(async () => appLocation.navigate('/env/local/templates'))
    expect(stream.subscriptions).toBe(0)
    expect(node.textContent?.match(/70%/g)).toHaveLength(1)
    expect(ipc.calls.filter((call) => call.command === 'syncAppstore')).toHaveLength(1)
    const popup = () => document.querySelector('[data-slot=popover-content]')
    expect(popup()).toBeNull()
    await click(bar, i18n.t('ui.tasks.title'))
    expect(popup()?.textContent).toContain('70%')
    act(() => report(100))
    await click(bar, i18n.t('ui.tasks.title'))
    expect(popup()).toBeNull()
    await click(bar, i18n.t('ui.tasks.title'))
    expect(popup()?.textContent).toContain('100%')
    await keyDown('Escape')
    expect(popup()).toBeNull()
    await act(async () => finish())
    act(() => report(90))
    expect(getTasks().find((task) => task.kind === 'templates')).toMatchObject({
      state: 'completed',
      sync: [{ ...source, phase: 'updated', percent: null }],
    })
    expect(toast.success).toHaveBeenCalledWith(i18n.t('ui.appstore.syncDone'))
  } finally {
    await act(async () => {
      finish?.()
      await Promise.resolve()
      clearFinished()
    })
  }
})
