import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { events } from '@/types/app-bindings'
import { useForwardEvents, useForwardTraffic } from '@/features/port-forward/api/use-port-forwards'

function Probe() {
  useForwardEvents()
  const speeds = useForwardTraffic()
  return <button>{speeds.get('rule')?.tx ?? 0}</button>
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('separates traffic from rule invalidation and keeps keyboard focus across samples', async () => {
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const refresh = vi.spyOn(client, 'invalidateQueries')
  const unlisten = vi.fn()
  const changes = vi.spyOn(events.portForwardsChanged, 'listen').mockResolvedValue(unlisten)
  const traffic = vi.spyOn(events.forwardTraffic, 'listen').mockResolvedValue(unlisten)
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>
      )
    )
    await vi.advanceTimersByTimeAsync(50)
    expect(refresh).toHaveBeenCalledWith({ queryKey: qk.portForwards() })
    refresh.mockClear()
    const button = node.querySelector('button')!
    button.focus()
    const event = {
      id: 1,
      event: 'forward-traffic',
      payload: {
        samples: [{ id: 'rule', tx: 234, rx: 432, active_connections: 2, tx_total_bytes: 450, rx_total_bytes: 900 }],
      },
    }
    act(() => traffic.mock.calls[0][0](event))
    await vi.advanceTimersByTimeAsync(1000)
    expect(button.textContent).toBe('234')
    act(() => traffic.mock.calls[0][0]({ ...event, payload: { samples: [] } }))
    expect(button.textContent).toBe('0')
    expect(document.activeElement).toBe(button)
    expect(refresh).not.toHaveBeenCalled()
    const notify = changes.mock.calls[0][0]
    notify({ event: 'port-forwards-changed', id: 1, payload: null })
    notify({ event: 'port-forwards-changed', id: 2, payload: null })
    await vi.advanceTimersByTimeAsync(50)
    expect(refresh).toHaveBeenCalledTimes(1)
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await vi.advanceTimersByTimeAsync(50)
    expect(refresh).toHaveBeenCalledTimes(2)
  } finally {
    await act(async () => root.unmount())
    client.clear()
    node.remove()
  }
  expect(unlisten).toHaveBeenCalledTimes(2)
})

it('releases subscriptions that finish registering after unmount', async () => {
  const client = createQueryClient()
  const root = createRoot(document.createElement('div'))
  const refresh = vi.spyOn(client, 'invalidateQueries')
  const unlisten = vi.fn()
  let finish!: () => void
  const pending = new Promise<() => void>((resolve) => {
    finish = () => resolve(unlisten)
  })
  vi.spyOn(events.portForwardsChanged, 'listen').mockReturnValue(pending)
  vi.spyOn(events.forwardTraffic, 'listen').mockReturnValue(pending)
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    )
  )
  act(() => root.unmount())
  finish()
  await vi.advanceTimersByTimeAsync(100)
  expect(refresh).not.toHaveBeenCalled()
  expect(unlisten).toHaveBeenCalledTimes(2)
  client.clear()
})

it('polls when the change listener fails and stops polling on unmount', async () => {
  const client = createQueryClient()
  const root = createRoot(document.createElement('div'))
  const refresh = vi.spyOn(client, 'invalidateQueries')
  vi.spyOn(events.portForwardsChanged, 'listen').mockRejectedValue(new Error('unavailable'))
  vi.spyOn(events.forwardTraffic, 'listen').mockResolvedValue(vi.fn())
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>
      )
    )
    await vi.advanceTimersByTimeAsync(50)
    expect(refresh).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(refresh).toHaveBeenCalledTimes(2)
  } finally {
    act(() => root.unmount())
    client.clear()
  }
  await vi.advanceTimersByTimeAsync(5000)
  expect(refresh).toHaveBeenCalledTimes(2)
})
