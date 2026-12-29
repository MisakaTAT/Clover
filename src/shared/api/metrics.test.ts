import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryObserver } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { containerStatsOptions, inlineStatsOptions } from '@/shared/api/metrics'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import {
  clearContainerReadings,
  currentReading,
  recordReading,
  staleTimestamp,
  useReadingTime,
} from '@/shared/api/recent-metrics'
import { commands, type ContainerInlineStats, type ContainerStatsPoint } from '@/types/app-bindings'

const point: ContainerStatsPoint = {
  sampled_at: 100,
  awaiting_delta: true,
  cpu_percent: null,
  mem_used_bytes: 100,
  mem_percent: 10,
  rx_per_sec: null,
  tx_per_sec: null,
  blk_read_bytes: 12,
  blk_write_bytes: 24,
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const cold: ContainerInlineStats = {
  container_id: 'web',
  awaiting_delta: true,
  cpu_percent: null,
  mem_percent: 10,
  mem_used_bytes: 100,
  mem_limit_bytes: 1000,
  mem_usage: '100 B',
  mem_limit: '1 kB',
  net_rx_bytes: 20,
  net_tx_bytes: 10,
  blk_read_bytes: 0,
  blk_write_bytes: 0,
}
const idle = { ...cold, container_id: 'db', awaiting_delta: false, cpu_percent: 0 }

it('keeps the original age while waiting, expires at 60s and accepts a real zero', () => {
  const first = recordReading(undefined, 23, 100)
  expect(staleTimestamp(first?.at, 10099)).toBeUndefined()
  expect(staleTimestamp(first?.at, 10100)).toBe(100)
  expect(staleTimestamp(first?.at, 30099, 30000)).toBeUndefined()
  expect(staleTimestamp(first?.at, 30100, 30000)).toBe(100)
  const waiting = recordReading(first, null, 30000, true)
  expect(waiting).toEqual(first)
  expect(currentReading(waiting, 60099)).toEqual(first)
  expect(currentReading(waiting, 60100)).toBeUndefined()
  // Returning after 2m keeps a dimmed reading while waiting for a delta, clears immediately on error, and caps at 5m.
  expect(recordReading(first, null, 120100, true)).toEqual(first)
  expect(recordReading(first, null, 120100, false)).toBeUndefined()
  expect(recordReading(first, null, 300100, true)).toBeUndefined()
  expect(currentReading(first, { now: 120100, activeSince: 120100 })).toEqual(first)
  expect(currentReading(first, { now: 180099, activeSince: 120100 })).toEqual(first)
  expect(currentReading(first, { now: 180100, activeSince: 120100 })).toBeUndefined()
  expect(currentReading(first, { now: 300100, activeSince: 290000 })).toBeUndefined()
  const failed = recordReading(waiting, null, 32000)
  expect(failed?.value).toBe(23)
  expect(recordReading(failed, null, 34000)).toBeUndefined()
  const zero = recordReading(failed, 0, 34000)
  expect(recordReading(zero, null, 36000)?.value).toBe(0)
})

it('honors a custom staleAfter threshold without waking up at 1Hz beforehand', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  vi.setSystemTime(10_000)
  const node = document.createElement('div')
  const root = createRoot(node)
  let renders = 0
  function Probe() {
    renders += 1
    const { now } = useReadingTime([{ at: 10_000, staleAfter: 30_000 }])
    return createElement('span', null, staleTimestamp(10_000, now, 30_000) ?? 'fresh')
  }
  try {
    await act(async () => root.render(createElement(Probe)))
    expect(renders).toBe(1)
    expect(node.textContent).toBe('fresh')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_999)
    })
    expect(renders).toBe(1)
    expect(node.textContent).toBe('fresh')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(renders).toBe(2)
    expect(node.textContent).toBe('10000')
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

