import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { AppSettingsProvider } from '@/app/settings-provider'
import { APP_SETTINGS_STORAGE_KEY, DEFAULT_SETTINGS, loadSettings, normalizeTerminal } from '@/app/settings-store'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { matchHotkey } from '@/shared/lib/hotkeys'
import { openFilter } from '@/shared/components/__tests__/filter-select-helpers'
import { commands } from '@/types/app-bindings'
import SettingsPage from '@/pages/settings'

const templateSettings = () => ({
  sources: ['one', 'two'].map((id) => ({
    id,
    name: id,
    enabled: true,
    repo_url: 'https://example.org/' + id + '.git',
  })),
})
const client = createQueryClient()
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
  vi.spyOn(commands, 'listSystemFonts').mockResolvedValue(['Menlo'])
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(() => {
  act(() => root.unmount())
  client.clear()
  document.body.replaceChildren()
  history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function render(tab: string) {
  history.replaceState(null, '', '/settings?tab=' + tab)
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <AppSettingsProvider>
          <SettingsPage />
        </AppSettingsProvider>
      </QueryClientProvider>
    )
  )
}

function button(label: string, scope: ParentNode = document) {
  const found = Array.from(scope.querySelectorAll('button')).find((el) => el.textContent === label)
  if (!found) throw new Error('Missing button ' + label)
  return found
}

function input(element: HTMLInputElement, value: string) {
  act(() => {
    element.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
}

it('keeps the source form local across focus changes and saves the complete source together', async () => {
  let saved = templateSettings()
  vi.spyOn(commands, 'getAppstoreSettings').mockImplementation(async () => saved)
  vi.spyOn(commands, 'getAppstoreCacheInfo').mockResolvedValue({ cache_dir: '/cache', exists: true, size: '0 B' })
  const update = vi
    .spyOn(commands, 'updateAppstoreSettings')
    .mockImplementation(async (next) => (saved = next ?? templateSettings()))
  client.setQueryData(qk.appstoreSettings(), saved)
  render('appstore')
  expect(commands.listSystemFonts).not.toHaveBeenCalled()
  act(() => button(i18n.t('ui.settings.appstore.sources.add')).click())
  const [name, url] = document.querySelectorAll<HTMLInputElement>('form input')
  input(name, ' Test ')
  input(url, ' https://example.org/templates.git ')
  act(() => url.blur())
  expect(update).not.toHaveBeenCalled()
  await act(async () => button(i18n.t('ui.common.save')).click())
  await settle()
  expect(update).toHaveBeenCalledTimes(1)
  expect(saved.sources[saved.sources.length - 1]).toMatchObject({
    name: 'Test',
    repo_url: 'https://example.org/templates.git',
    enabled: true,
  })
  expect(client.getQueryData(qk.appstoreSettings())).toEqual(saved)
  expect(loadSettings()).not.toHaveProperty('appstore')
  expect(document.querySelector('form')).toBeNull()
})

it('evicts only the changed repository and resets sources from the database defaults', async () => {
  const saved = templateSettings()
  client.setQueryData(qk.appstoreSettings(), saved)
  client.setQueryData(qk.apps('one'), ['old'])
  client.setQueryData(qk.appDetail('one', 'demo'), { version: 'old' })
  client.setQueryData(qk.appIcon('one', 'demo'), 'old')
  client.setQueryData(qk.apps('two'), ['other'])
  vi.spyOn(commands, 'getAppstoreCacheInfo').mockResolvedValue({ cache_dir: '/cache', exists: true, size: '0 B' })
  const update = vi
    .spyOn(commands, 'updateAppstoreSettings')
    .mockImplementation(async (next) => next ?? templateSettings())
  render('appstore')
  await act(async () =>
    document.querySelector<HTMLButtonElement>('button[title="' + i18n.t('ui.common.edit') + '"]')!.click()
  )
  input(document.querySelectorAll<HTMLInputElement>('form input')[1], 'https://example.org/another.git')
  await act(async () => button(i18n.t('ui.common.save')).click())
  await settle()
  expect(client.getQueriesData({ queryKey: qk.apps('one') })).toEqual([])
  expect(client.getQueryData(qk.apps('two'))).toEqual(['other'])
  const reset = i18n.t('ui.common.restoreDefaults')
  await act(async () => button(reset).click())
  await act(async () => button(reset, document.querySelector('[role=alertdialog]')!).click())
  await settle()
  expect(update).toHaveBeenLastCalledWith(null)
  expect(client.getQueryData(qk.appstoreSettings())).toEqual(saved)
})

it('does not disable or delete the only remaining source', async () => {
  const saved = templateSettings()
  saved.sources = saved.sources.slice(0, 1)
  client.setQueryData(qk.appstoreSettings(), saved)
  vi.spyOn(commands, 'getAppstoreCacheInfo').mockResolvedValue({ cache_dir: '/cache', exists: false, size: '0 B' })
  const update = vi.spyOn(commands, 'updateAppstoreSettings').mockResolvedValue(saved)
  render('appstore')
  const toggle = document.querySelector<HTMLElement>('[role=switch]')!
  await act(async () => toggle.click())
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  expect(
    document.querySelector<HTMLButtonElement>(`button[title="${i18n.t('ui.settings.appstore.sources.delete')}"]`)!
      .disabled
  ).toBe(true)
  expect(update).not.toHaveBeenCalled()
})

it('cancels shortcut capture on Escape or blur and confirms before restoring defaults', async () => {
  render('hotkeys')
  const record = document.querySelector<HTMLButtonElement>('button[aria-pressed]')!
  const shortcut = new KeyboardEvent('keydown', { key: 'j', shiftKey: true })
  act(() => record.click())
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  })
  expect(loadSettings().hotkeys).toEqual(DEFAULT_SETTINGS.hotkeys)
  act(() => record.click())
  act(() => {
    window.dispatchEvent(shortcut)
  })
  expect(loadSettings().hotkeys.commandPalette).toBe('Shift+J')
  act(() => record.click())
  expect(matchHotkey(shortcut, 'Shift+J')).toBe(false)
  const label = i18n.t('ui.common.restoreDefaults')
  const restore = button(label)
  act(() => restore.focus())
  expect(matchHotkey(shortcut, 'Shift+J')).toBe(true)
  await act(async () => restore.click())
  expect(loadSettings().hotkeys.commandPalette).toBe('Shift+J')
  await act(async () => button(label, document.querySelector('[role=alertdialog]')!).click())
  expect(loadSettings().hotkeys).toEqual(DEFAULT_SETTINGS.hotkeys)
})

