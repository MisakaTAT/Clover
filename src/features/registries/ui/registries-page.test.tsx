import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { it, expect, vi, onTestFinished } from 'vitest'
import i18n from '@/app/i18n'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components/toast'
import { commands } from '@/types/app-bindings'
import { RegistriesPage } from '@/features/registries/ui/registries-page'

async function renderRegistries(empty = false) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const row = {
    id: 'hub',
    name: 'Hub',
    server_address: 'docker.io',
    username: 'alice',
    is_default: false,
    created_at: '',
    updated_at: '',
  }
  const other = {
    ...row,
    id: 'private',
    name: 'Private',
    server_address: 'registry.example.com',
    username: 'bob',
    is_default: true,
  }
  const rows = empty ? [] : [other, row]
  client.setQueryData(qk.registries(), rows)
  const list = vi.spyOn(commands, 'listRegistries').mockResolvedValue(rows)
  const test = vi.spyOn(commands, 'testRegistryConnection').mockResolvedValue(null)
  const update = vi.spyOn(commands, 'updateRegistry').mockResolvedValue(row)
  const remove = vi.spyOn(commands, 'deleteRegistry').mockResolvedValue(null)
  const click = async (label: string, scope: ParentNode = document) => {
    const button = Array.from(scope.querySelectorAll('button')).find(
      (b) => b.textContent === label || b.getAttribute('aria-label') === label
    )
    expect(button, label).toBeDefined()
    await act(async () => {
      button!.click()
    })
  }
  onTestFinished(() => {
    act(() => root.unmount())
    client.clear()
    node.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <RegistriesPage />
      </QueryClientProvider>
    )
  )
  const names = () => Array.from(node.querySelectorAll('li h2'), (el) => el.textContent)
  return { node, row, other, list, test, update, remove, click, names }
}

it('places creation after the registry cards and copies the selected address', async () => {
  const { node, names, click } = await renderRegistries()
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  expect(node.querySelector('h1, header, input')).toBeNull()
  expect(names()).toEqual(['Hub', 'Private'])
  expect(node.querySelector('ul > li:last-child button')?.textContent).toBe(i18n.t('ui.registries.add'))
  await click(i18n.t('ui.common.copy'))
  expect(writeText).toHaveBeenCalledWith('docker.io')
})

it('offers one creation action when no registries are configured', async () => {
  const { node, click } = await renderRegistries(true)
  expect(node.textContent).toContain(i18n.t('ui.registries.empty'))
  expect(node.querySelectorAll('button')).toHaveLength(1)
  await click(i18n.t('ui.registries.add'))
  expect(document.querySelector('[role=dialog]')).not.toBeNull()
})

it('opens presets, tests a saved registry, keeps its password and confirms deletion', async () => {
  const { node, click, test, update, remove } = await renderRegistries()
  await click(i18n.t('ui.registries.add'))
  await click('GHCR')
  expect(document.querySelector<HTMLInputElement>('[name=server_address]')?.value).toBe('ghcr.io')
  await click(i18n.t('ui.common.cancel'))
  const actions = node.querySelector('li[aria-label="Hub"] [role=group]')!
  const buttons = Array.from(actions.querySelectorAll('button'))
  expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
    i18n.t('ui.registries.test'),
    i18n.t('ui.common.edit'),
    i18n.t('ui.common.delete'),
  ])
  expect(buttons.every((button) => !button.textContent && button.querySelector('svg'))).toBe(true)
  await click(i18n.t('ui.registries.test'), actions)
  expect(test).toHaveBeenCalledWith('hub')
  await click(i18n.t('ui.common.edit'), actions)
  expect(document.querySelector<HTMLInputElement>('[name=password]')?.value).toBe('')
  await click(i18n.t('ui.common.save'))
  expect(update).toHaveBeenCalledWith('hub', expect.objectContaining({ password: null, username: 'alice' }))
  await click(i18n.t('ui.common.delete'), actions)
  expect(remove).not.toHaveBeenCalled()
  await click(i18n.t('ui.common.delete'), document.querySelector('[role=alertdialog]')!)
  expect(remove).toHaveBeenCalledWith('hub')
})

it('switches the only default star without reordering cards or writing twice', async () => {
  const { node, row, other, list, update, click } = await renderRegistries()
  const stars = () => Array.from(node.querySelectorAll<HTMLButtonElement>('li button[aria-pressed]'))
  const states = () => stars().map((star) => star.getAttribute('aria-pressed'))
  expect(states()).toEqual(['false', 'true'])
  await act(async () => stars()[1].click())
  expect(update).not.toHaveBeenCalled()
  list.mockResolvedValue([
    { ...row, is_default: true },
    { ...other, is_default: false },
  ])
  await click(i18n.t('ui.registries.makeDefault'))
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(states()).toEqual(['true', 'false'])
  expect(update).toHaveBeenCalledTimes(1)
  expect(update).toHaveBeenLastCalledWith('hub', expect.objectContaining({ is_default: true, password: null }))
})

it('shows the failing endpoint and HTTP status when a registry test is rejected', async () => {
  const { click, test } = await renderRegistries()
  const detail = 'Username must be lowercase\nhttps://auth.docker.io — HTTP 400 Bad Request'
  test.mockRejectedValueOnce({ kind: 'auth', code: 'registry.auth_failed', detail })
  const error = vi.spyOn(toast, 'error').mockReturnValue(1)
  const success = vi.spyOn(toast, 'success')
  await click(i18n.t('ui.registries.test'))
  expect(error).toHaveBeenCalledWith(i18n.t('backend.errors.registry.auth_failed.message'), {
    description: detail,
  })
  expect(success).not.toHaveBeenCalled()
})
