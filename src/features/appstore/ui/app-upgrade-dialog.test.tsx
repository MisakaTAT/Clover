import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { openFilter } from '@/shared/components/__tests__/filter-select-helpers'
import type { Environment } from '@/features/environments/model/environment-schema'
import { AppUpgradeDialog } from '@/features/appstore/ui/app-upgrade-dialog'
import type { AppGrid } from '@/features/appstore/ui/app-grid'
import AppStorePage from '@/pages/app-store'

const start = vi.hoisted(() => vi.fn())
const updates = ['first', 'second', 'other'].map((id) => ({
  stack_id: id,
  stack_name: id,
  source_id: 'custom',
  app_key: id === 'other' ? 'other' : 'demo',
  app_name: id === 'other' ? 'Other' : 'Demo',
  installed_version: '1',
  latest_version: '3',
  available_versions: ['3', '2'],
}))
const queryUpdates = vi.hoisted(() => vi.fn())
vi.mock('@/features/stacks/api/use-stack-operation', () => ({ useStackOperation: () => ({ start, busy: false }) }))
vi.mock('@/shared/components/code-viewer', () => ({ CodeViewer: () => null }))
vi.mock('@/features/stacks/ui/stack-diff', () => ({
  default: ({ modified }: { modified: string }) => <pre data-testid="preview">{modified}</pre>,
}))
vi.mock('@/features/appstore/ui/app-grid', () => ({
  AppGrid: ({ updates, onUpgrade }: ComponentProps<typeof AppGrid>) => (
    <>
      {Array.from(updates ?? []).map(([key, group]) => (
        <button key={key} data-app={key} onClick={() => onUpgrade(group)}>
          {key}
        </button>
      ))}
    </>
  ),
}))
vi.mock('@/features/appstore/api/use-appstore', () => ({
  useAppStoreSettings: () => ({ data: { sources: [{ id: 'custom', name: 'Custom', enabled: true }] } }),
  useAppStoreSync: () => ({ syncing: false }),
  useApps: () => ({ data: ['demo', 'other'].map((key) => ({ key, tags: [], tags_en: [] })) }),
  useAppStoreUpdates: queryUpdates,
  useAppDetail: () => ({
    data: {
      versions: ['3', '2'].map((version) => ({
        version,
        compose_preview: 'image: demo:' + version,
        form_fields: [
          { envKey: 'TOKEN', type: 'password', label: {}, random: true },
          { envKey: 'NEW_VAR', default: 'default-' + version, label: {} },
          { envKey: 'KEY', random: true, label: {} },
          { envKey: 'ONLY_' + version, default: 'only-' + version, label: {} },
          { envKey: 'APP_VERSION', rule: 'runtime', label: {} },
        ],
      })),
    },
  }),
}))
vi.mock('@/features/stacks/api/use-stacks', () => ({
  useStacks: () => ({}),
  useStackDetail: (_env: string, id: string) => ({
    data: {
      summary: {
        source_type: 'appstore',
        source_meta: { source_id: 'custom', app_key: id === 'other' ? 'other' : 'demo', version: '1' },
      },
      compose_yaml: 'image: demo:1',
      env_vars: [
        { key: 'TOKEN', value: id + '-value' },
        { key: 'CUSTOM', value: 'not-in-form' },
        { key: 'APP_VERSION', value: '1' },
      ],
    },
  }),
}))

const environment = { id: 'dev', name: 'Dev', capabilities: { host_shell: true } } as Environment
const field = (key: string) => document.querySelector<HTMLInputElement>('#template-field-' + key)!
function edit(key: string, value: string) {
  const input = field(key)
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  queryUpdates.mockReturnValue({ data: updates })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('isolates instances and keeps edited fields and the expanded diff across versions', async () => {
  await act(async () =>
    root.render(<AppUpgradeDialog environment={environment} updates={updates.slice(0, 2)} onClose={vi.fn()} />)
  )
  expect(field('TOKEN').type).toBe('password')
  expect(field('TOKEN').value).toBe('first-value')
  expect(field('NEW_VAR').value).toBe('default-3')
  edit('TOKEN', 'first-edit')
  await (await openFilter(i18n.t('ui.stacks.name'))).choose('second · 1')
  expect(field('TOKEN').value).toBe('second-value')
  edit('TOKEN', 'second-edit')
  edit('ONLY_3', 'discard')
  const compare = () => document.querySelector<HTMLButtonElement>('#upgrade-app button[aria-expanded]')!
  await act(async () => compare().click())
  expect(field('APP_VERSION').value).toBe('3')
  await (await openFilter(i18n.t('ui.appstore.targetVersion'))).choose('2')
  expect(compare().getAttribute('aria-expanded')).toBe('true')
  expect(document.querySelector('[data-testid="preview"]')?.textContent).toBe('image: demo:2')
  expect(field('TOKEN').value).toBe('second-edit')
  expect(field('NEW_VAR').value).toBe('default-2')
  expect(field('APP_VERSION').value).toBe('2')
  expect(field('ONLY_3')).toBeNull()
  expect(field('ONLY_2').value).toBe('only-2')
  const key = field('KEY').value
  expect(key).toMatch(/^[a-zA-Z0-9]{16}$/)
  await act(async () => document.querySelector<HTMLButtonElement>('button[form="upgrade-app"]')!.click())
  expect(start).toHaveBeenCalledWith('second', {
    kind: 'upgrade_app',
    input: {
      stack_id: 'second',
      version: '2',
      env_values: { TOKEN: 'second-edit', NEW_VAR: 'default-2', KEY: key, ONLY_2: 'only-2', APP_VERSION: '2' },
    },
  })
})

it('uses the new app when closing and opening another upgrade in the same render', async () => {
  await act(async () => root.render(<AppStorePage environment={environment} />))
  expect(queryUpdates).toHaveBeenCalledWith('dev', true)
  await act(async () => host.querySelector<HTMLButtonElement>('[data-app="demo"]')!.click())
  edit('TOKEN', 'demo-edit')
  const cancel = Array.from(document.querySelectorAll('button')).find(
    (button) => button.textContent === i18n.t('ui.common.cancel')
  )!
  await act(async () => {
    cancel.click()
    host.querySelector<HTMLButtonElement>('[data-app="other"]')!.click()
  })
  expect(field('TOKEN').value).toBe('other-value')
  await act(async () => document.querySelector<HTMLButtonElement>('button[form="upgrade-app"]')!.click())
  expect(start).toHaveBeenCalledWith(
    'other',
    expect.objectContaining({ input: expect.objectContaining({ stack_id: 'other' }) })
  )
})

it('disables update queries without host shell support', async () => {
  const remote = { ...environment, capabilities: { ...environment.capabilities, host_shell: false } }
  await act(async () => root.render(<AppStorePage environment={remote} />))
  expect(queryUpdates).toHaveBeenCalledWith('dev', false)
  expect(host.querySelector('[data-app]')).toBeNull()
})
