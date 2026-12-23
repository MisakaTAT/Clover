import { QueryObserver } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { containerStatsOptions } from '@/shared/api/metrics'
import { createQueryClient } from '@/shared/api/query-client'
import { commands, type ContainerStatsPoint } from '@/types/app-bindings'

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
