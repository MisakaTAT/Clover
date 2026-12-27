import { openFilter } from '@/shared/components/__tests__/filter-select-helpers'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { ListPagination } from '@/shared/components/list-pagination'
import { ActivityPage } from '@/features/activity/ui/activity-page'
import { EnvironmentContext } from '@/features/environments/model/environment-context'
import { createQueryClient } from '@/shared/api/query-client'
import { commands } from '@/types/app-bindings'
import i18n from '@/app/i18n'
import type { Environment } from '@/features/environments/model/environment-schema'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})
it('shows the actor and result, paginates and combines filters starting from page one', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const clear = vi.spyOn(commands, 'clearActivityLogs').mockResolvedValue(null)
  const list = vi.spyOn(commands, 'listActivityLogs').mockResolvedValue({
    total: 30,
    items: [
      {
        id: 42,
        created_at: '2026-01-01T00:00:00Z',
        actor: 'alice',
        environment_id: 'prod',
        environment_name: 'Production',
        resource_type: 'stack',
        resource_id: 'web-01',
        action: 'restart',
        status: 'error',
        detail: JSON.stringify({ op_id: 'op1', error: 'stack.cancel_unconfirmed' }),
      },
      {
        id: 41,
        created_at: '2026-01-01T00:00:00Z',
        actor: 'local',
        resource_type: 'notification_channel',
        action: 'send',
        status: 'error',
        detail: 'notifications.delivery_failed',
      },
      ...['partial', 'skipped', 'cancelled'].map((status, index) => ({
        id: 40 - index,
        created_at: '2026-01-01T00:00:00Z',
        actor: 'local',
        resource_type: 'image',
        action: 'image_update_check',
        status,
      })),
    ],
  })
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <EnvironmentContext.Provider
            value={{ environments: [{ id: 'prod', name: 'Production' } as Environment], health: new Map() }}
          >
            <ActivityPage />
          </EnvironmentContext.Provider>
        </QueryClientProvider>
      )
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    for (const value of [
      'alice',
      'Production',
      'web-01',
      i18n.t('ui.activity.actions.restart'),
      i18n.t('ui.activity.error'),
    ]) {
      expect(node.querySelector('summary')?.textContent).toContain(value)
    }
    const [entry, notification, partial, skipped, cancelled] = node.querySelectorAll('details')
    expect(partial.querySelector('summary')?.textContent).toContain(i18n.t('ui.tasks.partial'))
    expect(skipped.querySelector('summary')?.textContent).toContain(i18n.t('ui.tasks.skippedStatus'))
    expect(cancelled.querySelector('summary')?.textContent).toContain(i18n.t('ui.tasks.cancelled'))
    const message = i18n.t('backend.errors.notifications.delivery_failed.message')
    expect(notification.querySelector('summary')?.textContent).not.toContain(message)
    expect(notification.querySelector('summary')?.textContent).toContain(i18n.t('ui.activity.error'))
    act(() => notification.querySelector('summary')!.click())
    expect(notification.querySelector('pre')?.textContent).toBe(message)
    expect(notification.querySelector('dl')?.textContent).toContain(i18n.t('ui.activity.types.notification_channel'))
    expect(notification.querySelector('dl')?.textContent).toContain(i18n.t('ui.activity.actions.send'))
    expect(entry.open).toBe(false)
    act(() => entry.querySelector('summary')!.click())
    expect(entry.open).toBe(true)
    expect(entry.querySelector('dl')?.textContent).toContain(i18n.t('ui.activity.actions.restart'))
    expect(JSON.parse(entry.querySelector('pre')!.textContent!)).toEqual({
      op_id: 'op1',
      error: i18n.t('backend.errors.stack.cancel_unconfirmed.message'),
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
    await act(async () => entry.querySelector('button')!.click())
    expect(JSON.parse(writeText.mock.calls[0][0])).toMatchObject({
      id: 42,
      action: 'restart',
      resource_type: 'stack',
      resource_id: 'web-01',
      detail: JSON.stringify({ op_id: 'op1', error: 'stack.cancel_unconfirmed' }),
    })
    act(() => node.querySelector<HTMLButtonElement>(`[aria-label="${i18n.t('ui.activity.next')}"]`)!.click())
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 25, offset: 25 }))
    expect(node.querySelector('[data-slot=loading-state]')).toBeNull()
    expect(node.querySelector('[aria-busy=true] details')).toBe(entry)
    expect(node.querySelector('footer [aria-current=page]')?.textContent).toBe('1')
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    expect(node.querySelector('footer [aria-current=page]')?.textContent).toBe('2')
    expect(node.querySelector('details')).not.toBe(entry)
    await (await openFilter(i18n.t('ui.activity.environment'))).choose('Production')
    await (await openFilter(i18n.t('ui.activity.resource'))).choose(i18n.t('ui.activity.types.stack'))
    await act(async () =>
      Array.from(node.querySelectorAll<HTMLButtonElement>('[role=tab]'))
        .find((tab) => tab.textContent === i18n.t('ui.tasks.partial'))!
        .click()
    )
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'partial', offset: 0 }))
    await act(async () =>
      Array.from(node.querySelectorAll<HTMLButtonElement>('[role=tab]'))
        .find((tab) => tab.textContent === i18n.t('ui.activity.error'))!
        .click()
    )
    const searchFor = (text: string) =>
      act(() => {
        const search = node.querySelector<HTMLInputElement>('input[data-page-search]')!
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, text)
        search.dispatchEvent(new Event('input', { bubbles: true }))
      })
    searchFor(i18n.t('ui.activity.actions.restart'))
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ matching_actions: ['restart'] }))
    searchFor(i18n.t('ui.activity.types.stack'))
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ matching_resources: ['stack'] }))
    searchFor('alice')
    expect(list).toHaveBeenLastCalledWith({
      environment_id: 'prod',
      resource_type: 'stack',
      status: 'error',
      search: 'alice',
      matching_actions: [],
      matching_resources: [],
      limit: 25,
      offset: 0,
    })
    // Let the debounced search reach the router before opening the next dialog.
    await act(async () => {
      await vi.waitFor(() => expect(new URLSearchParams(location.search).get('q')).toBe('alice'))
    })
    const openClear = () =>
      act(async () => node.querySelector<HTMLButtonElement>(`[aria-label="${i18n.t('ui.activity.clear')}"]`)!.click())
    await openClear()
    await (await openFilter(i18n.t('ui.activity.retention'))).choose(i18n.t('ui.activity.allLogs'))
    await act(async () => document.querySelector<HTMLButtonElement>('[data-slot=alert-dialog-cancel]')!.click())
    await openClear()
    expect(document.querySelector('[role=alertdialog] [data-slot=select-value]')?.textContent).toBe(
      i18n.t('ui.activity.older', { days: 30 })
    )
    await (await openFilter(i18n.t('ui.activity.retention'))).choose(i18n.t('ui.activity.allLogs'))
    expect(clear).not.toHaveBeenCalled()
    await act(async () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button'))
        .find((button) => button.textContent === i18n.t('ui.activity.clear'))!
        .click()
    )
    expect(clear).toHaveBeenCalledWith(null)
  } finally {
    act(() => root.unmount())
    node.remove()
    client.clear()
  }
})

