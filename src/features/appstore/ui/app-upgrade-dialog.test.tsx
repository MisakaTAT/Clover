import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { openFilter } from '@/shared/components/__tests__/filter-select-helpers'
import type { Environment } from '@/features/environments/model/environment-schema'
import { AppUpgradeDialog } from '@/features/appstore/ui/app-upgrade-dialog'

const start = vi.hoisted(() => vi.fn())
vi.mock('@/features/stacks/api/use-stack-operation', () => ({ useStackOperation: () => ({ start, busy: false }) }))
vi.mock('@/shared/components/code-viewer', () => ({ CodeViewer: () => null }))
vi.mock('@/features/appstore/api/use-appstore', () => ({
  useAppDetail: () => ({
    data: {
      versions: ['3', '2'].map((version) => ({
        version,
        compose_preview: 'image: demo:' + version,
        form_fields: [
          { envKey: 'TOKEN', type: 'password', label: {}, random: true },
          { envKey: 'NEW_VAR', default: 'default-' + version, label: {} },
          { envKey: 'KEY', random: true, label: {} },
        ],
      })),
    },
  }),
}))
vi.mock('@/features/stacks/api/use-stacks', () => ({
  useStackDetail: (_env: string, id: string) => ({
    data: {
      summary: { source_type: 'appstore', source_meta: { source_id: 'custom', app_key: 'demo', version: '1' } },
      compose_yaml: 'image: demo:1',
      env_vars: [
        { key: 'TOKEN', value: id + '-value' },
        { key: 'CUSTOM', value: 'not-in-form' },
      ],
    },
  }),
}))

it('isolates instance credentials, resets target fields, and submits only the chosen template values', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const updates = ['first', 'second'].map((id) => ({
    stack_id: id,
    stack_name: id,
    source_id: 'custom',
    app_key: 'demo',
    app_name: 'Demo',
    installed_version: '1',
    latest_version: '3',
    available_versions: ['3', '2'],
  }))
  const environment = { id: 'dev', name: 'Dev', capabilities: { host_shell: true } } as Environment
  const field = (key: string) => document.querySelector<HTMLInputElement>('#template-field-' + key)!
  try {
    await act(async () =>
      root.render(<AppUpgradeDialog environment={environment} updates={updates} onClose={vi.fn()} />)
    )
    expect(field('TOKEN').type).toBe('password')
    expect(field('TOKEN').value).toBe('first-value')
    expect(field('NEW_VAR').value).toBe('default-3')
    await (await openFilter(i18n.t('ui.stacks.name'))).choose('second · 1')
    expect(field('TOKEN').value).toBe('second-value')
    await (await openFilter(i18n.t('ui.appstore.targetVersion'))).choose('2')
    expect(field('NEW_VAR').value).toBe('default-2')
    const key = field('KEY').value
    expect(key).toMatch(/^[a-zA-Z0-9]{16}$/)
    await act(async () => document.querySelector<HTMLButtonElement>('button[form="upgrade-app"]')!.click())
    expect(start).toHaveBeenCalledWith('second', {
      kind: 'upgrade_app',
      input: {
        stack_id: 'second',
        version: '2',
        env_values: { TOKEN: 'second-value', NEW_VAR: 'default-2', KEY: key },
      },
    })
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
