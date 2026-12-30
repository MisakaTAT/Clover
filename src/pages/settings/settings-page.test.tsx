import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { AppSettingsProvider } from '@/app/settings-provider'
import { events, labels } from '@/features/automation/model/options'
import * as theme from '@/app/theme'
import { toast } from '@/shared/components/toast'
import { APP_SETTINGS_STORAGE_KEY, DEFAULT_SETTINGS, loadSettings, normalizeTerminal } from '@/app/settings-store'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { formatHotkeyLabel, matchHotkey } from '@/shared/lib/hotkeys'
import { openFilter } from '@/shared/components/__tests__/filter-select-helpers'
import { commands, type DesktopSettings, type NetworkSettings, type ProxyScope } from '@/types/app-bindings'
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
const desktopDefaults: DesktopSettings = {
  close_to_tray: true,
  desktop_notifications: false,
  desktop_notification_events: [...events],
}
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
  vi.spyOn(commands, 'listSystemFonts').mockResolvedValue(['Menlo'])
  vi.spyOn(commands, 'updateTrayLocale').mockResolvedValue(undefined)
  vi.spyOn(commands, 'getDesktopSettings').mockResolvedValue(desktopDefaults)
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
    await vi.dynamicImportSettled()
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
}

it('continues cleaning orphan fingerprints after an error and refreshes the remaining hosts', async () => {
  const entries = ['broken', 'gone', 'removed'].map((host) => ({ host, port: 22, fingerprint: host }))
  client.setQueryData(qk.environments(), [])
  client.setQueryData(qk.knownHosts(), entries)
  vi.spyOn(commands, 'listKnownHosts').mockResolvedValue([entries[0]])
  const forget = vi
    .spyOn(commands, 'forgetHostKey')
    .mockRejectedValueOnce({ code: 'db.not_found', kind: 'not_found' })
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true)
  const warn = vi.spyOn(toast, 'warning').mockReturnValue(1)
  render('ssh-security')
  const clean = i18n.t('ui.hostKeys.cleanUp')
  await act(async () => button(clean).click())
  await act(async () => button(clean, document.querySelector('[role=alertdialog]')!).click())
  await settle()
  expect(forget.mock.calls).toEqual(entries.map(({ host, port }) => [host, port]))
  expect(client.getQueryData(qk.knownHosts())).toEqual([entries[0]])
  expect(warn).toHaveBeenCalledWith(
    i18n.t('ui.hostKeys.cleaned', { removed: 1, skipped: 1, failed: 1 }),
    expect.objectContaining({ description: 'broken:22 · ' + i18n.t('backend.errors.db.not_found.message') })
  )
})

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
  expect(client.getQueriesData({ queryKey: qk.appIcons('one') })).toEqual([])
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

it('rejects typing keys and conflicts, then lets the user clear and reuse a shortcut', () => {
  const warn = vi.spyOn(toast, 'warning').mockReturnValue(1)
  render('hotkeys')
  const [palette, terminal] = document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')
  const press = (key: string, options: KeyboardEventInit = {}) =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, ...options }))
    })
  const mod = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }
  act(() => terminal.click())
  press('j')
  expect(warn).toHaveBeenCalledWith(i18n.t('ui.settings.hotkeys.toast.invalid'))
  press('k', mod)
  const action = i18n.t('ui.settings.hotkeys.commandPalette.title')
  expect(warn).toHaveBeenCalledWith(
    i18n.t('ui.settings.hotkeys.toast.conflict', {
      action,
      hotkey: formatHotkeyLabel('Mod+K'),
    })
  )
  expect(loadSettings().hotkeys).toEqual(DEFAULT_SETTINGS.hotkeys)
  expect(terminal.getAttribute('aria-pressed')).toBe('true')
  press('Escape')
  const clear = i18n.t('ui.settings.hotkeys.clear', { action })
  expect(document.querySelector('button[aria-label="' + clear + '"]')).toBeNull()
  act(() => palette.click())
  const clearButton = document.querySelector<HTMLButtonElement>('button[aria-label="' + clear + '"]')!
  act(() => clearButton.focus())
  act(() => clearButton.click())
  expect(document.activeElement).toBe(palette)
  expect(palette.textContent).toBe(i18n.t('ui.settings.hotkeys.unset'))
  act(() => terminal.click())
  press('k', mod)
  expect(loadSettings().hotkeys).toEqual({
    ...DEFAULT_SETTINGS.hotkeys,
    commandPalette: null,
    openTerminalSearch: 'Mod+K',
  })
  act(() => terminal.click())
  press('Backspace')
  expect(loadSettings().hotkeys.openTerminalSearch).toBeNull()
})

