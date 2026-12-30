import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { commands, events, type DockerStreamFrame, type EventSubscription } from '@/types/app-bindings'
import { refreshKeys, useDockerEventInvalidation, useImageUpdateEvents } from '@/shared/api/events'
import { useEngineEvents } from '@/shared/api/events/use-engine-events'
import { MAX_EVENTS } from '@/shared/api/events/event-history'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import * as errors from '@/shared/lib/errors'

function message(frame: DockerStreamFrame, stream_id = 's') {
  return { event: 'docker-stream-event', id: 1, payload: { stream_id, frame } }
}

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
  vi.spyOn(events.dockerStreamEvent, 'listen').mockImplementation(async (listen) => {
    listen(message({ type: 'status', payload: 'connected' }, 'shared'))
    listen(message({ type: 'status', payload: 'stopped' }, 'other'))
    listen(message({ type: 'refresh', payload: ['network', 'container'] }, 'shared'))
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
  expect(off).toHaveBeenCalledTimes(2)
})

it('releases a listener registered after unmount without starting the stream', async () => {
  const root = createRoot(document.createElement('div'))
  const off = vi.fn()
  let finish!: (value: () => void) => void
  vi.spyOn(events.dockerStreamEvent, 'listen').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  const start = vi.spyOn(commands, 'startEventStream')
  await act(async () => root.render(<Probe id="env" />))
  act(() => root.unmount())
  await act(async () => finish(off))
  expect(start).not.toHaveBeenCalled()
  expect(off).toHaveBeenCalledOnce()
})

it.each(['listen', 'start'])('disconnects and cleans up once when %s fails', async (step) => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const node = document.createElement('div')
  const root = createRoot(node)
  const off = vi.fn()
  const listen = vi.spyOn(events.dockerStreamEvent, 'listen').mockResolvedValue(off)
  const error = new Error('unavailable')
  if (step === 'listen') listen.mockRejectedValue(error)
  const start = vi.spyOn(commands, 'startEventStream').mockRejectedValue(error)
  await act(async () => root.render(<Probe id="env" />))
  expect(node.textContent).toBe('disconnected')
  act(() => root.unmount())
  expect(report).toHaveBeenCalledWith('Failed to start Docker event stream', { envId: 'env', error })
  expect(start).toHaveBeenCalledTimes(step === 'listen' ? 0 : 1)
  expect(off).toHaveBeenCalledTimes(step === 'listen' ? 0 : 1)
})

it('throttles repeated errors on the active stream and resets after reconnecting', async () => {
  const root = createRoot(document.createElement('div'))
  const toast = vi.spyOn(errors, 'toastAppError').mockImplementation(() => {})
  const listen = vi.spyOn(events.dockerStreamEvent, 'listen').mockResolvedValue(vi.fn())
  vi.spyOn(commands, 'startEventStream').mockResolvedValue({ stream_id: 's', subscription_id: 'id' })
  vi.spyOn(commands, 'stopEventStream').mockResolvedValue(null)
  await act(async () => root.render(<Probe id="env" />))
  const send = listen.mock.calls[0][0]
  const error: DockerStreamFrame = {
    type: 'error',
    payload: { code: 'docker.request_failed', kind: 'unavailable', detail: null, params: {}, retryable: true },
  }
  send(message(error, 'other'))
  send(message(error))
  send(message(error))
  expect(toast).not.toHaveBeenCalled()
  send(message(error))
  send(message(error))
  expect(toast).toHaveBeenCalledOnce()
  act(() => send(message({ type: 'status', payload: 'connected' })))
  send(message(error))
  send(message(error))
  expect(toast).toHaveBeenCalledOnce()
  send(message(error))
  expect(toast).toHaveBeenCalledTimes(2)
  act(() => root.unmount())
})

