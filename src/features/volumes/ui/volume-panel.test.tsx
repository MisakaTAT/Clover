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
    target: { name: 'data', fingerprint: 'first', connection_revision: 1 },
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
    removeVolume: () => null,
    backupVolumeTarGz: () =>
      new Promise((resolve) => {
        finish = () => resolve({ file_name: 'data.tar.gz', size: 10 })
      }),
    pruneUnusedVolumes: () =>
      new Promise((resolve) => {
        finishPrune = () => resolve({ deleted_count: 1, skipped: [], failures: [] })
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
  const openMenu = async (row: number) => {
    const tr = node.querySelectorAll('tbody tr')[row]
    const trigger = tr.querySelector<HTMLButtonElement>('button[aria-label="' + i18n.t('ui.common.moreActions') + '"]')!
    await act(async () => trigger.click())
    const items = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')]
    return {
      close: () => act(async () => trigger.click()),
      item: (label: string) => items.find((entry) => entry.textContent === label)!,
    }
  }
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
    let menu = await openMenu(1)
    expect(menu.item(i18n.t('ui.common.delete')).hasAttribute('data-disabled')).toBe(true)
    expect(menu.item(i18n.t('ui.common.delete')).getAttribute('title')).toBe(i18n.t('ui.volumes.inUse'))
    await menu.close()
    menu = await openMenu(0)
    await act(async () => menu.item(i18n.t('ui.files.backup')).click())
    expect(ipc.calls.filter(({ command }) => command === 'backupVolumeTarGz')).toEqual([
      {
        command: 'backupVolumeTarGz',
        args: { envId: 'dev', name: 'data', destination: '/tmp/data.tar.gz', progress: expect.any(Channel) },
      },
    ])
    await render(2)
    expect(pruneButton().disabled).toBe(true)
    menu = await openMenu(0)
    expect(menu.item(i18n.t('ui.files.restore')).hasAttribute('data-disabled')).toBe(true)
    expect(menu.item(i18n.t('ui.common.delete')).hasAttribute('data-disabled')).toBe(true)
    expect(menu.item(i18n.t('ui.common.delete')).getAttribute('title')).toBe(i18n.t('ui.volumes.transferring'))
    await menu.close()
    menu = await openMenu(1)
    expect(menu.item(i18n.t('ui.files.restore')).hasAttribute('data-disabled')).toBe(false)
    await menu.close()
    await act(async () => finish())
    await render(3)
    menu = await openMenu(0)
    expect(menu.item(i18n.t('ui.files.restore')).hasAttribute('data-disabled')).toBe(false)
    await menu.close()
    await act(async () => pruneButton().click())
    expect(document.querySelector('[role=alertdialog] li')?.textContent).toBe('data')
    expect(document.querySelectorAll('[role=alertdialog] li')).toHaveLength(1)
    await act(async () =>
      client.setQueryData(qk.volumes('dev'), [
        { ...data, target: { ...data.target!, fingerprint: 'new' } },
        ...rows.slice(1),
      ])
    )
    await act(async () => document.querySelector<HTMLButtonElement>('[data-slot=alert-dialog-action]')!.click())
    expect(ipc.calls.find(({ command }) => command === 'pruneUnusedVolumes')?.args).toEqual({
      envId: 'dev',
      targets: [data.target],
    })
    await render(4)
    menu = await openMenu(0)
    expect(menu.item(i18n.t('ui.files.backup')).hasAttribute('data-disabled')).toBe(true)
    expect(menu.item(i18n.t('ui.files.restore')).hasAttribute('data-disabled')).toBe(true)
    await menu.close()
    await act(async () => finishPrune())
    await render(5)
    menu = await openMenu(0)
    expect(menu.item(i18n.t('ui.files.restore')).hasAttribute('data-disabled')).toBe(false)
    await act(async () => menu.item(i18n.t('ui.common.delete')).click())
    await act(async () => document.querySelector<HTMLButtonElement>('[data-slot=alert-dialog-action]')!.click())
    expect(ipc.calls.find(({ command }) => command === 'removeVolume')?.args).toEqual({
      envId: 'dev',
      target: data.target,
    })
  } finally {
    act(() => root.unmount())
    node.remove()
    client.clear()
    clearMocks()
    vi.unstubAllGlobals()
  }
})