it('limits pagination to nearby pages and supports the first and last page with the keyboard', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  const onPage = vi.fn()
  const render = (offset: number) =>
    act(() =>
      root.render(
        <ListPagination
          label={i18n.t('ui.nav.activity')}
          previousText={i18n.t('ui.activity.prev')}
          nextText={i18n.t('ui.activity.next')}
          total={722}
          offset={offset}
          pageSize={25}
          onPage={onPage}
        />
      )
    )
  const previous = () => host.querySelector<HTMLElement>(`[aria-label="${i18n.t('ui.activity.prev')}"]`)!
  const next = () => host.querySelector<HTMLElement>(`[aria-label="${i18n.t('ui.activity.next')}"]`)!
  const numbers = () => Array.from(host.querySelectorAll<HTMLElement>('[data-slot=pagination-link]:not([aria-label])'))
  try {
    render(0)
    expect(previous().getAttribute('aria-disabled')).toBe('true')
    previous().click()
    expect(onPage).not.toHaveBeenCalled()
    numbers()[numbers().length - 1].click()
    expect(onPage).toHaveBeenLastCalledWith(700)
    render(700)
    expect(next().getAttribute('aria-disabled')).toBe('true')
    expect(host.querySelector('[aria-current=page]')?.textContent).toBe('29')
    previous().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(onPage).toHaveBeenLastCalledWith(675)
    render(200)
    expect(numbers().map((item) => item.textContent)).toEqual(['1', '8', '9', '10', '29'])
    expect(host.querySelectorAll('[data-slot=pagination-ellipsis]')).toHaveLength(2)
    numbers()[0].dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    expect(onPage).toHaveBeenLastCalledWith(0)
  } finally {
    act(() => root.unmount())
  }
})
