import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { commands, type DaemonSettings, type DockerEngineInfo } from '@/types/app-bindings'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components/toast'
import DockerManagePanel from '@/features/engine/ui/docker-manage-panel'

vi.mock('@/shared/components/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))

const settings: DaemonSettings = {
  cgroup_driver: 'systemd',
  live_restore: false,
  socket_path: '',
  mirror_urls: [],
  log_rotation: false,
  log_max_size: '10m',
  log_max_file: '3',
}
const client = createQueryClient()
const container = document.createElement('div')
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  document.body.append(container)
  root = createRoot(container)
  vi.spyOn(commands, 'getDockerDaemonSettings').mockResolvedValue(settings)
  vi.spyOn(commands, 'restartDockerDaemon').mockResolvedValue(null)
  vi.spyOn(commands, 'checkDockerAccess').mockResolvedValue({ server_version: 'recovered' } as DockerEngineInfo)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  client.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mount(loaded = true) {
  if (loaded) client.setQueryData(qk.dockerDaemon('dev'), settings)
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <DockerManagePanel envId="dev" />
      </QueryClientProvider>
    )
  )
}
const restart = () => container.querySelector('button')!
async function confirmRestart() {
  await act(async () => restart().click())
  expect(commands.restartDockerDaemon).not.toHaveBeenCalled()
  await act(async () => document.querySelector<HTMLButtonElement>('[data-slot=alert-dialog-action]')!.click())
}

it('shows retry instead of editable defaults after an initial settings failure', async () => {
  client.setDefaultOptions({ queries: { retry: false, staleTime: 5000 } })
  vi.mocked(commands.getDockerDaemonSettings).mockRejectedValueOnce(new Error('offline'))
  await mount(false)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  expect(container.querySelector('form')).toBeNull()
  expect(container.querySelector('[role=alert]')?.textContent).toContain(i18n.t('ui.common.retry'))
  await act(async () => container.querySelector('button')!.click())
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  expect(container.querySelector('textarea')).not.toBeNull()
})

it('keeps edits on background refresh and prevents a restart until they are resolved', async () => {
  await mount()
  const field = container.querySelector('textarea')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'https://draft.test')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(restart().disabled).toBe(true)
  await act(async () => {
    client.setQueryData(qk.dockerDaemon('dev'), { ...settings, mirror_urls: ['https://other.test'] })
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  expect(field.value).toBe('https://draft.test')
  expect(restart().disabled).toBe(true)
  act(() => container.querySelector<HTMLButtonElement>(`button[title="${i18n.t('ui.daemon.revert')}"]`)!.click())
  expect(field.value).toBe('https://other.test')
  expect(restart().disabled).toBe(false)
})

it('keeps the form locked between restart and recovery and refreshes access only on success', async () => {
  vi.useFakeTimers()
  vi.mocked(commands.checkDockerAccess).mockRejectedValueOnce(new Error('starting'))
  await mount()
  await confirmRestart()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50)
  })
  expect(restart().disabled).toBe(true)
  expect(container.querySelector('textarea')?.disabled).toBe(true)
  expect(client.getQueryData(qk.dockerAccess('dev'))).toBeUndefined()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100)
  })
  expect(commands.restartDockerDaemon).toHaveBeenCalledTimes(1)
  expect(commands.checkDockerAccess).toHaveBeenCalledTimes(2)
  expect(client.getQueryData(qk.dockerAccess('dev'))).toEqual({ server_version: 'recovered' })
  expect(restart().disabled).toBe(false)
})

it('does not retry a denied restart when the empty sudo form is submitted', async () => {
  vi.mocked(commands.restartDockerDaemon).mockRejectedValueOnce({
    kind: 'permission',
    code: 'docker.permission_denied',
  })
  await mount()
  await confirmRestart()
  const form = document.querySelector<HTMLFormElement>('[role=dialog] form')!
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(commands.restartDockerDaemon).toHaveBeenCalledOnce()
  expect(form.isConnected).toBe(true)
})

it('never retries restart or requests sudo when only the recovery probes fail', async () => {
  vi.useFakeTimers()
  vi.mocked(commands.checkDockerAccess).mockRejectedValue({ kind: 'permission', code: 'docker.permission_denied' })
  await mount()
  await confirmRestart()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20500)
  })
  expect(commands.restartDockerDaemon).toHaveBeenCalledTimes(1)
  expect(commands.checkDockerAccess).toHaveBeenCalledTimes(20)
  expect(toast.error).toHaveBeenCalledWith(i18n.t('ui.daemon.restartPending'), expect.anything())
  expect(document.querySelector('[role=dialog]')).toBeNull()
  expect(restart().disabled).toBe(false)
  expect(restart().textContent).toContain(i18n.t('ui.daemon.recheck'))
  vi.mocked(commands.checkDockerAccess).mockResolvedValueOnce({ server_version: 'online' } as DockerEngineInfo)
  await act(async () => restart().click())
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50)
  })
  expect(commands.restartDockerDaemon).toHaveBeenCalledTimes(1)
  expect(commands.checkDockerAccess).toHaveBeenCalledTimes(21)
  expect(container.querySelector('[role=alert]')).toBeNull()
  expect(restart().textContent).toContain(i18n.t('ui.daemon.restart'))
})

it('blocks invalid rotation limits and saves corrected values without restarting Docker', async () => {
  const save = vi.spyOn(commands, 'updateDockerDaemonSettings').mockResolvedValue(null)
  await mount()
  const rotation = container.querySelector<HTMLElement>('[aria-label="' + i18n.t('ui.daemon.logRotation') + '"]')!
  await act(async () => rotation.click())
  const change = (name: string, value: string) => {
    const input = container.querySelector<HTMLInputElement>('input[name="' + name + '"]')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const submit = () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
  act(() => {
    change('log_max_size', 'bad-size')
    change('log_max_file', '0')
  })
  await act(async () => submit())
  expect(save).not.toHaveBeenCalled()
  expect(toast.warning).not.toHaveBeenCalled()
  expect(container.querySelectorAll('input[aria-invalid="true"]')).toHaveLength(2)
  const alerts = Array.from(container.querySelectorAll('[role="alert"]'), (node) => node.textContent)
  expect(alerts).toContain(i18n.t('ui.validation.logSize'))
  expect(alerts).toContain(i18n.t('ui.validation.logFiles'))
  await act(async () => {
    change('log_max_size', '25m')
    change('log_max_file', '4')
  })
  expect(container.querySelector('details tbody')?.textContent).toContain('25m')
  expect(container.querySelector('details tbody')?.textContent).not.toContain('systemd')
  await act(async () => submit())
  expect(save).toHaveBeenCalledWith(
    'dev',
    expect.objectContaining({ log_rotation: true, log_max_size: '25m', log_max_file: '4' })
  )
  expect(commands.restartDockerDaemon).not.toHaveBeenCalled()
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  expect(container.querySelector('[role=status]')?.textContent).toContain(i18n.t('ui.daemon.pending'))
  expect(container.querySelector('details')).toBeNull()
  await confirmRestart()
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  expect(container.querySelector('[role=status]')?.textContent).toContain(i18n.t('ui.daemon.fileSaved'))
})
