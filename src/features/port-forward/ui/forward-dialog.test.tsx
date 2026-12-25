import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { ForwardDialog } from '@/features/port-forward/ui/forward-dialog'

const save = vi.fn()
const container = { container_id: 'new', container_name: 'db', container_port: 5432, environment_id: 'env' }

vi.mock('@/features/environments/api/use-environments', () => ({
  useSshEnvironments: () => ({ data: [{ id: 'env', name: 'Test', host: 'example.org' }] }),
}))
vi.mock('@/features/containers/api/use-containers', () => ({
  useContainers: () => ({ data: [{ id: 'new', name: 'db', state: 'running' }] }),
}))
vi.mock('@/features/port-forward/api/use-port-forwards', () => ({
  useLocalAddresses: () => ({ data: [] }),
  useForwardTargets: () => ({ data: { ...container, targets: [] } }),
  usePortForwards: () => ({
    data: [
      { ...container, id: 'old', target_kind: 'container', container_id: 'old', container_name: '/db' },
      { ...container, id: 'custom', target_kind: 'custom', remote_host: 'DB.lan', container_port: 80 },
      { ...container, id: 'ip', target_kind: 'custom', remote_host: '[::1]', container_port: 80 },
    ],
  }),
  useSaveForward: () => ({ mutate: save, reset: vi.fn() }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  save.mockClear()
})

function edit(field: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('keeps separate port drafts and evaluates duplicates against the selected target kind', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => root.render(<ForwardDialog initial={container} onClose={vi.fn()} />))
    const dialog = document.querySelector('[role=dialog]')!
    const [containerTab, customTab] = dialog.querySelectorAll<HTMLButtonElement>('[role=tab]')
    const port = () => dialog.querySelector<HTMLInputElement>('input[placeholder="1–65535"]')!
    const duplicate = i18n.t('ui.portForward.duplicate')
    expect(dialog.textContent).toContain(duplicate)
    edit(port(), '80')
    expect(dialog.textContent).not.toContain(duplicate)
    edit(port(), '3000')
    await act(async () => customTab.click())
    expect(port().value).toBe('')
    edit(port(), '80')
    const host = dialog.querySelector<HTMLInputElement>('input[placeholder="127.0.0.1"]')!
    const submit = [...dialog.querySelectorAll('button')].find(
      (button) => button.textContent === i18n.t('ui.portForward.saveOnly')
    )!
    for (const invalid of ['db lan', 'db:80', 'http://db', '[::1]:80', '[db]', 'db_1', 'db..lan', '999.1.2.3', '::x']) {
      edit(host, invalid)
      expect(submit.disabled).toBe(true)
      expect(host.getAttribute('aria-invalid')).toBe('true')
    }
    edit(host, 'db.LAN')
    expect(dialog.textContent).toContain(duplicate)
    edit(host, '::1')
    expect(dialog.textContent).toContain(duplicate)
    edit(host, '[::1]')
    await act(async () => containerTab.click())
    expect(port().value).toBe('3000')
    await act(async () => customTab.click())
    expect(port().value).toBe('80')
    await act(async () => submit.click())
    expect(save).toHaveBeenCalledWith(
      [null, expect.objectContaining({ target_kind: 'custom', remote_host: '::1', container_port: 80 }), false],
      expect.anything()
    )
  } finally {
    await act(async () => root.unmount())
  }
})
