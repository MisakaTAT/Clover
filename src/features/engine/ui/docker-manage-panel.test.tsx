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

vi.mock('@/shared/components/toast', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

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
})
