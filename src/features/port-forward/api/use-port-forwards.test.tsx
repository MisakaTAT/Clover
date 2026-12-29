import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { events } from '@/types/app-bindings'
import { useForwardEvents, useForwardTraffic } from '@/features/port-forward/api/use-port-forwards'
import { useTrafficHistory } from '@/features/port-forward/lib/use-traffic-history'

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
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(button.textContent).toBe('234')
    act(() => traffic.mock.calls[0][0]({ ...event, payload: { samples: [] } }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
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

it('preserves a real speed across remounts, ages it out and never appends a repeated sample', async () => {
  const node = document.createElement('div')
  const root = createRoot(node)
  const client = createQueryClient()
  const traffic = vi.spyOn(events.forwardTraffic, 'listen').mockResolvedValue(vi.fn())
  function Monitor() {
    const sample = useForwardTraffic().get('rule')
    const history = useTrafficHistory(
      sample?.tx != null && sample.rx != null ? { at: sample.at, tx: sample.tx, rx: sample.rx } : undefined
    )
    return (
      <span>
        {sample?.tx ?? '—'} / {history.length} / {sample?.staleAt ? 'stale' : 'fresh'}
      </span>
    )
  }
  const show = () =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Monitor />
        </QueryClientProvider>
      )
    )
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  try {
    await show()
    traffic.mock.calls[0][0]({
      id: 1,
      event: 'forward-traffic',
      payload: {
        samples: [{ id: 'rule', tx: 321, rx: 0, active_connections: 1, tx_total_bytes: 321, rx_total_bytes: 0 }],
      },
    })
    await advance(5)
    expect(node.textContent).toBe('321 / 1 / fresh')
    act(() => root.render(null))
    await advance(15000)
    await show()
    expect(node.textContent).toBe('321 / 1 / stale')
    await advance(2000)
    expect(node.textContent).toBe('321 / 1 / stale')
    await advance(43000)
    expect(node.textContent).toBe('321 / 0 / stale')
    await advance(15000)
    expect(node.textContent).toBe('— / 0 / fresh')
  } finally {
    act(() => root.unmount())
    client.clear()
  }
})

it('ignores out-of-order samples in traffic history', async () => {
  vi.setSystemTime(100_000)
  const node = document.createElement('div')
  const root = createRoot(node)
  function Probe({ sample }: { sample?: { at: number; tx: number; rx: number } }) {
    const history = useTrafficHistory(sample)
    return <span>{history.map((p) => p.tx).join(',')}</span>
  }
  try {
    await act(async () => root.render(<Probe sample={{ at: 100_000, tx: 10, rx: 1 }} />))
    expect(node.textContent).toBe('10')
    await act(async () => root.render(<Probe sample={{ at: 99_000, tx: 5, rx: 1 }} />))
    expect(node.textContent).toBe('10')
    await act(async () => root.render(<Probe sample={{ at: 101_000, tx: 20, rx: 2 }} />))
    expect(node.textContent).toBe('10,20')
  } finally {
    act(() => root.unmount())
  }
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
