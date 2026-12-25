import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { open, save } from '@tauri-apps/plugin-dialog'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { AppSettingsProvider } from '@/app/settings-provider'
import { APP_SETTINGS_STORAGE_KEY, loadSettings } from '@/app/settings-store'
import { createQueryClient } from '@/shared/api/query-client'
import { commands } from '@/types/app-bindings'
import { BackupActions } from '@/features/backup/ui/backup-actions'

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }))
const setTheme = vi.hoisted(() => vi.fn())
vi.mock('@/app/theme', () => ({ useTheme: () => ({ theme: 'system', setTheme }) }))
const client = createQueryClient()
let root: Root
const filePath = '/tmp/test.clover-backup'
const passphrase = '测试口令abcd'

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const storage = new Map<string, string>([[APP_SETTINGS_STORAGE_KEY, JSON.stringify({ autoCheckUpdates: false })]])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <AppSettingsProvider>
          <BackupActions disabled={false} />
        </AppSettingsProvider>
      </QueryClientProvider>
    )
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  client.clear()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

async function click(label: string) {
  const element = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === label)!
  await act(async () => element.click())
}

function input(element: HTMLInputElement, text: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, text)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function submit() {
  return document.querySelector<HTMLButtonElement>('button[form="config-backup"]')!
}

it('requires matching passphrases and submits all categories by default', async () => {
  vi.mocked(save).mockResolvedValue(filePath)
  const send = vi.spyOn(commands, 'exportConfigBackup').mockResolvedValue({ exported: 9 })
  await click(i18n.t('ui.backup.export'))
  const [first, second] = document.querySelectorAll<HTMLInputElement>('input[type="password"]')
  input(first, passphrase)
  input(second, 'mismatch')
  expect(submit().disabled).toBe(true)
  input(second, passphrase)
  await act(async () => submit().click())
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: 'Clover.clover-backup' }))
  const request = send.mock.calls[0][0]
  expect(request.categories).toHaveLength(9)
  expect(request.passphrase).toBe(passphrase)
  expect(request.frontend_preferences?.[APP_SETTINGS_STORAGE_KEY]).toContain('"autoCheckUpdates":false')
})

it.each(['skip', 'overwrite'] as const)(
  'previews before import, excludes unavailable jobs and handles local preferences with %s',
  async (strategy) => {
    vi.mocked(open).mockResolvedValue(filePath)
    const preview = vi.spyOn(commands, 'previewConfigBackup').mockResolvedValue({
      categories: [
        { category: 'registries', total: 1, conflicts: 0, unavailable: 0 },
        { category: 'scheduled_jobs', total: 2, conflicts: 0, unavailable: 2 },
        { category: 'preferences', total: 1, conflicts: 0, unavailable: 0 },
      ],
    })
    const send = vi.spyOn(commands, 'importConfigBackup').mockResolvedValue({
      imported: 1,
      skipped: 0,
      frontend_preferences:
        strategy === 'skip'
          ? null
          : { [APP_SETTINGS_STORAGE_KEY]: JSON.stringify({ autoCheckUpdates: true }), 'clover-theme': 'dark' },
    })
    const refresh = vi.spyOn(client, 'invalidateQueries')
    await click(i18n.t('ui.backup.import'))
    await click(i18n.t('ui.backup.pick'))
    input(document.querySelector<HTMLInputElement>('input[type="password"]')!, passphrase)
    await act(async () => submit().click())
    expect(preview).toHaveBeenCalledWith(filePath, passphrase)
    expect(send).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain(i18n.t('ui.backup.unavailable'))
    if (strategy === 'overwrite') await click(i18n.t('ui.backup.overwrite'))
    await act(async () => submit().click())
    const categories = strategy === 'skip' ? ['registries'] : ['registries', 'preferences']
    expect(send).toHaveBeenCalledWith({ file_path: filePath, passphrase, categories, strategy })
    expect(loadSettings().autoCheckUpdates).toBe(strategy === 'overwrite')
    if (strategy === 'overwrite') expect(setTheme).toHaveBeenCalledWith('dark')
    expect(refresh).toHaveBeenCalled()
  }
)
