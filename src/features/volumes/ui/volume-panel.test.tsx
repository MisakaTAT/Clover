import { QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { Channel } from '@tauri-apps/api/core'
import { clearMocks } from '@tauri-apps/api/mocks'
import { save } from '@tauri-apps/plugin-dialog'
import { AppSettingsProvider } from '@/app/settings-provider'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { mockCommands, type Volume } from '@/types/app-bindings'
import i18n from '@/app/i18n'
import VolumePanel from '@/features/volumes/ui/volume-panel'

vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }))
vi.mock('@/shared/components/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

it('keeps mount paths distinct and locks only the transferring volume after remount', async () => {
  const data: Volume = {
    name: 'data',
    driver: 'local',
    scope: 'local',
    stack: '',
    mountpoint: '/data',
    created_at: '',
    created_ago: '',
    mounts: [],
  }
  const mount = { container_id: 'a', container_name: 'worker', destination: '/assets', read_only: true }
  const rows = [
    data,
    { ...data, name: 'cache', mounts: [mount, { ...mount, destination: '/cache', read_only: false }] },
  ]
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn() })
  const client = createQueryClient()
  client.setQueryData(qk.volumes('dev'), rows)
  vi.mocked(save).mockResolvedValue('/tmp/data.tar.gz')
  let finish!: () => void
  let finishPrune!: () => void
  const ipc = mockCommands({
    listVolumes: () => rows,
    backupVolumeTarGz: () =>
      new Promise((resolve) => {
        finish = () => resolve({ file_name: 'data.tar.gz', size: 10 })
      }),
    pruneUnusedVolumes: () =>
      new Promise((resolve) => {
        finishPrune = () => resolve({ deleted_count: 0, reclaimed: '0 B' })
      }),
  })
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const render = (key: number, detailId?: string) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <AppSettingsProvider>
            <VolumePanel key={key} envId="dev" detailId={detailId} />
          </AppSettingsProvider>
        </QueryClientProvider>
      )
    )
  const action = (row: number, title: string) =>
    node.querySelectorAll('tbody tr')[row].querySelector<HTMLButtonElement>('button[title="' + title + '"]')!
  const pruneButton = () =>
    node.querySelector<HTMLButtonElement>('button[aria-label="' + i18n.t('ui.volumes.pruneTitle') + '"]')!
  try {
    await render(0, 'cache')
    const dialog = document.querySelector('[role=dialog]')!
    expect(dialog.textContent).toContain('/assets')
    expect(dialog.textContent).toContain('/cache')
    expect(dialog.textContent).toContain(i18n.t('ui.run.readOnly'))
    expect(dialog.textContent).toContain(i18n.t('ui.volumes.readWrite'))
    await render(1)
    expect(action(1, i18n.t('ui.volumes.inUse')).disabled).toBe(true)
    await act(async () => action(0, i18n.t('ui.files.backup')).click())
    expect(ipc.calls.filter(({ command }) => command === 'backupVolumeTarGz')).toEqual([
      {
        command: 'backupVolumeTarGz',
        args: { envId: 'dev', name: 'data', destination: '/tmp/data.tar.gz', progress: expect.any(Channel) },
      },
    ])
    await render(2)
    expect(pruneButton().disabled).toBe(true)
    expect(action(0, i18n.t('ui.files.restore')).disabled).toBe(true)
    expect(action(1, i18n.t('ui.files.restore')).disabled).toBe(false)
    expect(action(0, i18n.t('ui.volumes.transferring')).disabled).toBe(true)
    await act(async () => finish())
    await render(3)
    expect(action(0, i18n.t('ui.files.restore')).disabled).toBe(false)
    await act(async () => pruneButton().click())
    await act(async () => document.querySelector<HTMLButtonElement>('[data-slot=alert-dialog-action]')!.click())
    await render(4)
    expect(action(0, i18n.t('ui.files.backup')).disabled).toBe(true)
    expect(action(0, i18n.t('ui.files.restore')).disabled).toBe(true)
    await act(async () => finishPrune())
    await render(5)
    expect(action(0, i18n.t('ui.files.restore')).disabled).toBe(false)
  } finally {
    act(() => root.unmount())
    node.remove()
    client.clear()
    clearMocks()
    vi.unstubAllGlobals()
  }
})