it('pauses expiry timers while hidden and grants an active window on return within retention', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  vi.setSystemTime(10_000)
  let hidden = false
  const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden')
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  const node = document.createElement('div')
  const root = createRoot(node)
  let renders = 0
  const reading = { value: 42, at: 10_000 }
  function Probe() {
    renders += 1
    const clock = useReadingTime([reading.at])
    const current = currentReading(reading, clock)
    const stale = staleTimestamp(current?.at, clock.now)
    return createElement('span', null, `${current?.value ?? '—'}/${stale ? 'stale' : 'fresh'}`)
  }
  try {
    await act(async () => root.render(createElement(Probe)))
    expect(node.textContent).toBe('42/fresh')
    hidden = true
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const rendersWhenHidden = renders
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000)
    })
    expect(renders).toBe(rendersWhenHidden)
    hidden = false
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(node.textContent).toBe('42/stale')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59_999)
    })
    expect(node.textContent).toBe('42/stale')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(node.textContent).toBe('—/fresh')
  } finally {
    act(() => root.unmount())
    if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden)
    else delete (document as unknown as { hidden?: boolean }).hidden
    vi.unstubAllGlobals()
  }
})

it('shares real CPU across list and detail, isolates environments and drops stopped or restarted readings', async () => {
  vi.useFakeTimers()
  const client = createQueryClient()
  const id = '1234567890abcdef'
  const short = id.slice(0, 12)
  const detail = [...qk.containers('dev'), id, 'detail']
  client.setQueryData(detail, { id, state: 'running', started_at: 'one' })
  const warm = { ...point, cpu_percent: 25, awaiting_delta: false, rx_per_sec: 0, tx_per_sec: 5 }
  client.setQueryData(qk.statsHistory('dev', id), [warm])
  client.setQueryData(qk.statsHistory('other', id), [warm])
  const recent = () => client.getQueryData(qk.recentContainers('dev'))
  const list = vi.spyOn(commands, 'listContainersInlineStats').mockResolvedValueOnce([{ ...cold, container_id: short }])
  const options = inlineStatsOptions('dev', [short])
  await client.fetchQuery(options)
  expect(recent()).toMatchObject({ [short]: { cpu: { value: 25 }, network: { value: { rx_per_sec: 0 } } } })
  await vi.advanceTimersByTimeAsync(500)
  list.mockRejectedValueOnce(new Error('timeout'))
  await client.fetchQuery(options)
  expect(recent()).toMatchObject({ [short]: { cpu: { value: 25, failed: true } } })
  client.setQueryData(detail, { id, state: 'running', started_at: 'two' })
  expect(recent()).not.toHaveProperty([short, 'cpu'])
  client.setQueryData(qk.statsHistory('dev', id), [warm])
  client.setQueryData(qk.containers('dev'), [{ id: short, state: 'exited' }])
  expect(recent()).toEqual({})
  expect(client.getQueryData(qk.recentContainers('other'))).toMatchObject({ [short]: { cpu: { value: 25 } } })
  client.clear()
})

it('ignores an inline batch that completes after its container restarted', async () => {
  const client = createQueryClient()
  let finish!: (samples: ContainerInlineStats[]) => void
  const pending = new Promise<ContainerInlineStats[]>((resolve) => {
    finish = resolve
  })
  vi.spyOn(commands, 'listContainersInlineStats').mockReturnValue(pending)
  const request = client.prefetchQuery(inlineStatsOptions('dev', ['db']))
  clearContainerReadings(client, 'dev', ['db'])
  finish([idle])
  await request
  expect(client.getQueryData(qk.recentContainers('dev'))).toBeUndefined()
  client.clear()
})

