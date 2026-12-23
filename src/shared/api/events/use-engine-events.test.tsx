import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { commands, events, type EventSubscription } from '@/types/app-bindings'
import { refreshKeys, useDockerEventInvalidation } from '@/shared/api/events'
import { useEngineEvents } from '@/shared/api/events/use-engine-events'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'

const refresh = vi.fn()
function Probe({ id }: { id: string }) {
  const { status } = useEngineEvents({ envId: id, onRefresh: refresh })
  return <span>{status}</span>
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  refresh.mockClear()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('releases only the late subscription and accepts early frames for the mounted environment', async () => {
  const node = document.createElement('div')
  const root = createRoot(node)
  const off = vi.fn()
  let finish!: (value: EventSubscription) => void
  const late = new Promise<EventSubscription>((resolve) => {
    finish = resolve
  })
  vi.spyOn(events.dockerStreamPayload, 'listen').mockResolvedValue(off)
  vi.spyOn(events.dockerStreamError, 'listen').mockResolvedValue(off)
  vi.spyOn(events.dockerStreamStatus, 'listen').mockImplementation(async (listen) => {
    listen({ event: 'status', id: 1, payload: { stream_id: 'shared', status: 'connected' } })
    listen({ event: 'status', id: 2, payload: { stream_id: 'other', status: 'stopped' } })
    return off
  })
  vi.spyOn(events.dockerStreamRefresh, 'listen').mockImplementation(async (listen) => {
    listen({ event: 'refresh', id: 1, payload: { stream_id: 'shared', resources: ['network', 'container'] } })
    return off
  })
  vi.spyOn(commands, 'startEventStream')
    .mockReturnValueOnce(late)
    .mockResolvedValue({ stream_id: 'shared', subscription_id: 'current' })
  const stop = vi.spyOn(commands, 'stopEventStream').mockResolvedValue(null)
  await act(async () => root.render(<Probe key="first" id="env" />))
  await act(async () => root.render(<Probe key="second" id="env" />))
  await act(async () => finish({ stream_id: 'shared', subscription_id: 'old' }))
  expect(node.textContent).toBe('connected')
  expect(refresh.mock.calls).toEqual([[['network', 'container']]])
  expect(stop.mock.calls).toEqual([['env', 'old']])
  act(() => root.unmount())
  expect(stop).toHaveBeenLastCalledWith('env', 'current')
  expect(off).toHaveBeenCalledTimes(8)
})

it('cleans up partial registration including listeners resolved after failure', async () => {
  const node = document.createElement('div')
  const root = createRoot(node)
  const off = vi.fn()
  let finish!: (value: () => void) => void
  vi.spyOn(events.dockerStreamPayload, 'listen').mockResolvedValue(off)
  vi.spyOn(events.dockerStreamStatus, 'listen').mockRejectedValue(new Error('unavailable'))
  vi.spyOn(events.dockerStreamRefresh, 'listen').mockResolvedValue(off)
  vi.spyOn(events.dockerStreamError, 'listen').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  const start = vi.spyOn(commands, 'startEventStream')
  await act(async () => root.render(<Probe id="env" />))
  await act(async () => finish(off))
  expect(node.textContent).toBe('disconnected')
  expect(start).not.toHaveBeenCalled()
  act(() => root.unmount())
  expect(off).toHaveBeenCalledTimes(3)
})

it('publishes event batches to history subscribers without rerendering the workspace', async () => {
  const root = createRoot(document.createElement('div'))
  const render = vi.fn()
  let stream!: ReturnType<typeof useEngineEvents>
  function Workspace() {
    stream = useEngineEvents({ envId: 'test' })
    render()
    return null
  }
  const off = vi.fn()
  vi.spyOn(events.dockerStreamPayload, 'listen').mockImplementation(async (listen) => {
    for (const id of [1, 2]) {
      const event = {
        event_id: String(id),
        event_type: 'image',
        event_type_label: '',
        event_type_icon: '',
        action: 'pull',
        action_tone: '',
        actor_id: '',
        actor_name: '',
        actor_image: '',
        scope: '',
        time: '',
        detail: '',
      }
      listen({ id, event: 'payload', payload: { stream_id: 's', event } })
    }
    return off
  })
  vi.spyOn(events.dockerStreamError, 'listen').mockResolvedValue(off)
  vi.spyOn(events.dockerStreamStatus, 'listen').mockResolvedValue(off)
  vi.spyOn(events.dockerStreamRefresh, 'listen').mockResolvedValue(off)
  vi.spyOn(commands, 'startEventStream').mockResolvedValue({ stream_id: 's', subscription_id: 'id' })
  vi.spyOn(commands, 'stopEventStream').mockResolvedValue(null)
  vi.useFakeTimers()
  try {
    await act(async () => root.render(<Workspace />))
    const notify = vi.fn()
    const unsubscribe = stream.history.subscribe(notify)
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(stream.history.getSnapshot().map((e) => e.event_id)).toEqual(['2', '1'])
    expect(notify).toHaveBeenCalledTimes(1)
    unsubscribe()
    stream.clearEvents()
    expect(stream.history.getSnapshot()).toEqual([])
    expect(notify).toHaveBeenCalledTimes(1)
    expect(render).toHaveBeenCalledTimes(1)
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})

it('drops the previous host and container metrics on environment switch but keeps resource lists for refresh', async () => {
  const client = createQueryClient()
  const root = createRoot(document.createElement('div'))
  const off = vi.fn()
  vi.spyOn(events.dockerStreamPayload, 'listen').mockResolvedValue(off)
  vi.spyOn(events.dockerStreamRefresh, 'listen').mockResolvedValue(off)
  vi.spyOn(events.dockerStreamError, 'listen').mockResolvedValue(off)
  vi.spyOn(events.dockerStreamStatus, 'listen').mockResolvedValue(off)
  vi.spyOn(commands, 'startEventStream').mockResolvedValue({ stream_id: 'stream', subscription_id: 'token' })
  vi.spyOn(commands, 'stopEventStream').mockResolvedValue(null)
  function Workspace({ id }: { id: string }) {
    useDockerEventInvalidation(id, true)
    return null
  }
  const render = (id: string) =>
    act(async () =>
      root.render(
        <StrictMode>
          <QueryClientProvider client={client}>
            <Workspace id={id} />
          </QueryClientProvider>
        </StrictMode>
      )
    )
  try {
    client.setQueryData(qk.statsHistory('a', 'app'), [])
    client.setQueryData(qk.statsHistory('b', 'app'), [])
    client.setQueryData(qk.hostMetrics('a'), { history: [{ sampled_at: 1 }] })
    client.setQueryData(qk.hostMetrics('b'), { history: [{ sampled_at: 2 }] })
    client.setQueryData(qk.images('a'), [])
    await render('a')
    expect(client.getQueryState(qk.hostMetrics('a'))?.isInvalidated).toBe(false)
    expect(client.getQueryData(qk.statsHistory('a', 'app'))).toBeDefined()
    await render('b')
    expect(client.getQueryData(qk.statsHistory('a', 'app'))).toBeUndefined()
    expect(client.getQueryData(qk.statsHistory('b', 'app'))).toBeDefined()
    expect(client.getQueryData(qk.hostMetrics('a'))).toBeUndefined()
    expect(client.getQueryData(qk.hostMetrics('b'))).toBeDefined()
    expect(client.getQueryState(qk.images('a'))?.isInvalidated).toBe(true)
  } finally {
    await act(async () => root.unmount())
    client.clear()
  }
})

it('invalidates each affected resource once under the current environment', () => {
  const keys = refreshKeys('e', ['network', 'volume', 'container', 'image'])
  expect(keys).toHaveLength(8)
  expect(keys).not.toContainEqual(qk.dockerAccess('e'))
  expect(keys).not.toContainEqual(qk.hostMetrics('e'))
  expect(keys).not.toContainEqual(qk.hostDiskUsage('e'))
  expect(keys).not.toContainEqual(qk.dockerDiskUsage('e'))
  expect(refreshKeys('e', ['network', 'volume'])).not.toContainEqual(qk.dashboard('e'))
  expect(keys).toEqual(
    expect.arrayContaining([
      qk.dashboard('e'),
      qk.topology('e'),
      qk.stacks('e'),
      qk.externalStacks('e'),
      qk.containers('e'),
      qk.images('e'),
      qk.networks('e'),
      qk.volumes('e'),
    ])
  )
  expect(qk.files('e', 'container', 'ctr', '/').slice(0, 2)).toEqual(qk.environment('e'))
})
