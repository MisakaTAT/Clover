import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { commands, events, type EventSubscription } from '@/types/app-bindings'
import { refreshKeys } from '@/shared/api/events'
import { useEngineEvents } from '@/shared/api/events/use-engine-events'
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

it('invalidates each affected resource once under the current environment', () => {
  const keys = refreshKeys('e', ['network', 'volume', 'container', 'image'])
  expect(keys).toHaveLength(9)
  expect(keys).toEqual(
    expect.arrayContaining([
      qk.dashboard('e'),
      qk.dockerAccess('e'),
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