it('cancels shortcut capture on Escape or blur and confirms before restoring defaults', async () => {
  render('hotkeys')
  expect(document.querySelectorAll('button[aria-pressed] svg')).toHaveLength(0)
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

function fontInput(label: string) {
  return document.querySelector<HTMLInputElement>('input[aria-label="' + label + '"]')!
}

it('shows the active fallback only after fonts load and hides it when the primary is available', async () => {
  localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({ terminal: { fontFamily: 'Menlo' } }))
  vi.mocked(commands.listSystemFonts).mockResolvedValue(['Consolas'])
  render('terminal')
  const status = () => document.querySelector('[role=status]')?.textContent
  const message = (missing: string, active: string) =>
    i18n.t('ui.settings.terminal.fontFamily.fallback', { missing, active })
  expect(status()).toBeUndefined()
  await settle()
  expect(status()).toBe(message('Menlo', 'Source Code Pro'))
  const primary = fontInput(i18n.t('ui.settings.terminal.fontFamily.title'))
  const fallback = fontInput(i18n.t('ui.settings.terminal.fallbackFont.title'))
  expect(primary.getAttribute('aria-describedby')).toBe(document.querySelector('[role=status]')!.id)
  expect(fallback.hasAttribute('aria-describedby')).toBe(false)
  const change = (field: HTMLInputElement, value: string) => {
    input(field, value)
    act(() => field.blur())
  }
  change(fallback, 'Consolas')
  expect(status()).toBe(message('Menlo', 'Consolas'))
  expect(loadSettings().terminal.fontFamily).toBe('Menlo')
  change(fallback, 'Missing Mono')
  expect(status()).toBe(message('Menlo, Missing Mono', 'Source Code Pro'))
  change(primary, '"Menlo", consolas')
  expect(status()).toBe(message('Menlo', 'Consolas'))
  change(primary, 'Consolas')
  expect(status()).toBeUndefined()
  expect(primary.hasAttribute('aria-describedby')).toBe(false)
  await settle()
})

it('saves manually entered terminal fonts and lets the user clear the fallback', async () => {
  render('terminal')
  await settle()
  const primary = fontInput(i18n.t('ui.settings.terminal.fontFamily.title'))
  const fallback = fontInput(i18n.t('ui.settings.terminal.fallbackFont.title'))
  input(primary, 'Custom Mono, Consolas')
  act(() => primary.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  input(fallback, ' Menlo ')
  act(() => fallback.blur())
  expect(loadSettings().terminal).toMatchObject({ fontFamily: 'Custom Mono, Consolas', fallbackFont: 'Menlo' })
  input(fallback, '')
  act(() => fallback.blur())
  expect(loadSettings().terminal.fallbackFont).toBeNull()
  input(primary, '')
  act(() => primary.blur())
  expect(loadSettings().terminal.fontFamily).toBe(DEFAULT_SETTINGS.terminal.fontFamily)
  await settle()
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

function networkSettings(overrides: Partial<NetworkSettings> = {}): NetworkSettings {
  const module = { mode: 'inherit', url: '', username: null, has_password: false } as const
  return {
    mode: 'system',
    url: '',
    username: null,
    no_proxy: 'localhost, 127.0.0.1, ::1, .local',
    has_password: false,
    registries: { ...module },
    appstore: { ...module },
    app_update: { ...module },
    gitops: { ...module },
    notifications: { ...module, mode: 'direct' },
    ...overrides,
  }
}

function proxyRow(scope: ProxyScope) {
  const row = document.querySelector<HTMLElement>('[data-scope="' + scope + '"]')!
  return {
    field: (name: string) => row.querySelector<HTMLInputElement>('input[name="proxy-' + scope + '-' + name + '"]')!,
    button: (label: string) => button(label, row),
    click: async (label: string) => {
      await act(async () => button(label, row).click())
      await settle()
    },
  }
}

it('restores global and module proxy defaults and discards unsaved drafts after confirmation', async () => {
  const manual = { mode: 'manual', url: 'http://proxy:3128', username: 'demo', has_password: true } as const
  const initial = networkSettings({ ...manual, no_proxy: 'private', gitops: manual, notifications: manual })
  vi.spyOn(commands, 'getNetworkSettings').mockResolvedValue(initial)
  const update = vi.spyOn(commands, 'updateNetworkSettings').mockImplementation(async (settings) => settings)
  render('network')
  await settle()
  expect(Array.from(document.querySelectorAll('code'), (node) => node.textContent)).toEqual([
    'http://127.0.0.1:7890',
    'socks5://127.0.0.1:7890',
  ])
  input(proxyRow('global').field('bypass'), 'unsaved')
  input(proxyRow('gitops').field('password'), 'draft')
  await proxyRow('appstore').click(i18n.t('ui.settings.network.manual'))
  input(proxyRow('appstore').field('url'), 'socks5://proxy:7890')
  const reset = i18n.t('ui.common.restoreDefaults')
  await act(async () => button(reset).click())
  expect(update).not.toHaveBeenCalled()
  await act(async () => button(reset, document.querySelector('[role=alertdialog]')!).click())
  await settle()
  expect(update).toHaveBeenCalledWith(networkSettings(), {})
  expect(client.getQueryData(qk.networkSettings())).toEqual(networkSettings())
  expect(document.querySelector('form')).toBeNull()
  expect(proxyRow('global').button(i18n.t('ui.settings.network.system')).getAttribute('aria-pressed')).toBe('true')
  expect(proxyRow('notifications').button(i18n.t('ui.settings.network.direct')).getAttribute('aria-pressed')).toBe(
    'true'
  )
  await proxyRow('gitops').click(i18n.t('ui.settings.network.manual'))
  expect(proxyRow('gitops').field('password').value).toBe('')
  expect(proxyRow('gitops').field('username').value).toBe('')
})

it('tests all global modes and preserves manual settings across immediate mode changes', async () => {
  const initial = networkSettings()
  vi.spyOn(commands, 'getNetworkSettings').mockResolvedValue(initial)
  const update = vi.spyOn(commands, 'updateNetworkSettings').mockImplementation(async (settings) => settings)
  const test = vi.spyOn(commands, 'testNetworkProxy').mockResolvedValue(null)
  render('network')
  await settle()
  const global = proxyRow('global')
  const check = i18n.t('ui.settings.network.test')
  await global.click(check)
  expect(test).toHaveBeenCalledWith({ scope: 'global', mode: 'system', url: '', username: null, password: null })
  await global.click(i18n.t('ui.settings.network.manual'))
  input(global.field('url'), ' http://127.0.0.1:7001 ')
  input(global.field('bypass'), 'localhost, .local')
  await global.click(check)
  expect(test).toHaveBeenLastCalledWith({
    scope: 'global',
    mode: 'manual',
    url: 'http://127.0.0.1:7001',
    username: null,
    password: null,
  })
  expect(update).not.toHaveBeenCalled()
  await global.click(i18n.t('ui.common.save'))
  const expected = { ...initial, mode: 'manual', url: 'http://127.0.0.1:7001', no_proxy: 'localhost, .local' }
  expect(client.getQueryData(qk.networkSettings())).toEqual(expected)
  await global.click(i18n.t('ui.settings.network.off'))
  expect(update).toHaveBeenLastCalledWith({ ...expected, mode: 'direct' }, {})
  expect(document.querySelector('form')).toBeNull()
  await global.click(check)
  expect(test).toHaveBeenLastCalledWith(expect.objectContaining({ scope: 'global', mode: 'direct' }))
  await global.click(i18n.t('ui.settings.network.system'))
  await global.click(i18n.t('ui.settings.network.system'))
  expect(client.getQueryData(qk.networkSettings())).toEqual({ ...expected, mode: 'system' })
  expect(update).toHaveBeenCalledTimes(3)
})

it('isolates drafts and passwords while testing and saving individual module overrides', async () => {
  const initial = networkSettings({ mode: 'direct' })
  vi.spyOn(commands, 'getNetworkSettings').mockResolvedValue(initial)
  const save = vi.spyOn(commands, 'updateNetworkSettings').mockImplementation(async (settings) => settings)
  const test = vi.spyOn(commands, 'testNetworkProxy').mockResolvedValue(null)
  render('network')
  await settle()
  expect(Array.from(document.querySelectorAll<HTMLElement>('[data-scope]'), (el) => el.dataset.scope)).toEqual([
    'global',
    'registries',
    'appstore',
    'app_update',
    'gitops',
    'notifications',
  ])
  const git = proxyRow('gitops')
  const store = proxyRow('appstore')
  const registries = proxyRow('registries')
  for (const row of [git, store]) {
    await row.click(i18n.t('ui.settings.network.manual'))
    input(row.field('url'), 'socks5://localhost:7890')
    input(row.field('username'), 'user')
  }
  input(git.field('password'), 'git value')
  input(store.field('password'), 'store value')
  await git.click(i18n.t('ui.settings.network.test'))
  expect(test).toHaveBeenCalledWith({
    scope: 'gitops',
    mode: 'manual',
    url: 'socks5://localhost:7890',
    username: 'user',
    password: 'git value',
  })
  expect(save).not.toHaveBeenCalled()
  await registries.click(i18n.t('ui.settings.network.direct'))
  const direct = { ...initial, registries: { ...initial.registries, mode: 'direct' } }
  expect(save).toHaveBeenLastCalledWith(direct, {})
  await store.click(i18n.t('ui.common.save'))
  const appstore = { ...initial.appstore, mode: 'manual', url: 'socks5://localhost:7890', username: 'user' }
  expect(save).toHaveBeenLastCalledWith({ ...direct, appstore }, { appstore: 'store value' })
  expect(git.field('password').value).toBe('git value')
  expect(store.field('password').value).toBe('')
  await git.click(i18n.t('ui.common.cancel'))
  await registries.click(i18n.t('ui.settings.network.inherit'))
  expect(save).toHaveBeenLastCalledWith({ ...initial, appstore }, {})
  await store.click(i18n.t('ui.settings.network.direct'))
  expect(store.field('url')).toBeNull()
  expect(save).toHaveBeenLastCalledWith({ ...initial, appstore: { ...appstore, mode: 'direct' } }, {})
})

it('only reuses saved credentials for the matching address and username', async () => {
  const initial = networkSettings({
    mode: 'manual',
    username: 'demo',
    url: 'http://localhost:8080',
    has_password: true,
  })
  vi.spyOn(commands, 'getNetworkSettings').mockResolvedValue(initial)
  const save = vi.spyOn(commands, 'updateNetworkSettings').mockImplementation(async (settings) => settings)
  const test = vi.spyOn(commands, 'testNetworkProxy').mockResolvedValue(null)
  render('network')
  await settle()
  const global = proxyRow('global')
  const check = i18n.t('ui.settings.network.test')
  const secret = global.field('password')
  expect(secret.placeholder).toBe(i18n.t('ui.settings.network.keep'))
  await global.click(check)
  expect(test).toHaveBeenCalledWith({
    scope: 'global',
    mode: 'manual',
    url: initial.url,
    username: 'demo',
    password: null,
  })
  input(global.field('username'), 'other')
  expect(global.button(check).disabled).toBe(true)
  input(global.field('username'), 'demo')
  input(global.field('url'), 'http://localhost:8081')
  expect(global.button(check).disabled).toBe(true)
  input(secret, 'new value')
  await global.click(check)
  expect(test).toHaveBeenLastCalledWith({
    scope: 'global',
    mode: 'manual',
    url: 'http://localhost:8081',
    username: 'demo',
    password: 'new value',
  })
  expect(save).not.toHaveBeenCalled()
  await global.click(i18n.t('ui.common.save'))
  expect(secret.value).toBe('')
  input(global.field('username'), '')
  await global.click(i18n.t('ui.common.save'))
  expect(save).toHaveBeenLastCalledWith({ ...initial, url: 'http://localhost:8081', username: null }, {})
})

it('persists desktop preferences independently and keeps the saved value after a write failure', async () => {
  const update = vi.spyOn(commands, 'updateDesktopSettings').mockImplementation(async (next) => next)
  render('general')
  await settle()
  const toggle = (label: string) => document.querySelector<HTMLElement>('[role=switch][aria-label="' + label + '"]')!
  const tray = toggle(i18n.t('ui.settings.general.desktop.closeToTray'))
  const notifications = toggle(i18n.t('ui.settings.general.desktop.notifications'))
  const subscriptions = () => Array.from(document.querySelectorAll<HTMLInputElement>('input[name=events]'))
  expect(notifications.getAttribute('aria-checked')).toBe('false')
  expect(subscriptions()).toHaveLength(0)
  await act(async () => tray.click())
  await settle()
  expect(update).toHaveBeenCalledWith({ ...desktopDefaults, close_to_tray: false })
  expect(tray.getAttribute('aria-checked')).toBe('false')
  update.mockRejectedValueOnce(new Error('write failed'))
  await act(async () => notifications.click())
  await settle()
  const enabled = { ...desktopDefaults, close_to_tray: false, desktop_notifications: true }
  expect(update).toHaveBeenLastCalledWith(enabled)
  expect(notifications.getAttribute('aria-checked')).toBe('false')
  expect(subscriptions()).toHaveLength(0)
  await act(async () => notifications.click())
  await settle()
  expect(notifications.getAttribute('aria-checked')).toBe('true')
  expect(subscriptions().map((box) => box.value)).toEqual(events)
  expect(subscriptions().map((box) => box.closest('label')?.textContent)).toEqual(
    events.map((key) => i18n.t(labels[key]))
  )
  expect(subscriptions().every((box) => box.checked)).toBe(true)
  await act(async () => subscriptions()[0].click())
  await settle()
  const narrowed = { ...enabled, desktop_notification_events: events.slice(1) }
  expect(update).toHaveBeenLastCalledWith(narrowed)
  expect(client.getQueryData(qk.desktopSettings())).toEqual(narrowed)
  expect(subscriptions()[0].checked).toBe(false)
  await act(async () => notifications.click())
  await settle()
  expect(update).toHaveBeenLastCalledWith({ ...narrowed, desktop_notifications: false })
  expect(subscriptions()).toHaveLength(0)
})

it('keeps general settings when saving desktop defaults fails', async () => {
  const settings = { ...DEFAULT_SETTINGS, language: 'ja', autoCheckUpdates: false }
  localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(settings))
  const setTheme = vi.fn()
  vi.spyOn(theme, 'useTheme').mockReturnValue({ theme: 'dark', themes: ['dark', 'light', 'system'], setTheme })
  const success = vi.spyOn(toast, 'success')
  const error = vi.spyOn(toast, 'error')
  const update = vi.spyOn(commands, 'updateDesktopSettings').mockRejectedValue(new Error('write failed'))
  render('general')
  await settle()
  const reset = i18n.t('ui.common.restoreDefaults')
  await act(async () => button(reset).click())
  await act(async () => button(reset, document.querySelector('[role=alertdialog]')!).click())
  await settle()
  expect(update).toHaveBeenCalledWith(desktopDefaults)
  expect(error).toHaveBeenCalled()
  expect(loadSettings()).toEqual(settings)
  expect(setTheme).not.toHaveBeenCalled()
  expect(success).not.toHaveBeenCalled()
})

it('finishes restoring desktop and general preferences after switching tabs while saving', async () => {
  vi.mocked(commands.getDesktopSettings).mockResolvedValue({
    close_to_tray: false,
    desktop_notifications: true,
    desktop_notification_events: [],
  })
  let finish!: (saved: DesktopSettings) => void
  const pending = new Promise<DesktopSettings>((resolve) => {
    finish = resolve
  })
  const update = vi.spyOn(commands, 'updateDesktopSettings').mockReturnValue(pending)
  const setTheme = vi.fn()
  vi.spyOn(theme, 'useTheme').mockReturnValue({ theme: 'dark', themes: ['dark', 'light', 'system'], setTheme })
  const success = vi.spyOn(toast, 'success')
  const terminal = { ...DEFAULT_SETTINGS.terminal, fontSize: 21 }
  localStorage.setItem(
    APP_SETTINGS_STORAGE_KEY,
    JSON.stringify({
      ...DEFAULT_SETTINGS,
      language: 'ja',
      updateChannel: 'stable',
      autoCheckUpdates: false,
      autoDownloadUpdates: true,
      terminal,
    })
  )
  render('general')
  await settle()
  const reset = i18n.t('ui.common.restoreDefaults')
  const message = i18n.t('ui.settings.general.toastReset')
  expect(commands.updateTrayLocale).toHaveBeenLastCalledWith('ja')
  expect(document.documentElement.lang).toBe('ja')
  await act(async () => button(reset).click())
  expect(loadSettings().language).toBe('ja')
  expect(update).not.toHaveBeenCalled()
  expect(setTheme).not.toHaveBeenCalled()
  await act(async () => button(reset, document.querySelector('[role=alertdialog]')!).click())
  expect(update).toHaveBeenCalledWith(desktopDefaults)
  expect(setTheme).not.toHaveBeenCalled()
  act(() => history.replaceState(null, '', '/settings?tab=hotkeys'))
  expect(
    document.querySelector('[role=switch][aria-label="' + i18n.t('ui.settings.general.desktop.notifications') + '"]')
  ).toBeNull()
  await act(async () => finish(desktopDefaults))
  expect(client.getQueryData(qk.desktopSettings())).toEqual(desktopDefaults)
  expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, terminal })
  expect(commands.updateTrayLocale).toHaveBeenLastCalledWith(i18n.language)
  expect(setTheme).toHaveBeenCalledWith('system')
  expect(success).toHaveBeenCalledWith(message)
})

it('restores app and dependency log levels after confirmation and updates both segmented controls', async () => {
  vi.spyOn(commands, 'getLogLevel').mockResolvedValue('error')
  vi.spyOn(commands, 'getDependencyLogLevel').mockResolvedValue('trace')
  const update = vi.spyOn(commands, 'updateLogLevel').mockResolvedValue('info')
  const updateDependency = vi.spyOn(commands, 'updateDependencyLogLevel').mockResolvedValue('warn')
  const success = vi.spyOn(toast, 'success')
  render('debug')
  const group = (label: string) => document.querySelector<HTMLElement>('[role=group][aria-label="' + label + '"]')!
  const app = group(i18n.t('ui.settings.debug.logLevel.title'))
  const dependency = group(i18n.t('ui.settings.debug.dependencyLogLevel.title'))
  expect(button('Info', app).disabled).toBe(true)
  await settle()
  expect(button('Error', app).getAttribute('aria-pressed')).toBe('true')
  expect(button('Trace', dependency).getAttribute('aria-pressed')).toBe('true')
  const reset = i18n.t('ui.common.restoreDefaults')
  await act(async () => button(reset).click())
  expect(update).not.toHaveBeenCalled()
  expect(updateDependency).not.toHaveBeenCalled()
  await act(async () => button(reset, document.querySelector('[role=alertdialog]')!).click())
  expect(update).toHaveBeenCalledWith('info')
  expect(updateDependency).toHaveBeenCalledWith('warn')
  expect(button('Info', app).getAttribute('aria-pressed')).toBe('true')
  expect(button('Warn', dependency).getAttribute('aria-pressed')).toBe('true')
  expect(success).toHaveBeenCalledWith(i18n.t('ui.settings.debug.toastReset'))
})

it('exposes one pressed segment and saves the selected terminal cursor style', async () => {
  render('terminal')
  const label = i18n.t('ui.settings.terminal.cursorStyle.title')
  const group = document.querySelector<HTMLElement>('[role=group][aria-label="' + label + '"]')!
  const block = button(i18n.t('ui.settings.terminal.cursorStyle.block'), group)
  const bar = button(i18n.t('ui.settings.terminal.cursorStyle.bar'), group)
  expect(block.getAttribute('aria-pressed')).toBe('true')
  expect(bar.type).toBe('button')
  await act(async () => bar.click())
  expect(group.querySelectorAll('[aria-pressed=true]')).toHaveLength(1)
  expect(bar.getAttribute('aria-pressed')).toBe('true')
  expect(block.getAttribute('aria-pressed')).toBe('false')
  expect(loadSettings().terminal.cursorStyle).toBe('bar')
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