it('preserves the new event batch when a previous subscription resolves late without rerendering the workspace', async () => {
  const root = createRoot(document.createElement('div'))
  const render = vi.fn()
  let stream!: ReturnType<typeof useEngineEvents>
  function Workspace({ id }: { id: string }) {
    stream = useEngineEvents({ envId: id })
    render()
    return null
  }
  const off = vi.fn()
  vi.spyOn(events.dockerStreamEvent, 'listen').mockImplementation(async (listen) => {
    for (const id of [1, 2, 1]) {
      const event = {
        event_id: String(id),
        event_type: 'image',
        event_type_label: '',
        action: 'pull',
        action_tone: '',
        actor_id: '',
        actor_name: '',
        actor_image: '',
        scope: '',
        time: '',
        detail: '',
        attributes: [],
      }
      listen(message({ type: 'data', payload: event }))
    }
    return off
  })
  let finish!: (value: EventSubscription) => void
  vi.spyOn(commands, 'startEventStream')
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    .mockResolvedValue({ stream_id: 's', subscription_id: 'id' })
  const stop = vi.spyOn(commands, 'stopEventStream').mockResolvedValue(null)
  vi.useFakeTimers()
  try {
    await act(async () => root.render(<Workspace id="old" />))
    await act(async () => root.render(<Workspace id="test" />))
    await act(async () => finish({ stream_id: 'old', subscription_id: 'old-token' }))
    expect(stop.mock.calls).toEqual([['old', 'old-token']])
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
    expect(render).toHaveBeenCalledTimes(2)
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})

it('keeps flushed and pending events across disabled periods and resets on clear or environment change', async () => {
  const root = createRoot(document.createElement('div'))
  let stream!: ReturnType<typeof useEngineEvents>
  function Workspace({ envId, enabled }: { envId: string; enabled: boolean }) {
    stream = useEngineEvents({ envId, enabled })
    return null
  }
  const render = (enabled: boolean, envId = 'dev') =>
    act(async () => root.render(<Workspace envId={envId} enabled={enabled} />))
  const listen = vi.spyOn(events.dockerStreamEvent, 'listen').mockResolvedValue(vi.fn())
  vi.spyOn(commands, 'startEventStream').mockResolvedValue({ stream_id: 's', subscription_id: 'id' })
  vi.spyOn(commands, 'stopEventStream').mockResolvedValue(null)
  const send = (id: string) =>
    listen.mock.calls[listen.mock.calls.length - 1][0](
      message({
        type: 'data',
        payload: {
          event_id: id,
          event_type: 'image',
          event_type_label: '',
          action: 'pull',
          action_tone: '',
          actor_id: '',
          actor_name: '',
          actor_image: '',
          scope: '',
          time: '',
          detail: '',
          attributes: [],
        },
      })
    )
  vi.useFakeTimers()
  try {
    await render(true)
    send('1')
    vi.advanceTimersByTime(100)
    send('2')
    await render(false)
    send('stale')
    await render(true)
    expect(stream.history.getSnapshot().map((event) => event.event_id)).toEqual(['2', '1'])
    send('3')
    stream.clearEvents()
    vi.advanceTimersByTime(100)
    expect(stream.history.getSnapshot()).toEqual([])
    send('4')
    vi.advanceTimersByTime(100)
    stream.history.pause()
    for (let i = 0; i < MAX_EVENTS + 2; i++) send('burst-' + i)
    vi.advanceTimersByTime(100)
    expect(stream.history.getUnseenCount()).toBe(MAX_EVENTS + 2)
    expect(stream.history.getSnapshot()).toHaveLength(MAX_EVENTS)
    stream.history.resume()
    await render(true, 'prod')
    expect(stream.history.getSnapshot()).toEqual([])
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})

it('discards a first image snapshot started before the event stream reconnected', async () => {
  const client = createQueryClient()
  const root = createRoot(document.createElement('div'))
  const listen = vi.spyOn(events.dockerStreamEvent, 'listen').mockResolvedValue(vi.fn())
  vi.spyOn(commands, 'startEventStream').mockResolvedValue({ stream_id: 's', subscription_id: 'token' })
  vi.spyOn(commands, 'stopEventStream').mockResolvedValue(null)
  let finish!: (value: string[]) => void
  const first = new Promise<string[]>((resolve) => {
    finish = resolve
  })
  const read = vi.fn(async () => ['current']).mockReturnValueOnce(first)
  const queryKey = qk.images('dev')
  function Workspace() {
    useDockerEventInvalidation('dev', true)
    useQuery({ queryKey, queryFn: read })
    return null
  }
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Workspace />
        </QueryClientProvider>
      )
    )
    const send = listen.mock.calls[0][0]
    await act(async () => {
      send(message({ type: 'status', payload: 'connected' }))
      send(message({ type: 'status', payload: 'disconnected' }))
      send(message({ type: 'status', payload: 'connected' }))
      send(message({ type: 'refresh', payload: ['container', 'image', 'network', 'volume'] }))
    })
    expect(read).toHaveBeenCalledTimes(2)
    await act(async () => finish(['old']))
    expect(client.getQueryData(queryKey)).toEqual(['current'])
  } finally {
    await act(async () => root.unmount())
    client.clear()
  }
})