it.each([
  ['xterm-canvas', 'xterm-dom'],
  ['xterm-dom', 'xterm-dom'],
  ['xterm-webgl', 'xterm-webgl'],
  ['unknown', 'xterm-webgl'],
  [undefined, 'xterm-webgl'],
])('normalizes terminal frontend %s to %s', (frontend, expected) => {
  expect(normalizeTerminal({ frontend }).frontend).toBe(expected)
})

it('offers WebGL and DOM and saves the selected renderer', async () => {
  render('terminal')
  const label = i18n.t('ui.settings.terminal.frontend.title')
  const menu = await openFilter(label)
  expect(menu.trigger.textContent).toContain('WebGL')
  expect(menu.options.map((option) => option.textContent)).toEqual(['WebGL', 'DOM'])
  await menu.choose('DOM')
  expect(JSON.parse(localStorage.getItem(APP_SETTINGS_STORAGE_KEY)!).terminal.frontend).toBe('xterm-dom')
  const updated = await openFilter(label)
  expect(updated.trigger.textContent).toContain('DOM')
  await updated.choose('WebGL')
  expect(loadSettings().terminal.frontend).toBe('xterm-webgl')
})

it('applies terminal number fields on Enter and restores the saved value on Escape', async () => {
  render('terminal')
  expect(commands.listSystemFonts).toHaveBeenCalledOnce()
  const size = document.querySelector<HTMLInputElement>('input[type=number]')!
  input(size, '20')
  expect(loadSettings().terminal.fontSize).toBe(DEFAULT_SETTINGS.terminal.fontSize)
  act(() => {
    size.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(loadSettings().terminal.fontSize).toBe(20)
  input(size, '2')
  act(() => {
    size.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(size.value).toBe('20')
  await settle()
})

it('keeps the application source in sync when leaving settings during a save', async () => {
  const saved = templateSettings()
  client.setQueryData(qk.appstoreSettings(), saved)
  vi.spyOn(commands, 'getAppstoreCacheInfo').mockResolvedValue({ cache_dir: '/cache', exists: true, size: '0 B' })
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  vi.spyOn(commands, 'updateAppstoreSettings').mockImplementation(async (next) => {
    await pending
    return next ?? templateSettings()
  })
  render('appstore')
  await act(async () => document.querySelector<HTMLElement>('[role=switch]')!.click())
  act(() => history.replaceState(null, '', '/settings?tab=hotkeys'))
  expect(document.querySelector('[role=switch]')).toBeNull()
  await act(async () => finish())
  await settle()
  expect(client.getQueryData(qk.appstoreSettings())).toEqual({
    sources: [{ ...saved.sources[0], enabled: false }, saved.sources[1]],
  })
})

it('saves module choices separately and preserves them and manual settings across mode changes', async () => {
  const label = i18n.t('ui.settings.network.title')
  const initial = {
    mode: 'system' as const,
    username: null,
    url: '',
    no_proxy: 'localhost',
    registries: true,
    appstore: false,
  }
  vi.spyOn(commands, 'getNetworkSettings').mockResolvedValue(initial)
  const update = vi.spyOn(commands, 'updateNetworkSettings').mockImplementation(async (value) => value)
  render('network')
  await settle()
  const [registry, store] = document.querySelectorAll<HTMLElement>('[role=switch]')
  expect(registry.getAttribute('aria-checked')).toBe('true')
  expect(store.getAttribute('aria-checked')).toBe('false')
  await act(async () => store.click())
  await settle()
  expect(update).toHaveBeenCalledWith({ ...initial, appstore: true }, null)
  await (await openFilter(label)).choose(i18n.t('ui.settings.network.manual'))
  const url = document.querySelector<HTMLInputElement>('input[name="proxy-url"]')!
  const bypass = document.querySelector<HTMLInputElement>('input[name="proxy-bypass"]')!
  input(url, ' http://127.0.0.1:7001 ')
  input(bypass, 'localhost, .local')
  await act(async () => registry.click())
  expect(update).toHaveBeenCalledTimes(1)
  await act(async () => button(i18n.t('ui.common.save')).click())
  await settle()
  const expected = {
    mode: 'manual',
    username: null,
    url: 'http://127.0.0.1:7001',
    no_proxy: 'localhost, .local',
    registries: false,
    appstore: true,
  }
  expect(client.getQueryData(qk.networkSettings())).toEqual(expected)
  await (await openFilter(label)).choose(i18n.t('ui.settings.network.direct'))
  await settle()
  expect(store.getAttribute('aria-checked')).toBe('false')
  const saves = update.mock.calls.length
  await act(async () => store.click())
  expect(update).toHaveBeenCalledTimes(saves)
  expect(client.getQueryData(qk.networkSettings())).toEqual({ ...expected, mode: 'direct' })
  expect(document.querySelector('form')).toBeNull()
  await (await openFilter(label)).choose(i18n.t('ui.settings.network.system'))
  await settle()
  expect(client.getQueryData(qk.networkSettings())).toEqual({ ...expected, mode: 'system' })
  expect(store.getAttribute('aria-checked')).toBe('true')
})

it('tests unsaved proxy credentials and only reuses a saved password for the same endpoint', async () => {
  const initial = {
    mode: 'manual' as const,
    username: 'demo',
    url: 'http://localhost:8080',
    no_proxy: '',
    registries: true,
    appstore: false,
  }
  vi.spyOn(commands, 'getNetworkSettings').mockResolvedValue(initial)
  const save = vi.spyOn(commands, 'updateNetworkSettings').mockImplementation(async (settings) => settings)
  const test = vi.spyOn(commands, 'testNetworkProxy').mockResolvedValue(null)
  render('network')
  await settle()
  const password = document.querySelector<HTMLInputElement>('#proxy-password')!
  const check = button(i18n.t('ui.settings.network.test'))
  expect(password.value).toBe('')
  await act(async () => check.click())
  await settle()
  expect(test).toHaveBeenCalledWith(initial, null)
  const url = document.querySelector<HTMLInputElement>('form input')!
  input(url, 'http://localhost:8081')
  expect(check.disabled).toBe(true)
  input(password, 'new value')
  await act(async () => check.click())
  await settle()
  expect(test).toHaveBeenLastCalledWith({ ...initial, url: url.value }, 'new value')
  expect(save).not.toHaveBeenCalled()
  await act(async () => button(i18n.t('ui.common.save')).click())
  await settle()
  expect(password.value).toBe('')
  expect(client.getQueryData(qk.networkSettings())).toEqual({ ...initial, url: url.value })
  const toggle = document.querySelector<HTMLElement>('form [role=switch]')!
  await act(async () => toggle.click())
  expect(document.querySelector('#proxy-password')).toBeNull()
  await act(async () => button(i18n.t('ui.common.save')).click())
  await settle()
  expect(save).toHaveBeenLastCalledWith({ ...initial, url: url.value, username: null }, null)
})

it('persists the selected update channel independently from automatic checks', async () => {
  render('general')
  const label = i18n.t('ui.settings.general.update.channel')
  expect(loadSettings().updateChannel).toBe('preview')
  expect(document.body.textContent).toContain(i18n.t('ui.settings.general.update.previewDesc'))
  await (await openFilter(label)).choose(i18n.t('ui.settings.general.update.stable'))
  expect(loadSettings().updateChannel).toBe('stable')
  expect(loadSettings().autoCheckUpdates).toBe(true)
  expect(document.body.textContent).toContain(i18n.t('ui.settings.general.update.stableDesc'))
  await (await openFilter(label)).choose(i18n.t('ui.settings.general.update.preview'))
  expect(loadSettings().updateChannel).toBe('preview')
})

it('defaults to manual downloads and pauses prefetch when automatic checks are off', async () => {
  render('general')
  const toggle = (label: string) =>
    Array.from(document.querySelectorAll<HTMLElement>('[role=switch]')).find(
      (node) => node.getAttribute('aria-label') === label
    )!
  const checks = toggle(i18n.t('ui.settings.general.update.automatic'))
  const downloads = toggle(i18n.t('ui.settings.general.update.autoDownload'))
  expect(loadSettings().autoDownloadUpdates).toBe(false)
  await act(async () => downloads.click())
  expect(loadSettings().autoDownloadUpdates).toBe(true)
  await act(async () => checks.click())
  expect(downloads.getAttribute('aria-checked')).toBe('false')
  await act(async () => checks.click())
  expect(downloads.getAttribute('aria-checked')).toBe('true')
})
