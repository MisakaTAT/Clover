import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { createQueryClient } from '@/shared/api/query-client'
import { commands } from '@/types/app-bindings'
import NetworkCreateDialog from '@/features/networks/ui/network-create-dialog'
import VolumeCreateDialog from '@/features/volumes/ui/volume-create-dialog'

vi.mock('@/shared/components/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

it.each(['network', 'volume'])('submits %s driver options and omits deleted rows', async (resource) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const root = createRoot(document.createElement('div'))
  const client = createQueryClient()
  const network = vi.spyOn(commands, 'createNetwork').mockResolvedValue(null)
  const volume = vi.spyOn(commands, 'createVolume').mockResolvedValue(null)
  const Dialog = resource === 'network' ? NetworkCreateDialog : VolumeCreateDialog
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Dialog envId="dev" existing={[]} onOpenChange={vi.fn()} />
        </QueryClientProvider>
      )
    )
    const form = document.querySelector<HTMLFormElement>('[role=dialog] form')!
    const edit = (name: string, value: string) =>
      act(() => {
        const field = form.querySelector<HTMLInputElement>('input[name="' + name + '"]')!
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
    edit('name', 'example')
    if (resource === 'network') {
      edit('subnet', 'fd00::/64')
      const toggle = [...form.querySelectorAll('label')].find((label) =>
        label.textContent?.includes(i18n.t('ui.networks.enableIpv6'))
      )
      expect(toggle?.querySelector('[role=checkbox]')?.getAttribute('aria-checked')).toBe('true')
    } else edit('driver', ' custom ')
    const add = [...form.querySelectorAll('button')].find((el) => el.textContent === i18n.t('ui.run.addEntry'))!
    await act(async () => add.click())
    edit('options.0.key', 'drop')
    await act(async () => add.click())
    edit('options.1.key', ' parent ')
    edit('options.1.value', ' eth0 ')
    const remove = i18n.t('ui.run.removeEntry', { section: i18n.t('ui.docker.driverOptions'), index: '1' })
    await act(async () => form.querySelector<HTMLButtonElement>('button[aria-label="' + remove + '"]')!.click())
    await act(async () => form.requestSubmit())
    if (resource === 'network') {
      expect(network).toHaveBeenCalledWith(
        'dev',
        expect.objectContaining({
          name: 'example',
          subnet: 'fd00::/64',
          enable_ipv6: true,
          options: { parent: 'eth0' },
        })
      )
    } else expect(volume).toHaveBeenCalledWith('dev', 'example', 'custom', { parent: 'eth0' })
  } finally {
    await act(async () => root.unmount())
    client.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