it('marks unmounted views stale without requesting data until the user returns', async () => {
  const client = createQueryClient()
  const root = createRoot(document.createElement('div'))
  const listen = vi.spyOn(events.dockerStreamEvent, 'listen').mockResolvedValue(vi.fn())
  vi.spyOn(commands, 'startEventStream').mockResolvedValue({ stream_id: 's', subscription_id: 'token' })
  vi.spyOn(commands, 'stopEventStream').mockResolvedValue(null)
  function Workspace() {
    useDockerEventInvalidation('env', true)
    return null
  }
  const images = { queryKey: qk.images('env'), queryFn: vi.fn(async () => ['new']) }
  try {
    await client.fetchQuery({ ...images, queryFn: () => ['old'] })
    client.setQueryData(qk.imageUpdates('env'), [])
    client.setQueryData(qk.images('other'), [])
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Workspace />
        </QueryClientProvider>
      )
    )
    listen.mock.calls[0][0](message({ type: 'refresh', payload: ['container'] }))
    expect(client.getQueryState(qk.imageUpdates('env'))?.isInvalidated).toBe(false)
    listen.mock.calls[0][0](message({ type: 'refresh', payload: ['image'] }))
    expect(client.getQueryState(images.queryKey)?.isInvalidated).toBe(true)
    expect(client.getQueryState(qk.imageUpdates('env'))?.isInvalidated).toBe(true)
    expect(client.getQueryState(qk.images('other'))?.isInvalidated).toBe(false)
    expect(client.getQueryState(images.queryKey)?.fetchStatus).toBe('idle')
    expect(await client.fetchQuery(images)).toEqual(['new'])
    expect(images.queryFn).toHaveBeenCalledOnce()
  } finally {
    await act(async () => root.unmount())
    client.clear()
  }
})

it('drops the previous host and container metrics on environment switch but keeps resource lists for refresh', async () => {
  const client = createQueryClient()
  const root = createRoot(document.createElement('div'))
  const off = vi.fn()
  vi.spyOn(events.dockerStreamEvent, 'listen').mockResolvedValue(off)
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
  expect(keys).toContainEqual(qk.dockerDiskUsage('e'))
  expect(refreshKeys('e', ['network', 'volume'])).toContainEqual(qk.dashboard('e'))
  expect(keys).toEqual(
    expect.arrayContaining([
      qk.dashboard('e'),
      qk.topology('e'),
      qk.stacks('e'),
      qk.containers('e'),
      qk.images('e'),
      qk.networks('e'),
      qk.volumes('e'),
    ])
  )
  expect(qk.files('e', 'container', 'ctr', '/').slice(0, 2)).toEqual(qk.environment('e'))
})

it('reloads only the affected image checks when a background batch commits', async () => {
  const client = createQueryClient()
  const root = createRoot(document.createElement('div'))
  const off = vi.fn()
  const listen = vi.spyOn(events.imageUpdatesChanged, 'listen').mockResolvedValue(off)
  function Probe() {
    useImageUpdateEvents()
    return null
  }
  client.setQueryData(qk.imageUpdates('dev'), [])
  client.setQueryData(qk.imageUpdates('other'), [])
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    )
  )
  await act(async () => listen.mock.calls[0][0]({ event: 'image-updates-changed', id: 1, payload: { env_id: 'dev' } }))
  expect(client.getQueryState(qk.imageUpdates('dev'))?.isInvalidated).toBe(true)
  expect(client.getQueryState(qk.imageUpdates('other'))?.isInvalidated).toBe(false)
  await act(async () => root.unmount())
  expect(off).toHaveBeenCalledOnce()
  client.clear()
})
