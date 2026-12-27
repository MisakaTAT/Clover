import { AppSettingsProvider } from '@/app/settings-provider'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { AppRouter } from '@/shared/components/app-router'
import EventPanel from '@/features/events/ui/event-panel'
import i18n from '@/app/i18n'
import type { DockerEvent } from '@/types/app-bindings'
import { detailSource } from '@/shared/lib/workspace-nav'
import { appLocation } from '@/shared/lib/app-router'
import { createEventHistory, MAX_EVENTS } from '@/shared/api/events/event-history'
import { useLocation, useSearch } from 'wouter'

function CurrentRoute() {
  const [path] = useLocation()
  const search = useSearch()
  return (
    <output data-route>
      {path}?{search}
    </output>
  )
}

const event = (id: string): DockerEvent => ({
  event_id: id,
  event_type: 'container',
  event_type_label: 'Container',
  action: 'start',
  action_tone: 'success',
  actor_id: id,
  actor_name: id,
  actor_image: 'web:latest',
  scope: 'local',
  time: '12:41:44',
  detail: 'exit=0',
  attributes: [{ key: 'exitCode', value: '0' }],
})

function mount(initial: DockerEvent[]) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn() })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const history = createEventHistory()
  const render = (events: DockerEvent[]) => {
    history.prepend(events.slice().reverse())
    act(() =>
      root.render(
        <AppSettingsProvider>
          <AppRouter>
            <CurrentRoute />
            <EventPanel
              envId="dev"
              events={history.getSnapshot()}
              status="connected"
              onClear={history.clear}
              onPause={history.pause}
              onResume={history.resume}
              getUnseenCount={history.getUnseenCount}
            />
          </AppRouter>
        </AppSettingsProvider>
      )
    )
  }
  render(initial)
  const close = () => {
    act(() => root.unmount())
    container.remove()
    appLocation.navigate('/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
  return { container, close, render }
}

it('pauses table updates, counts buffered events and resumes with the latest history', () => {
  const first = event('api')
  const view = mount([first])
  try {
    const pause = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="' + i18n.t('ui.events.pause') + '"]'
    )!
    act(() => pause.click())
    view.render([event('worker'), first])
    expect(view.container.querySelectorAll('tbody tr')).toHaveLength(1)
    expect(view.container.textContent).toContain('+1')
    const resume = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="' + i18n.t('ui.events.resume') + '"]'
    )!
    view.render(Array.from({ length: MAX_EVENTS }, (_, i) => event('worker-' + i)))
    expect(resume.textContent).toBe('+' + (MAX_EVENTS + 1))
    expect(resume.getAttribute('aria-description')).toBe(resume.textContent)
    expect(view.container.textContent).toContain(i18n.t('ui.events.historyLimit', { limit: MAX_EVENTS }))
    expect(view.container.querySelectorAll('tbody tr')).toHaveLength(1)
    act(() => resume.click())
    expect(view.container.textContent).not.toContain('+' + (MAX_EVENTS + 1))
    expect(view.container.querySelector('table')?.getAttribute('aria-rowcount')).toBe(String(MAX_EVENTS + 1))
  } finally {
    view.close()
  }
})

it('clears the event search and type together without discarding history', () => {
  appLocation.navigate('/env/dev/events?type=image&q=missing')
  const view = mount([event('api')])
  try {
    const clear = Array.from(view.container.querySelectorAll('button')).find(
      (b) => b.textContent === i18n.t('ui.filter.clear')
    )!
    act(() => clear.click())
    expect(view.container.querySelector('tbody tr')?.textContent).toContain('api')
    expect(view.container.querySelector('[data-route]')?.textContent).toBe('/env/dev/events?')
  } finally {
    view.close()
  }
})

it('opens full event details and follows a container while keeping the event filter for return', () => {
  appLocation.navigate('/env/dev/events?q=api&type=container')
  const view = mount([event('api')])
  try {
    act(() => view.container.querySelector('tbody tr')!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    const dialog = document.querySelector('[role=dialog]')!
    expect(dialog.textContent).toContain('exit=0')
    expect(dialog.textContent).toContain('local')
    const open = Array.from(dialog.querySelectorAll('button')).find(
      (button) => button.textContent === i18n.t('ui.events.openResource')
    )!
    act(() => open.click())
    const route = view.container.querySelector('[data-route]')!.textContent!
    expect(route.startsWith('/env/dev/containers/api?')).toBe(true)
    const from = new URLSearchParams(route.split('?')[1]).get('from')!
    expect(detailSource('dev', new URLSearchParams({ from }), 'container')).toEqual({
      path: '/env/dev/events?q=api&type=container',
      section: 'events',
    })
  } finally {
    view.close()
  }
})

it('searches the raw action and displays the full command and original attributes', () => {
  appLocation.navigate('/env/dev/events?q=PRINTENV')
  const action = 'exec_start: sh -c "printenv  LANG"'
  const view = mount([
    event('api'),
    { ...event('worker'), action, attributes: [{ key: 'access_token', value: 'sample value' }] },
  ])
  try {
    const rows = view.container.querySelectorAll('tbody tr')
    expect(rows).toHaveLength(1)
    expect(rows[0].textContent).toContain(action)
    act(() => rows[0].dispatchEvent(new MouseEvent('click', { bubbles: true })))
    const dialog = document.querySelector('[role=dialog]')!
    expect(dialog.textContent).toContain(action)
    expect(dialog.textContent).toContain('access_token')
    expect(dialog.textContent).toContain('sample value')
  } finally {
    view.close()
  }
})

it('shows complete event attributes in the detail dialog', () => {
  const view = mount([{ ...event('api'), attributes: [{ key: 'health_status', value: 'healthy for 12 seconds' }] }])
  try {
    act(() => view.container.querySelector('tbody tr')!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(document.querySelector('[role=dialog]')?.textContent).toContain('health_status')
    expect(document.querySelector('[role=dialog]')?.textContent).toContain('healthy for 12 seconds')
  } finally {
    view.close()
  }
})

it('filters other resource types and searches attributes beyond the summary', () => {
  appLocation.navigate('/env/dev/events?type=other&q=replica')
  const attributes = [{ key: 'mode', value: 'Replicated' }]
  const view = mount([
    { ...event('api'), attributes },
    { ...event('engine'), event_type: 'daemon', event_type_label: 'daemon' },
    { ...event('worker'), event_type: 'service', event_type_label: 'service', attributes },
  ])
  try {
    expect(view.container.querySelectorAll('tbody tr')).toHaveLength(1)
    expect(view.container.querySelector('tbody tr')?.textContent).toContain('service')
  } finally {
    view.close()
  }
})

it('opens a volume using its full name even when the table shortens it', () => {
  appLocation.navigate('/env/dev/events')
  const id = 'project_production_database_data'
  const view = mount([
    { ...event(id), event_type: 'volume', event_type_label: 'Volume', actor_name: '', actor_image: '' },
  ])
  try {
    act(() => view.container.querySelector('tbody tr')!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    const dialog = document.querySelector('[role=dialog]')!
    expect(dialog.textContent).toContain(id)
    const open = Array.from(dialog.querySelectorAll('button')).find(
      (button) => button.textContent === i18n.t('ui.events.openResource')
    )!
    act(() => open.click())
    expect(view.container.querySelector('[data-route]')!.textContent).toContain('/env/dev/volumes/' + id + '?')
  } finally {
    view.close()
  }
})