it('samples only pending list CPUs at 500ms and resumes the full batch after four seconds', async () => {
  vi.useFakeTimers()
  const client = createQueryClient()
  const options = inlineStatsOptions('dev', ['db', 'web'])
  const warm = { ...cold, awaiting_delta: false, cpu_percent: 12 }
  const read = vi
    .spyOn(commands, 'listContainersInlineStats')
    .mockResolvedValueOnce([idle, cold])
    .mockResolvedValueOnce([warm])
    .mockResolvedValue([idle, warm])
  const observer = new QueryObserver(client, options)
  const stop = observer.subscribe(() => {})
  await vi.advanceTimersByTimeAsync(499)
  expect(read).toHaveBeenCalledExactlyOnceWith('dev', ['db', 'web'])
  expect(observer.getCurrentResult().data).toEqual([idle, cold])
  await vi.advanceTimersByTimeAsync(1)
  expect(read).toHaveBeenLastCalledWith('dev', ['web'])
  expect(observer.getCurrentResult().data).toEqual([idle, warm])
  await vi.advanceTimersByTimeAsync(3999)
  expect(read).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(read).toHaveBeenNthCalledWith(3, 'dev', ['db', 'web'])
  stop()
  client.clear()
})

it.each(['failed', 'missing', 'still waiting'])(
  'keeps list samples after a %s follow-up without looping',
  async (outcome) => {
    vi.useFakeTimers()
    const client = createQueryClient()
    const options = inlineStatsOptions('dev', ['db', 'web'])
    const read = vi.spyOn(commands, 'listContainersInlineStats').mockResolvedValueOnce([cold, idle])
    if (outcome === 'failed') read.mockRejectedValueOnce(new Error('offline'))
    else read.mockResolvedValueOnce(outcome === 'missing' ? [] : [cold])
    const leave = new QueryObserver(client, options).subscribe(() => {})
    await vi.advanceTimersByTimeAsync(200)
    leave()
    await vi.advanceTimersByTimeAsync(600)
    expect(read).toHaveBeenCalledTimes(1)
    const returning = new QueryObserver(client, options)
    const stop = returning.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenNthCalledWith(2, 'dev', ['web'])
    expect(returning.getCurrentResult().data).toEqual([{ ...cold, awaiting_delta: false }, idle])
    await vi.advanceTimersByTimeAsync(3999)
    expect(read).toHaveBeenCalledTimes(2)
    stop()
    client.clear()
  }
)

it('shares the first frame, samples again at 500ms, then polls only while visible', async () => {
  vi.useFakeTimers()
  const client = createQueryClient()
  const options = containerStatsOptions('dev', 'web')
  const second = { ...point, awaiting_delta: false, cpu_percent: 12, rx_per_sec: 0, tx_per_sec: 50 }
  const read = vi.spyOn(commands, 'getContainerStatsHistory').mockResolvedValueOnce([point]).mockResolvedValue([second])
  await client.prefetchQuery(options)
  await vi.advanceTimersByTimeAsync(300)
  const observer = new QueryObserver(client, options)
  const stop = observer.subscribe(() => {})
  expect(observer.getCurrentResult().data).toEqual([point])
  await vi.advanceTimersByTimeAsync(199)
  expect(read).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(observer.getCurrentResult().data).toEqual([second])
  await vi.advanceTimersByTimeAsync(1999)
  expect(read).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(read).toHaveBeenCalledTimes(3)
  stop()

  await vi.advanceTimersByTimeAsync(4000)
  expect(read).toHaveBeenCalledTimes(3)
  const returning = new QueryObserver(client, options)
  const leave = returning.subscribe(() => {})
  expect(returning.getCurrentResult().data).toEqual([second])
  expect(read).toHaveBeenCalledTimes(4)
  await vi.advanceTimersByTimeAsync(0)
  leave()
  await vi.advanceTimersByTimeAsync(10000)
  expect(client.getQueryData(options.queryKey)).toBeUndefined()
  client.clear()
})

it('does not repeatedly fast-poll a container without usable counters', async () => {
  vi.useFakeTimers()
  const client = createQueryClient()
  const read = vi
    .spyOn(commands, 'getContainerStatsHistory')
    .mockResolvedValueOnce([point])
    .mockResolvedValue([{ ...point, awaiting_delta: false }])
  const observer = new QueryObserver(client, containerStatsOptions('dev', 'web'))
  const stop = observer.subscribe(() => {})
  await vi.advanceTimersByTimeAsync(2499)
  expect(read).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(read).toHaveBeenCalledTimes(3)
  stop()
  client.clear()
})
